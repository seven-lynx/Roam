-- =============================================================================
-- Roam - trim legacy url_tags shadowed by LLM tags (tag-rollout T7, D1)
-- =============================================================================
-- D1: delete `url_tags` rows with `source = 'subcategory-migration'` when the
-- same `url_id` already has a `source = 'llm'` row; keep them where the URL
-- has no LLM tag. Production holds 732,438 such rows across the corpus on
-- 2026-12-19 (url_tags 2,191,322 -> 1,458,884; migration rows 953,862 ->
-- 221,424). Every deleted row is copied to `url_tags_legacy_snapshot` first.
--
-- Batched by `url_id` keyset, 10,000 URLs per pass. The loop bounds each
-- DELETE statement's work so no single statement holds locks across all 732k
-- rows; the migration runner's transaction still commits the whole file as one.
-- The snapshot insert is idempotent (ON CONFLICT DO NOTHING), so a retry after
-- a failed run cannot duplicate a row. `ANALYZE` refreshes planner statistics
-- for `roam()` immediately after the bulk delete.
--
-- Rollback: see RUNBOOK.md -> 20261219000002_trim_legacy_url_tags.sql
-- =============================================================================

DO $$
DECLARE
  c_batch      CONSTANT INT := 10000;
  v_ids        UUID[];
  v_last       UUID;
  v_snapshot   BIGINT := 0;
  v_deleted    BIGINT := 0;
  v_n          BIGINT;
BEGIN
  LOOP
    SELECT array_agg(b.url_id) INTO v_ids
    FROM (
      SELECT DISTINCT ut.url_id
      FROM   public.url_tags ut
      WHERE  ut.source = 'subcategory-migration'
        AND  (v_last IS NULL OR ut.url_id > v_last)
        AND  EXISTS (
               SELECT 1 FROM public.url_tags llm
               WHERE llm.url_id = ut.url_id AND llm.source = 'llm'
             )
      ORDER BY ut.url_id
      LIMIT c_batch
    ) b;

    EXIT WHEN v_ids IS NULL;
    v_last := v_ids[array_length(v_ids, 1)];

    INSERT INTO public.url_tags_legacy_snapshot
      (url_id, tag_id, confidence, source, created_at)
    SELECT ut.url_id, ut.tag_id, ut.confidence, ut.source, ut.created_at
    FROM   public.url_tags ut
    WHERE  ut.url_id = ANY(v_ids)
      AND  ut.source = 'subcategory-migration'
      AND  EXISTS (
             SELECT 1 FROM public.url_tags llm
             WHERE llm.url_id = ut.url_id AND llm.source = 'llm'
           )
    ON CONFLICT (url_id, tag_id) DO NOTHING;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    v_snapshot := v_snapshot + v_n;

    DELETE FROM public.url_tags ut
    WHERE  ut.url_id = ANY(v_ids)
      AND  ut.source = 'subcategory-migration'
      AND  EXISTS (
             SELECT 1 FROM public.url_tags llm
             WHERE llm.url_id = ut.url_id AND llm.source = 'llm'
           );
    GET DIAGNOSTICS v_n = ROW_COUNT;
    v_deleted := v_deleted + v_n;
  END LOOP;

  RAISE NOTICE 'trim legacy url_tags: snapshotted %, deleted %', v_snapshot, v_deleted;
END;
$$;

ANALYZE public.url_tags;
ANALYZE public.url_tags_legacy_snapshot;

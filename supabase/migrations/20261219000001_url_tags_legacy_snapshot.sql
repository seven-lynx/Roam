-- =============================================================================
-- Roam - legacy url_tags rollback snapshot (tag-rollout T7, D1)
-- =============================================================================
-- The trim migration deletes every `url_tags` row whose `source` is
-- `subcategory-migration` when the same URL already holds an `llm` tag. D1
-- keeps the legacy tags where no `llm` tag exists, so 732,438 rows
-- are removed from production on 2026-12-19 and this table is the reversible
-- copy for the one-week guard in Q2.
--
-- Shape mirrors the source rows plus `snapshot_at`. No foreign keys on purpose:
-- the snapshot must outlive a URL or tag deleted while the guard is open.
--
-- RLS: enabled, admin-only policy. Service role bypasses RLS for the migration
-- and any restore; no client policy can read or write the table.
--
-- Rollback: see RUNBOOK.md -> 20261219000001_url_tags_legacy_snapshot.sql
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.url_tags_legacy_snapshot (
  url_id      UUID        NOT NULL,
  tag_id      UUID        NOT NULL,
  confidence  REAL        NOT NULL,
  source      TEXT        NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL,
  snapshot_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (url_id, tag_id)
);

ALTER TABLE public.url_tags_legacy_snapshot ENABLE ROW LEVEL SECURITY;

CREATE POLICY "url_tags_legacy_snapshot: admin only"
  ON public.url_tags_legacy_snapshot
  FOR ALL
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- ============================================================================
-- roam() v43: a bounded cross-pillar adjacency allowance (#159)
-- ============================================================================
-- Supersedes the v42 body (20261219000005_roam_v42_tag_adjacency.sql), whose header names this
-- allowance as #159 and deliberately left it out. v42 let tag adjacency reorder URLs only *inside*
-- the pillars a user chose, so the neuroscience -> AI hop the tag design exists for could not happen.
--
-- The owner ruled on 2026-12-23: adopt a bounded out-of-pillar adjacency allowance, cap 5% of serves
-- per user-day from one-hop adjacent tags outside user_categories. This migration is that ruling.
--
-- How the bound is kept:
--   * A hard UTC user-day cap, not a per-request chance: a cross-pillar serve is allowed only when
--     floor(0.05 * (today_total + 1)) > today_cross, read from seen_urls.seen_at for the current UTC
--     day. The first four serves of a day allow none, the twentieth one, the fortieth two.
--   * The pool stays the pillars a user chose. Only the *serendipity pick* may step outside them, so
--     the 5% and 25% in-pillar branches keep their probabilities and mechanism untouched.
--   * A user needs at least one chosen pillar (v_has_categories) and at least 10 explicit tag signals
--     (v_signal_total), the same bar v42 sets for the tag branches, so a cold profile never sees a
--     cross-pillar serve.
--   * The extra subcategory comes from a one-hop related_to tag of the user's own explicit tags,
--     weighted by adjacency weight x subcategory_tag_affinity, never from the open pool.
--
-- roam_prefetch() calls roam() under the roam.prefetch GUC (20261109060000_roam_v38_prefetch_skips_state.sql:876).
-- This rule lives in roam() alone, so prefetch inherits both the cap and the pool: the eight scoring
-- sites see one rule, and a prefetched cross-pillar URL is drawn under the same cap as a served one.
--
-- Signature and grants are unchanged, so CREATE OR REPLACE keeps the OID and the callers do not move.
--
-- Rollback: re-apply the v42 body (or the v39 body on main) with CREATE OR REPLACE FUNCTION public.roam.
-- Nothing here writes a table or a column, so no data is at risk either way.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.roam(
  p_user_id          UUID,
  p_collection_id    UUID     DEFAULT NULL,
  p_exclude_domain   TEXT     DEFAULT NULL,
  p_category_id      UUID     DEFAULT NULL,
  p_subcategory_id   UUID     DEFAULT NULL,
  p_exclude_domains  TEXT[]   DEFAULT NULL
)
RETURNS TABLE (
  id             UUID,
  url            TEXT,
  title          TEXT,
  description    TEXT,
  og_image_url   TEXT,
  category_id    UUID,
  subcategory_id UUID,
  wilson_score   DOUBLE PRECISION
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET statement_timeout = '30s'
AS $$
#variable_conflict use_column
DECLARE
  v_url_id              UUID;
  v_url_domain          TEXT;
  v_langs               TEXT[];
  v_skip_paywall        BOOLEAN;
  v_discovery_mode      TEXT;
  v_allowed_subcat_ids  UUID[];
  v_has_categories      BOOLEAN;
  v_adjacent_subcat_id  UUID;
  v_effective_subcat_id UUID;
  v_deep_dive_subcats   UUID[];
  v_seen_ids            UUID[];
  v_cooled_domains      TEXT[];
  v_paywalled_domains   TEXT[];
  v_suppressed_domains  TEXT[];
  v_excluded            TEXT[];
  v_skip_penalty_ids    UUID[];
  v_serendipity_subcat  UUID;
  -- #159: at most 5% of a user-day may come from a one-hop adjacent tag outside the chosen
  -- pillars. The cap is the only bound that turns "adjacent topic" into a frontier without
  -- letting one strong tag swallow a feed.
  v_cross_pillar_pct    CONSTANT NUMERIC := 0.05;
  v_today_total         INTEGER;
  v_today_cross         INTEGER;
  v_cross_pillar_subcat UUID;
  v_recent_subcats      UUID[];
  v_pool_check          BOOLEAN;
  v_strict_pool         BOOLEAN;
  v_score_subcats       UUID[];
  v_score_weights       DOUBLE PRECISION[];
  v_w                   JSONB;
  v_signal_total        BIGINT := 0;
  v_lo                  NUMERIC := 0.9;
  v_hi                  NUMERIC := 1.1;
BEGIN
  IF auth.uid() <> p_user_id THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  -- Tag profile snapshot for this serve (T11, D7): one map per call, and one
  -- clamp chosen from the number of explicit signals this user has recorded.
  SELECT coalesce(jsonb_object_agg(m.tag_id::text, m.weight), '{}'::jsonb)
  INTO   v_w
  FROM   public.user_tag_weight_map(p_user_id) m;

  SELECT coalesce(sum(w.signal_count), 0)
  INTO   v_signal_total
  FROM   public.user_tag_weights w
  WHERE  w.user_id = p_user_id;

  IF v_signal_total >= 10 THEN
    v_lo := 0.7;
    v_hi := 1.4;
  ELSE
    v_lo := 0.9;
    v_hi := 1.1;
  END IF;

  -- ── Load user settings ────────────────────────────────────────────────────
  SELECT
    COALESCE(s.preferred_languages, ARRAY['en']),
    COALESCE(s.skip_paywalled, FALSE),
    COALESCE(s.discovery_mode, 'discovery')
  INTO v_langs, v_skip_paywall, v_discovery_mode
  FROM user_settings s
  WHERE s.user_id = p_user_id;

  IF v_langs           IS NULL THEN v_langs           := ARRAY['en']; END IF;
  IF v_skip_paywall    IS NULL THEN v_skip_paywall    := FALSE;        END IF;
  IF v_discovery_mode  IS NULL THEN v_discovery_mode  := 'discovery';  END IF;

  -- ── Merge exclude domains ─────────────────────────────────────────────────
  IF p_exclude_domains IS NOT NULL AND array_length(p_exclude_domains, 1) > 0 THEN
    v_excluded := p_exclude_domains;
    IF p_exclude_domain IS NOT NULL AND NOT p_exclude_domain = ANY(v_excluded) THEN
      v_excluded := array_append(v_excluded, p_exclude_domain);
    END IF;
  ELSIF p_exclude_domain IS NOT NULL THEN
    v_excluded := ARRAY[p_exclude_domain];
  END IF;

  -- ── Load exclusion sets as arrays ─────────────────────────────────────────
  SELECT array_agg(url_id)
  INTO   v_seen_ids
  FROM (
    SELECT url_id FROM seen_urls
    WHERE  user_id = p_user_id
    ORDER  BY seen_at DESC
    LIMIT  3000
  ) t;

  SELECT array_agg(url_id)
  INTO   v_skip_penalty_ids
  FROM   seen_urls
  WHERE  user_id = p_user_id
    AND  skipped = TRUE
    AND  seen_at > NOW() - INTERVAL '90 days';

  -- Last 3 subcategories served (for rotation/penalty)
  SELECT array_agg(t.subcategory_id)
  INTO   v_recent_subcats
  FROM (
    SELECT u.subcategory_id
    FROM   seen_urls su
    JOIN   urls u ON u.id = su.url_id
    WHERE  su.user_id = p_user_id
      AND  u.subcategory_id IS NOT NULL
    ORDER  BY su.seen_at DESC
    LIMIT  3
  ) t;

  SELECT array_agg(domain)
  INTO   v_cooled_domains
  FROM   user_domain_cooldowns
  WHERE  user_id = p_user_id
    AND  cooldown_until > NOW();

  SELECT array_agg(usd.domain)
  INTO   v_suppressed_domains
  FROM   user_suppressed_domains usd
  WHERE  usd.user_id = p_user_id
    AND  usd.suppressed_until > NOW();

  SELECT array_agg(uis.subcategory_id ORDER BY uis.subcategory_id),
         array_agg(uis.calibrated_weight ORDER BY uis.subcategory_id)
  INTO   v_score_subcats, v_score_weights
  FROM   user_interest_scores uis
  WHERE  uis.user_id = p_user_id;

  IF v_skip_paywall THEN
    SELECT array_agg(domain)
    INTO   v_paywalled_domains
    FROM   paywalled_domains;
  END IF;

  SELECT array_agg(DISTINCT sc.id)
  INTO   v_allowed_subcat_ids
  FROM   subcategories sc
  WHERE  sc.id IN (
           SELECT uc.subcategory_id FROM user_categories uc
           WHERE  uc.user_id = p_user_id AND uc.subcategory_id IS NOT NULL
         )
     OR  sc.category_id IN (
           SELECT uc.category_id FROM user_categories uc
           WHERE  uc.user_id        = p_user_id
             AND  uc.subcategory_id IS NULL
             AND  uc.category_id NOT IN (
                    SELECT uc2.category_id FROM user_categories uc2
                    WHERE  uc2.user_id = p_user_id AND uc2.subcategory_id IS NOT NULL
                  )
         );

  SELECT EXISTS (SELECT 1 FROM user_categories WHERE user_id = p_user_id)
  INTO v_has_categories;

  v_serendipity_subcat := NULL;
  IF v_discovery_mode = 'discovery'
     AND random() < 0.05
     AND p_subcategory_id IS NULL
     AND p_category_id    IS NULL
     AND p_collection_id  IS NULL
     AND v_allowed_subcat_ids IS NOT NULL
  THEN
    IF v_signal_total >= 10 THEN
      -- T16: draw a never-visited allowed subcategory through an adjacent tag.
      WITH weighted_tags AS (
        SELECT w.tag_id, w.weight
        FROM   public.user_tag_weights w
        WHERE  w.user_id = p_user_id
          AND  w.weight > 0
      ),
      adjacent_tags AS (
        SELECT CASE WHEN r.from_tag_id = wt.tag_id THEN r.to_tag_id ELSE r.from_tag_id END AS tag_id,
               sum(wt.weight * r.weight) AS adj_weight
        FROM   weighted_tags wt
        JOIN   public.tag_relations r
          ON   r.from_tag_id = wt.tag_id OR r.to_tag_id = wt.tag_id
        WHERE  r.relation = 'related_to'
        GROUP  BY 1
      )
      SELECT sc.id INTO v_serendipity_subcat
      FROM   adjacent_tags at
      JOIN   public.subcategory_tag_affinity a ON a.tag_id = at.tag_id
      JOIN   public.subcategories sc ON sc.slug = a.subcategory_slug
      WHERE  sc.id = ANY(v_allowed_subcat_ids)
        AND  NOT EXISTS (
               SELECT 1 FROM seen_urls su
               JOIN urls u ON u.id = su.url_id
               WHERE su.user_id = p_user_id
                 AND u.subcategory_id = sc.id
             )
      GROUP  BY sc.id
      ORDER  BY random() * sum(at.adj_weight * a.weight) DESC
      LIMIT  1;
    ELSE
      SELECT sc.id INTO v_serendipity_subcat
      FROM subcategories sc
      WHERE sc.id = ANY(v_allowed_subcat_ids)
        AND NOT EXISTS (
          SELECT 1 FROM seen_urls su
          JOIN urls u ON u.id = su.url_id
          WHERE su.user_id = p_user_id
            AND u.subcategory_id = sc.id
        )
      ORDER BY random()
      LIMIT 1;
    END IF;
  END IF;

  IF v_discovery_mode = 'deep_dive'
     AND p_subcategory_id IS NULL
     AND p_category_id    IS NULL
     AND p_collection_id  IS NULL
  THEN
    SELECT array_agg(uis.subcategory_id)
    INTO   v_deep_dive_subcats
    FROM (
      SELECT uis.subcategory_id
      FROM   user_interest_scores uis
      WHERE  uis.user_id = p_user_id
        AND  uis.calibrated_weight > 1.0
      ORDER  BY uis.calibrated_weight DESC
      LIMIT  3
    ) uis;
    IF v_deep_dive_subcats IS NULL OR array_length(v_deep_dive_subcats, 1) = 0 THEN
      v_deep_dive_subcats := v_allowed_subcat_ids;
    END IF;
  END IF;

  v_adjacent_subcat_id := NULL;
  IF v_discovery_mode = 'discovery'
     AND random() < 0.25
     AND p_subcategory_id IS NULL
     AND p_category_id    IS NULL
     AND p_collection_id  IS NULL
     AND v_serendipity_subcat IS NULL
  THEN
    IF v_signal_total >= 10 THEN
      -- T16: choose the allowed subcategory by summed adjacent tag weight.
      WITH weighted_tags AS (
        SELECT w.tag_id, w.weight
        FROM   public.user_tag_weights w
        WHERE  w.user_id = p_user_id
          AND  w.weight > 0
      ),
      adjacent_tags AS (
        SELECT CASE WHEN r.from_tag_id = wt.tag_id THEN r.to_tag_id ELSE r.from_tag_id END AS tag_id,
               sum(wt.weight * r.weight) AS adj_weight
        FROM   weighted_tags wt
        JOIN   public.tag_relations r
          ON   r.from_tag_id = wt.tag_id OR r.to_tag_id = wt.tag_id
        WHERE  r.relation = 'related_to'
        GROUP  BY 1
      )
      SELECT sc.id INTO v_adjacent_subcat_id
      FROM   adjacent_tags at
      JOIN   public.subcategory_tag_affinity a ON a.tag_id = at.tag_id
      JOIN   public.subcategories sc ON sc.slug = a.subcategory_slug
      WHERE  sc.id = ANY(v_allowed_subcat_ids)
      GROUP  BY sc.id
      ORDER  BY sum(at.adj_weight * a.weight) DESC, sc.id
      LIMIT  1;
    ELSE
      SELECT
        CASE WHEN ips.subcategory_a_id = uis_top.top_subcat
             THEN ips.subcategory_b_id
             ELSE ips.subcategory_a_id
        END
      INTO v_adjacent_subcat_id
      FROM (
        SELECT uis.subcategory_id AS top_subcat
        FROM   user_interest_scores uis
        WHERE  uis.user_id = p_user_id
        ORDER  BY uis.calibrated_weight DESC
        LIMIT  1
      ) uis_top
      JOIN interest_pair_scores ips
        ON  ips.user_id = p_user_id
        AND (   ips.subcategory_a_id = uis_top.top_subcat
             OR ips.subcategory_b_id = uis_top.top_subcat)
        AND ips.pair_weight > 1.0
      ORDER BY ips.pair_weight DESC
      LIMIT 1;
    END IF;
  END IF;

  -- #159: the bounded cross-pillar allowance. It runs only when no explicit subcategory, pillar
  -- or collection was asked for, so a deliberate request is never overridden, and only inside
  -- the same discovery mode the serendipity branches use.
  v_cross_pillar_subcat := NULL;
  IF v_discovery_mode = 'discovery'
     AND p_subcategory_id IS NULL
     AND p_category_id    IS NULL
     AND p_collection_id  IS NULL
     AND v_has_categories
     AND v_allowed_subcat_ids IS NOT NULL
     AND v_signal_total >= 10
  THEN
    -- The user-day is UTC and read from seen_urls, which keeps 30 days (20260423000000_initial.sql:146).
    -- The 5% rate is a function of the day rather than a counter anyone has to maintain:
    -- floor(0.05 * (today_total + 1)) > today_cross is the owner ruling of 2026-12-23, so the
    -- first four serves of a day allow none, the twentieth allows one, the fortieth two, and so on.
    SELECT count(*),
           count(*) FILTER (
             WHERE u.category_id NOT IN (SELECT uc.category_id FROM user_categories uc
                                          WHERE uc.user_id = p_user_id)
           )
    INTO   v_today_total, v_today_cross
    FROM   seen_urls su
    JOIN   urls u ON u.id = su.url_id
    WHERE  su.user_id = p_user_id
      AND  su.seen_at >= date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';

    IF floor(v_cross_pillar_pct * (v_today_total + 1)) > v_today_cross THEN
      -- One hop from the user's own explicit tags, landing on a subcategory whose pillar the user
      -- did not choose. A tag with no weight is not a signal, and a never-visited subcategory is
      -- preferred so the allowance cannot re-serve the same frontier link every day.
      WITH weighted_tags AS (
        SELECT w.tag_id, w.weight
        FROM   public.user_tag_weights w
        WHERE  w.user_id = p_user_id
          AND  w.weight > 0
      ),
      adjacent_tags AS (
        SELECT CASE WHEN r.from_tag_id = wt.tag_id THEN r.to_tag_id ELSE r.from_tag_id END AS tag_id,
               sum(wt.weight * r.weight) AS adj_weight
        FROM   weighted_tags wt
        JOIN   public.tag_relations r
          ON   r.from_tag_id = wt.tag_id OR r.to_tag_id = wt.tag_id
        WHERE  r.relation = 'related_to'
        GROUP  BY 1
      )
      SELECT sc.id INTO v_cross_pillar_subcat
      FROM   adjacent_tags at
      JOIN   public.subcategory_tag_affinity a ON a.tag_id = at.tag_id
      JOIN   public.subcategories sc ON sc.slug = a.subcategory_slug
      WHERE  sc.category_id NOT IN (
               SELECT uc.category_id FROM user_categories uc
               WHERE  uc.user_id = p_user_id
             )
      GROUP  BY sc.id
      ORDER  BY (NOT EXISTS (
                  SELECT 1 FROM seen_urls su2
                  JOIN urls u2 ON u2.id = su2.url_id
                  WHERE su2.user_id = p_user_id AND u2.subcategory_id = sc.id
                )) DESC,
                random() * sum(at.adj_weight * a.weight) DESC
      LIMIT  1;
    END IF;
  END IF;

  v_effective_subcat_id := COALESCE(p_subcategory_id, v_adjacent_subcat_id, v_serendipity_subcat, v_cross_pillar_subcat);

  -- ═══════════════════════════════════════════════════════════════════════════
  --  COLLECTION MODE
  -- ═══════════════════════════════════════════════════════════════════════════
  IF p_collection_id IS NOT NULL THEN

    SELECT c.id INTO v_url_id
    FROM (
      SELECT u.id,
             (u.roam_score_static
               + CASE WHEN (COALESCE(u.upvotes,0) + COALESCE(u.downvotes,0)) = 0 THEN 0.15 ELSE 0 END
               + CASE WHEN COALESCE(u.serve_count, 0) = 0 THEN 0.25
                      ELSE 1.0 / (1 + COALESCE(u.serve_count, 0) * 0.1) END)
               * LEAST(GREATEST(COALESCE(
                   v_score_weights[array_position(v_score_subcats, u.subcategory_id)],
                   1.0), 0.4), 2.0)
               * CASE
                   WHEN u.published_at IS NULL THEN 0.7
                   ELSE GREATEST(
                     EXP(-0.0003 * GREATEST(
                       EXTRACT(EPOCH FROM (NOW() - u.published_at)) / 86400.0, 0
                     )), 0.2)
                 END
               * CASE
                   WHEN v_recent_subcats IS NOT NULL AND u.subcategory_id = ANY(v_recent_subcats) THEN 0.3
                   ELSE 1.0
                 END
               * tm.v_tag_mult AS eff_score
      FROM   urls u TABLESAMPLE SYSTEM(2)
      CROSS JOIN LATERAL (
        SELECT least(v_hi, greatest(v_lo, 1 + 0.15 * coalesce(
          sum((v_w ->> ut.tag_id::text)::numeric) / greatest(1, count(*)), 0))) AS v_tag_mult
        FROM public.url_tags ut
        WHERE ut.url_id = u.id
          AND v_w ? ut.tag_id::text
      ) tm
      INNER  JOIN collection_items ci ON ci.url_id = u.id
      WHERE  ci.collection_id = p_collection_id
        AND  u.approved       = TRUE
        AND  u.wilson_score   > -0.1
AND  u.language       = ANY(v_langs)
        AND  NOT EXISTS (SELECT 1 FROM public.url_quality q WHERE q.url_id = u.id AND (q.is_parked OR q.is_spam OR q.is_broken OR q.is_thin OR q.is_clickbait OR q.quality_score <= 2))
        AND  (v_excluded IS NULL OR u.domain != ALL(v_excluded))
        AND  (v_suppressed_domains IS NULL OR u.domain NOT IN (SELECT sd.domain FROM user_suppressed_domains sd
                                            WHERE sd.user_id = p_user_id
                                              AND sd.suppressed_until > NOW()
                                              AND sd.domain IS NOT NULL))
        AND  (NOT v_skip_paywall OR v_paywalled_domains IS NULL OR u.domain NOT IN (SELECT pd.domain FROM paywalled_domains pd
                                            WHERE pd.domain IS NOT NULL))
        AND  (v_seen_ids IS NULL OR u.id NOT IN (SELECT su.url_id FROM seen_urls su
                                       WHERE su.user_id = p_user_id AND su.url_id IS NOT NULL
                                       ORDER BY su.seen_at DESC LIMIT 3000))
        AND  (v_skip_penalty_ids IS NULL OR u.id NOT IN (SELECT sp.url_id FROM seen_urls sp
                                       WHERE sp.user_id = p_user_id AND sp.skipped = TRUE
                                         AND sp.seen_at > NOW() - INTERVAL '90 days'
                                         AND sp.url_id IS NOT NULL))
    ) c
    ORDER BY c.eff_score * (0.7 + 0.3 * random()) DESC
    LIMIT 1;

    IF v_url_id IS NULL THEN
      -- Issue #118: the fallback below is a scan. If nothing in scope can be
      -- served, say so with one probe instead of proving it row by row.
      SELECT EXISTS (
        SELECT 1
        FROM   urls u
        INNER  JOIN collection_items ci ON ci.url_id = u.id
        WHERE  ci.collection_id = p_collection_id
          AND  u.approved       = TRUE
          AND  u.wilson_score   > -0.1
AND  u.language       = ANY(v_langs)
          AND  NOT EXISTS (SELECT 1 FROM public.url_quality q WHERE q.url_id = u.id AND (q.is_parked OR q.is_spam OR q.is_broken OR q.is_thin OR q.is_clickbait OR q.quality_score <= 2))
          AND  (v_excluded IS NULL OR u.domain != ALL(v_excluded))
          AND  (v_suppressed_domains IS NULL OR u.domain NOT IN (SELECT sd.domain FROM user_suppressed_domains sd
                                            WHERE sd.user_id = p_user_id
                                              AND sd.suppressed_until > NOW()
                                              AND sd.domain IS NOT NULL))
          AND  (NOT v_skip_paywall OR v_paywalled_domains IS NULL OR u.domain NOT IN (SELECT pd.domain FROM paywalled_domains pd
                                            WHERE pd.domain IS NOT NULL))
          AND  (v_seen_ids IS NULL OR u.id NOT IN (SELECT su.url_id FROM seen_urls su
                                       WHERE su.user_id = p_user_id AND su.url_id IS NOT NULL
                                       ORDER BY su.seen_at DESC LIMIT 3000))
          AND  (v_skip_penalty_ids IS NULL OR u.id NOT IN (SELECT sp.url_id FROM seen_urls sp
                                       WHERE sp.user_id = p_user_id AND sp.skipped = TRUE
                                         AND sp.seen_at > NOW() - INTERVAL '90 days'
                                         AND sp.url_id IS NOT NULL))
      )
      INTO v_strict_pool;
    END IF;

    IF v_url_id IS NULL AND v_strict_pool THEN
      SELECT c.id INTO v_url_id
      FROM (
        SELECT u.id,
               (u.roam_score_static
                 + CASE WHEN (COALESCE(u.upvotes,0) + COALESCE(u.downvotes,0)) = 0 THEN 0.15 ELSE 0 END
                 + CASE WHEN COALESCE(u.serve_count, 0) = 0 THEN 0.25
                        ELSE 1.0 / (1 + COALESCE(u.serve_count, 0) * 0.1) END)
                 * LEAST(GREATEST(COALESCE(
                     v_score_weights[array_position(v_score_subcats, u.subcategory_id)],
                     1.0), 0.4), 2.0)
                 * CASE
                     WHEN u.published_at IS NULL THEN 0.7
                     ELSE GREATEST(
                       EXP(-0.0003 * GREATEST(
                         EXTRACT(EPOCH FROM (NOW() - u.published_at)) / 86400.0, 0
                       )), 0.2)
                   END
                 * CASE
                     WHEN v_recent_subcats IS NOT NULL AND u.subcategory_id = ANY(v_recent_subcats) THEN 0.3
                     ELSE 1.0
                   END
                 * tm.v_tag_mult AS eff_score
        FROM   urls u
        CROSS JOIN LATERAL (
          SELECT least(v_hi, greatest(v_lo, 1 + 0.15 * coalesce(
            sum((v_w ->> ut.tag_id::text)::numeric) / greatest(1, count(*)), 0))) AS v_tag_mult
          FROM public.url_tags ut
          WHERE ut.url_id = u.id
            AND v_w ? ut.tag_id::text
        ) tm
        INNER  JOIN collection_items ci ON ci.url_id = u.id
        WHERE  ci.collection_id = p_collection_id
          AND  u.approved       = TRUE
          AND  u.wilson_score   > -0.1
AND  u.language       = ANY(v_langs)
          AND  NOT EXISTS (SELECT 1 FROM public.url_quality q WHERE q.url_id = u.id AND (q.is_parked OR q.is_spam OR q.is_broken OR q.is_thin OR q.is_clickbait OR q.quality_score <= 2))
          AND  (v_excluded IS NULL OR u.domain != ALL(v_excluded))
          AND  (v_suppressed_domains IS NULL OR u.domain NOT IN (SELECT sd.domain FROM user_suppressed_domains sd
                                            WHERE sd.user_id = p_user_id
                                              AND sd.suppressed_until > NOW()
                                              AND sd.domain IS NOT NULL))
          AND  (NOT v_skip_paywall OR v_paywalled_domains IS NULL OR u.domain NOT IN (SELECT pd.domain FROM paywalled_domains pd
                                            WHERE pd.domain IS NOT NULL))
          AND  (v_seen_ids IS NULL OR u.id NOT IN (SELECT su.url_id FROM seen_urls su
                                       WHERE su.user_id = p_user_id AND su.url_id IS NOT NULL
                                       ORDER BY su.seen_at DESC LIMIT 3000))
          AND  (v_skip_penalty_ids IS NULL OR u.id NOT IN (SELECT sp.url_id FROM seen_urls sp
                                       WHERE sp.user_id = p_user_id AND sp.skipped = TRUE
                                         AND sp.seen_at > NOW() - INTERVAL '90 days'
                                         AND sp.url_id IS NOT NULL))
        -- Issue #118: no ORDER BY on purpose. Sorting by roam_score_static turned
        -- this into an index walk over every row in the table (990,968 rows,
        -- 12,876 ms measured) whenever fewer than 500 candidates existed - the
        -- only state this branch runs in. Unordered LIMIT 500 stops as soon as
        -- it has 500 rows; the outer query still weights by eff_score + random().
        LIMIT  500
      ) c
      ORDER BY c.eff_score * (0.7 + 0.3 * random()) DESC
      LIMIT 1;
    END IF;

  ELSE

    SELECT c.id INTO v_url_id
    FROM (
      SELECT u.id,
             (u.roam_score_static
               + CASE WHEN (COALESCE(u.upvotes,0) + COALESCE(u.downvotes,0)) = 0 THEN 0.15 ELSE 0 END
               + CASE WHEN COALESCE(u.serve_count, 0) = 0 THEN 0.25
                      ELSE 1.0 / (1 + COALESCE(u.serve_count, 0) * 0.1) END)
               * LEAST(GREATEST(COALESCE(
                   v_score_weights[array_position(v_score_subcats, u.subcategory_id)],
                   1.0), 0.4), 2.0)
               * CASE
                   WHEN u.published_at IS NULL THEN 0.7
                   ELSE GREATEST(
                     EXP(-0.0003 * GREATEST(
                       EXTRACT(EPOCH FROM (NOW() - u.published_at)) / 86400.0, 0
                     )), 0.2)
                 END
               * CASE
                   WHEN v_recent_subcats IS NOT NULL AND u.subcategory_id = ANY(v_recent_subcats) THEN 0.3
                   ELSE 1.0
                 END
               * tm.v_tag_mult AS eff_score
      FROM   urls u TABLESAMPLE SYSTEM(2)
      CROSS JOIN LATERAL (
        SELECT least(v_hi, greatest(v_lo, 1 + 0.15 * coalesce(
          sum((v_w ->> ut.tag_id::text)::numeric) / greatest(1, count(*)), 0))) AS v_tag_mult
        FROM public.url_tags ut
        WHERE ut.url_id = u.id
          AND v_w ? ut.tag_id::text
      ) tm
      WHERE  u.approved     = TRUE
        AND  u.wilson_score > -0.1
AND  u.language     = ANY(v_langs)
        AND  NOT EXISTS (SELECT 1 FROM public.url_quality q WHERE q.url_id = u.id AND (q.is_parked OR q.is_spam OR q.is_broken OR q.is_thin OR q.is_clickbait OR q.quality_score <= 2))
        AND  (v_excluded IS NULL OR u.domain != ALL(v_excluded))
        AND  (p_category_id IS NULL OR u.category_id = p_category_id)
        AND  (v_suppressed_domains IS NULL OR u.domain NOT IN (SELECT sd.domain FROM user_suppressed_domains sd
                                            WHERE sd.user_id = p_user_id
                                              AND sd.suppressed_until > NOW()
                                              AND sd.domain IS NOT NULL))
        AND  (NOT v_skip_paywall OR v_paywalled_domains IS NULL OR u.domain NOT IN (SELECT pd.domain FROM paywalled_domains pd
                                            WHERE pd.domain IS NOT NULL))
        AND  (
               v_discovery_mode <> 'discovery'
               OR v_cooled_domains IS NULL
               OR u.domain NOT IN (SELECT cd.domain FROM user_domain_cooldowns cd
                                            WHERE cd.user_id = p_user_id
                                              AND cd.cooldown_until > NOW()
                                              AND cd.domain IS NOT NULL)
             )
        AND  (v_effective_subcat_id IS NULL OR u.subcategory_id = v_effective_subcat_id)
        AND  (
               v_deep_dive_subcats IS NULL
               OR u.subcategory_id = ANY(v_deep_dive_subcats)
             )
        AND  (
               p_category_id IS NOT NULL
               OR v_effective_subcat_id IS NOT NULL
               OR v_deep_dive_subcats IS NOT NULL
               OR NOT v_has_categories
               OR (v_allowed_subcat_ids IS NOT NULL AND u.subcategory_id = ANY(v_allowed_subcat_ids))
               OR (u.subcategory_id IS NULL AND v_has_categories)
             )
        AND  (v_seen_ids IS NULL OR u.id NOT IN (SELECT su.url_id FROM seen_urls su
                                       WHERE su.user_id = p_user_id AND su.url_id IS NOT NULL
                                       ORDER BY su.seen_at DESC LIMIT 3000))
        AND  (v_skip_penalty_ids IS NULL OR u.id NOT IN (SELECT sp.url_id FROM seen_urls sp
                                       WHERE sp.user_id = p_user_id AND sp.skipped = TRUE
                                         AND sp.seen_at > NOW() - INTERVAL '90 days'
                                         AND sp.url_id IS NOT NULL))
    ) c
    ORDER BY c.eff_score * (0.7 + 0.3 * random()) DESC
    LIMIT 1;

    IF v_url_id IS NULL THEN
      -- Issue #118: the fallback below is a scan. If nothing in scope can be
      -- served, say so with one probe instead of proving it row by row.
      SELECT EXISTS (
        SELECT 1
        FROM   urls u
        WHERE  u.approved     = TRUE
          AND  u.wilson_score > -0.1
AND  u.language     = ANY(v_langs)
          AND  NOT EXISTS (SELECT 1 FROM public.url_quality q WHERE q.url_id = u.id AND (q.is_parked OR q.is_spam OR q.is_broken OR q.is_thin OR q.is_clickbait OR q.quality_score <= 2))
          AND  (v_excluded IS NULL OR u.domain != ALL(v_excluded))
          AND  (p_category_id IS NULL OR u.category_id = p_category_id)
          AND  (v_suppressed_domains IS NULL OR u.domain NOT IN (SELECT sd.domain FROM user_suppressed_domains sd
                                            WHERE sd.user_id = p_user_id
                                              AND sd.suppressed_until > NOW()
                                              AND sd.domain IS NOT NULL))
          AND  (NOT v_skip_paywall OR v_paywalled_domains IS NULL OR u.domain NOT IN (SELECT pd.domain FROM paywalled_domains pd
                                            WHERE pd.domain IS NOT NULL))
          AND  (
                 v_discovery_mode <> 'discovery'
                 OR v_cooled_domains IS NULL
                 OR u.domain NOT IN (SELECT cd.domain FROM user_domain_cooldowns cd
                                            WHERE cd.user_id = p_user_id
                                              AND cd.cooldown_until > NOW()
                                              AND cd.domain IS NOT NULL)
               )
          AND  (v_effective_subcat_id IS NULL OR u.subcategory_id = v_effective_subcat_id)
          AND  (
                 v_deep_dive_subcats IS NULL
                 OR u.subcategory_id = ANY(v_deep_dive_subcats)
               )
          AND  (
                 p_category_id IS NOT NULL
                 OR v_effective_subcat_id IS NOT NULL
                 OR v_deep_dive_subcats IS NOT NULL
                 OR NOT v_has_categories
                 OR (v_allowed_subcat_ids IS NOT NULL AND u.subcategory_id = ANY(v_allowed_subcat_ids))
                 OR (u.subcategory_id IS NULL AND v_has_categories)
               )
          AND  (v_seen_ids IS NULL OR u.id NOT IN (SELECT su.url_id FROM seen_urls su
                                       WHERE su.user_id = p_user_id AND su.url_id IS NOT NULL
                                       ORDER BY su.seen_at DESC LIMIT 3000))
          AND  (v_skip_penalty_ids IS NULL OR u.id NOT IN (SELECT sp.url_id FROM seen_urls sp
                                       WHERE sp.user_id = p_user_id AND sp.skipped = TRUE
                                         AND sp.seen_at > NOW() - INTERVAL '90 days'
                                         AND sp.url_id IS NOT NULL))
      )
      INTO v_strict_pool;
    END IF;

    IF v_url_id IS NULL AND v_strict_pool THEN
      SELECT c.id INTO v_url_id
      FROM (
        SELECT u.id,
               (u.roam_score_static
                 + CASE WHEN (COALESCE(u.upvotes,0) + COALESCE(u.downvotes,0)) = 0 THEN 0.15 ELSE 0 END
                 + CASE WHEN COALESCE(u.serve_count, 0) = 0 THEN 0.25
                        ELSE 1.0 / (1 + COALESCE(u.serve_count, 0) * 0.1) END)
                 * LEAST(GREATEST(COALESCE(
                     v_score_weights[array_position(v_score_subcats, u.subcategory_id)],
                     1.0), 0.4), 2.0)
                 * CASE
                     WHEN u.published_at IS NULL THEN 0.7
                     ELSE GREATEST(
                       EXP(-0.0003 * GREATEST(
                         EXTRACT(EPOCH FROM (NOW() - u.published_at)) / 86400.0, 0
                       )), 0.2)
                   END
                 * CASE
                     WHEN v_recent_subcats IS NOT NULL AND u.subcategory_id = ANY(v_recent_subcats) THEN 0.3
                     ELSE 1.0
                   END
                 * tm.v_tag_mult AS eff_score
        FROM   urls u
        CROSS JOIN LATERAL (
          SELECT least(v_hi, greatest(v_lo, 1 + 0.15 * coalesce(
            sum((v_w ->> ut.tag_id::text)::numeric) / greatest(1, count(*)), 0))) AS v_tag_mult
          FROM public.url_tags ut
          WHERE ut.url_id = u.id
            AND v_w ? ut.tag_id::text
        ) tm
        WHERE  u.approved     = TRUE
          AND  u.wilson_score > -0.1
AND  u.language     = ANY(v_langs)
          AND  NOT EXISTS (SELECT 1 FROM public.url_quality q WHERE q.url_id = u.id AND (q.is_parked OR q.is_spam OR q.is_broken OR q.is_thin OR q.is_clickbait OR q.quality_score <= 2))
          AND  (v_excluded IS NULL OR u.domain != ALL(v_excluded))
          AND  (p_category_id IS NULL OR u.category_id = p_category_id)
          AND  (v_suppressed_domains IS NULL OR u.domain NOT IN (SELECT sd.domain FROM user_suppressed_domains sd
                                            WHERE sd.user_id = p_user_id
                                              AND sd.suppressed_until > NOW()
                                              AND sd.domain IS NOT NULL))
          AND  (NOT v_skip_paywall OR v_paywalled_domains IS NULL OR u.domain NOT IN (SELECT pd.domain FROM paywalled_domains pd
                                            WHERE pd.domain IS NOT NULL))
          AND  (
                 v_discovery_mode <> 'discovery'
                 OR v_cooled_domains IS NULL
                 OR u.domain NOT IN (SELECT cd.domain FROM user_domain_cooldowns cd
                                            WHERE cd.user_id = p_user_id
                                              AND cd.cooldown_until > NOW()
                                              AND cd.domain IS NOT NULL)
               )
          AND  (v_effective_subcat_id IS NULL OR u.subcategory_id = v_effective_subcat_id)
          AND  (
                 v_deep_dive_subcats IS NULL
                 OR u.subcategory_id = ANY(v_deep_dive_subcats)
               )
          AND  (
                 p_category_id IS NOT NULL
                 OR v_effective_subcat_id IS NOT NULL
                 OR v_deep_dive_subcats IS NOT NULL
                 OR NOT v_has_categories
                 OR (v_allowed_subcat_ids IS NOT NULL AND u.subcategory_id = ANY(v_allowed_subcat_ids))
                 OR (u.subcategory_id IS NULL AND v_has_categories)
               )
          AND  (v_seen_ids IS NULL OR u.id NOT IN (SELECT su.url_id FROM seen_urls su
                                       WHERE su.user_id = p_user_id AND su.url_id IS NOT NULL
                                       ORDER BY su.seen_at DESC LIMIT 3000))
          AND  (v_skip_penalty_ids IS NULL OR u.id NOT IN (SELECT sp.url_id FROM seen_urls sp
                                       WHERE sp.user_id = p_user_id AND sp.skipped = TRUE
                                         AND sp.seen_at > NOW() - INTERVAL '90 days'
                                         AND sp.url_id IS NOT NULL))
        -- Issue #118: no ORDER BY on purpose. Sorting by roam_score_static turned
        -- this into an index walk over every row in the table (990,968 rows,
        -- 12,876 ms measured) whenever fewer than 500 candidates existed - the
        -- only state this branch runs in. Unordered LIMIT 500 stops as soon as
        -- it has 500 rows; the outer query still weights by eff_score + random().
        LIMIT  500
      ) c
      ORDER BY c.eff_score * (0.7 + 0.3 * random()) DESC
      LIMIT 1;
    END IF;

  END IF;

  IF v_url_id IS NULL THEN
    SELECT EXISTS (
      SELECT 1
      FROM   urls u
      WHERE  u.approved     = TRUE
        AND  u.wilson_score > -0.1
AND  u.language     = ANY(v_langs)
        AND  NOT EXISTS (SELECT 1 FROM public.url_quality q WHERE q.url_id = u.id AND (q.is_parked OR q.is_spam OR q.is_broken OR q.is_thin OR q.is_clickbait OR q.quality_score <= 2))
        AND  (p_category_id IS NULL OR u.category_id = p_category_id)
        AND  (
               p_category_id IS NOT NULL
               OR v_effective_subcat_id IS NOT NULL
               OR v_deep_dive_subcats IS NOT NULL
               OR NOT v_has_categories
               OR (v_allowed_subcat_ids IS NOT NULL AND u.subcategory_id = ANY(v_allowed_subcat_ids))
               OR (u.subcategory_id IS NULL AND v_has_categories)
             )
        AND  (v_seen_ids IS NULL OR u.id NOT IN (SELECT su.url_id FROM seen_urls su
                                       WHERE su.user_id = p_user_id AND su.url_id IS NOT NULL
                                       ORDER BY su.seen_at DESC LIMIT 3000))
    )
    INTO v_pool_check;

    -- v_strict_pool is the strict set (cooldowns and every other filter
    -- included); when it is empty this retry cannot succeed, so skip it.
    IF v_pool_check AND v_strict_pool THEN
      IF p_collection_id IS NOT NULL THEN
        SELECT c.id INTO v_url_id
        FROM (
          SELECT u.id,
                 (u.roam_score_static
                   + CASE WHEN (COALESCE(u.upvotes,0) + COALESCE(u.downvotes,0)) = 0 THEN 0.15 ELSE 0 END
                   + CASE WHEN COALESCE(u.serve_count, 0) = 0 THEN 0.25
                          ELSE 1.0 / (1 + COALESCE(u.serve_count, 0) * 0.1) END)
                   * LEAST(GREATEST(COALESCE(
                       v_score_weights[array_position(v_score_subcats, u.subcategory_id)],
                       1.0), 0.4), 2.0)
                   * CASE
                       WHEN u.published_at IS NULL THEN 0.7
                       ELSE GREATEST(
                         EXP(-0.0003 * GREATEST(
                           EXTRACT(EPOCH FROM (NOW() - u.published_at)) / 86400.0, 0
                         )), 0.2)
                     END
                   * CASE
                       WHEN v_recent_subcats IS NOT NULL AND u.subcategory_id = ANY(v_recent_subcats) THEN 0.3
                       ELSE 1.0
                     END
                   * tm.v_tag_mult AS eff_score
          FROM   urls u TABLESAMPLE SYSTEM(5)
          CROSS JOIN LATERAL (
            SELECT least(v_hi, greatest(v_lo, 1 + 0.15 * coalesce(
              sum((v_w ->> ut.tag_id::text)::numeric) / greatest(1, count(*)), 0))) AS v_tag_mult
            FROM public.url_tags ut
            WHERE ut.url_id = u.id
              AND v_w ? ut.tag_id::text
          ) tm
          INNER  JOIN collection_items ci ON ci.url_id = u.id
          WHERE  ci.collection_id = p_collection_id
            AND  u.approved       = TRUE
            AND  u.wilson_score   > -0.1
AND  u.language       = ANY(v_langs)
            AND  NOT EXISTS (SELECT 1 FROM public.url_quality q WHERE q.url_id = u.id AND (q.is_parked OR q.is_spam OR q.is_broken OR q.is_thin OR q.is_clickbait OR q.quality_score <= 2))
            AND  (NOT v_skip_paywall OR v_paywalled_domains IS NULL OR u.domain NOT IN (SELECT pd.domain FROM paywalled_domains pd
                                            WHERE pd.domain IS NOT NULL))
            AND  (v_seen_ids IS NULL OR u.id NOT IN (SELECT su.url_id FROM seen_urls su
                                       WHERE su.user_id = p_user_id AND su.url_id IS NOT NULL
                                       ORDER BY su.seen_at DESC LIMIT 3000))
        ) c
        ORDER BY c.eff_score * (0.7 + 0.3 * random()) DESC
        LIMIT 1;
      ELSE
        SELECT c.id INTO v_url_id
        FROM (
          SELECT u.id,
                 (u.roam_score_static
                   + CASE WHEN (COALESCE(u.upvotes,0) + COALESCE(u.downvotes,0)) = 0 THEN 0.15 ELSE 0 END
                   + CASE WHEN COALESCE(u.serve_count, 0) = 0 THEN 0.25
                          ELSE 1.0 / (1 + COALESCE(u.serve_count, 0) * 0.1) END)
                   * LEAST(GREATEST(COALESCE(
                       v_score_weights[array_position(v_score_subcats, u.subcategory_id)],
                       1.0), 0.4), 2.0)
                   * CASE
                       WHEN u.published_at IS NULL THEN 0.7
                       ELSE GREATEST(
                         EXP(-0.0003 * GREATEST(
                           EXTRACT(EPOCH FROM (NOW() - u.published_at)) / 86400.0, 0
                         )), 0.2)
                     END
                   * CASE
                       WHEN v_recent_subcats IS NOT NULL AND u.subcategory_id = ANY(v_recent_subcats) THEN 0.3
                       ELSE 1.0
                     END
                   * tm.v_tag_mult AS eff_score
          FROM   urls u TABLESAMPLE SYSTEM(5)
          CROSS JOIN LATERAL (
            SELECT least(v_hi, greatest(v_lo, 1 + 0.15 * coalesce(
              sum((v_w ->> ut.tag_id::text)::numeric) / greatest(1, count(*)), 0))) AS v_tag_mult
            FROM public.url_tags ut
            WHERE ut.url_id = u.id
              AND v_w ? ut.tag_id::text
          ) tm
          WHERE  u.approved     = TRUE
            AND  u.wilson_score > -0.1
AND  u.language     = ANY(v_langs)
            AND  NOT EXISTS (SELECT 1 FROM public.url_quality q WHERE q.url_id = u.id AND (q.is_parked OR q.is_spam OR q.is_broken OR q.is_thin OR q.is_clickbait OR q.quality_score <= 2))
            AND  (p_category_id IS NULL OR u.category_id = p_category_id)
            AND  (NOT v_skip_paywall OR v_paywalled_domains IS NULL OR u.domain NOT IN (SELECT pd.domain FROM paywalled_domains pd
                                            WHERE pd.domain IS NOT NULL))
            AND  (
                   p_category_id IS NOT NULL
                   OR NOT v_has_categories
                   OR (v_allowed_subcat_ids IS NOT NULL AND u.subcategory_id = ANY(v_allowed_subcat_ids))
                   OR (u.subcategory_id IS NULL AND v_has_categories)
                 )
            AND  (v_seen_ids IS NULL OR u.id NOT IN (SELECT su.url_id FROM seen_urls su
                                       WHERE su.user_id = p_user_id AND su.url_id IS NOT NULL
                                       ORDER BY su.seen_at DESC LIMIT 3000))
        ) c
        ORDER BY c.eff_score * (0.7 + 0.3 * random()) DESC
        LIMIT 1;
      END IF;
    END IF;
  END IF;

  IF v_url_id IS NOT NULL THEN
    SELECT domain INTO v_url_domain FROM urls WHERE id = v_url_id;
    IF v_url_domain IS NOT NULL THEN
      IF (v_suppressed_domains IS NOT NULL AND EXISTS (
            SELECT 1 FROM unnest(v_suppressed_domains) AS sd(d)
            WHERE v_url_domain = sd.d OR v_url_domain LIKE ('%.' || sd.d)
          ))
         OR (v_excluded IS NOT NULL AND EXISTS (
            SELECT 1 FROM unnest(v_excluded) AS ex(d)
            WHERE v_url_domain = ex.d OR v_url_domain LIKE ('%.' || ex.d)
          ))
      THEN
        v_url_id := NULL;
        v_url_domain := NULL;
      END IF;
    END IF;
  END IF;

  IF v_url_id IS NOT NULL THEN
    -- Issue #122. A real serve records state; a prefetch call returns the row and
    -- records nothing. The flag arrives as a transaction-local GUC because adding
    -- an argument would create a second overload (see the header). Clients that
    -- serve a *buffered* URL call mark_url_seen() themselves, so the row is
    -- written exactly once, when the URL reaches the screen.
    IF COALESCE(current_setting('roam.prefetch', TRUE), 'off') <> 'on' THEN
      PERFORM public.mark_url_seen(v_url_id, p_collection_id IS NULL);
    END IF;
  END IF;

  -- Issue #120 (roam v39). A serve that finds nothing records *why*, so the edge
  -- function can explain the 404 instead of leaving the user at a dead end. The
  -- reason reuses probes this function already ran: v_pool_check is the loose pool
  -- (seen-filter only, no cooldowns), v_strict_pool also applies cooldowns,
  -- suppression, paywall and exclusions, and v_cooled_domains IS NULL means the
  -- user has no live cooldown at all.
  --
  -- Prefetch is excluded for exactly the reason mark_url_seen() is above: a
  -- prefetch is not a serve, so it must not claim the user is exhausted (#122).
  --
  -- Keep the two CASEs in lockstep. record_exhaustion() rejects a non-NULL
  -- available_later when the reason is not cooldown (CHECK constraint in
  -- 20261109130000_user_exhaustion_state.sql), and a raise here would turn every
  -- empty serve into an error rather than an explanation.
  IF v_url_id IS NULL
     AND COALESCE(current_setting('roam.prefetch', TRUE), 'off') <> 'on' THEN
    PERFORM public.record_exhaustion(
      p_user_id,
      CASE
        WHEN p_collection_id  IS NOT NULL THEN 'collection:'  || p_collection_id::text
        WHEN p_subcategory_id IS NOT NULL THEN 'subcategory:' || p_subcategory_id::text
        WHEN p_category_id    IS NOT NULL THEN 'category:'    || p_category_id::text
        ELSE 'global'
      END,
      CASE
        WHEN NOT COALESCE(v_pool_check, TRUE) THEN 'pool_empty'
        WHEN NOT COALESCE(v_strict_pool, FALSE) AND v_cooled_domains IS NOT NULL
          THEN 'cooldown'
        ELSE 'filters'
      END,
      CASE
        WHEN NOT COALESCE(v_pool_check, TRUE) THEN NULL
        WHEN NOT COALESCE(v_strict_pool, FALSE) AND v_cooled_domains IS NOT NULL THEN
          (SELECT MIN(c.cooldown_until)
             FROM public.user_domain_cooldowns c
            WHERE c.user_id = p_user_id AND c.cooldown_until > now())
        ELSE NULL
      END
    );
  END IF;

  RETURN QUERY
  SELECT u.id, u.url, u.title, u.description, u.og_image_url,
         u.category_id, u.subcategory_id, u.wilson_score
  FROM   urls u
  WHERE  u.id = v_url_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.roam(UUID, UUID, TEXT, UUID, UUID, TEXT[]) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.roam(UUID, UUID, TEXT, UUID, UUID, TEXT[]) TO authenticated;

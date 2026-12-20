# Tag System

**Status:** current. The tag rollout is live in production: tags are written by the
tagger, trimmed against the legacy taxonomy, served through `roam()` v41 with the
junk filter from v40, and ranked through the tag profile below.

## Status

| Item | Status |
|---|---|
| Tag graph schema (`tags`, `url_tags`, `tag_relations`, `url_attributes`, `url_quality`, `user_tag_weights`, `subcategory_tag_mapping`, `tagging_jobs`) | Deployed (`20261008000000_tag_graph_schema.sql`; `url_attributes` widened in `20261125014504`) |
| Vocabulary + seeds | 204 active tags in production; tags, mappings, curated edges and 714 corpus-derived `related_to` edges deployed |
| URL tags from the tagger | 1,237,460 `source = 'llm'` rows in production; `subcategory-migration` rows remain only where no `llm` tag exists (221,424 after the T7 trim) |
| Tag rollback snapshot | `url_tags_legacy_snapshot`, 732,438 rows, admin-only RLS; kept for the one-week rollback guard and dropped by a later cleanup |
| Tag profile | `user_tag_weights` written by explicit-action triggers; `user_tag_prior()`, `user_tag_weight_map()`, `user_tag_profile()` deployed (`20261125150142`, `20261125150143`) |
| Discovery integration | `roam()` v41 multiplies `eff_score` by the clamped tag multiplier at every scoring branch; `roam()` v42 draws the 5% and 25% discovery branches from tag adjacency at 10+ explicit signals; `roam()` v40 excludes parked, spam, broken, thin, clickbait and `quality_score <= 2` URLs; `roam_prefetch()` inherits all three by calling `roam()` |

## Tables and functions

| Object | Purpose |
|---|---|
| `tags` | The 204-tag vocabulary (`slug`, `display_name`, `pillar`, `description`, `is_active`) |
| `url_tags` | URL-to-tag assignments; primary key `(url_id, tag_id)`, `source` is `llm`, `subcategory-migration` or `manual` |
| `tag_relations` | Curated edges plus 714 corpus-derived `related_to` edges; derived weight is `sqrt(Jaccard)` clamped to `[0.02, 0.9]` |
| `url_attributes` | Content-format metadata per URL: `audience_level`, `content_type`, `depth`, `tone` (`TEXT[]`); CHECKs match the tagger vocabulary |
| `url_quality` | Junk and quality assessment per URL: `is_parked`, `is_spam`, `is_broken`, `is_thin`, `is_clickbait`, `quality_score` 0-10 |
| `user_tag_weights` | Per-user, per-tag weights and `signal_count`; owner-read RLS, written only by the trigger path |
| `subcategory_tag_affinity` | Corpus-derived onboarding prior: 667 rows over 61 subcategories, `weight = tag_count / url_count` |
| `subcategory_tag_mapping` | Legacy hand-written subcategory-to-tag bridge; kept for provenance, not used by the prior |
| `url_tags_legacy_snapshot` | Reversible copy of the `subcategory-migration` rows removed by the trim; RLS enabled, admin-only policy |
| `tagging_jobs` | Batch tagging queue (service-role only) |
| `user_tag_signal(uuid, uuid, numeric)` | Spreads one explicit action's delta evenly over the URL's tags and upserts `user_tag_weights`; `service_role` only |
| `user_tag_prior(uuid)` | Onboarding prior from the user's selected subcategories/pillars through `subcategory_tag_affinity`; capped at 1.0 per tag |
| `user_tag_weight_map(uuid)` | One weight per tag: stored weight with 0.95/week read-time decay, one-hop `tag_relations` neighbours at half weight times edge weight, prior at half weight |
| `user_tag_profile(uuid, int)` | Ranked profile `(tag_id, slug, display_name, pillar, weight, source)`; caller-guarded, raises `42501` on a cross-user read |

## How a profile works

1. **Explicit signals.** `ratings.value` (insert/update/delete delta), `saved_urls`
   (`+1`/`-1`) and URL `share_events` (`+2`/`-2`) fire the trigger functions from
   `20261125150142_user_tag_signal_writers.sql`, which call `user_tag_signal()`.
   The delta is divided evenly across the URL's tags, weights are floored at 0,
   and `signal_count` increments on every explicit action. Served URLs
   (`seen_urls`) are never a signal, and `dwell_ms`/`skipped` are retired and
   permanently NULL. An untagged URL teaches the profile nothing.
2. **Onboarding prior.** `user_tag_prior(p_user)` expands `user_categories` (a
   pillar row expands to every subcategory under it), reads
   `subcategory_tag_affinity` (the corpus-derived map, 667 rows), divides by the
   number of selected interests and caps each tag at 1.0. Nothing is written, so
   editing interests needs no backfill.
3. **Weight map.** `user_tag_weight_map(p_user)` applies 0.95-per-week read-time
   decay, adds one-hop `tag_relations` neighbours at half weight multiplied by the
   edge weight (strongest route only), and adds the prior at half weight. It exits
   as one weight per tag, which is the only input `roam()` reads.
4. **Ranked read.** `user_tag_profile(p_user, p_limit)` joins the map to active
   tags and labels each row `actions`, `prior` or `graph`. `user_tag_weights`
   itself has owner-read RLS and no client write policy; the guard in
   `user_tag_profile()` and the service-role-only grant on `user_tag_signal()`
   keep one account out of another's interests.
5. **Discovery.** `roam()` v41 builds the weight map once per call and, at every
   scoring branch, multiplies `eff_score` by
   `clamp(1 + 0.15 * mean(w_i over the URL's tags), v_lo, v_hi)`. The clamp is
   `[0.9, 1.1]` below 10 explicit signals and `[0.7, 1.4]` at 10 or above (D7).
   URLs without matching weights keep multiplier 1.0, and users with no history
   still have prior weights. `roam_prefetch()` returns rows from `roam()`, so it
   inherits the same multiplier and the v40 junk filter.
   From v42, at 10 or more explicit signals, the 5% never-visited branch draws
   an unexhausted allowed subcategory reachable through an adjacent tag and the
   25% branch picks the allowed subcategory with the highest summed adjacent tag
   weight; below 10 signals they fall back to random and `interest_pair_scores`.
   Both stay inside the chosen pillars (the cross-pillar allowance is #159).

## Data hygiene

- **Junk filter (v40, T7).** Every candidate branch requires `NOT EXISTS` a
  `url_quality` row with any of `is_parked`, `is_spam`, `is_broken`, `is_thin`,
  `is_clickbait` or `quality_score <= 2`. `NOT EXISTS` keeps URLs with no quality
  row in the pool; on 2026-12-19 production held 130,123 such excluded rows.
- **Legacy trim (T7).** `subcategory-migration` rows were removed only where the
  same URL already holds an `llm` tag (732,438 rows snapshotted in
  `url_tags_legacy_snapshot`); rows on URLs with no `llm` tag stay. Rollback is
  in `RUNBOOK.md`.
- **Migration files.** `20261219000001_url_tags_legacy_snapshot.sql`,
  `20261219000002_trim_legacy_url_tags.sql` (10,000-URL batched trim then
  `ANALYZE`), `20261219000003_roam_v40_exclude_junk.sql` (`roam()` v40),
  `20261219000004_roam_v41_tag_multiplier.sql` (`roam()` v41) and
  `20261219000005_roam_v42_tag_adjacency.sql` (`roam()` v42).

## Remaining rollout

- The staged-URL import and tagging pass (T8/T9) still owns moving the staged
  corpus into production; it does not change the tag schema or profile above.
- `url_tags_legacy_snapshot` is kept until the one-week rollback guard closes.

## See also

- `supabase/SCHEMA.md` - table reference.
- `docs/API.md` - `roam()`, `roam_prefetch()`, `user_tag_profile()` and related RPCs.
- `docs/ALGORITHM.md` - scoring, cooldowns and discovery modes.
- `supabase/CHANGELOG.md` - tag migration history.
- `RUNBOOK.md` - rollback procedures for tag migrations.

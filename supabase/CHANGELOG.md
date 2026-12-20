# Changelog

All notable changes to the Roam Supabase backend (PostgreSQL schema, Row-Level Security, and Deno Edge Functions).

## [2026-12-19] - `roam()` v42 draws the serendipity branches from tag adjacency (tag-rollout T16)

### Changed
- **`roam()` v42 gates the adjacent branches on explicit signals.** With at least 10 explicit signals (`sum(user_tag_weights.signal_count)`), the 5% never-visited branch draws an unexhausted allowed subcategory reachable through a `related_to` adjacency of the user's weighted tags, and the 25% branch picks the allowed subcategory with the highest summed adjacent tag weight x `subcategory_tag_affinity`. Both stay inside `user_categories` (the chosen pillars); the cross-pillar allowance remains #159.
- **Fallback preserved.** Below 10 explicit signals, or when no adjacent candidate exists, both branches keep the v41 behaviour: a random allowed unexhausted subcategory and the strongest `interest_pair_scores` partner with `pair_weight > 1.0`. Signature and grants are unchanged; `roam_prefetch()` inherits the branches by calling `roam()`.

### Rollback
- See `RUNBOOK.md` -> `20261219000005_roam_v42_tag_adjacency.sql`.

## [2026-12-19] - `roam()` v41 applies the tag multiplier at every scoring branch (tag-rollout T11)

### Changed
- **`roam()` v41 reads `user_tag_weight_map()` once per call.** The map is folded into a `jsonb` object, and each candidate branch takes one lateral aggregate over the URL's matching `url_tags` rows: `sum(weight) / greatest(1, count(*))`. The multiplier is `least(v_hi, greatest(v_lo, 1 + 0.15 * mean_weight))`, with `[0.9, 1.1]` below 10 `signal_count` and `[0.7, 1.4]` at 10 or above (D7). It multiplies `eff_score` at every `eff_score` site in `roam()`; `roam_prefetch()` inherits it because it calls `roam()`.
- **No signature change.** The six-argument overload and its grant are unchanged, the prefetch GUC gate remains, and a user with no tag weights gets multiplier `1.0`.
- **Split from v40 on purpose.** The junk filter (v40) and the tag multiplier (v41) are independent migrations so each rolls back without the other; v41 supersedes v40 and keeps the same signature.
- **`scripts/verify-roam-rpc.mjs`** now fails its static guard when any `eff_score` site lacks the `v_tag_mult` multiplication.

### Rollback
- See `RUNBOOK.md` -> `20261219000004_roam_v41_tag_multiplier.sql`.

## [2026-12-19] - Legacy tags trimmed and junk URLs excluded from discovery (tag-rollout T7)

### Added
- **`url_tags_legacy_snapshot`** - reversible copy of the `url_tags` rows removed by D1: `(url_id, tag_id, confidence, source, created_at, snapshot_at)`, RLS enabled with one admin-only policy. No foreign keys, so the snapshot outlives a deleted URL or tag while Q2's one-week guard is open.

### Changed
- **Legacy rows shadowed by model tags are trimmed (D1).** The trim copies affected rows into `url_tags_legacy_snapshot` and deletes `url_tags` rows where `source = 'subcategory-migration'` and the same URL has a `source = 'llm'` row. Rows on URLs with no `llm` tag stay. Batched by `url_id` keyset in 10,000-URL passes, then `ANALYZE public.url_tags`.
- **`roam()` v40 excludes junk and low-quality URLs (D3).** Every candidate branch - both TABLESAMPLE phases, both bounded fallbacks, both strict probes and the loose pool check - adds `NOT EXISTS (SELECT 1 FROM public.url_quality q WHERE q.url_id = u.id AND (q.is_parked OR q.is_spam OR q.is_broken OR q.is_thin OR q.is_clickbait OR q.quality_score <= 2))`. `NOT EXISTS` keeps a URL with no quality row. `roam_prefetch()` returns rows from `roam()` and inherits the filter.

### Rollback
- See `RUNBOOK.md` -> `20261219000001_url_tags_legacy_snapshot.sql`, `20261219000002_trim_legacy_url_tags.sql` and `20261219000003_roam_v40_exclude_junk.sql`.

## [2026-11-27] — Expired domain cooldowns are pruned on the serve path (#129)

### Changed
- **`mark_url_seen()` deletes the caller's expired cooldowns.** The table only ever grew: the function upserts a 24 h row per served domain and nothing removed one once `cooldown_until` passed, so `user_domain_cooldowns` accumulated a permanent row per (user, domain) pair while every `roam()` call scanned the table to exclude domains that are still cooling. Each call now deletes up to 50 of the caller's expired rows before recording the serve. The bound is deliberate: a serve must not pay for a large write, and a returning user accumulates expired rows far slower than one per serve, so the table drains over a session instead of in one statement. The signature, the grants and the rest of the body are unchanged.

### Added
- **`idx_user_domain_cooldowns_expiry (user_id, cooldown_until)`.** The `(user_id, domain)` unique index cannot serve a range on its second column, so neither the delete nor the "when does the first cooling domain come back" read in `roam()` could use an index. The old single-column `idx_user_domain_cooldowns` was dropped in `20260505000000_roam_performance_indexes.sql`, which left nothing for this path.

### Rollback
- Additive and reversible: `DROP INDEX public.idx_user_domain_cooldowns_expiry;` and restore the `mark_url_seen()` body from `20261109060000_roam_v38_prefetch_skips_state.sql`. Dropping the index costs query time only; restoring the body stops the pruning and leaves no row behind that the old code cannot read.

## [2026-11-25] — The tag profile gets writers, an onboarding prior and a decayed read (tag-rollout T10)

### Added
- **`user_tag_weights` has writers for the first time.** `user_tag_signal(p_user, p_url, p_delta)` spreads one explicit signal evenly across the URL's tags and upserts `(user_id, tag_id)` with the weight floored at 0, and three triggers feed it: `ratings` (`value` on insert, `new - old` on update, reversed on delete), `saved_urls` (`+1`/`-1`, skipping a NULL `url_id`) and `share_events` (`+2`/`-2` for a URL share). The function is `SECURITY DEFINER` and **not executable by clients**, so `user_tag_weights` keeps its single owner-read policy: a client can read its own weights and can only move them by acting. Shares weigh double because they are the most deliberate of the three; `seen_urls` is deliberately absent — a served URL is not a viewed one (D4).
- **`user_tag_prior(uuid)` — the onboarding prior is computed at read time.** It joins `user_categories` to `subcategories` to `subcategory_tag_affinity`, expanding a pillar row to every subcategory in it, sums the affinity shares, divides by the number of interests and caps each tag at 1.0. A user with no action history therefore has a profile on their first serve, and editing interests needs no backfill: nothing is written (D5, amended the same day to read the corpus-derived map rather than the hand-written bridge — issue #147).
- **`user_tag_weight_map(uuid)` — one weight per tag, decayed and expanded.** Stored weight decays 0.95 per week on read, `tag_relations` neighbours contribute half of their source weight times the edge weight (`sqrt(Jaccard)` for derived edges, best edge only), and the prior joins at half weight so an acted tag always outranks an assumed one. This is the single input `roam()` v41 reads, which is what keeps the multiplier from being re-derived at eight scoring sites (D6, D7).
- **`user_tag_profile(uuid, int)` — the ranked profile, caller-guarded.** Returns `(tag_id, slug, display_name, pillar, weight, source)` where `source` is `actions`, `prior` or `graph`. It is `SECURITY DEFINER` and takes a user id, so it raises `42501` for anyone who is not the user, an admin or `service_role`: an empty result would read as "no interests yet" and hide the boundary.

### Security
- Cross-user reads are refused by the function, not by RLS policy alone. `user_tag_signal` takes `p_user` and writes weights, so granting it to `authenticated` would let one account move another's profile — it is `service_role` only. Verified against the local database with real JWT claims (`request.jwt.claims`): owner read succeeds, cross-user read raises `42501`, anonymous raises `42501`, `service_role` succeeds.

### Rollback
- See `RUNBOOK.md` → `20261125150142_user_tag_signal_writers.sql` and `20261125150143_user_tag_prior_decay_profile.sql`. Both are additive: dropping the triggers stops new signals, dropping the three readers restores the previous surface, and no weight row is rewritten. Once `roam()` v41 calls the map (T11), restore v40 first.

## [2026-11-25] — The tag graph and the onboarding prior are derived from the corpus (#147)

### Added
- **`subcategory_tag_affinity`** — 667 rows over 61 subcategories, generated from the offline corpus by `scripts/tag-graph-derive.mjs` (derived 2026-11-24: 782,357 tagged URLs). For each subcategory it stores `url_count`, `tag_count` and `weight = tag_count / url_count`. This is the onboarding prior's source: a new user with no action history gets a tag profile from the subcategories they picked, computed at read time, so no backfill and no onboarding write is needed. It replaces `subcategory_tag_mapping` for that job because the hand-written bridge agrees with the tagger's tags on only **21.88 %** of tagged URLs — `modern-history` holds 15,783 tagged URLs and 3 agree (issue #147).
- **714 corpus-derived `tag_relations` edges** (`seed_tag_relations_derived`), on top of 25 curated non-`related_to` edges, covering **173 of the 204** active tags (33 curated + 722 `related_to` total). A pair is kept when both tags share at least 5 URLs and Jaccard ≥ 0.002, capped at the 10 most similar neighbours per tag, minus every pair the curated graph already holds in either direction. Weight is `sqrt(Jaccard)` to 2 dp, clamped to `[0.02, 0.9]`: the column is `NUMERIC(3,2)` in `0..1`, and raw Jaccard over a corpus this sparse rounds to `0.00`, which would leave the graph inert. `sqrt` is monotone, so it preserves rank rather than absolute similarity.
- **Cross-pillar edges are 43.4 %** of the derived set — the supply side of "adjacent topics". Whether a serve may actually cross a pillar is still governed by the `user_categories` pool gate, which this change does not touch.

### Fixed
- **`url_attributes` accepts what the tagger writes.** Its four enum CHECKs rejected the corpus: `advanced` (32,229 rows), `reference` / `gallery` as content types (159,185 / 103,724), `reference` as a depth, and `tone`, which is *always* a JSON array — so 100 % of the 977,745 attribute rows failed validation and none ever uploaded. `tone` is now `TEXT[]` checked element-wise by containment; the other three sets are widened to exactly `tagging.enums.values` in the Skyhook defaults, the same table the upload mapper reads, so the database and the mapper cannot drift apart again. The constraints are dropped by `pg_constraint` lookup rather than by name — inline column CHECK names are assigned by the server, and `pg_constraint` is not reachable through PostgREST.
- The table holds 0 rows in production, so the `tone` type change is metadata-only there.

### Rollback
- See `RUNBOOK.md` → `20261125014457_tag_affinity.sql` and `20261125014504_widen_url_attributes.sql`. Both are additive: dropping the table, and restoring the four original CHECK definitions, returns the previous shape, and no row was rewritten.


## [2026-11-09] — The interest mode is stored, and saving interests is one transaction (issue #121)
### Added
- **`user_settings.interest_mode`** (`'pillars'`/`'topics'`, default `'pillars'`, CHECK-constrained). The mode used to exist only as a *shape* of `user_categories`: `loadUserInterests()` returned topics mode if **any** row carried a `subcategory_id`, so one stray topic row flipped the entire picker and the choice was re-inferred on every load, in all three clients, from the same rule. It is now persisted and read.
- **`replace_user_interests(p_mode, p_pillar_ids, p_topic_ids)`** — the single writer for a user's interests. It deletes, inserts and stores the mode in one transaction, and it refuses an empty selection (`22023`: *Pick at least one category* / *Pick at least one topic*), so "zero rows" is unreachable from a client. It derives each topic's parent category itself and rejects unknown ids before writing anything. `SECURITY INVOKER`, so the existing owner-scoped RLS policies remain the security boundary; `EXECUTE` granted to `authenticated`.

### Fixed
- **A partial or aborted save could silently narrow discovery to nothing.** Saving was delete-all-then-insert as two PostgREST requests: a failure between them left **zero** rows (which `roam()` reads as *no filter at all*) or a partial set, and nothing in the UI showed the resulting scope. The same two-request shape existed in all three clients — web `web/src/lib/interests.ts`, extension `background.ts`, Android `RoamRepository.saveUserInterests` — and Android additionally wrote each pillar tap on its own through `setUserCategory()`, so a single unintended tap changed what `roam()` served before any save and with no undo. The three-account cost of one such state is on record: a single subcategory is 41,968 URLs across 198 domains, permanently exhausted (#118 is what that costs the database).
- **"Everything" is a first-class choice.** An all-categories selection (all 8 pillars) is what `roam()` has always read as the whole pool; it is now a *Select all* action in the web picker, the extension popup and the Android picker, instead of the accidental by-product of saving nothing.
- **The scope is visible.** All three surfaces show `N of M categories selected` (or topics) next to the picker, so narrowing can no longer happen invisibly.
- **`roam()` is unchanged.** Rows remain the serving source of truth; the stored mode is presentation and a write guard. The backfill derives `interest_mode` with the exact rule the clients used, so every account serves identically on deploy.

### Rollback
- See `RUNBOOK.md` → `20261109160000_interest_mode_and_atomic_replace.sql`. Additive: dropping the function and the column restores the previous shape, and the backfill only ever wrote the mode the clients already inferred, so no user data is lost.

## [2026-11-09] — Discovery exhaustion is explained, not just reported (issue #120)
### Added
- **`roam()` v39 records why a serve found nothing.** The RPC signals exhaustion by returning zero rows, and the 404 that follows carried no reason, so "you have read everything in scope" and "every domain you can see is cooling down" reached all three clients as the same dead end. Immediately before the single `RETURN QUERY`, a zero-row serve now writes `user_exhaustion_state`: `pool_empty` when the loose pool is empty (the seen-filter is included, so reading everything lands here), `cooldown` when candidates exist but every one is blocked while the user still has a live domain cooldown (`available_later` carries the earliest expiry), and `filters` otherwise. The reason is derived from probes the function already ran — `v_pool_check`, `v_strict_pool`, `v_cooled_domains` — so the only added cost is one indexed lookup, and only on the empty path.
- **`user_exhaustion_state`** (`20261109130000`) holds one row per user and scope: `reason`, `available_later`, `detections`, first/last detection, and `notified_at` for a notify-once cron. RLS is enabled with a single owner-scoped `SELECT` policy. `record_exhaustion()` is `SECURITY DEFINER`, debounces repeat detections inside 15 minutes, re-arms notification when the reason changes, and is deliberately **not** executable by `authenticated`: its `p_user_id` is trusted only because `roam()` supplies it, and a client calling it directly could mark another account as exhausted.
- **The write is serve-only.** It sits behind the same `roam.prefetch` check that gates `mark_url_seen()`, so a prefetch cannot claim the user is exhausted.
- **Exhaustion is nudged once, not on every empty call.** `cron-exhaustion-notify` runs daily at 16:00 UTC and does the whole job in one RPC: `claim_exhaustion_notifications()` claims the state rows and writes the notifications in a single statement, so a retry returns zero and a failure claims nothing. Only reasons detected in the last 24 hours qualify. `discovery_exhausted` is deliberately absent from `EMAIL_NOTIFICATION_TYPES`, so it is push (and in-app) only by construction, and the body is built in SQL because it needs `available_later` — "refills in about 3 hours" cannot be written without it.
- **`notifications.type` widened** to include `discovery_exhausted`, the same drop-and-re-add the last widening used (`20260805000000_challenge_system.sql:167-173`).
- **The 404 explains itself.** The `roam` Edge Function merges `reason`, `available_later` and `scope` into the 404 body, using the same scope precedence the RPC applies (`global`, `category:`, `subcategory:`, `collection:`). It only reports a row that is under 15 minutes old — `record_exhaustion()` refreshes it at least that often while the reason is live, so the window can only reject a stale scope, never the reason for the reply it accompanies. A failed lookup, a missing row or an old row all return the previous body unchanged, so a client that has not been taught the fields keeps working.
- **`roam()` keeps its 6-argument signature.** v39 is a full body copy rather than a patch, so every environment runs one unambiguous definition; a new argument would have landed as a second overload.

### Fixed
- **A prefetch RPC error was reported as exhaustion.** The `roam` Edge Function mapped a failed `roam_prefetch` call to `404 { exhausted: true }`, so a database fault rendered as "you have seen everything" — the exact failure mode v32 was written to eliminate, reintroduced with the prefetch branch. It now returns `503 { retryable: true }`, the invariant the serve path already enforced.
- **`docs/API.md` documented a `500` this function never emits.** The error list now matches the codes actually returned (200/400/401/404/405/503).

### Rollback
- Re-apply the v38 body from `20261109060000_roam_v38_prefetch_skips_state.sql` — same signature, so `CREATE OR REPLACE` restores it and keeps the existing grant — then `drop table public.user_exhaustion_state`. Nothing else reads it yet. Restore the `docs/API.md` and `SCHEMA.md` text from before this change. No data is lost on rollback: the table holds detection metadata only, and `seen_urls`/`user_domain_cooldowns` are untouched by v39.

## [2026-11-09] — Engagement metrics retired (`dwell_ms` / `skipped`)
### Removed
- **`report-engagement` is deleted, and so is the data it was meant to collect.** `dwell_ms` and `skipped` were added 2026-07-08 (`20260708000003`) to feed `interest_pair_scores` and `roam()`'s skip penalty, and neither has ever held a value: the only writer was the `report-engagement` Edge Function, which did a client-side `UPDATE` on `seen_urls` — RLS-enabled with a SELECT-only policy — so every report matched zero rows and PostgREST answered 204. `trg_seen_urls_engagement_pair_scores` and the seven `skipped = TRUE` filters in `roam()` were therefore inert from the day they shipped, and `interest_pair_scores` has only ever been fed by `trg_ratings_pair_scores`.
- **The product decision is to collect nothing of the sort.** Roam needs to know which URLs were served; that is `seen_urls` itself — `roam()` writes the row for a live serve, `mark_url_seen()` when a prefetched URL reaches the screen. A dwell metric existed only to sharpen recommendations by measuring attention, which is the engagement farming this product defines itself against.
- `20261109120000_retire_engagement_metrics.sql` drops the trigger, `update_pair_scores_from_engagement()`, `idx_seen_urls_engagement`, and (defensively) `report_engagement()` — that RPC shipped this morning in #126 (`20261109070000`) and was never applied to any project (`supabase migration list` shows no remote version), so the file goes with it. The two columns stay and are commented as deprecated: dropping them means rewriting the `roam()` body that still references `skipped`, so that is a follow-up.
- The `report-engagement` Edge Function is gone from the repo, and the extension no longer computes dwell (`reportCurrentEngagement`, `ENGAGEMENT_MAX_DWELL_MS`, the `REPORT_ENGAGEMENT` message, `current_url`/`served_at`). The deployed function lingers until `supabase functions delete report-engagement` runs; nothing calls it.
- Ops reports `report-d3-dwell-distribution` and `report-d4-skip-by-category` retire with their only input.

### Rollback
- Recreate the trigger and function from `20260708000004_interest_pair_scores_v2.sql` and the index from `20260708000003_seen_urls_engagement.sql`, then restore the Edge Function and the extension plumbing from git history. Nothing was dropped, so no data restores — the columns were always NULL.

## [2026-11-09] — `roam()` v38: prefetch stops consuming discovery state (issue #122)
### Fixed
- **A prefetch no longer writes `seen_urls` or refreshes a domain cooldown.** The `roam` Edge Function's `prefetch` flag only gated XP, so every buffered URL cost a seen row and a 24 h `user_domain_cooldowns` entry exactly like a real serve. With the web deck ticking every 4,000 ms in batches of 5, a user who reads 12 URLs in a minute buffered enough to cool every domain in a narrow scope for a day — the state #118 then had to make cheap to *detect*. Prefetch now routes to `roam_prefetch()`, which sets the transaction-local GUC `roam.prefetch` and loops `roam()`, accumulating returned domains so a non-writing `roam()` still yields distinct rows.
- **`roam()` keeps its 6-argument signature**, so the write gate could be added with `CREATE OR REPLACE`: the OID and the existing `REVOKE`/`GRANT` survive and no second overload can appear. Adding a 7th parameter would have landed as an overload beside the 6-argument one (PostgREST cannot resolve that reliably), and a `DROP`-and-recreate discards privileges that a replace keeps.
- **`mark_url_seen(url_id, cool_domain)` is now the single definition of "a serve happened"** — the seen upsert plus the cooldown refresh, `SECURITY DEFINER`, keyed off `auth.uid()`. `roam()` calls it for a real serve; the clients call it when a *prefetched* URL reaches the screen, which is the only place that state should be created. Without it, a buffered-then-shown URL would get no row at all: `report-engagement`'s `UPDATE` would match 0 rows with no error, the skip penalty would never set, and the 24 h cooldown would never fire for a served URL, so the deck would keep re-serving the same domain.
- **The batch is one round trip.** `roam_prefetch()` loops server-side, so the deck's ~94 `roam()` calls/min drops to ~19 (`count` 5 → 1 call).

### Added
- `scripts/verify-roam-rpc.mjs` guards both invariants the design rests on: **exactly one** `public.roam()` overload, and that overload's body still consults `roam.prefetch`. Neither previous static check could have caught a duplicate overload — both scan *all* overloads for a regex, so a stale 6-argument body passed them, and the DB-backed half of `rules-check.yml`'s `verify-roam-static` job is a stub that exits 0. The prefetch-gate check skips itself when `roam_prefetch()` is absent, so the pre-migration preflight still passes.
- `docs/API.md` entries for `roam_prefetch()` and `mark_url_seen()`, and the `prefetch` request flag re-documented as "writes no discovery state".

### Deploy order
- Migration **before** Edge Function: `roam_prefetch()` does not exist until the migration lands, and the reverse order 503s every prefetch. The client already swallows that (`web/src/lib/roam-buffer.ts`), so the failure mode is an empty buffer, not a broken serve.


## [2026-11-09] — `roam()` v37: discovery stops paying 20 s to find nothing
### Fixed
- `roam()` excludes seen URLs and cooled domains with `NOT IN (SELECT ... FROM seen_urls / user_domain_cooldowns ...)` instead of `<> ALL(array)`. `<> ALL` is a ScalarArrayOpExpr and PostgreSQL cannot hash it — the executor rescans the array for every candidate row, so a 2,000-entry seen set plus 803 cooled domains cost ~23 µs per row: **22,601 ms** for a bare seq scan carrying only those two predicates. The subquery form plans as a hashed SubPlan and the same probe now measures **97 ms** (issue #118). The shape matters: `NOT EXISTS (SELECT 1 FROM unnest(arr) ...)` does *not* hash here — `unnest` is estimated at 10 rows, so the planner picks a Nested Loop Anti Join and rescans per row (measured 3.6 s, 4.7M comparisons). Tables carry statistics; arrays do not.
- The score-ordered fallback dropped its `ORDER BY roam_score_static DESC`. That ordering made it an index walk over **990,968** index rows whenever fewer than 500 candidates existed — the only state the branch ever runs in — and it could not stop early: **44,320 ms** producing 0 rows, 12,876 ms with the exclusions already hashed. Unordered `LIMIT 500` is bounded at **1,381 ms**; the outer query still weights candidates by `eff_score * (0.7 + 0.3 * random())`.
- The fallback, and the `v_pool_check` retry after it, are gated behind a strict probe over the fallback's *own* predicate set. When the strict set is empty — an account whose whole scope is cooling down — the function now answers "nothing available" in one probe instead of proving it row by row. Combined: saturated scope **17-22 s → 97 ms**, near-empty path **44 s → ~1.4 s**.
- `scripts/verify-roam-rpc.mjs` fails the deploy gate if any `roam()` overload reintroduces `<> ALL` over the seen/cooldown/skip arrays. The latency was invisible to every existing check: the migration applied cleanly, the query returned correct rows, and only the clock noticed.

## [2026-11-09] — The silent failures behind the log sweep
### Fixed
- `roam` reads `update_streak`'s result as what it is. `RETURNS TABLE` makes the client hand back an array of rows, so `streak_days`, `max_streak` and `is_streak_broken` came back `undefined` and every call logged `streak updated: undefined days (best: undefined, broken: false)` for a streak that had in fact been updated. The row is now taken from `data[0]`.
- `roam` checks the `error` that `update_streak` and `award_xp` return. supabase-js reports an RPC failure in `error` rather than throwing, so the `catch` blocks wrapped around these calls could never fire: an award that failed left no log line at all. That is why the `42702` above surfaced from `game-action`, which does check, and never from `roam`, which generates most of the traffic.
- `leaderboard` upserts its snapshot instead of inserting it. Two refreshes can start inside the same millisecond, and `delete`-then-`insert` then writes the same `(period, user_id, snapshot_at)` twice — the second one collided on `leaderboard_snapshots_pkey` and logged a 23505 for a row that was already correct. `ignoreDuplicates` turns the loser into a no-op.

## [2026-11-09] — `award_xp()` stops raising 42702 on every call
### Fixed
- `award_xp()` no longer dies with `column reference "xp_awarded" is ambiguous`. It declares `RETURNS TABLE(new_xp_total, new_level, xp_awarded)` and then ran `RETURN QUERY SELECT * FROM public.apply_xp(...)`, whose result carries those same three names — one namespace, two candidates, `42702`. `apply_xp` is correct and untouched; the wrapper now aliases the call and qualifies every column. **All** `award_xp()` calls had been failing since `20261103000002_unify_xp_badges.sql` turned the function into this wrapper on 2026-11-03, so XP and levels were frozen while callers saw success: `game-action` catches the error and logs `[game-action] apply_xp failed: …` as a **warning**, observed every ~20 s on 2026-11-07. Nothing exercised the wrapper's `RETURN QUERY`, so the migration applied cleanly and only runtime traffic found it.

## [2026-11-09] — Submitting a non-URL answers 400 instead of 500
### Fixed
- `submit-url` guards its `normalizeUrl()` call. `_shared/normalise.ts` throws on anything that is not an absolute http(s) URL — `new URL('test@roamtheweb.app')` raises `TypeError: Invalid URL` — and the handler called it unguarded, so the throw escaped `Deno.serve` as a **500** carrying a body no client could explain. Android maps every status outside its listed branches to "Something went wrong — please try again", which is the entire content of `ROAM-ANDROID-P`: 80 events, no stack on any of them, first seen 2026-06-07 (issue #112). The handler now mirrors `scrape-url` and returns `400 { error: <reason> }`. Reachable only by authenticated callers, so nothing leaked; the cost was an unactionable Sentry group plus a false server-fault signal for what is a plain input error.

## [2026-11-08] — Sentry groups and their GitHub trackers stay in step
### Fixed
- Closing a Sentry-filed issue now resolves the Sentry group it tracks, and reopening the issue un-resolves it (`.github/workflows/sentry-issue-sync.yml`, keyed off the `<!-- sentry-issue:<id> -->` marker the bridge writes). Sentry's issue webhooks fire on state *changes* only — `created`, `resolved`, `assigned`, `archived`, `unresolved` — so a group left `unresolved` next to a closed tracker emitted nothing afterwards. It could never become `regressed` either, which meant the reopen/comment path added for #101 never ran for it: #85 was closed at 17:35:48 while `ROAM-SUPABASE-2` was still unresolved and still receiving events.
- `scripts/sentry-reconcile.mjs` (weekly via `.github/workflows/sentry-reconcile.yml`, or on demand) compares every unresolved Sentry group with its GitHub tracker and reports the drift. Two states never reach GitHub on their own: a group that has been unresolved since before the integration was installed never emits a `created` webhook (`ROAM-ANDROID-P`, first seen 2026-06-07, 80 events, no tracker of any kind), and the closed-tracker case above. `--file` hands a drifted group to the existing bridge as a synthesized `action: created` payload, so dedupe, labels, redaction, stack-trace enrichment and the reopen decision all run unchanged instead of being re-implemented in a second place.

## [2026-11-08] — Sentry issue bodies keep their stack traces after the payload change
### Fixed
- `sentry-webhook` reads the exception from the shape the events API actually returns. `exceptionValues` only looked at a top-level `exception` key, which webhook payloads carry but `…/events/latest/` does not — it nests the same data under `entries[]` as `{ type: 'exception', data: { values } }`. Enrichment therefore fetched a valid event, parsed zero frames, and filed the issue without a `### Stack trace` section on its **silent** exit, so the #43 warnings never fired and the outage read as a rotated `SENTRY_AUTH_TOKEN`. The secret was correct throughout: its published digest matches `sha256` of the working token, and the same token read 15 frames off issue #71's event while the GitHub issue showed none (issue #93).
- `release` is read as either a string (webhooks) or `{ version }` (events API), so an enriched issue's `Release` row is no longer permanently empty.
- The third enrichment exit — an issue URL that yields no API base — now logs a `sentry-webhook:` warning like the other two, instead of returning silently.

### Security
- `sentry-webhook` redacts issue titles, messages, culprits, stack frames and tag values before filing: bearer tokens, JWTs, `sb_publishable_*` / `sb_secret_*` keys, generic `key=` credentials (`apikey`, `token`, `password`, `secret`, `authorization`) and email addresses. An `UnauthorizedRestException` from the Android and extension clients echoes the failed call's full request headers — including a live user session token and their email — and `seven-lynx/Roam` is public. Found while backfilling issues #55–#61; none of those leaked (checked before filing). Redaction is idempotent, so already-redacted text passes through unchanged.
### Fixed
- `tagsToObject` accepts the `[{ key, value }]` shape the events API returns as well as webhook `[key, value]` pairs, so an enriched issue now actually renders its `### Tags` table instead of silently omitting the section.
- Markdown table cells escape `|` and collapse newlines, so a tag or release containing a pipe can no longer break the field or tag tables.

## [2026-11-07] — Sentry issue bodies keep their stack traces
### Fixed
- `sentry-webhook` says so when enrichment is off instead of returning silently. A missing `SENTRY_AUTH_TOKEN` and a non-OK event fetch each log a warning now, so an issue filed without a `### Stack trace` section is one log line away from the cause instead of a mystery in the issue body (issue #19).

## [2026-11-07] — Supabase CLI v3 compatibility
### Fixed
- `config.toml` uses the `[local_smtp]` section instead of the removed `[inbucket]` one. The CLI renamed it in v2.108.0 and rejects the old name outright, so the deploy workflow's migration dry-run failed before Edge Functions could be deployed.
- `auth.email.enable_signup` / `auth.sms.enable_signup` became `auth.email.enabled` / `auth.sms.enabled`, ahead of their removal in CLI v4.

## [2026-10-24] — Home stats
### Added
- Home-stats materialized view powering the public community counters on the homepage.

## [2026-10-17] — Challenge auto-population
### Changed
- Challenges now auto-populate from curated sets.

## [2026-10-16] — URL-tags write path
### Changed
- Replaced the `url_tags` surrogate key and dropped a hot-path index to cut write amplification.

## [2026-10-10] — Moderation audit fix
### Fixed
- Moderation audit trigger now records the acting moderator correctly.

## [2026-10-09] — Challenge reward fixes
### Fixed
- Challenge reward edge cases and consolidation handling.

## [2026-10-08] — Tag graph
### Added
- Tag-graph schema with seeded tags, subcategory→tag mappings, and tag relations.
- Backfilled URL tags from subcategories, superseding the legacy tagging system.

## [2026-09-27] — URL deduplication
### Added
- URL deduplication to collapse near-duplicate submissions.

## [2026-09-19] — Legacy tags removed
### Changed
- Dropped the legacy `url_tags` table (replaced by the tag graph).

## [2026-09-18] — User-actions RLS tightening
### Changed
- Tightened Row-Level Security on `user_actions`.

## [2026-08-06] — User actions
### Added
- `user_actions` event table for engagement tracking.

## [2026-08-05] — Challenge system
### Added
- Challenge system: daily challenges with XP rewards and real-time progress tracking.

## [2026-08-04] — Discovery v31–v35
### Changed
- Discovery v31 (inline scoring), v32 (recent-subcategory fix), and v35 (hoisted domain checks) for faster, more reliable discovery.

## [2026-07-31] — Share events
### Added
- Share-event tracking and restored missing tables.

## [2026-07-29] — Discovery v29–v30
### Changed
- Discovery v29 (variety exploration) and v30 (subcategory-rotation scoring).

## [2026-07-28] — Streaks
### Changed
- Effective-streak calculation and streak cleanup.

## [2026-07-18] — Badge expansion & analytics
### Added
- Badge audit and expansion (~150 badges), plus holiday and part-2 badges.
- Report materialized views and stabilized admin analytics.

## [2026-07-16] — Shared-URL notifications
### Added
- URL-shared notifications.

## [2026-07-10] — Leaderboard, user activity & subcategories
### Added
- Leaderboard RPC and user-activity tracking.
- Digital-archives and cars & automotive subcategories.
### Changed
- XP idempotency; Row-Level Security on daily stats.

## [2026-07-02] — Social graph
### Added
- Shared URLs, activity feed, user search, follow notifications, and moderator role.

## [2026-07-01] — Discovery v26
### Changed
- Discovery v26 (restored v24 algorithm with fixes).

## [2026-06-16] — Discovery v25 & level-ups
### Added
- Level-up notifications.
### Changed
- Discovery v25.

## [2026-06-13] — Gamification
### Added
- Badges, levels, XP, and streaks.

## [2026-06-10] — Notifications
### Added
- Notifications and push tokens.

## [2026-06-06] — Beta signups
### Added
- Beta-signup storage.

## [2026-06-02] — Discovery v23–v24
### Changed
- Discovery v23 (domain-cooldown enhancements) and v24 (subdomain pattern matching).

## [2026-05-30] — Profiles, analytics & collections
### Added
- Auto-created profiles on signup, admin analytics RPCs, and materialized views.
- Collection limits and item counts.

## [2026-05-27] — Discovery v21
### Fixed
- Category-filter fix.

## [2026-05-13] — URL reports & discovery v20
### Added
- URL-reports Row-Level Security.
### Changed
- Discovery v20 (reduced tablesample).

## [2026-05-12] — Discovery v18–v19
### Fixed
- PL/pgSQL ambiguity (v18) and variable conflict (v19).

## [2026-05-06] — Discovery v13–v17
### Changed
- Discovery v13 (conditional fallback), v14 (preload exclusions), v15 (tablesample 25), v16 (precomputed score), and v17 (score-static column).

## [2026-05-03] — Discovery v11–v12 & filters
### Changed
- Discovery v11 (freshness/diversity/exploration) and v12 (merged category filter).
- Category/subcategory filters, passive URL retirement, and deterministic subcategory IDs.

## [2026-05-02] — Discovery mode & calibration
### Added
- Discovery mode, interest calibration, Wilson-score floor, and URL-inactive flag.

## [2026-05-01] — Performance, moderation & personalization
### Added
- Moderation audit log, personalization, feedback, saved URLs, and collection item-count RPC.
### Changed
- Fast candidate pool, tablesample variety, and subcategory filter.

## [2026-04-30] — Filters & indexes
### Added
- Language filtering (from TLD), paywalled domains, and additional indexes.

## [2026-04-26] — Core discovery fixes
### Fixed
- Null-subcategory and domain-extraction fixes; domain exclusion.

## [2026-04-23] — Initial schema
### Added
- Initial database schema and core discovery RPC.

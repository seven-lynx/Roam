# Roam Runbook

Operational incidents, their root causes, and resolutions. Add an entry for
every production incident and for every non-additive migration (rollback
procedures live here).

_Last reviewed: 2026-11-09._

## Environments

| Environment | Supabase project | Ref | Notes |
|---|---|---|---|
| Production | `Roam` | `yrhckctwtdjowulfuaqc` | Real users. Migrations and function deploys land here after merge. |
| Staging | `roam-staging` | `awycbpktifjibdasyqzk` | What the local CLI links to (`supabase/.temp/project-ref`). Deliberately has **no** `SENTRY_DSN`, `FCM_SERVICE_ACCOUNT_JSON`, `FCM_PROJECT_ID`, `VAPID_*` or `RESEND_API_KEY`, so nothing delivers a notification or reports an error from there. |
| Local | — | — | `supabase start` and `supabase db reset --local`. Never a remote target. |

Never infer the target from the CLI link: every remote-mutating command names
`--project-ref`, and `supabase projects list -o json` is what settles which ref is which.
Enforced by `R12` in `scripts/check-rules.mjs`.

## Hard Rules

Hard Rules are project-wide invariants enforced by `scripts/check-rules.mjs`
and CI. Incident resolutions cite them by number.

| Rule | Title | Enforced by |
|---|---|---|
| 1.1 | Reject `[deploy]` / `[ship]` / `[prod]` / `[release]` commit-message tags | `scripts/check-rules.mjs` (R1) |
| 1.2 | No provenance notes in committed files (comments, docs, commit messages) | `scripts/check-rules.mjs` (R2) |
| 1.3 | No hardcoded secret prefixes | `scripts/check-rules.mjs` (R3); `secrets-scan.yml` |
| 1.4 | No `.skip` migrations in the active directory; move to `_superseded/` | `scripts/check-rules.mjs` (R4) |
| 1.5 | Every env var is documented in the matching `.env.example` | review; `web/src/lib/env.ts` fails the build when a required var is missing |
| 1.6 | SQL functions verified under the `authenticated` role with the real 8s `statement_timeout` | `deploy.yml` / `deploy-staging.yml` ("Verify roam() RPC under authenticated role" — pre-flight step is advisory and records a per-user baseline, the post-migration step blocks on regressions against it); `scripts/verify-roam-rpc.mjs` (every probe is a real serve, so a production target is refused unless `--allow-writes` is passed; `--static-only` runs the shape checks alone, issue #164) |
| 1.6½ | Workflow path filters use `dorny/paths-filter`, never `contains(fromJSON([...]))` | `scripts/check-rules.mjs` (R10) |
| 1.7 | No duplicate component filenames (e.g. `web/src/components/X.tsx` vs `app/.../X.tsx`) | `scripts/check-rules.mjs` (R5) |
| 1.8 | `proxy.ts` does not exist; middleware lives in `middleware.ts` | `scripts/check-rules.mjs` (R6) |
| 1.9 | Edge functions are server-authoritative for gamification | `supabase/functions/_tests/user-actions-rls.test.ts` |
| 1.10 | Android release keystore and Firebase service-account keys stay out of the repo | `.gitignore`; `secrets-scan.yml` |

`scripts/check-rules.mjs` IDs are not 1:1 with Hard Rule numbers: R1–R9 cover the
Hard Rules themselves — commit tags, provenance notes, secrets, `.skip` migrations,
duplicate component filenames, `proxy.ts`, the v31 `array_agg(u.*)` warning (R7),
an uncommented empty `catch {}` (R8), and `as any` casts (R9). R10
(`contains(fromJSON(...))` predicates, see 1.6½) and R11 (`<type>/<kebab>` branch
names, see `CONTRIBUTING.md`) enforce process rules rather than Hard
Rules. R11 also runs locally through `.githooks/pre-push` — register the hook once
per clone with `git config core.hooksPath .githooks`.

## Operational framework

### Severity levels

| Severity | Meaning | Response SLA |
|---|---|---|
| P0 | Production outage or data-loss risk affecting all users | Acknowledge < 15 min; mitigate < 1 h |
| P1 | Major feature broken for a surface (Android, web, backend) | Acknowledge < 1 h; mitigate < 4 h |
| P2 | Degraded performance or partial feature loss | Acknowledge < 4 h; fix in next release |
| P3 | Cosmetic or CI-only issue | Fix at team discretion |

### On-call and escalation

- Primary on-call owns the first response and opens the RUNBOOK entry.
- Escalate to the backend lead for database/Edge Function incidents; to the
  mobile lead for Android incidents; to the web lead for web/CI incidents.
- Any P0 requires a post-incident review within 5 business days.

### Declaring an incident

Declare an incident when any of the following is true:

- User-facing discovery, submission, or authentication fails in production.
- A migration blocks `supabase db push` or fails on remote.
- CI is red on `main` for more than one deploy cycle.
- Data integrity is at risk (streaks, counts, audit logs).

### Post-incident review

Every P0/P1 incident gets a short retrospective capturing: what happened, the
trigger, the fix, how to detect it earlier next time, and any Hard Rule or
process change needed. File the retrospective as a linked comment on the
incident's fix PR.

## Incidents

| Date | Surface | Symptom | Root cause | Resolution | Fix |
|---|---|---|---|---|---|
| 2026-11-09 | All | `roam()` took 17–22s for one account and failed the deploy gate on every dispatch (issue #118) | `u.id != ALL(v_seen_ids)` and `u.domain != ALL(v_cooled_domains)` are ScalarArrayOpExpr, which PostgreSQL cannot hash — 2,803 element comparisons per candidate row, 22.6s; the score-ordered fallback then walked all 990,968 index rows to return 0 rows (44.3s), which it could not avoid because it cannot stop early when fewer than 500 candidates exist. The account's scope had collapsed to one subcategory (198 domains), so every domain was permanently cooling down | `20261109043000_roam_v37_bounded_exhaustion.sql`: exclusions read the source tables (`NOT IN`, planned as a hashed SubPlan, 97ms), the fallback stopped sorting by `roam_score_static` (bounded at 1.4s) and is gated behind a strict probe whose predicate set is identical to its own. The account's 1-subcategory scope was restored to all 8 categories | `20261109043000_roam_v37_bounded_exhaustion.sql` (rollback: re-apply `20261108171257_roam_v36_exists_pool_check.sql`) |
| 2026-04-26 | All | `roam()` revert — domain filtering broke discovery | Domain exclusion added in `20260426000001_roam_exclude_current_domain.sql` / `20260426000002_fix_roam_domain_extraction.sql` returned the same URLs repeatedly and broke discovery | Reverted in `20260426000004_revert_to_working_roam.sql`; domain exclusion re-added cleanly in later migrations | `20260426000004_revert_to_working_roam.sql` |
| 2026-05-12 | Android | ROAM-ANDROID-7 / -6 / -4 P0 Sentry incidents | 500 from `roam` Edge Function; DNS failure with no retry; 60s timeouts on every request | Sentry breadcrumb capturing raw response body; retry + exponential backoff for DNS failures; timeouts cut to 15s; error tagging (`fd1accf`) | `fd1accf` |
| 2026-07-01 | Android | "Session Expired" on discovery | `roam()` v25 referenced a non-existent `seen_urls.seen_url_id` column (42703) and dropped `DEFAULT NULL` on optional params (42883) | Fixed in `20260701220207_fix_seen_urls_column_ref.sql` and `20260701221229_fix_roam_param_defaults.sql` | `20260701220207_fix_seen_urls_column_ref.sql` / `20260701221229_fix_roam_param_defaults.sql` |
| 2026-07-08 | Backend | `admin_analytics()` timed out at 15s | v2 added active_users, submissions_by_dow_hour, velocity, rejection_by_domain; DAU/WAU/MAU full-scanned `seen_urls`/`ratings` (millions of rows); `rejection_by_domain` ran SPLIT_PART over every `moderation_queue` row | `20260708000001_admin_analytics_v3.sql` added partial indexes + `statement_timeout=30s`; `20260708000002_admin_analytics_v4.sql` added materialized views with hourly pg_cron refreshes, timeout 35s | `20260708000002_admin_analytics_v4.sql` |
| 2026-07-09 | All | `roam()` v26 migration drift — remote stuck on v25, discovery 500s → Android "Session expired" | `roam_v26_restore_v24_algorithm.sql` was marked applied but its DDL skipped on remote (file edited after apply); live body lacked `DEFAULT NULL` on middle params, so `roam(p_user_id => uuid)` raised 42883 | `20260709000000_redeploy_roam_v26.sql` re-ran the v26 definition verbatim so the remote function matched the code | `20260709000000_redeploy_roam_v26.sql` |
| 2026-07-18 | Backend | `admin_analytics()` v5 timed out; reverted to stable v3 | v5 added 24 heavy GROUP BY queries across 1.5M rows | `20260718000000_admin_analytics_stable.sql` reverted to v3 (12 datasets, <10s); separate focused RPCs for the extra data | `20260718000000_admin_analytics_stable.sql` |
| 2026-07-30 | All | Streak bypass — inflated `streak_days` persisted past gaps; inflated `roam_count` | `record_daily_activity()` pre-inserted a row before `update_streak()`, so the first-activity-of-day gate skipped gap detection, reset, and increment | `20260730000010_fix_streak_bypass.sql` added `p_is_roam` param; `record_daily_activity` now delegates entirely to `update_streak` | `20260730000010_fix_streak_bypass.sql` |
| 2026-08-03 | All | Discovery 404 / "you've seen everything" | `roam()` v30 shipped `array_agg(u.subcategory_id)` referencing a table alias only present inside a subquery; PL/pgSQL does not plan embedded SQL at CREATE FUNCTION time, so the migration applied cleanly then threw 42P01 on every call | Reverted in v31/v32; `scripts/verify-roam-rpc.mjs` added as a regression guard; static check added to CI | `20260803000000_roam_v31_inline_score_faster.sql` / `20260804000000_roam_v32_fix_recent_subcats_alias.sql` |
| 2026-08 | All | Every `roam()` timed out for logged-in users | Verification ran under `service_role` (2-min timeout) but `authenticated` has `statement_timeout=8s`, so the query passed tests and failed for users | Hard Rule 1.6: SQL functions must be verified under the `authenticated` role with the real 8s timeout | — |
| 2026-08-04 | Backend | `supabase db push` blocked — `refresh_report_views()` timed out (57014) | Trailing `SELECT refresh_report_views();` refreshed all 5 materialized views with a 120s timeout on every push, blocking the roam() v32–v35 migrations | `20260718000002_fix_refresh_no_concurrently.sql` removed the trailing call; views refreshed on demand | `20260718000002_fix_refresh_no_concurrently.sql` |
| 2026-08-04 | All | `roam()` ran 15–18s against the 8s `authenticated` ceiling (ROAM_EXHAUSTED empty-pool risk) | Per-row `NOT EXISTS LIKE` subqueries inside the candidate loop dominated cost; v34 SYSTEM(2) reached only ~3.9s with no headroom | `20260804000003_roam_v35_hoist_domain_checks.sql` hoisted domain LIKE checks out of the per-candidate loop; `roam-health-check` cron pages on empty pool / latency budget | `20260804000003_roam_v35_hoist_domain_checks.sql` |
| 2026-08-04 | All | `roam()` v35 alias still broken — 42P01 on every call | v35 migration was already marked applied, so its alias fix never took effect; the live function still referenced out-of-scope `u` instead of `t` in `array_agg` | `20260804000004_fix_roam_v35_alias.sql` dropped and recreated every `roam()` overload with `array_agg(t.subcategory_id)` plus a post-patch assertion | `20260804000004_fix_roam_v35_alias.sql` |
| — | Backend | `supabase db push` fails 28P01 / password authentication failed | Supabase CLI pgx driver cannot authenticate when the DB password contains URL-special characters (upstream supabase/cli#5175) | Reset DB password to alphanumeric + `-`, `_`, `.`; re-run `supabase link` + `db push --include-all` | — |
| 2026-10 | Backend | Tag graph migration conflicts with `url_tags` | New `url_tags` schema collided with a legacy empty `url_tags` table (TEXT `tag` column) | `20260919000000_drop_legacy_url_tags.sql` drops the legacy shape (guarded) before the tag-graph migration runs | `20260919000000_drop_legacy_url_tags.sql` |
| — | Web | Silent broken follow button | A dead placeholder `web/src/components/FollowButton.tsx` (hardcoded `isFollowing=false`) shadowed the real `app/u/[username]/FollowButton.tsx` | Deleted the placeholder; Hard Rule 1.7 forbids duplicate component filenames | — |
| — | All | Accidental production deploys | Commit messages containing `[deploy]` triggered deploys, causing multiple production incidents | Removed the trigger; Hard Rule 1.1 rejects `[deploy]` / `[ship]` / `[prod]` / `[release]` tags | — |
| 2026-10-10 | CI | Rules Check workflow always "cancelled" — rule enforcement never ran | Both `rules` and `verify-roam-static` jobs shared one `cancel-in-progress` concurrency group, so one cancelled the other on every run | Distinct concurrency group per job; dropped the non-CI-safe `validate-env.mjs` step; `check-rules.mjs` now skips test files; fixed all outstanding `as any`/empty-catch violations the check had been silently missing | — |
| 2026-10-10 | CI | secrets-scan workflow failed on every push | `betterleaks/betterleaks-action` repo doesn't exist (Betterleaks ships a CLI, not an Action); the config also used the removed `filter.*` namespace and an unpublished `:v2` image tag | Run the CLI via Docker `ghcr.io/betterleaks/betterleaks:v2.0.0-rc.2`; migrated `.betterleaks.toml` to v2 syntax (`[extend] useDefault`, top-level `matchesAny`/`containsAny`/`entropy`) | — |
| 2026-10-10 | Android | CI failed: `sdkmanager tools` "Failed to find package 'tools'" | Google removed the deprecated `tools` SDK package; `android-actions/setup-android@v3` installs it by default | Override `packages: platform-tools` | — |
| 2026-10-10 | Android | `./gradlew` failed: "Could not find or load main class GradleWrapperMain" | An Oct 2026 repo migration re-encoded binary files as UTF-8 text, corrupting the committed `gradle-wrapper.jar` | Replaced with the valid Gradle 9.8.0 wrapper JAR; `.gitattributes` marks `*.jar` (and other binaries) as binary to prevent re-corruption | — |
| 2026-10-10 | Android | CI failed: "File google-services.json is missing" | Firebase `google-services.json` is a gitignored secret; the Google Services plugin hard-fails without it | Skip Android lint/compile in CI when `google-services.json` is absent (they run locally where the secret exists) | — |
| 2026-10-10 | Extension | CI test failed: check-rules "honors the allowlist file" | The test wrote `.agent-rules-allowlist` but `check-rules.mjs` reads `.rules-allowlist` | Fixed the test to write the correct filename | — |
| 2026-11-03 | Backend | `home_stats()` timed out (57014); telemetry widget showed zeros | `urls` (~1M rows); `home_stats()` ran COUNT/SUM sequential scans on every call, exceeding `anon`'s 3s `statement_timeout` | `20261103000008_fix_home_stats_perf.sql` cached aggregates in `home_stats_snapshot` for O(1) reads, refreshed hourly by cron | `20261103000008_fix_home_stats_perf.sql` |
| 2026-11-04 | Backend | Badge icons mojibake — 106 of 335 badge definitions garbled | Badge seed SQL saved with mixed encoding; multi-byte emoji mangled into CP1252/Latin-1 sequences | `20261104000000_badge_icon_mojibake_repair.sql` idempotent UPDATEs restore each slug's icon to the correct emoji | `20261104000000_badge_icon_mojibake_repair.sql` |
| 2026-11-08 | Backend | Submitting anything that is not a URL failed with the client's generic "Something went wrong — please try again"; `ROAM-ANDROID-P` held 80 such events, none with a stack | `submit-url` called `normalizeUrl()` unguarded. `_shared/normalise.ts` throws on anything that is not an absolute http(s) URL, so input like `test@roamtheweb.app` escaped `Deno.serve` as a 500 — and the `if (!normalizedUrl) return 400` beside it was unreachable, since the call throws instead of returning falsy | Handler catches and answers `400 { error }`, matching `scrape-url` | `1ad29d4c` |

| 2026-11-09 | Backend | XP and levels stopped moving; no error reached the client | `award_xp()` declares `RETURNS TABLE(new_xp_total, new_level, xp_awarded)` and then ran `RETURN QUERY SELECT * FROM public.apply_xp(...)`, whose result columns carry the same three names — one namespace, two candidates, so every call raised `42702 column reference "xp_awarded" is ambiguous` and awarded nothing. `game-action` logs the failure as a warning, so callers saw success — every call failing since `20261103000002_unify_xp_badges.sql` landed on 2026-11-03. Found while sweeping `function_logs` on 2026-11-09 | `20261109030000_fix_award_xp_ambiguous_column.sql` aliases the `apply_xp` call and qualifies each column; `apply_xp` unchanged | `20261109030000_fix_award_xp_ambiguous_column.sql` |

| 2026-11-27 | Backend | Five production users were served a URL by a verification step; each got one `seen_urls` row and a refreshed 24 h domain cooldown | `scripts/verify-roam-rpc.mjs` resolves its target from the root `.env`, which points at production, and every probe is a real `roam()` call, so a plan step that named it as post-migration verification wrote to production with no prompt and no dry-run | `--allow-writes` is required whenever the resolved ref is production (refused otherwise, before any call); `--static-only` runs the four shape guards without probing; `deploy.yml` and `deploy-staging.yml` pass the flag | #164 |


Dates shown as `2026-08` (month only) or `—` (date not recorded). Fix references the migration file or commit that resolved the incident where known.

## Sentry ↔ GitHub tracking

Every unresolved Sentry group should have an open GitHub issue, and every
`sentry`-labelled issue should track a live group. Three pieces keep that true:

| Piece | Direction | Trigger |
|---|---|---|
| `supabase/functions/sentry-webhook` | Sentry → GitHub | Sentry issue webhook: files an issue, or reopens and comments on a `regressed` one |
| `.github/workflows/sentry-issue-sync.yml` | GitHub → Sentry | A `sentry`-labelled issue is closed or reopened |
| `.github/workflows/sentry-reconcile.yml` + `scripts/sentry-reconcile.mjs` | Both sides read-only; files on request | Mondays 07:00 UTC, plus manual `workflow_dispatch` |

Sentry's issue webhooks fire on state *changes* only (`created`, `resolved`,
`assigned`, `archived`, `unresolved`). A group that stays `unresolved` after its
tracker is closed keeps firing and emits no webhook at all, so the bridge never
reopens the issue: the error goes quiet on GitHub while it is still live. That is
how #85 sat closed while `ROAM-SUPABASE-2` was still firing. Mirroring the close
makes the two states agree, so a later recurrence becomes a genuine `regressed`
transition — which the bridge already reopens and comments on.

### Weekly reconciliation

The Monday run is the drift detector. It **fails when a group and its tracker
disagree**, so a green run means every unresolved group has an open tracker. When
it is red:

```powershell
node scripts/sentry-reconcile.mjs --check          # the report the workflow printed
gh workflow run sentry-reconcile.yml -f file=true  # file/reopen the drifted groups
node scripts/sentry-reconcile.mjs --check          # now exits 0
```

`--file` posts a synthesized `action: created` payload to the same webhook Sentry
calls, so dedupe (`create` / `reopen` / `comment` / `skip`), the `sentry` label,
redaction, and enrichment all stay in `supabase/functions/sentry-webhook/normalize.ts`.
Re-running it is safe: a group whose tracker is already open is commented on or
skipped, never filed twice.

Never silence a red run with `|| true` — the non-zero exit is the entire signal.

### Configuration

Setup (Sentry custom integration, `?secret=` URL) lives in `supabase/README.md`.
What matters when something stops working:

| Name | Where it lives | Needed by | If missing |
|---|---|---|---|
| `SENTRY_AUTH_TOKEN` | repo secret | both workflows | job prints a notice and mirrors/files nothing |
| `SENTRY_WEBHOOK_SECRET` | repo secret **and** Supabase secret | reconcile `--file`; the bridge | `--file` falls back to reporting; the bridge answers `401 unauthorized` |
| `SUPABASE_URL` | repo secret | reconcile `--file` | no URL to post to; read from `vars.SUPABASE_URL`, falling back to `secrets.SUPABASE_URL` |
| `SENTRY_WEBHOOK_URL` | repo variable | override only | set it only if the function is not at `<SUPABASE_URL>/functions/v1/sentry-webhook` |
| `GITHUB_PAT` | Supabase secret | the bridge | issue creation fails with `502` |

Rotating `SENTRY_WEBHOOK_SECRET` means updating the Sentry integration URL as well
as both secrets — the secret travels in the URL's `?secret=` parameter, so a
half-done rotation silently stops filing.

### Failure modes

| Symptom | Cause | Action |
|---|---|---|
| `Sentry replied 404` (sync workflow) | group deleted or merged in Sentry | warning and exit 0 — nothing can be mirrored |
| `No sentry-issue marker in #N` | issue hand-labelled `sentry`, or its body was edited | file again through `--file`, or drop the label |
| `401 unauthorized` from the function | repo secret and Supabase secret have drifted apart | set both from one value; rotate together |
| `502` from the function | `GITHUB_PAT` missing or without `Issues: write` | rotate the token |
| Green run but a Sentry error has no issue | the group has not changed state since the integration was installed, so no webhook ever fired | run `--check`, then `--file` — this is the case the weekly run exists for |

When the behaviour here changes, change the workflow files and this section in the
same commit: the secrets table and the `--file` gate are what drift first.

## Migration rollbacks

Non-additive migrations (DROP, ALTER TYPE, …) must document a rollback here.

### 20261010000000_fix_moderation_audit_trigger.sql
- Change: Drops the legacy `trg_moderation_audit_log` trigger and its `fn_moderation_audit_log()` function (which forced `admin_id = auth.uid()` and therefore failed when moderation ran under the service role), and makes `moderation_audit_log.admin_id` nullable. The newer `trg_moderation_queue_audit` trigger (added in `20260501000001_moderation_audit_log.sql`) remains the single audit path.
- Rollback: Re-apply the `CREATE OR REPLACE FUNCTION fn_moderation_audit_log()` and `CREATE TRIGGER trg_moderation_audit_log …` definitions from `20260424000000_schema_improvements.sql`, backfill any NULL `admin_id` rows, then `ALTER TABLE moderation_audit_log ALTER COLUMN admin_id SET NOT NULL`.

### 20261016000000_drop_idx_urls_roam_hotpath.sql
- Change: Drops the orphaned `idx_urls_roam_hotpath` covering index on `public.urls` (~370 MB). It was built for an older `roam()` that filtered on `(approved, inactive, language, category_id)` and ordered by `roam_score_static DESC`; the current `roam()` (v35) uses `TABLESAMPLE SYSTEM(5)` plus inline random-weighted scoring and cannot use a B-tree index.
- Rollback: Re-create it from `20260712000000_performance_indexes_and_badge_scheduling.sql` — `CREATE INDEX IF NOT EXISTS idx_urls_roam_hotpath ON public.urls (approved, inactive, language, category_id, roam_score_static DESC) INCLUDE (id, url, title, description, og_image_url, subcategory_id, domain, wilson_score) WHERE approved = TRUE AND inactive = FALSE;`

### 20261016000001_replace_url_tags_surrogate_pkey.sql
- Change: Replaces the surrogate `id` UUID primary key on `public.url_tags` with the composite primary key `(url_id, tag_id)`. `url_tags.id` is never referenced (no FKs, no code reads it); the natural key is `(url_id, tag_id)`, which already has a UNIQUE constraint. Drops the ~43 MB `url_tags_pkey` index and the `id` column.
- Rollback: `ALTER TABLE public.url_tags DROP CONSTRAINT url_tags_pkey; ALTER TABLE public.url_tags ADD COLUMN id UUID NOT NULL DEFAULT gen_random_uuid(); ALTER TABLE public.url_tags ADD PRIMARY KEY (id); ALTER TABLE public.url_tags ADD CONSTRAINT url_tags_url_id_tag_id_key UNIQUE (url_id, tag_id);`

### 20261024000000_home_stats.sql
- Change: Adds `public.home_stats()`, a SECURITY DEFINER SQL function returning one row of aggregate counters (`total_users`, `total_ratings`, `active_urls`, `active_tags`, `total_serves`) for the marketing homepage and `/stats` page. Grant is limited to `anon` and `authenticated`; row-level data is never exposed.
- Rollback: `DROP FUNCTION IF EXISTS public.home_stats();`

### 20261103000009_serve_telemetry_hygiene.sql
- Change: Replaces the broken `urls.serve_count`-based serve telemetry with a lifetime counter (`serve_counter`) maintained by a rollup-before-prune job, and adds a daily hygiene job (`over_served_unrated`). Re-points the nightly `delete-old-seen-urls` cron to `rollup_seen_urls_and_prune()`, makes the `enforce_seen_url_cap` trigger fold evicted rows into the counter, re-sources `home_stats().total_serves` to `serve_counter.total_serves + COUNT(seen_urls)`, and adds a `refresh-over-served-unrated` cron (04:00 UTC).
- Rollback: `DROP TABLE IF EXISTS public.serve_counter, public.over_served_unrated; DROP FUNCTION IF EXISTS public.rollup_seen_urls_and_prune(), public.refresh_over_served_unrated(integer);` then restore `refresh_home_stats()` from `20261103000008_fix_home_stats_perf.sql`, restore `enforce_seen_url_cap()` from `20260506000004_seen_urls_cap.sql`, re-point the `delete-old-seen-urls` cron back to `DELETE FROM public.seen_urls WHERE seen_at < NOW() - INTERVAL '30 days'`, and `SELECT cron.unschedule('refresh-over-served-unrated');`.
- Related incident: `2026-11-03` `home_stats()` timed out (57014).

### 20261103000010_moderation_queue_category_id.sql
- Change: Adds `category_id` (pillar) to `moderation_queue` so pillar-level submissions are preserved end-to-end; previously `submit-url` only stored `subcategory_id`, so clients sending a top-level `category_id` (web, extension, Android thumbs-up) had it silently dropped and landed in discovery as uncategorized.
- Rollback: None required — additive (`ALTER TABLE ... ADD COLUMN`). To reverse: `ALTER TABLE public.moderation_queue DROP COLUMN category_id;`

### 20261104000000_badge_icon_mojibake_repair.sql
- Change: Idempotent UPDATEs restoring each garbled badge slug's icon to the correct emoji (106 of 335 badge definitions were mangled from mixed CP1252/Latin-1 seed encoding).
- Rollback: None required — idempotent data repair. Related incident: `2026-11-04` Badge icons mojibake.

### 20261104000010_restore_weekly_challenge_warrior_badge.sql
- Change: Re-inserts the dropped "Complete 5 weekly challenges" badge under the unique slug `weekly-challenge-warrior` (category `curiosity`) after the original `weekly-warrior` slug was already taken by the streaks badge.
- Rollback: None required — additive (`INSERT ... ON CONFLICT (slug) DO NOTHING`). To reverse: `DELETE FROM public.badges WHERE slug = 'weekly-challenge-warrior';`

### 20261109160000_interest_mode_and_atomic_replace.sql
- Change: Adds `user_settings.interest_mode` (`'pillars'`/`'topics'`, default `'pillars'`, CHECK-constrained) and `replace_user_interests(p_mode, p_pillar_ids, p_topic_ids)`, the single writer for `user_categories`. Replaces a save that was a delete request followed by an insert request, and a mode that was inferred from row shape (issue #121). The backfill sets `'topics'` for every user whose rows already carried a `subcategory_id` — the exact rule the clients inferred from — so `roam()` serves identically on deploy.
- Rollback: None required — additive. To reverse: `DROP FUNCTION IF EXISTS public.replace_user_interests(text, uuid[], uuid[]);` then `ALTER TABLE public.user_settings DROP COLUMN interest_mode;`. Clients must also be rolled back in the same window, or they will call a function that no longer exists; the rows themselves are untouched, so no data is lost.

### 20261104000020_approval_copy_catalog_to_database.sql
- Change: Rewords the moderation decision notification body from "...was approved and is now in the catalog." to "...was approved and is now in the database." for consistency across the in-app notification and transactional approval email.
- Rollback: Restore the prior body wording in `public.notify_on_moderation_decision()` (replace "the database." with "the catalog." in the approved branch).

### 20261104000030_walkthrough_completed.sql
- Change: Adds `profiles.walkthrough_completed_at timestamptz` and backfills existing accounts to `created_at` so they skip the scripted onboarding walkthrough.
- Rollback: None required — additive (`ALTER TABLE ... ADD COLUMN IF NOT EXISTS` + UPDATE). To reverse: `ALTER TABLE public.profiles DROP COLUMN walkthrough_completed_at;`

### 20261107184451_url_failure_tracking.sql
- Change: Adds `public.url_failure_reports` (primary key `(url_id, user_id)`) and the `report_url_failures(jsonb)` SECURITY DEFINER RPC, plus `urls.inactive_since` maintained by `handle_urls_inactive_since()` so the 500-retirements-per-day cap is a single indexed query. Also dedupes `url_reports` and adds the unique `(url_id, user_id)` index that the `report-url` upsert now depends on, and schedules `delete-old-url-failure-reports` (03:30 UTC, 180-day purge). Replaces the deleted `log-failed-urls` Edge Function.
- Rollback: Redeploy the pre-upsert `report-url` first — it fails with "no unique or exclusion constraint matching the ON CONFLICT specification" the moment `uq_url_reports_url_user` is dropped. Then: `DROP FUNCTION IF EXISTS public.report_url_failures(jsonb); DROP TABLE IF EXISTS public.url_failure_reports; DROP TRIGGER IF EXISTS trg_urls_inactive_since_ins ON public.urls; DROP TRIGGER IF EXISTS trg_urls_inactive_since ON public.urls; DROP FUNCTION IF EXISTS public.handle_urls_inactive_since(); ALTER TABLE public.urls DROP COLUMN IF EXISTS inactive_since; DROP INDEX IF EXISTS public.uq_url_reports_url_user; SELECT cron.unschedule('delete-old-url-failure-reports');`
- Irreversible: the `url_reports` dedupe deletes duplicate rows. They are not recoverable; only write this migration off if the retired pairs can be re-collected from clients.

### 20261109060000_roam_v38_prefetch_skips_state.sql
- Change: Adds `public.mark_url_seen(url_id, cool_domain)` (the single definition of "a serve happened": the `seen_urls` upsert plus the 24 h domain cooldown) and `public.roam_prefetch(user, count, exclude_domains, category, subcategory)`, which sets the transaction-local GUC `roam.prefetch` and loops `roam()` accumulating returned domains. `roam()` keeps its six-argument signature, so the gate is a `CREATE OR REPLACE` — the OID and the existing grants survive and no second overload can appear. Prefetch stops consuming discovery state (issue #122).
- Rollback: Re-apply the `roam()` body from `20261109043000_roam_v37_bounded_exhaustion.sql`, then `DROP FUNCTION IF EXISTS public.roam_prefetch(uuid, integer, text[], uuid, uuid); DROP FUNCTION IF EXISTS public.mark_url_seen(uuid, boolean);`. **Deploy the Edge Function first in that direction**: the current `roam` function calls `roam_prefetch`, which 503s every prefetch until it is redeployed. The clients swallow that, so the failure mode is an empty prefetch buffer, not a broken serve.
- Related: `docs/API.md` (`roam`, `roam_prefetch()`, `mark_url_seen()`), `docs/ALGORITHM.md` §9.

### 20261109120000_retire_engagement_metrics.sql
- Change: Retires the engagement metrics. Drops `trg_seen_urls_engagement_pair_scores`, `update_pair_scores_from_engagement()`, `idx_seen_urls_engagement`, and `report_engagement()` (defensive `IF EXISTS`: that RPC shipped in `20261109070000` (#126) but was never applied to any project — `supabase migration list` shows no remote version — and its file is deleted with this change). `seen_urls.dwell_ms`/`skipped` are kept and marked deprecated: both are permanently NULL, because their only writer was an RLS-blocked client UPDATE, so the trigger and `roam()`'s seven `skipped = TRUE` filters were inert. Nothing reads them.
- Rollback: Recreate the trigger and function from `20260708000004_interest_pair_scores_v2.sql` and the index from `20260708000003_seen_urls_engagement.sql`, then restore the Edge Function and the extension plumbing from git history. No data is lost by design — the columns were never written.
- Related: `supabase/CHANGELOG.md`, `docs/API.md` (`mark_url_seen`), `extension/CHANGELOG.md`.

### 20261109130000_user_exhaustion_state.sql
- Change: Adds `public.user_exhaustion_state` (PK `(user_id, scope_key)`; `reason` CHECK `pool_empty|cooldown|filters`; `available_later` permitted only when `reason = 'cooldown'`; `notified_at` for the nudge), its partial index `idx_user_exhaustion_state_unnotified`, RLS with a single owner-`SELECT` policy and deliberately no write policy, and `public.record_exhaustion(UUID, TEXT, TEXT, TIMESTAMPTZ)` (SECURITY DEFINER, 15-minute debounce, re-arms `notified_at` when the reason changes). Additive on its own, but `20261109140000` writes it and `20261109150000` drains it, so all three roll back together.
- Rollback: Reverse in migration order. `roam()` fails with `relation "public.user_exhaustion_state" does not exist` on the next empty serve if the table goes first, so restore the `roam()` body (see `20261109140000`), remove the notifier (see `20261109150000`), and only then `DROP TABLE IF EXISTS public.user_exhaustion_state; DROP FUNCTION IF EXISTS public.record_exhaustion(UUID, TEXT, TEXT, TIMESTAMPTZ);`.
- Related: `docs/API.md` (`record_exhaustion()`), `supabase/SCHEMA.md`.

### 20261109140000_roam_v39_exhaustion_reason.sql
- Change: `roam()` v39. The body is byte-identical to v38 apart from one block above the single `RETURN QUERY`: when the serve returns no row and the transaction-local `roam.prefetch` flag is not `on`, it classifies why and calls `record_exhaustion()`. `pool_empty` when the loose pool (seen-filter only) is empty; `cooldown` when the strict pool is empty but the loose pool is not and the user has a live domain cooldown, with `available_later` set to the earliest such `cooldown_until`; `filters` otherwise (suppression, paywall, explicit exclusions). `scope_key` is `collection:<id>`, `subcategory:<id>`, `category:<id>` or `global`. A prefetch records nothing, because a prefetch is not a serve (issue #122). The six-argument signature is unchanged, so `CREATE OR REPLACE` keeps the OID and the grants and cannot create a second overload.
- Rollback: `CREATE OR REPLACE` the body from `20261109060000_roam_v38_prefetch_skips_state.sql`. No client redeploy is needed in this direction: the edge function reads the reason back from `user_exhaustion_state` and falls back to the bare 404 body when no fresh row exists, which all three clients already handle.
- Related: `docs/API.md` (`roam`).

### 20261109150000_notifications_discovery_exhausted.sql
- Change: Widens `notifications_type_check` to include `discovery_exhausted` (the eighth type) and adds `public.claim_exhaustion_notifications()` (SECURITY DEFINER, `service_role` only), which marks rows notified and inserts the notifications in one statement so a retry cannot double-notify. Ships with the `cron-exhaustion-notify` Edge Function (`0 16 * * *`, daily 16:00 UTC, `supabase/config.toml`). Push and in-app only: `discovery_exhausted` is absent from `EMAIL_NOTIFICATION_TYPES` in `push-notify/index.ts`, and the body is always non-empty because `push-notify` rejects an empty one.
- Rollback: Delete the rows before narrowing the CHECK, or the `ADD CONSTRAINT` fails. `DELETE FROM public.notifications WHERE type = 'discovery_exhausted'; SELECT cron.unschedule('cron-exhaustion-notify'); DROP FUNCTION IF EXISTS public.claim_exhaustion_notifications();` then restore `notifications_type_check` with the seven types from `20260805000000_challenge_system.sql`, and `supabase functions delete cron-exhaustion-notify --project-ref <ref>`.
- Irreversible: the notification rows go with the claim (`notified_at`), so re-applying notifies those users a second time.

### 20261125014457_tag_affinity.sql
- Change: Adds `public.subcategory_tag_affinity` (PK `(subcategory_slug, tag_id)`, FKs to `subcategories(slug)` and `tags(id)`, `url_count` / `tag_count` / `weight` with `tag_count <= url_count`), its two indexes, RLS and the usual public-read / admin-write policies. It is the onboarding prior's source and replaces `subcategory_tag_mapping` for that job (issue #147). The rows are generated by `scripts/tag-graph-derive.mjs` into `20261125014459_seed_tag_affinity.sql`; this migration is only the shape.
- Rollback: `DROP TABLE IF EXISTS public.subcategory_tag_affinity;` It is read by `user_tag_prior()`, so drop the three readers from `20261125150143` first (`user_tag_profile`, `user_tag_weight_map`, `user_tag_prior`), or the serve path keeps a join that no longer resolves. Nothing else references the table.
- Related: `supabase/SCHEMA.md`, `supabase/CHANGELOG.md`.

### 20261125014459_seed_tag_affinity.sql
- Change: GENERATED data seed. `INSERT INTO public.subcategory_tag_affinity (subcategory_slug, tag_id, url_count, tag_count, weight)` 667 corpus-derived rows; `GENERATED FILE - do not edit by hand`, produced by `scripts/tag-graph-derive.mjs`. The table itself is created by `20261125014457`; this migration only adds data. Reversible.
- Rollback: remove exactly the seeded rows; the table stays. `DELETE FROM public.subcategory_tag_affinity;` The table is corpus-derived and regenerable by `node scripts/tag-graph-derive.mjs` (re-applying this generated migration restores it); a full table drop is the `20261125014457` rollback, not this one. `user_tag_prior()` reads the table, so roll back the seed before dropping the table.
- Related: `supabase/SCHEMA.md`, `supabase/CHANGELOG.md`, `scripts/tag-graph-derive.mjs`.

### 20261125014502_seed_tag_relations_derived.sql
- Change: GENERATED data seed. `INSERT INTO public.tag_relations (from_tag_id, to_tag_id, relation, weight) SELECT f.id, t.id, 'related_to', v.weight ...` 714 derived co-occurrence edges (`relation = 'related_to'`), pairs `MINUS` every pair the curated starter graph already holds in either direction; `GENERATED FILE - do not edit by hand`, produced by `scripts/tag-graph-derive.mjs`. Additive; `public.tag_relations` is not created or dropped here. Reversible.
- Rollback: delete only the derived edges; do NOT drop `public.tag_relations`, which also holds curated edges. The only non-obvious part: 8 curated edges share `relation = 'related_to'` (from `20261008000003_seed_tag_relations.sql`: film/television, neuroscience/artificial-intelligence, neuroscience/psychology, genetics/medicine, climate-science/environmental-sustainability, literature/poetry, physics/quantum-computing, economics/personal-finance) and must survive. This migration inserts only `(from, to)` pairs not already present in either direction, so its `(from_tag_id, to_tag_id, relation)` keys are disjoint from the 8 curated keys; delete exactly this generated set (the `VALUES` list in `20261125014502_seed_tag_relations_derived.sql`, or `node scripts/tag-graph-derive.mjs` to regenerate it) with `relation = 'related_to'`, i.e. reverse exactly this generated insert — `DELETE FROM public.tag_relations WHERE relation = 'related_to' AND (from_tag_id, to_tag_id) IN (<the from/to tag-id pairs this migration inserts>)`, resolving `from_slug`/`to_slug` from this file's `VALUES` via `public.tags`, the same joins the `INSERT` uses — which removes only this migration's rows and leaves the 8 curated rows (and every other edge) untouched. Leave `weight` untouched on the 8 curated rows.
- Related: `supabase/SCHEMA.md`, `supabase/CHANGELOG.md`, `scripts/tag-graph-derive.mjs`, `20261008000003_seed_tag_relations.sql`.

### 20261125014504_widen_url_attributes.sql
- Change: Non-additive. Drops the four enum CHECKs on `public.url_attributes` by `pg_constraint` lookup, converts `tone` from `TEXT` to `TEXT[]`, and re-adds the four constraints with the tagger's vocabulary (`advanced`, `reference` / `gallery`, a `reference` depth, twelve tone words). 100 % of the 977,745 offline attribute rows failed the old constraints — `tone` was always a JSON array — which is why `url_attributes` holds 0 rows in production.
- Rollback: convert the type back first, then restore the original CHECKs from `20261008000000_tag_graph_schema.sql:74-81`. The cast keeps only the first element, so copy the column out before reverting if rows exist; in production the table is empty and the step is a no-op.
  ```sql
  ALTER TABLE public.url_attributes ALTER COLUMN tone TYPE TEXT USING (tone[1]);
  ```
- Related: `supabase/CHANGELOG.md`, `supabase/SCHEMA.md`.
### 20261125150142_user_tag_signal_writers.sql
- Change: Additive. Adds `public.user_tag_signal(p_user, p_url, p_delta)` (SECURITY DEFINER, `service_role` only) plus one trigger function per source table, and attaches `trg_ratings_tag_signal` (INSERT/UPDATE/DELETE), `trg_saved_urls_tag_signal` (INSERT/DELETE) and `trg_share_events_tag_signal` (INSERT/DELETE) — the first writers `user_tag_weights` has ever had. A delta is spread across the URL's tags, each weight is floored at 0, and `signal_count` increments on every action. Serves are deliberately excluded (D4).
- Rollback: drop the triggers, then the functions. Weights already written stay readable and keep decaying, so clear them only if the feature is being removed as well.
  ```sql
  DROP TRIGGER IF EXISTS trg_ratings_tag_signal      ON public.ratings;
  DROP TRIGGER IF EXISTS trg_saved_urls_tag_signal   ON public.saved_urls;
  DROP TRIGGER IF EXISTS trg_share_events_tag_signal ON public.share_events;
  DROP FUNCTION IF EXISTS public.ratings_tag_signal();
  DROP FUNCTION IF EXISTS public.saved_urls_tag_signal();
  DROP FUNCTION IF EXISTS public.share_events_tag_signal();
  DROP FUNCTION IF EXISTS public.user_tag_signal(UUID, UUID, NUMERIC);
  -- optional: DELETE FROM public.user_tag_weights;
  ```
- Related: `docs/API.md` (`user_tag_signal()`), `supabase/SCHEMA.md`, `supabase/CHANGELOG.md`.

### 20261125150143_user_tag_prior_decay_profile.sql
- Change: Additive, read-time only — nothing is written. Adds `user_tag_prior(uuid)` (the user's subcategories/pillars mapped through `subcategory_tag_affinity`, divided by the number of interests, capped at 1.0), `user_tag_weight_map(uuid)` (0.95/week decay, one-hop `tag_relations` neighbours at half weight × edge weight, prior at half weight) and `user_tag_profile(uuid, int)` (ranked, refuses a cross-user read with `42501`).
- Rollback: `DROP FUNCTION IF EXISTS public.user_tag_profile(UUID, INT); DROP FUNCTION IF EXISTS public.user_tag_weight_map(UUID); DROP FUNCTION IF EXISTS public.user_tag_prior(UUID);` Nothing else calls them until `roam()` v41 lands (tag-rollout T11). Once v41 calls the map, restore v40's body first, or every serve fails to resolve the function. No data is lost: `user_tag_weights` is untouched, and dropping `subcategory_tag_affinity` requires dropping the prior first.
- Related: `docs/API.md`, `supabase/SCHEMA.md`, `supabase/CHANGELOG.md`.

### 20270101000001_roam_v43_cross_pillar_allowance.sql
- Change: Replaces the `roam()` body with v43, which lets at most 5% of serves per user-day come from a one-hop adjacent tag outside the pillars a user chose (#159, owner ruling 2026-12-23). The cap reads the current UTC day from `seen_urls.seen_at`, which keeps 30 days, so no table or column changed and no counter is stored. Signature, grants and OID are unchanged; `roam_prefetch()` inherits the rule because it calls `roam()` under the `roam.prefetch` GUC.
- Rollback: Re-apply the previous body with `CREATE OR REPLACE FUNCTION public.roam(...)` — v42 from `20261219000005_roam_v42_tag_adjacency.sql` (tag branch), or v39 from `20261109140000_roam_v39_exhaustion_reason.sql` on `main`. Nothing here writes a table, so a reversal loses no data; the next serve after the replacement is in-pillar again.
- Related: `docs/ALGORITHM.md` §10, `supabase/CHANGELOG.md`, issue #159.

## Store rollback: Play (Android)

A bad Android build reaches users only through a Play track. Halt the rollout first, then decide
whether the fix is a new upload or a server-side change - a store rollback is almost never a revert.
Play never lets a lower `versionCode` back onto a track, so "rolling back" means either halting the
rollout that is in flight or shipping a build with a higher code.

### Halt a rollout in flight

Do this before anything else once a release is confirmed bad.

1. Play Console -> the app -> **Production** -> **Release** -> the release's **Overview**, then
   choose **Halt rollout**. Users who already received the build keep it; nobody new does. A halted
   rollout can be resumed if the report turns out to be wrong.
2. If the build is not yet in production but is in **Testing** (internal or closed), halt it there
   instead; nothing has reached production, so no production step is needed.
3. Record the halt in the incidents table below with the version code, the time and the reason.
4. Read the crash and error volume in Sentry for the `ROAM-ANDROID` project for the window, so the
   decision about a follow-up build rests on the same data everyone else is acting on.

### Staged percentage rollback

Play publishes to a percentage of users, and that number is the lever: lower it, do not try to
un-ship.

1. Play Console -> **Production** -> **Release** -> **Edit release**, lower the staged rollout
   percentage (for example 100 % to 20 % or 5 %), and roll it out again. The app is unchanged; the
   reach of the bad build is.
2. Raising it again is a second edit to the same release. It is safe because no new artifact is
   uploaded and the `versionCode` does not change.
3. To stop serving the build at all, halt (above) instead of setting 0 %: a halted rollout is a
   state Play records, and a 0 % rollout is not.
4. The replacement build carries the next `versionCode`, never the same one. A new upload is
   `versionCode + 1` on every try - Play refuses a code that already exists.

### Withdraw a release from users

There is no "delete from users' phones". What "withdraw" means for Roam is:

- **Stop new installs and updates.** Halt the rollout, then either unpublish the release or publish
  a higher-code build without the bad change. Unpublishing removes the app from Play search and from
  new installs of the current listing; it does not remove it from a device that already has it.
- **Fix it server-side where the cause is server-side.** Discovery, ratings, submission and
  notification all read the database and Edge Functions. A rollback there reaches every installed
  build at once, with no store step: the migration rollbacks below are the path for that, and they
  apply to an install that has not been updated yet exactly as they apply to a fresh one.
- **Tell the user, not the store.** The in-app changelog and the support channel carry the
  explanation; a store listing edit does not reach a device that already updated.

### Data compatibility with 1.7.0

The claim this release depends on is that a device running 1.7.0, 1.7.1 or 1.7.2 reads the same
server, and that rolling the server back a step does not strand any of them. As of 1.7.2 (39):

- **No migration has landed since 2026-11-27** (`a34a89de`), which is before 1.7.0 shipped on
  2026-12-21. Measured with `git --no-pager log --format="%h %ad %s" --date=short 2cc90b09..HEAD --
  supabase/migrations/`, which returned nothing. 1.7.0, 1.7.1 and 1.7.2 therefore run against one
  schema.
- **The Android client's RPC surface did not change after 1.7.0.** The diff of
  `android/app/src/main/java` from the 1.7.0 bump (`2cc90b09`) to `main` (`0e772ffb`) changes no
  `rpc(` call, so there is no PostgREST function signature that only the newer build uses.
- **1.7.1 and 1.7.2 changed what the app draws and how it is built, not what it asks for.** 1.7.1
  replaced the launcher icon and fixed two reporting paths; 1.7.2 changed the icon again and moved
  the Gradle wrapper.
- **What follows.** Halting a 1.7.2 rollout leaves 1.7.0 and 1.7.1 devices working against the same
  server, because nothing on the server was added for them to miss. The reverse - a server rollback
  that strands a newer app - is bounded by the migration list above: roll back no lower than
  `20261127232021_prune_expired_domain_cooldowns.sql` and every shipped 1.7.x build still has its
  functions.
- **Owner to confirm:** that Play Console behaves as described at the halt and percentage steps, and
  which build is currently the live production base. Both are inside Play Console and cannot be
  checked from this tree.

## How to cut an entry

When to write an entry:

- Every production incident (user-facing discovery, submission, authentication, or data-integrity failure) gets an incidents-table row.
- Every non-additive migration (`DROP`, `ALTER TYPE`, column removal, etc.) gets a Migration rollbacks entry with a Change and a Rollback.
- Additive migrations may be documented here for traceability but do not require a rollback.

Required fields (incidents table):

| Field | What to include |
|---|---|
| Date | `YYYY-MM-DD`; `2026-08` if only the month is known; `—` if not recorded |
| Surface | `All`, `Android`, `Backend`, `CI`, `Web`, or `Extension` |
| Symptom | What users or operators observed |
| Root cause | The underlying cause, with migration/function names and SQLSTATE codes where relevant |
| Resolution | What fixed it, with migration filenames |
| Fix | The migration file or commit hash that resolved it, or `—` |

Required fields (migration rollbacks):

- `### <migration filename>` heading
- `- Change:` what the migration does
- `- Rollback:` exact steps to reverse it, or "None required — additive" plus a reverse command
- `- Related incident:` (optional) links to the incidents-table row by date

Process:

1. Open the incident as soon as severity is confirmed (P0/P1: within the response SLA).
2. Fix the issue and merge the fix PR.
3. Add the RUNBOOK entry in the same PR or a fast-follow docs PR.
4. For P0/P1, file the post-incident review as a comment on the fix PR (see Operational framework).

Severity and escalation are defined in the Operational framework section above; Hard Rules are listed in the Hard Rules section above.

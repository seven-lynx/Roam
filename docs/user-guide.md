# Roam user guide

**Status:** current
**Last Updated:** 2026-12-21

This guide documents one repository: Roam, a web-discovery platform at
https://github.com/seven-lynx/Roam.git. It is written for a human who wants to
run, operate, or build on the repository. Everything here traces to a file and
line in the checkout or to a command actually run against it.

Source checkout: `<repo-root>`, branch `feat/02-rel`, last commit
`2cc90b09` (2026-12-21 15:00:07 -0500).

## Table of contents

- [1. What this tool is](#1-what-this-tool-is)
- [2. Install and requirements](#2-install-and-requirements)
- [3. Quick start](#3-quick-start)
- [4. Concepts and data model](#4-concepts-and-data-model)
- [5. Command reference](#5-command-reference)
- [6. Configuration and environment](#6-configuration-and-environment)
- [7. Input and output formats](#7-input-and-output-formats)
- [8. Typical workflows and recipes](#8-typical-workflows-and-recipes)
- [9. Errors and troubleshooting](#9-errors-and-troubleshooting)
- [10. Limits, guarantees and caveats](#10-limits-guarantees-and-caveats)
- [11. For skill authors](#11-for-skill-authors)
- [12. Proof appendix](#12-proof-appendix)

---

## 1. What this tool is

Roam is a web-discovery platform: a user presses one button and lands on a
random, interest-matched, human-curated URL, with no feed, no infinite scroll,
and no algorithm that optimizes for engagement time (README.md:1-5).
It is a spiritual successor to StumbleUpon.

- **Who it is for**: end users on three surfaces (browser extension, Android
  app, web portal), plus moderators and seeders who curate the URL pool.
- **What it is not**: it is not a search engine, not a feed, and not a
  recommendation engine that maximizes session time (README.md:5).
- **License**: dual licensed. MIT for open-source and personal use
  (LICENSE:1-3, "MIT License, Copyright (c) 2026 7Lynx"); a commercial license
  is required for commercial deployments, white-label, or closed-source use
  (COMMERCIAL_LICENSE.md, README.md "License").
- **Repository**: https://github.com/seven-lynx/Roam.git (verified with
  `git remote -v`).
- **Version**: no single repo version. Components version independently:
  - Browser extension 0.6.0 (extension/package.json:3, extension/manifest.json:4)
  - Web app 0.1.0 (web/package.json:3)
  - Android app 1.6.0, versionCode 36 (android/app/build.gradle.kts:41-42);
    `feat/02-rel` bumps this to 1.7.0, versionCode 37
  - Discovery RPC `roam()` at v39 (docs/API.md; latest migration
    supabase/migrations/20261109140000_roam_v39_exhaustion_reason.sql)

## 2. Install and requirements

Prerequisites (README.md "Development setup"):

- Node.js 20 or newer, pnpm 10 or newer.
- Supabase CLI for the backend: `npm install -g supabase`.
- Android Studio Ladybug or newer for the Android app.
- Deno 2 for Edge Functions (supabase/config.toml `[edge_runtime] deno_version = 2`).

Versions measured on this machine: node v24.24.0, pnpm 10.33.2, git
2.54.0.windows.1, Supabase CLI 2.120.0.

Per-package runtimes:

- **Web**: Next.js 16.2.4, React 19.2.4, TypeScript, Tailwind CSS 4
  (web/package.json, web/README.md). Deployed on Vercel.
- **Extension**: TypeScript + esbuild, Chrome MV3 + Firefox MV3, Supabase JS
  (extension/package.json, extension/build.mjs).
- **Android**: Kotlin + Jetpack Compose; minSdk 26 (Android 8.0), targetSdk 36,
  compileSdk 36, applicationId app.roam.android (android/app/build.gradle.kts:33-38).

Install commands (README.md):

```bash
cd extension && pnpm install && pnpm build   # -> dist/ (Chrome), dist-firefox/ (Firefox)
cd web && pnpm install && pnpm dev            # localhost:3000
```

Check the install works (run here, read-only, exit 0):

```
<repo-root>\extension> pnpm typecheck
> roam-extension@0.6.0 typecheck <repo-root>\extension
> tsc --noEmit
```

`pnpm typecheck` runs `tsc --noEmit` and exits 0, which proves the extension
TypeScript compiles.

## 3. Quick start

The smallest end-to-end path is the browser extension (README.md):

1. `cd extension && pnpm install`
2. `pnpm build` (Chrome, writes `dist/`; `pnpm build -- --firefox` writes
   `dist-firefox/`)
3. Load unpacked:
   - Chrome: `chrome://extensions` -> Developer mode -> Load unpacked -> `dist/`
   - Firefox: `about:debugging` -> This Firefox -> Load Temporary Add-on ->
     `dist-firefox/manifest.json`
4. Click the Roam button, or press the shortcut Ctrl+Shift+R
   (extension/manifest.json `commands.roam.suggested_key`), to fetch and land on
   a page.

Web quick start (README.md): create `web/.env.local` with
`NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY`, then
`pnpm dev` (localhost:3000).

Backend quick start (README.md): `supabase login`,
`supabase link --project-ref YOUR_PROJECT_REF`, `supabase db push`,
`supabase functions deploy`.

The read-only command run and quoted in this guide is `pnpm typecheck` above
(exit 0). No build or dev server was started during this research, because those
would write `dist/` or `.next/`.

## 4. Concepts and data model

Key terms (docs/GLOSSARY.md, docs/ALGORITHM.md):

- **Discovery ("roam")**: serve the next page. The `roam()` plpgsql RPC scores
  candidate URLs and returns the best match.
- **Rating**: a user's up or down vote (value 1 or -1) on a served page.
- **Wilson score**: the statistical lower confidence bound (z=1.96) of a URL's
  up/down ratio; it ranks low-vote pages conservatively.
- **Seeder score**: an editorial quality boost set at ingest time (for example
  HN points / 1500).
- **Taste calibration**: a per-user, per-subcategory weight C, clamped to
  [0.4, 2.0], learned from ratings and stored in `user_interest_scores` /
  `user_category_scores`.
- **Freshness**: F = max(exp(-0.001*t), 0.2), where 0.7 applies when
  published_at is NULL.
- **Exploration bonus**: +0.15 for URLs with zero votes.
- **Domain cooldown**: 24 hours per domain after a discovery-mode serve. See the
  caveat in section 10: older docs say 30 minutes, but the current code says 24
  hours.
- **Auto-mute**: 30-day domain suppression after repeated downvotes.
- **Category pillar**: 8 categories; **subcategory** about 72. Focus mode
  narrows to one category; deep_dive mode to the top-3 subcategories; collection
  mode to one saved list.
- **XP / level / badge / streak / daily challenge / leaderboard**: the
  gamification economy. 335 badges across 11 categories.
- **Seeder**: a script under `scripts/` that fetches and normalizes URLs into
  `urls`.
- **Moderation**: a human review queue (`moderation_queue`) with an immutable
  audit log.

Where state lives on disk:

- **Authored (source)**: code in `web/`, `extension/`, `android/`, `supabase/`;
  the schema lives as numbered SQL in `supabase/migrations/` (202 files).
- **Derived** (computed at query time or by trigger): `wilson_score`,
  `roam_score_static` (precomputed on every vote), `profiles.xp_total`
  (re-derived as SUM of xp_log), `profiles.level` (calculate_level(xp_total)).
  Do not hand-edit these.
- **Gitignored / local-only** (.gitignore): node_modules/, .env, .env.local,
  dist/, dist-firefox/, .next/, most of scripts/* (an allowlist of 7 scripts is
  tracked), scripts/.cache/, android local.properties + keystore +
  google-services.json, storage/, artifacts/, assets/Screenshots/.
- **Reset / clean**: `supabase db reset` drops, re-migrates, and re-seeds per
  config.toml `[db.seed]`; `git clean -xdf` removes untracked build output; the
  extension build deletes its outdir first (extension/build.mjs
  `rmSync(outdir, ...)`).

Lifecycle, from seed to serve to rating:

```
seeders (scripts/*.mjs)
   |  fetch + normalize
   v
urls table  ----- roam() RPC scores candidates -----> served page
   |                                                     |
   |  trigger on vote                                    |  user rates 1 | -1
   v                                                     v
wilson_score / roam_score_static                    ratings (upsert on user,url)
```

## 5. Command reference

### Web scripts (web/package.json)

| Verb | Command | Notes |
|---|---|---|
| dev | `next dev` | localhost:3000 |
| build | `next build` | production build |
| start | `next start` | serve production build |
| lint | `eslint` | |
| test | `jest --watch` | interactive |
| test:ci | `jest --coverage --watchAll=false` | CI gate |
| record:screens | `node scripts/record-screens.mjs` | screenshots |
| record:storage-state | `node scripts/make-storage-state.mjs` | Playwright state |

### Extension scripts (extension/package.json)

| Verb | Command | Notes |
|---|---|---|
| build | `node build.mjs` | Chrome -> dist/ |
| dev | `node build.mjs --watch` | watch mode |
| test | `vitest run` | |
| test:watch | `vitest` | |
| typecheck | `tsc --noEmit` | exit 0 verified |

`extension/build.mjs` flags (header comment and lines 24-26): `--firefox`
(build dist-firefox/), `--watch` (watch mode), `--no-upload` (production build,
keep source maps local). No other flags exist.

### Android (README.md "Android app")

- `./gradlew assembleRelease` (APK)
- `./gradlew bundleRelease` (AAB)
- `./gradlew test` (JUnit)
- `./gradlew connectedAndroidTest` (needs an emulator)

Agent rule: do not run Gradle build or unit-test tasks; the human builds in
Android Studio (project convention).

### Seeders and management tools (scripts/, scripts/README.md)

- `node seed-<name>.mjs` - run one seeder; `--no-cache` bypasses local cache,
  `--dry-run` previews without inserting.
- `node scripts/validate-seeders.mjs` - verify category/subcategory IDs exist;
  exits non-zero on violations.
- `node scripts/ensure-subcategories.mjs --check|--migrate`
- `node scripts/audit-seeders.mjs --health|--worst N|--stale N|--report`
- `node scripts/list-seeders.mjs`
- `node scripts/log-seeding.mjs --list|--stats|--seeder=X`
- `node scripts/master-log.mjs --all|--errors|--crashes|--seeder=X|--json`
- `node scripts/flush-seeders.mjs --step flush`
- `node scripts/verify-roam-rpc.mjs` - static guard on the roam() RPC invariants.

### Supabase CLI

- `supabase db push --workdir <repo> --yes`
- `supabase functions deploy <fn> --project-ref <ref> --workdir <repo>`
- `supabase migration new <name> --workdir <repo>`
- `supabase secrets set KEY=val` / `supabase secrets list`
- `supabase link --project-ref <ref>`
- `supabase db reset`

### Edge Functions and RPCs

Base URL `https://<PROJECT_ID>.supabase.co/functions/v1/<name>`, Bearer JWT
auth unless noted (docs/API.md). 30 function directories exist under
supabase/functions/ (README says 31; log-failed-urls was removed, issue #48).

Core client verbs (HTTP):

- `roam` (POST; body collection_id, exclude_domain(s), category_id,
  subcategory_id, count 1-10 default 1, prefetch)
- `rate` (POST; url_id, value 1|-1)
- `submit-url`, `save-url`, `collection`, `follow`, `profile` (GET or POST),
  `share-url`, `leaderboard` (GET; period weekly|monthly|all_time default
  all_time), `activity-feed`, `feedback`, `report-url`, `export-user` (GET),
  `delete-user` (POST; confirm:true), `beta-signup` (public), `game-action`,
  `roll-action`

Admin/moderator: `admin-moderation`, `scrape-url`, `send-bulk-email`.

Scheduled crons: `challenges`, `evaluate-badges`, `cron-daily-challenges`,
`cron-secret-badges`, `cron-streak-cleanup`, `cron-notification-cleanup`,
`cron-exhaustion-notify`, `roam-health-check`. Webhooks: `push-notify`,
`sentry-webhook` (verify_jwt=false + shared secret).

Key RPCs (called via supabase.rpc, not HTTP): `roam()`, `roam_prefetch()`,
`mark_url_seen()`, `replace_user_interests()`, `user_tag_profile()`,
`admin_url_stats()`, `apply_xp()`, `award_xp()`, `grant_badge()`,
`calculate_level()`, `get_effective_streak()`, `ensure_user_challenges()`,
`reset_stale_streaks()`, `report_url_failures()` (docs/API.md).

### Exit codes and status codes

- Edge functions return HTTP status: 400, 401, 403, 404, 405, 409, 413, 422,
  429, 500, 503 (docs/API.md "Error Codes"). A 404 on `roam` carries
  `{ error, exhausted: true, reason?, available_later?, scope? }`; reason is
  pool_empty | cooldown | filters. A 503 carries `retryable: true`.
- build.mjs exits 1 if SUPABASE_URL/ANON_KEY is missing or zip creation fails.
- CLI tools exit non-zero on failure (validate-seeders on violations).
- stdout vs stderr: build.mjs writes logs to stdout and errors to stderr; the
  Supabase CLI prints its update notice to stderr (observed in this run).

### Dry-run and idempotence

- Seeders: `--dry-run`.
- `rate` upserts on (user_id, url_id), so re-rating replaces the vote
  (rate/index.ts:52).
- `game-action` dedupes on runId + kind + level.
- `apply_xp()` takes p_idempotency_key (1-hour dedupe window).
- `mark_url_seen` upserts on (user_id, url_id).
- Prefetch writes nothing (an idempotent read).

## 6. Configuration and environment

- Root `.env` (gitignored; template `.env.example`): SUPABASE_URL,
  SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_ACCESS_TOKEN, seeder
  API keys (GITHUB_TOKEN, NYT_API_KEY, ...), RESEND_API_KEY,
  SENTRY_AUTH_TOKEN/ORG/PROJECT, CRON_SECRET, SENTRY_WEBHOOK_SECRET, GITHUB_PAT,
  GITHUB_REPO.
- Web `.env.local` (never committed): NEXT_PUBLIC_SUPABASE_URL,
  NEXT_PUBLIC_SUPABASE_ANON_KEY, NEXT_PUBLIC_SENTRY_DSN, SENTRY_AUTH_TOKEN.
- Android `local.properties` (never committed): SUPABASE_URL, SUPABASE_ANON_KEY,
  SENTRY_DSN, SENTRY_AUTH_TOKEN/ORG/PROJECT/URL; release signing reads Gradle
  user-home properties ROAM_RELEASE_STORE_FILE/PASSWORD/KEY_ALIAS/KEY_PASSWORD.
- supabase/config.toml: project_id "roam", API port 54321, DB port 54322, Studio
  54323, SMTP inbox 54324, Postgres major_version 17, jwt_expiry 3600, cron
  schedules under `[functions.*]` (daily-challenges `0 0 * * *`, notification
  cleanup `0 3 * * *`, exhaustion-notify `0 16 * * *`), sentry-webhook
  verify_jwt=false.
- Edge secrets are set remotely via `supabase secrets set` (SENTRY_DSN,
  SAFE_BROWSING_API_KEY, CRON_SECRET, SENTRY_WEBHOOK_SECRET).
- **Precedence** for the extension build: `loadRootEnv()` reads ../.env first,
  then falls back to process.env (extension/build.mjs:29-44). Android Sentry
  values prefer local.properties, then the environment
  (android/app/build.gradle.kts sentry block).
- **Scope**: .env / .env.local / local.properties are project-local and
  gitignored. Supabase CLI, Android Studio, and tokens are machine scope.

## 7. Input and output formats

Edge function JSON request/response shapes are fully specified in docs/API.md.
Representative examples:

- `roam` 200 single:
  `{ id, url, title, description, og_image_url, category_id, subcategory_id, wilson_score }`
  (plus `user_rating` added by the handler).
- `rate` request `{ "url_id": "uuid", "value": 1 }` -> `{ "success": true }`.
- `roam` 404 body:
  `{ error, exhausted: true, reason?, available_later?, scope? }`.

Database schema: numbered .sql migrations in supabase/migrations/ (202 files),
with a schema reference in supabase/SCHEMA.md. Core tables: `urls`, `ratings`,
`seen_urls`, `user_domain_cooldowns`, `collections` / `collection_items`,
`profiles` / `follows`, `moderation_queue`, `user_tag_weights`, and others.

Seeder output: upserts into `urls` (onConflict original_url); local cache files
at scripts/.cache/<name>.json (gitignored).

## 8. Typical workflows and recipes

**First use (developer)**: clone, `pnpm install` per package, set env files,
`supabase link` + `supabase db push`, then `pnpm dev` / `pnpm build`.

**Daily product loop (user)**: click Roam -> read -> thumbs up or down (rate) ->
next. Submit unknown URLs via submit-url (goes to moderation) or report dead
links.

**Moderation**: admin-moderation list / approve / reject / restore; scrape-url
for direct moderator ingestion that bypasses the queue.

**Recovery**: dead-link checker `scripts/run-dead-link-checker.ps1 --concurrency 50
[--commit|--commit-only]` (dry-run by default); report-url marks inactive;
admin-moderation restore reactivates.

**Automation**: scheduled crons rotate challenges, clean streaks and
notifications, and nudge exhausted users; seeders refresh the pool from public
sources.

## 9. Errors and troubleshooting

Common failures, causes, and fixes (README.md "Troubleshooting", docs/API.md):

| Message / symptom | Cause | Fix |
|---|---|---|
| Supabase "Unauthorized" | Wrong or missing anon key, or RLS policy | Fix the key; check policies |
| `roam` 404 exhausted | Pool empty (pool_empty), all candidates cooled (cooldown), or filtered (filters) | Add categories or wait |
| `roam` 503 retryable | RPC fault/timeout, or circuit breaker open | Retry later |
| Extension blank popup after install | Service worker not started | Open once, wait about 2 seconds |
| Android will not build | Stale build or missing credentials | `./gradlew clean`; check local.properties |
| `rate` 409 | url_id does not exist (foreign key 23503) | Pass a valid url_id |
| `submit-url` 422 | Safe Browsing rejected | Do not submit that URL |
| `submit-url` 429 | 10/hour limit | Wait, then retry |
| `submit-url` 503 | Safe Browsing unavailable | Retry later |

Rate limits (docs/API.md table): roam 60/min, rate 100/min, submit-url 10/hour,
profile 60/min/IP, feedback 5/10min/IP, report-url 20/10min, export-user 1/24h,
share-url 50/min. Headers X-RateLimit-Limit / X-RateLimit-Remaining and
Retry-After carry the state.

Evidence and logs: Sentry (all platforms), the Supabase dashboard (slow queries,
invocations, storage), and scripts/.cache dead-link progress JSON.

## 10. Limits, guarantees and caveats

- **Selection is stochastic**: `ORDER BY (E + 0.1) * random() DESC LIMIT 1`
  (docs/ALGORITHM.md section 7). Not deterministic.
- **Side effects**: a real (non-prefetch) serve writes seen_urls, sets a 24-hour
  domain cooldown, and updates streak/XP. A prefetch writes nothing
  (roam/index.ts; v38/v39 migrations).
- **Rate limiter** is in-memory per-IP and not globally exact across edge
  regions (supabase/functions/_shared/rate-limit.ts header comment).
- **Known limits**: collection item cap 10,000 (413); roam count clamped 1-10
  (roam/index.ts:103); level display 1-50 (uncapped in code); admin analytics
  cached 5 minutes client-side.
- **Docs inconsistency to flag**: GLOSSARY.md still says the domain cooldown is
  "30-minute per-session"; README, ALGORITHM.md, API.md, and current migrations
  all say 24 hours (changed in v29, migration
  20260729124802_roam_v29_variety_exploration.sql:449). Trust 24 hours.
- **Cleanup**: delete-user is irreversible (GDPR); export-user gives a 24-hour
  download link; local reset via `supabase db reset` / `git clean`.
- **Offline behavior**: seeder `--no-cache` re-fetches; seeders skip missing API
  keys (.env.example notes "Empty values are fine; seeders will skip").

## 11. For skill authors

Verbs an agent calls (project scripts and docs):

- Web: `pnpm dev|build|test|test:ci|lint`
- Extension: `pnpm build|build -- --firefox|dev|test|typecheck`
- Supabase: `supabase db push|functions deploy|migration new`
- Seeders: `node seed-*.mjs [--no-cache]`
- Validation: `node scripts/validate-seeders.mjs`
- GitHub: `gh run list|view`
- notes2issues flow: draft -> approve -> create --ids ... --dry-run

Never (project rules):

- Run Android Gradle build or unit tests.
- Hand-edit dist/ or dist-firefox/.
- Reference AI / Copilot / Cline in commits, docs, or issues.
- Commit agent/instruction files, audit reports, or internal docs.
- Bypass RLS in client code.
- Echo or log tokens.
- Call `gh issue create` directly for notes; use the script.

Gates:

- `pnpm test:ci` for web changes before done.
- validate-seeders before seeder batch runs.
- Explicit approval before `notes2issues create`.
- Update ROADMAP / CONTEXT / API / RUNBOOK docs in the same commit.

Source of truth:

- Project rules win over `README.md` when they differ.
- `docs/ROADMAP.md` for current work and post-launch plans.
- docs/API.md for the RPC/HTTP contract.
- supabase/SCHEMA.md for schema.
- supabase/CHANGELOG.md for roam() history.

## 12. Proof appendix

| Assertion | Evidence |
|---|---|
| Repo is seven-lynx/Roam | `git remote -v` -> origin https://github.com/seven-lynx/Roam.git |
| MIT + commercial dual license | LICENSE:1-3 "MIT License ... (c) 2026 7Lynx"; COMMERCIAL_LICENSE.md |
| Extension v0.6.0 | extension/package.json:3; extension/manifest.json:4 |
| Web v0.1.0, Next 16.2.4, React 19.2.4 | web/package.json:3, dependencies |
| Android 1.6.0, code 36, SDK 26/36 (feat/02-rel bumps to 1.7.0 / code 37) | android/app/build.gradle.kts:35, :39-42 |
| Deno 2 edge runtime | supabase/config.toml `[edge_runtime] deno_version = 2` |
| roam count clamp 1-10 default 1 | supabase/functions/roam/index.ts:103 |
| roam circuit breaker 5 fails / 60 s | supabase/functions/roam/index.ts:21-22 |
| roam 404 exhausted / 503 retryable | supabase/functions/roam/index.ts:259, :120/:223/:359 |
| roam Cache-Control max-age=5 | supabase/functions/roam/index.ts:355 |
| rate requires value 1|-1, uuid | supabase/functions/rate/index.ts:40, :46 |
| rate 409 on missing url_id (23503) | supabase/functions/rate/index.ts:65-66 |
| CORS allowlist + extension echo | supabase/functions/_shared/cors.ts:26-33, :38-47 |
| Rate limiter in-memory, not exact | supabase/functions/_shared/rate-limit.ts:1-17 |
| Domain cooldown is 24 h (v29+) | supabase/migrations/20260729124802_roam_v29_variety_exploration.sql:449, :460-462 |
| mark_url_seen writes 24 h cooldown | supabase/migrations/20261109060000_roam_v38_prefetch_skips_state.sql:156-158 |
| mark_url_seen auth only | supabase/migrations/20261109060000_roam_v38_prefetch_skips_state.sql:162-163 |
| Extension build flags --firefox/--watch/--no-upload | extension/build.mjs:1-6, :24-26 |
| Gitignored: .env, dist/, scripts allowlist | .gitignore |
| Extension typecheck passes | run: `pnpm typecheck` -> tsc --noEmit, exit 0 |
| 202 migrations, 30 edge fns, 83 .mjs seeders | measured: `(Get-ChildItem ... | Measure-Object).Count` |
| Supabase CLI v2.120.0, node v24.24.0, pnpm 10.33.2 | measured: `--version` output |
| Current branch/commit | `git branch --show-current` -> feat/02-rel; `git log -1` -> 2cc90b09 |

Unverified items:

- README's count of 31 edge functions (the checkout has 30 directories;
  log-failed-urls was removed per issue #48). The brief's count of 83 seeders
  and 202 migrations came from directory measurements and were not re-run for
  this guide; treat them as reported, not re-measured here.
- No build, dev server, or database command was run during this research, so
  everything that requires one (pnpm build output, supabase db push, live HTTP
  responses) is sourced from docs and code, not from a live run.

---

## Sources

- README.md, docs/INDEX.md, docs/GLOSSARY.md, docs/ALGORITHM.md,
  docs/ARCHITECTURE.md, docs/API.md (this repo).
- package.json (root, web/, extension/), pnpm-workspace.yaml, deno.json,
  supabase/config.toml, .gitignore, .env.example, scripts/README.md,
  web/README.md, android/app/build.gradle.kts, extension/build.mjs,
  extension/manifest.json, supabase/functions/{roam,rate}/index.ts,
  supabase/functions/_shared/{cors,rate-limit}.ts, and the SQL migrations.
- Commands run (read-only) for this guide: `git remote -v`,
  `git branch --show-current`, `git log -1`, and `pnpm typecheck`.

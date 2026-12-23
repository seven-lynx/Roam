# Infrastructure and Monitoring

**Status:** current
**Last Updated:** 2026-12-22

This is the map of Roam's production services, scheduled work, and the places
where a failure surfaces. Deployment and rollback steps live in
[DEPLOYMENT.md](DEPLOYMENT.md); incident procedures live in
[RUNBOOK.md](../RUNBOOK.md).

## Production topology

| Service | Role | Where it is configured |
|---|---|---|
| Supabase (production) | Auth, PostgreSQL + PostgREST, Realtime, Edge Functions, cron jobs via `pg_cron` | Supabase project `Roam` (`yrhckctwtdjowulfuaqc`); functions and migrations in `supabase/` |
| Supabase (staging) | Rehearsal project for migration and function changes | Project `roam-staging` (`awycbpktifjibdasyqzk`); no FCM/VAPID/Resend/Sentry secrets |
| Vercel | Builds and serves the Next.js web app (`web/`) | Vercel Git integration on `main`; environment variables in the Vercel project |
| GitHub Actions | CI, repository gates, Supabase deploys, scheduled reconciliation | `.github/workflows/` |
| Sentry | Error and performance tracking for web, extension, Android and Supabase functions | Organization `7-lynx`; DSNs in project secrets and client builds |
| Chrome Web Store / Firefox AMO | Distribution for the browser extension | Store developer dashboards |
| Google Play | Distribution for the Android app | Play Console |
| Cloudflare DNS | DNS for `roamtheweb.app` | Cloudflare dashboard |

Clients talk to Supabase through the PostgREST/Auth APIs and Deno Edge
Functions; no separate application server sits in front of Supabase. See
[ARCHITECTURE.md](ARCHITECTURE.md) for the request flow and
[API.md](API.md) for function contracts.

## Secrets and configuration

The secret inventory and rotation steps are in
[SECRETS_AUDIT.md](SECRETS_AUDIT.md). Secrets are set in the Supabase project
(`supabase secrets set`), GitHub repository/environment settings, Vercel
environment variables, and local ignored files; they are not committed.
Android release signing material and Firebase service-account files stay out
of the repository (Hard Rule 1.10).

The web build validates `NEXT_PUBLIC_SUPABASE_URL`,
`NEXT_PUBLIC_SUPABASE_ANON_KEY` and `NEXT_PUBLIC_SENTRY_DSN` at startup in
`web/src/lib/env.ts`. The extension receives `SUPABASE_URL`,
`SUPABASE_ANON_KEY` and `SENTRY_DSN` at build time through esbuild `define`.

## Scheduled work

### Postgres (`pg_cron`)

Schedules are created in migrations and are visible in `cron.job` on the
project:

| Job | Schedule | What it does |
|---|---|---|
| `delete-old-seen-urls` | Daily 03:00 | Rolls up serve telemetry and prunes `seen_urls` older than 30 days |
| `delete-old-url-failure-reports` | Daily 03:30 | Deletes `url_failure_reports` last seen more than 180 days ago |
| `refresh-over-served-unrated` | Daily 04:00 | Recomputes the over-served/unrated report used by moderation |
| `refresh-home-stats` | Hourly | Refreshes the cached public counters used by the landing page |
| `refresh-mv-admin-active-users` | Hourly at :15 | Refreshes the admin active-user materialized view |
| `refresh-mv-admin-rejection-by-domain` | Hourly at :20 | Refreshes the rejection-by-domain materialized view |
| `refresh-mv-analytics-sources`, `refresh-mv-analytics-languages`, `refresh-mv-analytics-dead-by-category` | Sundays 02:00, 02:05, 02:10 | Refresh the admin analytics materialized views |

### Supabase Edge Function cron endpoints

Functions under `supabase/functions/cron-*` (`cron-daily-challenges`,
`cron-secret-badges`, `cron-streak-cleanup`, `cron-notification-cleanup`,
`cron-exhaustion-notify`) expect an `Authorization` header matching the
`CRON_SECRET` project secret. They are invoked by the external scheduler or a
manual call, not by `pg_cron`.

### GitHub Actions schedules

| Workflow | Trigger | Purpose |
|---|---|---|
| `sentry-reconcile.yml` | Mondays 07:00 UTC, manual dispatch | Compares unresolved Sentry groups with their GitHub trackers and fails on drift |
| `visual-record.yml` | Mondays 06:00 UTC, manual dispatch | Re-records the visual screenshots/videos where configured |
| `ci.yml`, `rules-check.yml`, `badges.yml`, `secrets-scan.yml`, `sentry-issue-sync.yml` | Push, pull request, or issue state change | Gates, security scans and Sentry/GitHub state mirroring |

## Monitoring

- **Sentry** is the error source of truth for all clients and the Supabase
  functions. The `sentry-webhook` Edge Function files a GitHub issue for a new
  Sentry group and reopens it on a regression; closing the GitHub issue
  resolves the Sentry group through `sentry-issue-sync.yml`. The weekly
  reconciliation workflow catches groups that never emitted a state-change
  webhook.
- **Supabase dashboard** carries database size, slow-query logs, Edge Function
  logs, Auth logs, API traffic and storage usage. The `roam-health-check`
  function is polled by the deploy workflow after migrations and functions
  land; when `SUPABASE_SERVICE_ROLE_KEY` is configured it is also the
  end-to-end probe.
- **Deploy gates** run `roam()` as the authenticated role before and after
  migrations (`scripts/verify-roam-rpc.mjs`) and fail on a regression against
  the pre-flight baseline. This is the check that catches discovery outages
  that never reach Sentry.
- **GitHub Actions** shows CI, deploy and reconciliation health. A failed
  `sentry-reconcile` run means an unresolved Sentry group has no live tracker.

Alert thresholds (Sentry spike alerts, Supabase storage/CPU warnings) live in
the provider dashboards rather than in this repository; check them when
changing the plan or a project.

## Retention and backups

- `seen_urls` is pruned after 30 days by the nightly job; `url_failure_reports`
  after 180 days.
- Admin analytics materialized views are refreshed on the schedules above, so
  their staleness is bounded and visible.
- Supabase handles database backups according to the project plan (Pro
  projects include managed backups). A rehearsed restore procedure is still
  tracked in ROADMAP item `8.36`; record the verified steps in
  [RUNBOOK.md](../RUNBOOK.md) when it lands so recovery is not improvised.
- Source, migrations, workflow definitions and documentation are versioned in
  Git. Store packages and signed release artifacts are kept outside the
  repository because signing keys and store credentials remain private.

## Related

- [DEPLOYMENT.md](DEPLOYMENT.md) - deploy steps and rollback.
- [SECRETS_AUDIT.md](SECRETS_AUDIT.md) - secrets and rotation.
- [HOSTING_COSTS.md](HOSTING_COSTS.md) - cost drivers and budget notes.
- [RUNBOOK.md](../RUNBOOK.md) - incidents and migration rollbacks.

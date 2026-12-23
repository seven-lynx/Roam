# Hosting Costs

**Status:** current
**Last Updated:** 2026-12-22

This document records where money is spent, what drives each bill, and how to
check it. Prices are list prices or values recorded in the repository's own
plan notes; the live totals are always in the provider dashboards.

## Recurring services

| Service | What it covers | Cost note |
|---|---|---|
| Supabase (production) | Auth, database, storage, Realtime, Edge Functions | ROADMAP item `AUDIT.5` records the Pro tier at $25/month; Pro also provides managed backups. Confirm the current plan in the Supabase billing page. |
| Supabase (staging) | Rehearsal project (`roam-staging`) | Separate project; its plan is not recorded in the repository. Check the organization's billing page. |
| Vercel | Next.js web hosting, preview deployments and build minutes | Plan and usage live in the Vercel team billing page; not stored in the repo. |
| Sentry | Error tracking for web, extension, Android and functions | ROADMAP item `8.35` records the free tier at roughly 5,000 errors/month per project; paid overage applies if a project exceeds its quota. |
| GitHub | Source hosting, Actions and security scanning | Public repository; Actions usage is free for standard runners on public repositories, but scheduled workflows and storage still consume quota. |
| Cloudflare | DNS for `roamtheweb.app` | DNS only (no proxy plan recorded in the repo); check the Cloudflare account. |
| Domain registrar | `roamtheweb.app` renewal | Renewal price depends on the registrar; keep the renewal date in the account. |
| Chrome Web Store | Developer account for the extension | One-time developer registration fee (check the store dashboard for the current amount). |
| Firefox AMO | Listing for the Firefox extension | No listing fee. |
| Google Play | Developer account for the Android app | One-time developer registration fee (check the Play Console for the current amount). |

## Cost drivers

- **Supabase database size.** The largest tables are the content and tagging
  data (`urls`, `url_tags`, `url_attributes`, `url_quality`), plus per-user
  signal tables (`ratings`, `seen_urls`, `user_tag_weights`, `user_tag_profile`).
  `seen_urls` is pruned to 30 days and failure reports to 180 days by the
  nightly jobs in [INFRASTRUCTURE.md](INFRASTRUCTURE.md), but the catalog and
  tag tables grow with ingestion.
- **Supabase storage and egress.** User avatars, OG images and exported data
  consume storage/egress; the web app serves public pages from Vercel and
  calls Supabase directly.
- **Edge Function invocations and compute.** Discovery (`roam`), ratings
  (`rate`), submissions (`submit-url`), notifications (`push-notify`) and the
  cron functions dominate invocations. Long-running queries are more of a
  database CPU/timeout concern than a direct per-call cost.
- **Sentry events.** Errors and transactions count against each project's
  quota. Keep `environment` on production tags and resolve/fix repeating
  groups so noise does not consume the month's allocation.
- **Vercel builds/bandwidth.** Every push to `main` with web changes triggers
  a production build; preview branches build per deployment. Large static
  assets and video recording artifacts are the usual bandwidth drivers.

## Storage projection method

The repository does not store a current storage size because it changes with
ingestion and user activity. To project it:

1. Read the current database size and the per-table sizes/row counts on the
   Supabase dashboard (Database -> Usage).
2. Take one ingestion or traffic interval and measure the delta for `urls`,
   `url_tags`, `url_attributes`, `url_quality`, `ratings` and `seen_urls`.
3. Divide by the interval and multiply by the planned horizon. Keep the
   pruning windows in mind: `seen_urls` reaches a steady state around 30 days
   of traffic, while catalog tables do not.
4. Compare the projection with the plan's included storage and set dashboard
   warnings around 70% and 85%.

## Backup and recovery cost

Managed backups are part of the Supabase project plan; a restore exercise
(ROADMAP item `8.36`) should use a throwaway project on the smallest plan that
can hold the current dataset. Record the exercise's steps and any cost in
[RUNBOOK.md](../RUNBOOK.md) when it is completed.

## Reducing spend

- Resolve Sentry groups instead of letting them accumulate; the weekly
  reconciliation workflow keeps trackers aligned.
- Prefer keeping `seen_urls` and failure-report retention at the existing
  pruning windows; changing them is a product decision, not a cost shortcut.
- Review unused Vercel preview deployments and old artifacts before upgrading a
  Vercel plan.
- Keep staging without notification/email/Sentry secrets so it does not
  generate delivery or event spend.

## Related

- [INFRASTRUCTURE.md](INFRASTRUCTURE.md) - services, schedules and monitoring.
- [DEPLOYMENT.md](DEPLOYMENT.md) - deploy and rollback procedures.
- [SECRETS_AUDIT.md](SECRETS_AUDIT.md) - secret ownership and rotation.

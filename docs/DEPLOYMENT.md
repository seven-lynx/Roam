# Deployment Guide

**Status:** current
**Last Updated:** 2026-12-24

How each Roam surface reaches production, and how to undo a bad deploy.
Commit-message tags such as `[deploy]`, `[ship]`, `[prod]` and `[release]` are
forbidden (Hard Rule 1.1): every deploy is a manual `workflow_dispatch` or a
platform integration after merge.

## Environments

| Environment | Supabase project | Notes |
|---|---|---|
| Production | `Roam` (`yrhckctwtdjowulfuaqc`) | Real users. Web deploys from `main`; Supabase deploys via the production workflow. |
| Staging | `roam-staging` (`awycbpktifjibdasyqzk`) | What a local CLI link points at. No FCM/VAPID/Resend/Sentry secrets, so it sends no notifications and reports no errors. |
| Local | Supabase CLI stack | `supabase start` / `supabase db reset --local`; never a remote target. |

Never infer the remote target from the CLI link: every remote-mutating command
must name `--project-ref` on the command line (`R12` in
`scripts/check-rules.mjs`). `supabase projects list -o json` is what maps a ref
to its project name. The staging ref is the one the local CLI is usually linked
to, so a bare `supabase db push` goes to staging.

## Before any deploy

CI (`.github/workflows/ci.yml`) must be green on the merge commit:

- **Web:** `pnpm lint`, `pnpm tsc --noEmit`, `pnpm test:ci`.
- **Extension:** `pnpm typecheck`, `pnpm build`, `pnpm test`.
- **Supabase:** every Edge Function type-checked in isolation, Deno tests,
  migration replay, and the real-JWT RLS suite.
- **Android:** Kotlin lint and compile when the Firebase config is available.
- **Repository gates:** `scripts/check-rules.mjs` (`rules-check.yml`, including
  R19 over `docs/DEPENDENCY_LICENSES.md`), `scripts/badges.mjs --check`
  (`badges.yml`) and `scripts/check-licenses.mjs --check` (dependency license
  inventory freshness and policy).

The local equivalents are listed in `CONTRIBUTING.md`.

## Web (Vercel)

Production deploys are driven by Vercel's Git integration on pushes to `main`.
CI's `build-web` job rebuilds `web/` on a push to `main` as a deployment check;
it does not upload the build. The web app reads its configuration from Vercel
environment variables:

| Variable | Required | Purpose |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Yes | Supabase project URL (public) |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Yes | Supabase anon key (public) |
| `NEXT_PUBLIC_SENTRY_DSN` | Yes | Web Sentry project DSN (public) |
| `SENTRY_AUTH_TOKEN` | Optional | Uploads source maps during a Vercel build (server-side only) |

`web/src/lib/env.ts` validates the three public variables at startup and fails
the build when one is missing or malformed.

**Rollback:** open the Vercel project, choose the last good production
deployment and promote it (or use Instant Rollback). If the bad state is a
commit on `main`, revert the commit and let Vercel rebuild. Web and Supabase
deploy independently, so a migration must stay backward compatible with the
previous web deployment until the web rollback window has passed.

## Supabase (migrations and Edge Functions)

Production changes go through the manual workflow **Deploy Supabase Migrations
& Functions** (`.github/workflows/deploy.yml`):

1. Actions -> *Deploy Supabase Migrations & Functions* -> *Run workflow*, with
   ref `main` (the production environment allows only `main`).
2. **Link** the production project with `SUPABASE_PROJECT_ID` and
   `SUPABASE_ACCESS_TOKEN`.
3. **Type-check** each Edge Function in isolation and `_shared/` as one program.
4. **Preview** migrations with `supabase db push --dry-run --remote`.
5. **Pre-flight `roam()` gate** (advisory): runs `roam()` as the
   `authenticated` role and records a per-user baseline.
6. **Apply migrations** with `supabase db push --remote --yes` (tick
   `include_all` when earlier-timestamped migrations must be inserted before
   the remote head).
7. **Post-migration `roam()` gate** (blocking): compares against the pre-flight
   baseline and fails only on new failures or slowdowns.
8. **Deploy Edge Functions** with `supabase functions deploy --yes`.
9. **Health check:** polls `roam-health-check` for up to two minutes when
   `SUPABASE_SERVICE_ROLE_KEY` is configured; otherwise it skips with a warning
   because the `roam()` gate above already exercised the function.

The CLI is pinned to 3.0.0 because v3 requires `--remote` on `db push` (without
it the command targets the local database) and v3 reads the access token from
the environment on every Management API call.

**Staging:** the manual workflow **Deploy Supabase (Staging)**
(`.github/workflows/deploy-staging.yml`) deploys the same migrations and
functions to `roam-staging`. Pick any branch; enable `verify_rpc` when the
staging database is seeded. It requires `vars.STAGING_SUPABASE_PROJECT_REF`,
`secrets.STAGING_SUPABASE_ACCESS_TOKEN` and, for RPC verification, the staging
URL/user vars. Use it to rehearse a migration or function change before the
production dispatch.

For one-off commands, always pass the ref explicitly, for example:

```bash
supabase db push --project-ref yrhckctwtdjowulfuaqc
supabase functions deploy <name> --project-ref yrhckctwtdjowulfuaqc
```

**Rollback:**

- Migrations are additive by Hard Rule 1.4. A non-additive migration must have
  a rollback section in `RUNBOOK.md` under *Migration rollbacks*; apply that
  SQL against the project and redeploy any affected function.
- To revert an Edge Function, dispatch the workflow from the last good commit
  (or run `supabase functions deploy <name> --project-ref ...` from that
  checkout).
- Database backup/restore is still tracked in ROADMAP item `8.36`; until a
  restore has been rehearsed, use the Supabase dashboard's backup/PITR
  controls for the project's plan and record the exact steps in `RUNBOOK.md`.

## Browser extension (Chrome Web Store, Firefox AMO)

1. Bump the version in `extension/package.json` and both manifests per
   *Version bump (both extension stores)* in `docs/STORE_SUBMISSION_GUIDE.md`.
2. From `extension/`:

   ```bash
   pnpm install
   pnpm build                  # dist/ + dist/roam-extension.zip (Chrome)
   pnpm build -- --firefox     # dist-firefox/ + dist-firefox/roam-extension-firefox.zip
   pnpm run analyze            # bundle sizes from dist/meta.json
   ```

   The build reads `SUPABASE_URL` and `SUPABASE_ANON_KEY` from the root `.env`
   (or the process environment). Sentry source-map upload only runs when
   `SENTRY_DSN` and `SENTRY_AUTH_TOKEN` are present and `--no-upload` is not
   passed; Firefox builds never upload. Use `--no-upload` for a local
   verification build. For the Firefox Sentry transport check (Q1), run
   `node scripts/firefox-sentry-preflight.mjs` from the repo root; it builds with
   `--firefox --no-upload`, checks the artifact and prints the about:debugging
   walkthrough.
3. Upload the zip through the Chrome Web Store developer dashboard and AMO
   following Parts 1 and 2 of `docs/STORE_SUBMISSION_GUIDE.md`.

**Rollback:** neither store supports reverting to an older submitted version
in place. Ship a new version with a higher version number, or remove the
listing in the store dashboard while a fix is prepared. Keep the previous zip
artifact so the last good package can be re-uploaded with an incremented
version.

## Android (Google Play)

1. Bump `versionCode` and `versionName` in `android/app/build.gradle.kts` and
   add the release notes under `android/release-notes/`.
2. Build a signed App Bundle from Android Studio (or `./gradlew bundleRelease`
   on a developer machine that has the release keystore). The keystore and
   `android/local.properties` stay out of the repository (Hard Rule 1.10).
3. Upload the AAB to the Play Console, review the store listing and release
   notes, and start a staged rollout. See Part 3 of
   `docs/STORE_SUBMISSION_GUIDE.md`.

**Rollback:** a Play release cannot be replaced by a lower `versionCode`. Halt
the staged rollout in the Play Console and ship a forward fix with a higher
`versionCode`; users who already upgraded stay on the fixed build. Keep the
last good AAB artifact for comparison.

## Rollback summary

| Surface | Fast rollback | Notes |
|---|---|---|
| Web (Vercel) | Promote the previous deployment; revert the commit on `main` | Keep migrations compatible with the previous web build |
| Supabase migrations | Apply the rollback in `RUNBOOK.md` | Additive migrations need no data rollback; backup/restore steps still pending (`8.36`) |
| Supabase functions | Redeploy the last good commit for the function | Same workflow; `--project-ref` must be named |
| Extension | Publish a fixed version; optionally unpublish/delist | Store versions are forward-only |
| Android | Halt the Play rollout; ship a higher `versionCode` | Never reuse a version code |

## Related

- [RUNBOOK.md](../RUNBOOK.md) - incidents, migration rollbacks, environment table.
- [STORE_SUBMISSION_GUIDE.md](STORE_SUBMISSION_GUIDE.md) - store listings and submission steps.
- [SECRETS_AUDIT.md](SECRETS_AUDIT.md) - secret inventory and rotation.
- [ARCHITECTURE.md](ARCHITECTURE.md) - system layout.
- [INDEX.md](INDEX.md) - documentation entry point.

# Release readiness

**Status:** current

The 33 checks every Roam release is judged against, each with its state and the proof that state
rests on. `README.md` links here; `extension/src/__tests__/release-readiness.test.ts` reads both
files and fails when a row goes missing or loses its proof, so a checklist item cannot quietly
disappear again.

**States.** `DONE` - proved, with the proof named. `PARTIAL` - some of it is proved and the gap is
named. `MISSING` - not done. `N/A` - does not apply to what Roam ships.

**How to use a row.** Read the proof, then re-run it before you trust the state. A path with a line
is a place to look; a backticked command is one to run. Numbers here were measured on 2026-12-31
against `main` at `0e772ffb`; a row that has gone stale says so in its proof rather than keeping the
old number.

| ID | Check | State | Proof |
|---|---|---|---|
| RR-01 | Release goals are written, each with its proof | PARTIAL | Goals live per plan (the Android release plan's definition of done, the tag rollout's). Their proofs were not all re-run at the release commit: the plan gate printed `0 error(s), 1 warning(s)` on 2026-12-31, the warning being a plan that is in the order with no open segment. That gate reads the local planning tree, which is not committed, so CI cannot show this row. |
| RR-02 | No uncarved open items | PARTIAL | The master plan's order names five entries; the Android release plan and the extension plan both still carry open boxes. The plan gate warns `W7` for a plan in the order with no open segment. |
| RR-03 | A version exists in the package file and the changelog | PARTIAL | Android: `android/app/build.gradle.kts:41-42` reads `versionCode = 39` / `versionName = "1.7.2"`, and `android/CHANGELOG.md:7` carries `[1.7.2] - 2026-12-31`. Extension: `extension/package.json` `0.7.0`, `extension/release-notes/0.7.0.txt`. Web: `web/package.json` still reads `0.1.0`, a placeholder that is not a shipped version, and `web/CHANGELOG.md` is dated by day rather than by version. |
| RR-04 | A clean checkout builds from the README | PARTIAL | `README.md` gives per-surface setup (backend, extension, web, Android). The backend block names a bare `supabase db push` and `supabase functions deploy` with no `--project-ref`, which the runbook forbids; the Android block does not mention the `SENTRY_*` keys the release build needs. No clean-checkout run is recorded. |
| RR-05 | Tests pass in CI and locally | PARTIAL | Web and extension suites run in `.github/workflows/ci.yml`. Android: 19 Kotlin test files under `android/app/src/test` never run in CI, and no job runs `gradlew test`. |
| RR-06 | Lint and type checks pass | PARTIAL | Web lint and type-check and the extension type-check run in CI. Android lint and compile are skipped unless `android/app/google-services.json` exists, and that file is deliberately not committed. |
| RR-07 | End-to-end acceptance runs against the built artifact | MISSING | No run against a signed AAB is recorded. Maestro flows exist under `.maestro/flows/android/`, but nothing records a pass against a release build. |
| RR-08 | CI covers build, test and artifact | PARTIAL | `ci.yml` builds the web app and the extension. There is no Android artifact job, so the one artifact that reaches a store is built only on the owner's machine. Badges: `node scripts/badges.mjs --check` prints `ok   5 badge(s) current` and exits 0. |
| RR-09 | An installer exists, and install, first run and uninstall are proved | MISSING | No install, first-run or uninstall record exists for a signed build. Android is distributed through Play, so the store performs the install; that is not the same as a recorded first run. |
| RR-10 | Upgrade works, user data survives, and a rollback is written | MISSING | No upgrade test from an earlier build is recorded in the tree. `RUNBOOK.md` carries the Play halt, staged rollback and withdraw path and the data-compatibility statement for the release in front of it; the upgrade test itself is still owed. |
| RR-11 | Silent or unattended install flags work | N/A | Roam ships a mobile app through Play and two browser extensions. There is no unattended installer to flag. |
| RR-12 | LICENSE is present and the metadata agrees | PARTIAL | `LICENSE` is present; `web/package.json` and `extension/package.json` each declare `"license": "MIT"`, and the root `package.json` declares it too. The root carries no `version` field, so the repo root is not a versioned package. |
| RR-13 | A dependency license inventory exists | DONE | `docs/DEPENDENCY_LICENSES.md`, generated and checked by `scripts/check-licenses.mjs`; the check is wired into the repo gate (`scripts/check-rules.mjs`). |
| RR-14 | SECURITY.md names a private route | DONE | `SECURITY.md` names `developer@roamtheweb.app` and a three-business-day acknowledgement. |
| RR-15 | No secrets in the tree or its history | DONE | `node scripts/check-rules.mjs` exits 0 with `No rule violations`; `.github/workflows/secrets-scan.yml` runs on every push and pull request. |
| RR-16 | A privacy policy and terms exist, and telemetry is disclosed | DONE | `web/src/app/privacy/page.tsx` discloses Sentry for the Firefox extension and names Functional Software, Inc.; `web/src/app/terms/page.tsx` is present. |
| RR-17 | Code signing is done, or "unsigned" is said | PARTIAL | The Android release is signed in Android Studio. Store listings accept an unsigned extension package for review. No release note states which artifact is signed and which is not. |
| RR-18 | The README covers what, requirements, install, run and troubleshooting | DONE | `README.md` covers what Roam is, prerequisites, per-surface setup, tests, and troubleshooting. The backend command caveat above still applies. |
| RR-19 | User docs, FAQ and a usage reference exist | DONE | `docs/user-guide.md`, `docs/HELP_FAQ.md`, and the in-app help page `web/src/app/help/page.tsx`. |
| RR-20 | CONTRIBUTING, issue templates and a pull request template exist | DONE | `CONTRIBUTING.md`, `.github/ISSUE_TEMPLATE/`, `.github/pull_request_template.md`. |
| RR-21 | User release notes ship with each surface | PARTIAL | Android has `android/release-notes/1.7.2.txt` and the earlier versions beside it. The extension has `extension/release-notes/0.7.0.txt`. `releases/extension-0.7.0.md` carries the web and extension notes for the shipped versions; the web app has no version to attach a note to yet. |
| RR-22 | CODE_OF_CONDUCT exists; architecture is documented | DONE | `CODE_OF_CONDUCT.md`; `docs/ARCHITECTURE.md`, `docs/ALGORITHM.md`. |
| RR-23 | A support channel is named | DONE | `docs/STORE_SUBMISSION_GUIDE.md` names `support@roamtheweb.app` and https://roamtheweb.app/support; `web/src/app/support-roam/page.tsx`. |
| RR-24 | An app icon exists in every size a store wants | DONE | `docs/branding/icon-512.png` measures 512x512; the Play high-resolution icon at `android/app/src/main/ic_launcher/play-store-icon-512.png` measures 512x512 (both measured 2026-12-31); `web/public/favicon.ico` plus the `icon-16/32/192/512/1024.png` set; Android adaptive `mipmap-anydpi-v26/ic_launcher.xml`. |
| RR-25 | The logo and its sources live in `docs/branding/` | DONE | `docs/branding/` holds `mark.svg`, `mark-mono.svg`, `logo.svg`, `favicon.svg`, `social-card.svg` and its PNG, and a `README.md` one-pager. |
| RR-26 | Screenshots show the current UI | PARTIAL | `docs/screenshots/desktop.png` and `mobile.png` date from 2026-12-23 (commit `d6180512`). No extension screenshot; the Android store screenshots the guide asks for are not in the tree. |
| RR-27 | A wordmark, a palette and a favicon exist | DONE | `docs/branding/README.md` carries the palette, typefaces and clear space; `docs/branding/logo.svg`; `web/public/favicon.ico`. |
| RR-28 | A social preview exists and the product pages exist | DONE | `docs/branding/social-card.png` measures 1200x630; `web/src/app/how-it-works/`, `desktop/`, `android/`, `extensions/`. |
| RR-29 | A demo video or GIF exists; the app has an About with its version and licence | PARTIAL | `docs/VISUAL-RECORDING.md` describes how to record the UI; no release announcement draft is checked in. The Android in-app About covers the RELAY program, not the app. |
| RR-30 | A tag matches the version, and artifacts with checksums are published | PARTIAL | `git tag --list` returns only `pre-cyberdeck-web`: no `v1.7.2` tag. No AAB or checksum is published. The `v*` tag path that builds the store pack exists in CI and has not been exercised by a real tag. |
| RR-31 | The auto-update feed is tested | PARTIAL | Play self-updates the Android build; the extension stores update from their listings. No record of a Play internal-test track run is in the tree. |
| RR-32 | Backup and restore are documented; a crash reporting path exists | PARTIAL | `docs/INFRASTRUCTURE.md` and `docs/DEPLOYMENT.md` mention backups. No user-facing backup or restore instruction. Crash reporting is wired on all three surfaces (Sentry), and the privacy policy discloses the extension half. |
| RR-33 | A launch plan and first-days support coverage exist | PARTIAL | `docs/LAUNCH.md` drafts the 1.7.2 announcement with audience, channel, assets, success measure and rollback; date, channel and the support window are marked `owner to set`. |

# Changelog

All notable changes to the Roam browser extension.

## [0.7.0] - 2026-12-28

### Added
- Error reporting on Firefox, behind a consent card. The no-op stub is gone: both builds carry the same consent-gated facade (`src/lib/sentry.ts`), so a Firefox crash reaches `ROAM-EXTENSION` tagged `dist: firefox` instead of vanishing. The first popup open asks for the optional `technicalAndInteraction` permission, and the answer is a toggle under Settings -> Privacy -> "Send error reports" afterwards; a refused grant sends nothing and costs no feature.

### Fixed
- The scrubber now covers what a call site can hand it: `extra` values are walked at any depth, and URL-shaped text is redacted in breadcrumb messages and tag values as well as in the event message and exception values. A test walks `extension/src` so a `setUser`, `addBreadcrumb` or `configureScope` call cannot come back unnoticed.
- A URL inside an error message is redacted before the event leaves the browser. `fetch` writes the requested URL into its own error text, where the field-level scrubber could not see it; messages and exception values now go through the same scrubber, so the opt-out promise holds for free text too.
- Source maps no longer reach a submission package. `createZip()` excludes `*.map` in both builds, so the AMO zip stays clean even without `SENTRY_AUTH_TOKEN`, where the upload plugin's post-upload deletion never runs.
- `--firefox` builds report `dist-firefox/` instead of `dist/`, so the one line the build prints names the directory the artefact is actually in.
- `validateEnvironment()` takes the three build constants as an argument. The suite that claimed to stub them could not — `define` had already inlined the values — so the `SENTRY_DSN` warning case now fails when the branch is removed.

### Fixed
- A service worker left behind by a previous build no longer files a Sentry `error` for every message type it does not recognise. It answers with a distinct `UNKNOWN_MESSAGE_TYPE` reason, reported at `warning`, so a stale worker stops looking like a broken handler.
- The popup detects a stale worker through a build-version handshake on `GET_STATE` and tells the user to reopen the extension, instead of silently falling back to default settings or dropping the challenge chip.
- Rebuilding empties `dist/` first, so a stale bundle cannot survive alongside a newer manifest, and the build logs the release tag it baked in.
- A dry feed now says which kind of dry it is. When `roam` finds nothing, the popup explains whether the pool is read out, every domain is cooling down (and when the first returns), or the focus filter is hiding everything — instead of one generic "you've explored everything" screen with an "Edit categories" button that could not help the last two.

### Removed
- Dwell-time reporting is removed rather than repaired: the popup no longer measures how long a page stayed open. `dwell_ms`/`skipped` were only ever read to nudge recommendations, and the write was silently dropped by row-level security anyway, so nothing changes about what Roam knows — which URLs it served you. That ledger is `seen_urls`, written by `roam()` on a live serve and by `mark_url_seen()` when a prefetched URL reaches the screen.

## [0.6.0] - 2026-11-08

### Fixed
- Saved pages no longer expire after 30 days, and pages saved while signed out are listed locally instead of disappearing; they are pushed to the account the next time the saved list loads.
- Notification taps now mark the item read **and** open its target (shared URL, badge, level-up, challenge, follower profile), matching web and Android.
- Badge and challenge chips count unlocked badges and active challenges instead of every row in the table.
- Settings controls (public profile, skip paywalled, deep-dive mode, always-translate, discovery languages) hydrate from the account on open instead of always rendering unchecked/English.
- Duplicate click listeners no longer stack on the saved-pages list each time it opens, which fired repeated removals.
- "Translate this page" is a clean one-shot action again; "Always translate roamed pages" is a separate persisted setting.
- New Google sign-ups see a "Claim your username" row instead of copying a broken `/u/undefined` profile link.
- Stale engagement samples (popup closed before the next roam) are dropped rather than reported as long dwells.
- Removed dead message types and handlers (`GET_USER_CATEGORIES`, `SET_USER_CATEGORIES`, `GET_SUBCATEGORIES`, `SET_DISCOVERY_LANGUAGE`) and the stale `lib/debug.ts`, which described the retired URL-queue architecture. Every remaining request type is reachable from a UI surface.
- Sign-in opens one new tab instead of an `identity` window followed by a second tab. The OAuth redirect now returns to the extension's own `callback.html` (`chrome-extension://<ID>/callback.html` must be listed in Supabase > Authentication > URL Configuration > Redirect URLs), the launch is deduped so a retry or double click cannot open a second tab, and the callback tab lands on `roamtheweb.app/profile`.
- Unused `identity` permission removed from both manifests; `tabs`, `storage`, `alarms` and `notifications` are the whole permission set now (rule E.4).
- Edge Function calls from the Firefox build complete again: the functions now echo `moz-extension://` origins (`supabase/functions/_shared/cors.ts`), where before every response was rejected with `CORS header 'Access-Control-Allow-Origin' does not match` and the popup could only report a fetch failure.
- A `roam` call that never reached the server — DNS, TLS, a dropped connection, a CORS rejection — is retried before it fails, and says "Couldn't reach Roam's servers. Check your connection and try again." instead of the Supabase SDK's "Failed to send a request to the Edge Function". Prefetch stays single-attempt, so an outage cannot multiply into retries.

### Added
- ROAM-OS theme for the popup — phosphor-teal and gold on abyss, Space Grotesk and IBM Plex Mono bundled, a status bar that names the current screen, and an opt-in CRT overlay. Effects paint inside the popup only: never on the OAuth tab and never on the page being browsed.
- Display section in the config panel: a ROAM-OS/Classic switch plus CRT effects, static and flicker toggles, persisted as `app_theme_variant`, `crt_effects`, `crt_static` and `crt_flicker` — the same keys Android reads. Static and flicker default off.
- `src/theme.css` as the single palette and typography source, shared by the popup and the OAuth callback page, with unit coverage for the appearance switches.
- Collections screen in the popup — rename, delete (two-tap confirm), make public/private, copy public link — backed by the existing `collection` Edge Function actions.
- Deep-dive discovery toggle and multi-language filtering, both persisted to `user_settings.preferred_languages` / `discovery_mode`.
- Level, XP, day streak and roamed/submitted counters in the "You" section.
- Desktop notifications (opt-in, `desktop_notifications` toggle) for follows, shares, badge unlocks, level-ups and challenge completions. Unread notifications are polled on a 5-minute `chrome.alarms` schedule and a tap opens the same target the web bell uses. Unlocks that land while the popup is closed also show as a toast on the next open.
- Community screen: the activity feed for the people you follow, plus follower/following lists with unfollow. Follow and unfollow call the `follow` function, so social XP and badge evaluation still run server side.
- You screen: one-time username claim, editable display name and bio, and password change for email accounts (re-authenticates first, as the web settings page does).
- Unit coverage for notification payloads, watermark selection, activity wording and input validation, plus the OAuth tab flow — the `auth_flow` TTL and shape check, the in-flight dedupe, and focus/relink behaviour (128 tests total).

### Changed
- Popup colours are semantic tokens now (`--danger`, `--ok`, `--info`, `--accent-ink`) instead of hardcoded hex, so both themes colour error and success states correctly; accent-backed buttons pick an ink colour that stays legible on gold. `--text-secondary` is finally defined — it was referenced once and resolved to nothing.
- Service worker split: the collections, notifications and preferences handlers moved to `background/handlers/`, URL normalisation to `lib/url.ts`, and the whole auth surface to `background/auth.ts` — session state, email/password and the tab-based OAuth flow, with the `auth_flow` marker shared with `callback.ts` through `lib/auth-flow.ts`. `background.ts` went from 1,350 to 939 lines; discovery and the interests/saved/profile-stats handlers remain to be split (rule E.3).
- Two new manifest permissions, `alarms` and `notifications`, both documented in the `DESIGN.md` permissions table (2.5).

### Still on the web app
- Data export and account deletion stay on the web settings page, linked from the You screen: export needs an authenticated file download and deletion is irreversible.

## [0.5.0] - 2026-08-05

### Changed
- Discovery algorithm v31–v35 — inline scoring eliminates N+1 per-row sub-queries, parallel batch RPC calls with `Promise.allSettled`, TABLESAMPLE increased from 5% to 15%, seen_ids cap reduced from 10K to 3K, Phase 2 LIMIT increased from 100 to 500, pool-empty guard with BERNOULLI(30) retry. Significantly faster response and fewer false exhaustion states.
- Prefetch focus mode fix — corrected regression where focus-mode prefetch would bypass category filters.

### Fixed
- Badge text readability improved across all platforms.
- Deno type errors resolved in evaluate-badges and challenge Edge Functions.
- `save-url` fire-and-forget chains replaced with async IIFE to prevent unhandled promise rejections.
- Hardcoded secrets removed from scripts directory.

### Backend
- Challenge system — daily challenges with XP rewards and real-time progress tracking.
- `roam-health-check` Edge Function with GitHub Actions health-check workflow.
- Docker Hub login added to CI to fix rate limiting.

## [0.4.0] - 2026-07-29

### Changed
- Discovery algorithm v29+v30 — 5% TABLESAMPLE for variety, 24-hour domain cooldown, exploration bonus for under-explored subcategories, serendipity mode for occasional wildcards, and subcategory rotation for broader coverage over time.
- Cross-platform performance — Batch URL discovery, response caching, and unified tracking parameters reduce latency and server load across all platforms.
- Prefetch optimization — Parallelized reachability checks, added prefetch throttling, deferred `recordUrlVisit` to reduce background work, and fixed focus-mode prefetch regression.

### Fixed
- OAuth sign-in on Chrome — Dual-path `launchWebAuthFlow` with tab fallback for reliability. Added timeout handling for the auth flow.
- OAuth sign-in on Firefox — `postMessage` fallback, `web_accessible_resources` matches corrected, conflicting `service_worker` key removed from background config, and `chrome.commands` guarded for Firefox compatibility.
- Chrome Web Store compliance — Removed unused `identity` permission that was flagged during review. (Corrected in 0.6.0: the permission stayed declared in both manifests until then, so the removal recorded here never landed — see Unreleased.)
- Sentry — Resolved the top errors across both Chrome and Firefox, reducing noise in the issue feed.

## [0.3.0] - 2026-06-06

### Added
- Compact popup UI — Inline notifications, browsing history, stats dashboard, and save confirmation toasts accessible directly from the popup.
- Prefetch validation — New API endpoints and validation logic for proactive cache warming.
- Feature parity with Android — Language preferences, interest scoring, and domain muting now match the Android experience.

### Changed
- Performance improvements — Optimized API calls and reduced redundant network requests.

## [0.2.0] - 2026-06-04

### Added
- One-shot translate button — Replaced the language multi-select with a translate-to picker. Users can now translate the current page to their preferred language with a single click.
- Language preference persistence — Translation language preferences are saved and restored across sessions.

### Fixed
- Translate language preference not being applied correctly in the popup.

## [0.1.1] - 2026-06-02

### Fixed
- Extension startup — Replaced `import.meta.env` references with esbuild `__defines__` to resolve blank popup on install.
- Empty matches in manifest — Fixed build error where manifest regex patterns returned empty arrays.

## [0.1.0] - 2026-05-31

### Added
- Initial release of the Roam browser extension for Chrome and Firefox.
- Tab-based OAuth authentication with Supabase.
- Popup interface with Roam button, rating controls, and language preferences.
- Keyboard shortcut support (`Ctrl+Shift+R` / `MacCtrl+Shift+R`).
- Background service worker for API communication and prefetch.

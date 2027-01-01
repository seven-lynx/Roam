# Changelog

All notable changes to the Roam Android app.

## [Unreleased]

### Changed
- The launcher icon is Roam's original compass again: the parchment, brass and teal compass rose with N/E/S/W, replacing the mechanical lynx. Legacy launcher bitmaps are regenerated at every density from the 512px master, the adaptive foreground is the same art inside the 66dp safe zone on a `#E5D5B7` parchment ground, and the Play 512px icon now exists at the path the store guide names. This lands with the next version code, because 1.7.2 (`versionCode 39`) was already uploaded to Play without it.

### Docs
- The `[1.7.2]` section no longer claims the compass icon: 1.7.2 shipped as the tooling-only build, and the icon is recorded under `[Unreleased]` instead.

## [1.7.2] - 2026-12-31

### Changed
- The app itself is unchanged in this release. The one Android change since 1.7.1 is the build tooling: the Gradle wrapper moved from 9.8.2 to 9.9.3 (#193), which affects how the app is built and not what it does. This version exists so the next Play upload carries a new `versionCode` (39).

## [1.7.1] - 2026-12-23

### Changed
- The launcher icon is now one fixed icon, the dark mechanical lynx, for every theme. The Classic/ROAM-OS activity-alias icon switch, `AppIconManager`, its callers and the ROAM-OS icon resources are removed; `MainActivity` carries the launcher intent filter and the adaptive icon is the lynx art on a `#111827` ground.

### Fixed
- A transient 504 from `rate` no longer arrives as an "UnauthorizedRestException" Sentry group or drops the rating. supabase-kt 3.0.2 maps every status except 400, 401 and 404 to `UnauthorizedRestException`, so the client reads the real HTTP status: a 5xx, 408 or 429 queues the rating for retry instead of reporting it, and `rate()` now waits for an access token the same way `roam()` and `submitUrl()` do (issue #181).
- Expected submit-url rejections no longer file Sentry warnings. 400 is input validation (not a URL, or not http/https), 422 is Safe Browsing and 429 is the hourly cap; the toast already carries the server's message, so only 5xx and unknown outcomes are reported (issue #182).

## [1.7.0] - 2026-12-21

### Fixed
- A rejected Google OAuth callback no longer crashes the app (issue #170). The PKCE exchange ran inside the Supabase SDK's unsupervised `authScope` (`handleDeeplinks`), so `MainActivity`'s `runCatching` never saw a server rejection and the `AuthRestException` (`code challenge does not match previously saved code verifier`) reached the uncaught exception handler. The activity now exchanges the code in its own coroutine and reports failures to logcat and Sentry, ignores a callback whose code was already handled or whose code verifier is gone, and ignores a second tap on Continue with Google while the browser URL is still being generated (two concurrent challenges could overwrite the single cached verifier).
- The prefetch batch now tells the server which domains it is already holding. `roamBatch` sent only the single `exclude_domain`, so since v38 made prefetch stateless (issue #122) two consecutive batches could return the same domains; the warm-fill loop then rejected every candidate on its domain guard, stayed below `WARM_TARGET`, and re-requested every 500 ms while the queue never refilled — instant serve degraded to a network roam once the hot queue drained. `roamBatch` now sends `exclude_domains` built from the hot and warm queues (`bufferedDomainsLocked()`), in the server's own `urls.domain` form (lowercased host, `www.` stripped) so the RPC's exact `u.domain != ALL(...)` comparison actually matches — including subdomain hosts, which the registrable-domain `extractDomain()` would have missed entirely. Web and the extension already did this; Android was the last surface (issue #125).
- A failed URL submission now reports what actually failed. `SubmitResult.Failed` carries the HTTP status and the response body (`RoamRepository.kt`), and `MainViewModel` files the report at `warning` with the status in the message plus the server's own copy and the body as extras. Previously the report was a `captureMessage` of the toast text at default `info` level, so every failure with an unparseable or empty body — including gateway errors that carry no body at all — collapsed into one group quoting a user-facing string: `ROAM-ANDROID-P`, 80 events over five months, no stack, no status, nothing to act on.
- Native crashes now symbolicate in Sentry. `uploadNativeSymbols` was hard-coded off, so the crash handler ran and reported (the SDK's `mechanism.type` was `signalhandler`) but Sentry never received the native symbol files and could only store a frame-less `synthetic` / `system-only` event — `ROAM-ANDROID-15`, a `SIGSEGV` in 1.6.0, named no library, symbol or path and had to be closed as `needs-data`. The flag is now tied to the same `hasSentryInfo` gate as the R8 mapping upload, so a build that carries `SENTRY_AUTH_TOKEN`, `SENTRY_ORG` and `SENTRY_PROJECT` uploads symbols and a build without them stays a no-op instead of failing. `debugSymbolLevel = "FULL"` never covered this: it only fills the native-symbol zip inside the Play AAB, so Play got symbols and Sentry did not. Existing events are not reprocessed — symbolication starts with the next locally built release (issue #94).
- A dry feed now says which kind of dry it is. When `roam` returns 404 the app reads the reason out of the body — pool empty, every domain cooling down (and when the first returns), or the user's own filters hiding what is left — and the end-of-feed screen and the status bar say which, instead of one "You've seen everything" screen whose only advice was changing categories. Same three cases, same wording and same fallbacks as web and the extension (issue #120).
- A prefetched URL now records its serve when it reaches the screen (issue #122). Prefetch responses deliberately carry no discovery state (`roam_prefetch()` writes neither `seen_urls` nor the domain cooldown), so the app calls `mark_url_seen()` at the point a buffered URL is shown. That writes the `seen_urls` row and refreshes the 24 h domain cooldown, so the deck stops re-serving the same domain; a bookkeeping failure is caught so it cannot break the serve.
- Saving your interests is now one transaction and the chosen mode is remembered (issue #121). The picker shows `N of M categories selected` (or topics), adds a Select all action so "everything" is a real choice instead of the by-product of saving nothing, and reads the mode from `user_settings.interest_mode` instead of inferring it from any stray topic row. `replace_user_interests()` writes the mode and the rows together, so a partial or aborted save can no longer leave zero rows (which `roam()` reads as no filter at all) or a partial set, and an unintended pillar tap no longer changes what is served before Save. The scope line makes the selection width visible on the onboarding and profile pickers.
- The last page's pool id is now persisted with its URL and title, so rating, saving to a collection, reporting a dead link and sharing keep working after a restore or a navigation instead of silently no-oping (issue #89).
- Placeholder pages with no pool id no longer post a blank or non-uuid `url_id`: an up-vote opens the submit sheet, a down-vote still advances, reporting says `NO POOL ID // REPORT SKIPPED`, and `rate`, `add_item` and `report-url` reject a blank id before the wire (issue #88).

## [1.6.0] - 2026-11-07

### Added
- Cartridge shelf — the config sheet's "software shelf" tile is now **cartridges** (`PROGRAMS // CARTRIDGES`), listing the five ROAM-OS arcade programs the handheld ships: RELAY, BOTFIELD, COMPILER, DEBRIS and FIREWALK.
- BOTFIELD — native Compose minesweeper: an eight-by-eight grid with ten buried bots, flood-fill sweeps, long-press or FLAG MODE to flag, and a bigger, denser board each level.
- COMPILER — native Compose falling-shard game: a 10×20 board on one Canvas, seven shards, transport keys plus swipe, and a level every five compiled lines.
- DEBRIS — native Compose drift through the debris field: Canvas ship and wreck, a hold-to-thrust D-pad or analog stick (toggleable), a FIRE key, and a new wave every level.
- FIREWALK — native Compose perimeter crossing: rule-filter lanes, carrier packets across the dark static, five open ports per level.
- FIREWALK also hops from an analog stick — a `D-PAD ⇄ STICK` toggle swaps the on-screen pad for a thumb stick that keeps hopping while a direction is held.
- Native game XP parity — the handheld now calls the `game-action` edge function exactly as the webapp does, so level clears (+10 XP), game wins (+100 XP) and post-cap game-over bonuses award the same ordinary Roam XP. Badges and level-ups arrive through the existing notification → celebration pipeline.
- Shared program chrome — one boot-time controls guide, one READY / LEVEL CLEAR / LEVEL START / game-over overlay, and one analog stick across every program, mirroring the web components.
- RELAY now runs the shared level loop (five packets per level, tightening tick) like the web game, instead of a single endless run.
- Unit tests for the registry, the XP economy, the shared level loop, and every game's rule model (BOTFIELD, COMPILER, DEBRIS, FIREWALK).

### Changed
- Deck MENU key doubles as a home key — pressing it while the launcher, the COMMS menu, the translate picker, the cartridge shelf or a running program is on screen dismisses that overlay and returns focus to the page, instead of stacking another window on top. System back does the same, and the Roam / thumbs / Settings keys no longer leave a game running behind the tab they open.
- BOTFIELD's shelf copy now matches the shipped board (ten bots on an eight-by-eight grid, not six on six).
- Prefetch stays off when it is switched off — changing focus mode, a focus category, a subcategory or the collection filter no longer restarts the background prefill workers behind a disabled prefetch toggle. The next roam still carries the new filter.
- Program paths use the Unix-style `/roam/bin/<PROGRAM>` flavour shared with the webapp.
- The handheld ships no text adventures — the UNDERWEB program and its Kotlin parser/world port are gone, and SUBSTRATE's diegetic "not yet installed" stub is gone with the `requiresInstall` registry flag. The five arcade cartridges are the whole shelf.

### Fixed
- Unit-test runs no longer report to Sentry. The Robolectric suite builds the real `RoamApplication`, so the SDK used to ship test-harness failures — a mocked repository exception, heap exhaustion, a mockk coroutine error — to the live project as if they were device crashes. Error reporting is now skipped whenever the process is a JVM test, and real devices and emulators report exactly as before.
- The build rejects a `SENTRY_DSN` that points at the wrong Sentry project. A DSN's path segment is the project id, and copy-pasting one from another surface is how `ROAM-EXTENSION-J/K/M` filed Android test-harness failures under `roam-extension`; `local.properties` must now carry the Android project id (`4511314873090048`, `roam-android`) or the build stops with the mismatch named.

- BOTFIELD's board rules now match real Minesweeper on the handheld: the opening sweep is guaranteed safe and opens an area, tapping a satisfied number chords its neighbours (detonating on a wrong flag), and the HUD shows the remaining bots (`total − flags`) instead of the total.
- The deck's READY and BUFFER lights track the prefetch queues again. Both read `00` permanently once the queue-size publisher was dropped from the prefetch pipeline; the sizes are now republished under the prefetch lock whenever the queues change (a roam hit, a warm fill, a hot promotion, and every queue reset).
- The ROAM-OS scan overlay no longer flickers at the end of a page load. The "MOUNT COMPLETE" beat used to be armed from a post-composition effect keyed on the overlay's own visibility, so the overlay was torn down for a frame — flashing the live page — and then re-shown for its 500 ms. `MainViewModel.onPageRevealed()` now holds the reveal latch for the beat (`revealFinishing`), so the page appears once, after MOUNT COMPLETE; a failed load and a resume of an already-committed page still reveal immediately.

### Server
- `game-action` now accepts `minesweeper`, so BOTFIELD awards XP and `win-botfield` / `gamer-all` are earnable on both surfaces.

## [1.5.0] - 2026-11-02

### Added
- In-device programs — a "software shelf" (`ProgramsScreen`) reachable from the config sheet, backed by a shared `Program` registry that mirrors the web's four shipped games (RELAY, BOTFIELD, COMPILER, DEBRIS).
- RELAY — a native Compose Snake game running inside a `RoamOsWindow`: a single-canvas board (one snapshot per ~110ms tick), swipe gestures or an on-screen D-pad (toggleable), a boot-time controls guide, an ABOUT/LICENSE drawer, and click/tick sound effects gated on the SFX toggle.
- Unit tests for the program registry and swipe-steering resolver.

### Changed
- Hardware embellishments (antenna, nixie, activity LED, vacuum tube) are off by default on fresh installs; existing installs keep their saved choice.
- Screen effects are scoped to the ROAM-OS shell: switching to Roam Classic turns them off and remembers the setting, and switching back to ROAM-OS restores it.

### Fixed
- Deck system readout — the strip scrolls its messages continuously again instead of showing one clipped message and then sitting blank; the marquee lays every repeated tile out at full width and its tile maths is covered by unit tests.
- Returning from the lock screen or another app no longer strands the app on the boot/scan screen. `ON_RESUME` in `RoamWebView` now releases the loading latch for an already-committed page (Chrome fires no load/pageshow event there), re-arms recovery when a load was dropped mid-flight, and bumps `recreateNonce` to rebuild the WebView when `onRenderProcessGone` reports a killed renderer — that path previously left the process-wide `pauseTimers()` pause in place, so every subsequent `loadUrl()` stalled with no terminal callback.
- `MainViewModel.beginPageLoad()` arms a 12 s fail-open timer, so a missing reveal callback can never hold the overlay closed indefinitely; `onPageRevealed()` cancels it.
- `roam()` latches the loading overlay only after its 1 s debounce guard — a debounced tap used to arm the overlay and return without starting a load.
- `webViewLoading` in `DiscoverTab` is plain `remember` again; restoring `true` from saved state after process death drove `isRoaming` with no load in flight.
- Main-frame load errors release the overlay so the "This page couldn't load" box is reachable instead of sitting behind the boot screen.

## [1.4.0] - 2026-10-29

### Added
- Diegetic control deck — ROAM-OS renders the phone as a handheld device: a hardware chassis with a screen recess and bezel, plus a physical control deck (Roam / thumbs-up / thumbs-down / navigation keys) with tactile press, latched keys, click sounds, and a mute/comms key pair.
- Deck system readout — a scrolling system-message pager alongside "READY" and "BUFFER" queue LED modules, an XP flash, and an online/offline indicator.
- E-ink system readout (default) — the system-message strip renders in the Roam-OS mono font on a flat paper panel for legibility; the original 7-segment glow style remains as a "System readout" option.
- Coherent deck status — "UPLINK DOWN // OFFLINE" and "UPLINK RESTORED // ONLINE" messages on connectivity changes, with flavor text only shown while idle.
- Hardware customization — selectable chassis/deck material texture (metal, plastic, wood, leather), deck layout/size/shape, control-button labels, and a bezel fisheye toggle.
- ROAM-OS color schemes — separate OS (display/terminal) and hardware (chassis/deck) accent palettes.
- Theme-locked launcher icon and boot/standby animations for ROAM-OS.
- Settings Hub with per-category settings screens (Appearance, Browser, Discovery, Notifications & Effects).

### Changed
- ROAM-OS is now the default theme (previously Roam Classic).
- Linux-flavored flavor text throughout ROAM-OS (replacing Windows/DOS references).
- Seven-segment LED font moved from the deck readout to the READY/BUFFER queue modules.
- Control deck button labels default to off.

## [1.3.0] - 2026-10-28

### Added
- ROAM-OS theme — a retro-futuristic "ROAM-OS handheld" look matching the website: phosphor-teal and gold palette, Space Grotesk + IBM Plex Mono typography, CRT scanline/grain/vignette effects, and an OS status bar showing the current category, subcategory, and domain.
- Appearance settings — theme switcher (Roam Classic / ROAM-OS), device-frame toggle, and CRT-effects toggle.
- Boot/scan loading screen with themed messages and a "MOUNT COMPLETE" finish beat before each page is revealed.

### Changed
- "You" hub renamed to "Settings Hub" and merged with the Settings screen — the hub now lists Account, Social, and Preferences sections, with Appearance, Browser, Discovery, and Notifications & Effects opening their own screens.
- Settings sub-screens use diegetic ROAM-OS headers, flavor text, and slide transitions.
- Bundled Space Grotesk and IBM Plex Mono fonts for the ROAM-OS theme.
- Roam Classic remains the default; the existing look is unchanged.

## [1.2.1] - 2026-10-10

### Added
- Full-screen celebration animations for badge unlocks, level-ups, and challenge completions (spring pop-in card, tier-colored confetti, and distinct haptic patterns per event).
- Sound effects for gamification moments (badge earned, level up, challenge complete) via a new SoundPool-based `SoundManager`.
- "Feedback & Effects" settings: sound effects, haptic feedback, and celebration animations toggles.
- `CelebrationEvent` pipeline that detects new `badge_unlocked` / `level_up` / `challenge_complete` notifications and plays celebrations sequentially without double-firing (watermarked by `created_at`).

### Changed
- Tap haptic feedback now respects the "Haptic feedback" setting.
- `AppNotificationData` now parses `xp_reward`, `xp`, and `badge_slug`, and accepts both `new_level` / `level` for level-up notifications.

## [1.2.0] - 2026-08-05

### Added
- Daily challenges with XP rewards and real-time progress tracking. Complete tasks like rating URLs, discovering new pages, and exploring categories to earn bonus XP.
- Challenge screens (ChallengesScreen, ChallengeCard, ChallengeWidget) with progress bars and countdown timers.
- `user_actions` table and database trigger for real-time challenge progress updates.

### Changed
- Discovery algorithm v31–v35. Inline scoring eliminates N+1 per-row sub-queries, parallel batch RPC calls with `Promise.allSettled`, TABLESAMPLE increased from 5% to 15%, seen_ids cap reduced from 10K to 3K, Phase 2 LIMIT increased from 100 to 500, pool-empty guard with BERNOULLI(30) retry. Significantly faster response and fewer false exhaustion states.
- Android session wait reduced from 10s to 3s for faster queue refills.
- Roam health check endpoint added for CI gating and monitoring.

### Fixed
- Status bar no longer disappears during WebView URL loads.
- Submit-URL full-stack audit. Admin-moderation DB role lookup fixed, notification sent on approval, toast messages corrected, settings autofill improved.
- Badge text readability improved across all screens.
- Deno type errors resolved in evaluate-badges and challenge Edge Functions.
- `save-url` fire-and-forget chains replaced with async IIFE to prevent unhandled promise rejections.
- Hardcoded secrets removed from scripts directory.

### Backend
- Challenge system migration (`20260805000000_challenge_system.sql`) with daily challenge generation, progress tracking, and XP rewards.
- `user_actions` table and trigger for real-time challenge progress.
- `cron-daily-challenges` Edge Function for automated daily challenge seeding.
- `challenges` Edge Function for challenge queries and progress.
- `roam-health-check` Edge Function with GitHub Actions health-check workflow.
- Docker Hub login added to CI to fix rate limiting.
- Deploy workflow updated to include challenge functions.

## [1.1.9] - 2026-07-29

### Changed
- Discovery algorithm v29+v30 — 5% TABLESAMPLE for variety, 24-hour domain cooldown, exploration bonus for under-explored subcategories, serendipity mode for occasional wildcards, and subcategory rotation to ensure broader coverage over time. Extracted `eff_score` to a dedicated SQL function for maintainability.
- Cross-platform performance — Batch URL discovery, response caching, and unified tracking parameters reduce latency and server load across Android, extension, and web.

### Fixed
- Restore last URL after process death — The app no longer shows a blank screen when returning after Android kills the WebView process. The last viewed URL is saved and restored automatically.
- Config sheet now shows current URL — Tapping the swipe-up sheet displays the page URL with a copy-to-clipboard button for quick sharing.
- Collections now load on demand — Opening the config sheet triggers collection fetch so the "Add to collection" picker always shows up-to-date lists.
- Sentry — Resolved top crashes and errors across Android, including renderer death recovery edge cases and stale callback guards.
- Extension OAuth sign-in fixed on both Chrome and Firefox — Chrome uses dual-path `launchWebAuthFlow` with tab fallback; Firefox uses `postMessage` fallback. Removed conflicting `service_worker` key and guarded `chrome.commands` for Firefox compatibility.
- Extension prefetch improvements — Parallelized reachability checks, added prefetch throttling, deferred `recordUrlVisit` to reduce background work, and fixed focus-mode prefetch regression.

### Backend
- Idempotent RLS policies — Added `DROP POLICY IF EXISTS` before `CREATE POLICY` to make migrations repeatable.
- Fixed `evaluate_badges` return type mismatch — Added `DROP FUNCTION` before `CREATE OR REPLACE`.
- CI — Declared `EdgeRuntime` type for Deno checks to pass in CI pipeline.

## [1.1.8] - 2026-07-10

### Fixed
- Moderator panel missing on You tab — Role unlock was a one-shot check at ViewModel init, which often ran before sign-in finished. Now observes `sessionStatus` continuously: unlocks admin/mod on `Authenticated`, clears on sign-out. Role is read from `session.user.appMetadata` via `jsonPrimitive`. Opening the You tab also re-syncs role.
- Scroll position still lost on background/return — `evaluateJavascript(save)` raced `pauseTimers()` so localStorage never received Y. Save now completes (callback + 250ms safety) before pause. Kotlin keeps a scroll-Y backup and passes it to restore on resume / after page reload. Delayed `scrollTo` covers OEM WebViews that reflow to top.
- Config sheet auto-opens on return from background — Material3 `BottomSheetScaffold` could remeasure/restore to `Expanded` while `showConfigSheet` stayed false, and nothing re-applied the closed state on resume. Now re-asserts peek/expand from the VM flag on every `ON_RESUME`, and mirrors user swipe into the VM (with a short suppress window so resume cannot flip the flag open).

### Changed
- Version 1.1.8 (versionCode 29).



## [1.1.7] - 2026-07-10

### Fixed
- Admin/mod menu not appearing — Admin and moderator panels now auto-unlock from the JWT role on session load. Moderators no longer need the 5-tap Settings easter egg. `checkUserRole()` retries with backoff (up to 5s) so the panel unlocks even when Supabase auth initializes after the ViewModel.
- Scroll position lost when app is backgrounded — WebView scroll is saved to localStorage (survives renderer death) and force-saved/restored on `ON_PAUSE`/`ON_RESUME`. Height-aware polling waits for lazy content before restoring. Snapshot overlay covers white flash during renderer recovery. Removed race between `ON_RESUME` restore and `onPageFinished` re-injection.
- Status bar flash during page load — Theme and WebView re-assert system bars after resume and page finish so sites cannot hide the status bar via theme-color / fullscreen hints.
- Web admin gate — `/admin` now allows both `admin` and `moderator` JWT roles (matches Android mod panel access).

### Changed
- Config sheet peek height increased from 15dp to 28dp for a more reachable handle.
- Version bumped to 1.1.7 (versionCode 28).


## [1.1.6] - 2026-07-08

### Fixed
- CI pipeline — Resolved all lint errors and warnings across the project.
- Edge function type safety — Fixed Deno type errors in admin-moderation and submit-url edge functions.

## [1.1.4] - 2026-07-07

 ### Fixed
 - Badge count inconsistency — Profile pages (both web and Android) now show a single, consistent badge count derived from actual unlocked badges. Fixed `profile.badge_count` denormalized counter drifting from `user_badges` due to missing `unlocked_at` timestamps on badge inserts. All four profile views (own profile, public profile on both platforms) now share the same source of truth.
 - Streak days always showing 0 — `update_streak()` was only called from the Roam edge function with silent error suppression. Added `record_daily_activity()` helper and now maintain streaks from all user actions: roaming, saving URLs, submitting URLs, and following users. Profile edge function now returns gamification data including `streak_days`, `max_streak`, `xp_total`, `level`, and badges.
 
 ### Backend
 - Added `sync_profile_badge_count()` function — reconciles `profiles.badge_count` with actual locked badges and runs after every `evaluate_badges()` call
 - Added `record_daily_activity()` helper — ensures `user_daily_activity` row exists for today, then calls `update_streak()`; called from roam, save-url, submit-url, and follow edge functions
 - Fixed `evaluate_badges()` — now explicitly sets `unlocked_at = now()` on all badge unlocks to prevent future drift
 - Hardened `update_streak()` with better NULL handling
 - New migration repairs existing `user_badges` rows with `NULL unlocked_at` and syncs all `profile.badge_count` values
 - Profile edge function now returns gamification data (`xp_total`, `level`, `streak_days`, `max_streak`, `badge_count`), badges array, and `collections_count`
 
 ## [1.1.3] - 2026-07-07

### Fixed
- Background/foreground URL drift — WebView no longer restores stale URLs from before process death. Changed savedState Bundle from `rememberSaveable` to `remember` so the ViewModel remains the single source of truth for current navigation, eliminating the "current URL changes after switching apps" bug.
- Duplicate history entries — Fixed URL history recording from both `roam()` and `onWebViewUrlChanged()` firing for the same navigation. Combined with the URL drift fix, this eliminates 2-3 duplicate entries per page visit.
- Inflated XP — Same root cause as duplicate history (spurious page reloads on resume). Fixed by the URL drift resolution above.
- Admin/mod menu buttons — Moderator links previously pointed to `/moderator?view=...` (a non-existent route, returning 404). All links now use the correct `/admin?view=...` paths. Merged admin and moderator sections into a single combined panel with role-correct heading. Added Badges, Email, and Beta Signups links for admins. Admin-only URL loader field.
- Webapp sign-in in WebView — Fixed race condition where the session cookie wasn't propagated before the WebView started loading roamtheweb.app pages, causing blank/unauthenticated views. WebAuthUtil now retries session retrieval (3 attempts, 200ms delay), sets explicit Max-Age cookie expiry based on JWT lifetime, and added `injectSessionAndWait()` with a 300ms post-flush delay for atomic navigation + auth.
- Public profiles failing to load — Fixed two bugs: (1) `getPublicProfile()` in the repository was passing a malformed full URL to `functions.invoke()` instead of the function name + body pattern used by every other method, causing all requests to fail silently. (2) The profile edge function only read `username` from GET query params, but the Android SDK sends POST with a JSON body — now accepts both.
- Public profile blank screen — Added explicit fallback state for when the profile is null but not in a loading/error state, showing a "Couldn't load this profile" message with a Retry button. Added Sentry exception capture to the profile load failure path for observability.
- URLs opening in external browser — Restored three critical WebView containment guards that were missing: `onCreateWindow` override to capture `window.open()` and `target="_blank"` links inside the same WebView; scheme blocking in `shouldOverrideUrlLoading` to block `intent://`, `market://`, `tel:`, and other non-http schemes; and the deprecated `shouldOverrideUrlLoading(String)` overload for OEM WebViews (Samsung, Huawei) and server-side redirects.
- Admin mode security — Regular users can no longer unlock admin mode by tapping version 5× in Settings. Admin mode is now exclusively auto-enabled by `checkUserRole()` when the JWT contains `role=admin`. Moderator mode still unlocks via tap for JWT-verified moderators.

### Changed
- Config bottom sheet — Admin and moderator panels merged into a single section with a dynamic heading ("🔒 Admin" vs "🛡️ Moderator"). All actionable links now use verified `/admin?view=...` routes.
- Cookie injection — WebAuthUtil retries up to 3 times with 200ms delays if Supabase session isn't available on first call, handles token propagation race at app startup.
- Public profile screen — Added Retry button to both error and null-profile states for self-recovery without navigating away.

### Web
- Admin dashboard — Added `ModeratorRedirect` component that redirects `/moderator` → `/admin`, so old deep links from previous app versions don't 404.

### Backend
- Profile edge function — Now accepts both GET (query params) and POST (JSON body) so both the web app and Android app can use the same endpoint.

## [1.1.2] - 2026-07-06

### Added
- Social features — Follow/unfollow users, view public profiles, search users, and share URLs with friends directly from the app.
- "You" tab — A new hub replacing the Settings bottom bar icon. View your level, XP, streak, follower/following counts, and badges at a glance, with quick access to all account and social screens.
- Profile screen — View any user's public profile including bio, badges, collections, and follower/following counts. Follow or unfollow with a single tap.
- Activity feed — See what people you follow are discovering and rating in real time, powered by a new server-side activity tracking system.
- Share with a friend — Send the current page to a follower via the config sheet. Recipients get a push notification.
- User search — Search for users by username to find and follow new curators.
- Copy profile link — Copy your public profile URL to share outside the app.
- Open in Roam Web — Opens roamtheweb.app inside the app with automatic sign-in via session cookie injection.
- Follower/following lists — Tap follower or following counts on the You tab to expand an inline list and navigate to user profiles.

### Changed
- Bottom bar — "Settings" replaced with "You" as the primary hub for account, social, and app configuration.
- Config bottom sheet — Added "Share with a friend" action. "Category preferences" now opens the native profile screen instead of the web app.
- Leaderboard — Tapping a user row now navigates to their public profile.
- Settings screen — Streamlined to browser and discovery configuration only. Profile, saved URLs, history, and notifications moved to the You hub.

### Fixed
- Leaderboard — Fixed crash caused by incorrect JSON response parsing (the Edge Function returns a wrapper object, not a bare array).
- Leaderboard — Top-3 highlighting now uses theme-aware colors readable in both light and dark mode.
- Badges — Badge counts now correctly use the `get_user_badges` RPC instead of querying the bare badges definitions table.
- Leaderboard privacy — Private profiles no longer appear in leaderboard rankings. The Edge Function now filters by `is_public = true`.
- User search privacy — Only public profiles appear in user search results.
- XP farming — Tab switching no longer triggers duplicate roam calls and XP awards. Added client-side debounce (1s) on the Roam button.
- XP consistency — Level now automatically stays in sync with XP via a database trigger. XP no longer appears to "jump up and down" — it only ever increases.

### Backend
- User activity system — New `user_activity` table with automatic triggers on ratings, URL submissions, and collection creation. Powers the cross-platform activity feed via the `get_activity_feed` RPC.
- Leaderboard privacy filter — Edge Function now excludes private profiles from all leaderboard periods.

## [1.0.16] - 2026-07-01

### Fixed
- Discovery returning duplicate URLs — The roam() RPC had been replaced with a primitive stub that didn't record seen URLs or apply domain cooldowns, causing the same top-scored URLs to repeat indefinitely. Restored the full v24 discovery algorithm with TABLESAMPLE variety, weighted-random ordering, interest scoring, and proper seen-URL tracking.
- WebView blocked cleartext HTTP — The network security config blocked all cleartext traffic, preventing pages served over http and https→http redirects (common on legacy web) from loading. Now allows cleartext for displayed content while Roam's own API traffic remains encrypted over https.

## [1.0.15] - 2026-06-12

### Added
- New application icon — Updated the launcher icon with the new Roam logo branding across all densities.
- Leaderboard refinements — Added a period selector (Weekly, Monthly, All Time) to the leaderboard and improved visual feedback with rank emojis and XP tracking.
- Bottom bar interaction feedback — Added temporary haptic-style visual feedback when liking or skipping pages to make interactions feel more responsive.

## [1.0.14] - 2026-06-11

### Added
- Achievements & gamification system — Earn badges and XP as you discover and rate URLs. Track your progress with an in-app level bar, badge gallery, and leaderboard. Badge unlocks trigger celebratory toasts, and level-up notifications arrive via push.
- Badges, leaderboard, and profile screens — Dedicated screens for browsing earned badges, viewing the community leaderboard, and inspecting your own (or others') profile with badges and level progress.

### Fixed
- White screen flash on unlock and cold start — The app no longer flashes a white screen when resuming from background or launching cold. A matching theme background is shown immediately, eliminating the jarring flash before the WebView renders.

## [1.0.13] - 2026-06-10

### Added
- Push notifications via Firebase Cloud Messaging (FCM) — Receive push notifications for important updates and events directly on your device.
- In-app notifications for URL submissions — Get notified within the app when your submitted URLs are approved or rejected, with a dedicated notifications screen to review all past notifications.
- Web + backend push notification infrastructure — Added service worker push handling on web and a Supabase Edge Function for sending push notifications across platforms.

## [1.0.12] - 2026-06-09

### Added
- One-shot translate button — Replaced the broken auto-translate toggle in the config sheet with a one-shot "Translate this page" button. The button triggers Google Translate directly via the WebView, avoiding the reliability issues the toggle had with dynamically-loaded content.
- Proactive cache warming — The WebView now pre-connects and warms the cache for the next queued URL while displaying the current page, reducing perceived load time when moving to the next page.
- Early spinner dismissal — The loading spinner now dismisses earlier (on page commit rather than waiting for full render), providing a more responsive feel.
- Faster queue refill — Queue cold-fill logic is now triggered earlier and more aggressively, reducing wait time between pages.

### Fixed
- Back/forward navigation broken — Fixed a bug where the ConfigBottomSheet's stale callback guard (which checked `previousRawUrl`) would match back/forward navigation URLs, causing the WebView to reload the current page instead of navigating. The guard now uses `RoamState.Loading` state checks, which correctly blocks stale callbacks during active roams while allowing normal browsing navigation.
- Scroll position lost on app background/foreground — Android lifecycle callbacks (ON_PAUSE/ON_RESUME) now force-save and force-restore scroll position via `evaluateJavascript`, bypassing the 200ms JS debounce. Added `pagehide`/`pageshow` listeners in the injected JS for synchronous scroll save on backgrounding and bfcache restore on OEM WebViews. This prevents losing reading position when switching apps or locking the screen.
- Auto-translate reliability — Removed the broken auto-translate toggle whose state tracking relied on unreliable load-time heuristics. The new one-shot button approach is stateless and works consistently across all pages.

## [1.0.11] - 2026-06-08

### Added
- JavaScript-based scroll memory — Scroll position is saved and restored via an injected self-contained script using sessionStorage, replacing the old evaluateJavascript lifecycle hooks. This eliminates async race conditions that could cause scroll to reset or jump on page load, and works independently of Android lifecycle events.
- Polling scroll restoration — The scroll script polls requestAnimationFrame until the page reaches its saved document height before restoring position, preventing premature scroll-to on pages with lazy-loaded content, images, or dynamic layouts.
- Intent scheme blocking — The WebView now blocks non-http/https URL schemes (intent://, market://, tel:, and others) that could be abused to launch external apps or trigger unintended actions from within the Roam browsing session.
- Prefetch WebView hardening — The background cache-warming WebView now blocks all navigation and window.open() calls, preventing prefetch requests from ever opening the system browser or firing intents.

### Fixed
- Removed unused mutableIntStateOf import and dead scroll-state variables (savedScrollY, savedScrollUrl) that were obsoleted by the new scroll-memory script
- Removed onPageStarted scroll-reset logic that conflicted with the new scroll restoration approach
- Removed ON_PAUSE evaluateJavascript scroll capture that had async timing issues on some devices

## [1.0.10] - 2026-06-07

### Added
- WebView renderer death recovery — When the Android system kills the WebView renderer process, the app now restores the page with a snapshot overlay and preserves scroll position, preventing white screens and lost reading progress.
- WebView creation failure handling — If WebView creation fails (e.g. on devices with limited resources), the error is now caught gracefully instead of crashing the app.
- Sentry noise reduction — DNS resolution failures and internal Sentry HTTP client exceptions are now filtered out of error reporting, keeping the issue feed actionable.
- Profile error visibility — Profile save failures now surface an error message to the user instead of silently failing.

### Fixed
- Infinite WebView load loop — Fixed a bug where the WebView would re-issue loadUrl() on every recomposition while a page was still loading, causing an infinite reload cycle that made browsing unusable.
- Bottom sheet animation crash — Added guard for IllegalStateException when bottom sheet animations conflict with rapid user input, preventing crashes during quick Roam/Done interactions.
- Profile empty-string guards — Stat cells and avatar URLs no longer crash on empty or null string values.
- Profile save errors — Failed profile updates now display an inline error instead of appearing to succeed with no changes persisted.

## [1.0.8] - 2026-06-06

### Changed
- Settings screen performance — Language lists are now memoized at file-level constants, eliminating unnecessary list recreation on every recomposition and delivering smooth scrolling throughout the Settings screen.
- In-app history navigation — History URLs now reliably open within the app WebView instead of launching the system browser, keeping all browsing within the Roam experience.
- Sentry initialization hardening — Sentry init is now wrapped in a try/catch to prevent crashes on devices or emulators where WebView is unavailable during startup.
- Session state checks — Improved authentication state detection using session status rather than currentUserOrNull, reducing edge cases where prefetch would start before the session token was fully propagated.

### Fixed
- Settings screen jank — Dropdown menus and language selectors no longer cause UI freezes or stutter during rapid scrolling.
- History URL handling — Added shouldOverrideUrlLoading to RoamWebView, preventing URL delegation to the system browser for history-tapped links.
- Prefetch timing — Added a 100ms delay after session authentication before starting prefetch, giving Supabase plugins time to propagate the token.
- Prefetch batch size — Reduced warm-fill batch size from 4 to 2 to avoid overwhelming the edge function with concurrent requests.

## [1.0.7] - 2026-06-06

### Added
- Language filter for discovery — Users can now filter by preferred language when discovering URLs, enabling more relevant recommendations based on language preference.
- Auto-translate persistence — Language preferences are now properly saved and restored across app sessions.
- URL history — New dedicated history feature to view and revisit previously discovered and visited URLs with full persistence across sessions.
- Page navigation buttons — Improved navigation controls for browsing multi-page content and moving between discovery results.

### Fixed
- Settings screen jankiness — Fixed performance issues in the Settings screen by memoizing language lists, eliminating unnecessary re-renders and UI freezes when navigating settings.
- Scroll state preservation — Fixed scroll position being reset unexpectedly during navigation.
- Navigation flow — Improved consistency of URL handling across history, bookmarks, and discovery surfaces.

## [1.0.3] - 2026-06-02

### Added
- Menu tap-to-close crash prevention — Fixed crash when rapidly tapping the menu to open and close; now debounced with proper state handling.
- Queue domain deduplication — Queue now intelligently skips candidate URLs if a same-domain entry already exists in the queue, preventing rapid-fire serves from the same website.
- Root-domain pattern matching — Enhanced suppression system now matches parent domains across all subdomains (e.g., rating down artist1.bandcamp.com also suppresses artist2.bandcamp.com).
- Domain muting cooldown enhancements — 1-hour cooldown on domain muting now applies consistently in Discovery and Focus modes.
- Registrable domain extraction — When excluding a domain, app now extracts registrable domain (last 2 parts) instead of full hostname, blocking all subdomains at once.
- Smart loading overlays — Loading overlay no longer shows for user-initiated navigation within a page—only displays when loading the actual roam URL itself.
- Network timeout improvements — Removed overly aggressive premature timeouts (8-10s) that were causing startup failures on slow networks; now relies on Ktor's 60s per-request timeout.
- Prefetch validation — Restored parallel validation of up to 3 prefetch URLs simultaneously for faster queue population.
- Background page preloading (opt-in) — New "Preload next page" setting loads the next queued URL in a hidden background WebView while you're reading the current one.
- Queue size and throughput improvements — Hot queue expanded from 10 to 12 slots and warm-fill batch size increased.
- Loading overlay flash fix — Overlay now waits for the page to fully commit before dismissing, eliminating the flash of the previous page's content.

### Fixed
- Menu gesture handling — Added debouncing and error handling to prevent rapid tap crashes; now checks for both Expanded and PartiallyExpanded sheet states.
- Loading overlay polish — Fixed flash of old URLs when loading screen clears; tracks lastLoadedUrl to keep overlay up until WebView finishes rendering.
- Configuration sheet state — Properly collects showConfigSheet state from ViewModel; uses partialExpand() instead of hide() to avoid IllegalStateException.
- Offline queue robustness — Improved queue deduplication logic to prevent serving same-domain URLs in succession.
- Network timeout handling — Removed overly aggressive 8-10s timeouts on repository functions that were causing false timeout errors on cold networks.
- Prefetch validation efficiency — Restored parallel validation to 3 URLs simultaneously for faster queue population.
- Domain muting consistency — Fixed muting behavior to apply appropriate cooldown in Discovery/Focus modes while maintaining full muting in Collections.

### Removed
- Deprecated discoveryMode code — Cleaned up as part of Focus mode transition for cleaner codebase and reduced maintenance surface.

## [1.0.2] - 2026-06-02

### Added
- Material Design 3 UI overhaul — Modern, polished interface with updated typography, colors, and component spacing throughout the app.
- System back button integration — Proper Android back navigation stack with predictable behavior.
- Swipe gesture support — Smooth swipe-up for bottom sheet actions, swipe navigation between tabs, and refined gesture-based controls.
- True offline support — Rate URLs while offline; queued ratings automatically sync when connectivity returns, with duplicate prevention.
- Domain exclusion refinement — Block registrable domains (e.g., itch.io) instead of full hostnames, preventing workarounds via subdomains.

### Fixed
- WebView stability — Fixed white screen on app resume, improved recovery from transient renderer crashes, better handling of memory pressure scenarios.
- Navigation reliability — System back button now correctly maintains navigation stack; no more accidental app exits or unexpected navigation jumps.
- Offline queue robustness — Enhanced sync logic to prevent duplicate rating submissions, improved retry behavior on transient network errors, persistent queue storage.
- Bottom sheet UX — Refined dismiss interactions, better touch target sizing, prevented accidental action triggers from swipe gestures.
- Performance — Reduced jank when loading pages with embedded media, improved scrolling smoothness, optimized WebView memory usage.
- Error handling — Better messaging for transient failures; clearer distinction between network errors, server errors, and client-side issues.

## [1.0.1] - 2026-05-31

### Added
- Material Design 3 redesign
- Refined bottom sheet actions for easier page-level controls (save, share, collections)
- Improved navigation polish across tabs and in-page controls
- Discovery status improvements, including clearer category/domain context

### Fixed
- Fixed white screen on app resume by improving WebView recovery behavior
- Improved reliability when roaming/loading pages after transient network or renderer issues
- Better offline behavior for ratings (queue while offline, sync when connection returns)
- Improved error handling and recovery messaging for roam failures
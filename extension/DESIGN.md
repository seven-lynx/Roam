# Roam Extension — Technical Design

**Version:** 2.0 (rebuild)  
**Last updated:** 2026-11-08  
**Scope:** Chrome MV3 + Firefox MV3 (shared codebase, two manifests)

---

## 1. Overview

The Roam browser extension is a popup + background service worker pair. The user clicks the toolbar button, the popup opens, and they press Roam to navigate to a curated page. Everything else — voting, URL submission, collections, preferences — lives in the config panel.

The rebuild has one goal: **retain every feature with the smallest, most maintainable codebase that correctly models MV3 constraints.**

---

## 2. MV3 Constraints (Why the Old Design Broke)

Understanding these constraints is required before any architecture decision.

### 2.1 Service worker lifecycle

Chrome terminates a MV3 service worker after approximately 30 seconds of inactivity. There is no way to prevent this. Key implications:

- **No persistent background loops.** `while (true) { await sleep(5000); }` loops do not survive beyond one or two iterations before the SW is killed. The previous `validationLoop` and `refillLoop` in `queueManager.ts` were silently terminated by the browser.
- **No in-memory state.** Any JavaScript variable in the SW (including module-level `let` and cached objects) is reset on each new activation. Anything that must survive across activations must be persisted to `chrome.storage`.
- **The SW reactivates on events.** Chrome will restart a terminated SW to handle `chrome.runtime.onMessage`, `chrome.runtime.onConnect`, and other registered event listeners. The SW must be fully functional after a cold start every time.

### 2.2 No-cors fetch in extension context

Extension service workers can fetch cross-origin URLs but only in `mode: 'no-cors'`. In no-cors mode:
- The response body is opaque.
- `response.status` is always `0`.
- `response.headers` is empty.
- `response.ok` is always `false`.

The previous `validateUrl()` in `queue.ts` attempted to validate URLs with `mode: 'no-cors'` and checked `response.status !== 0` — which was always false, meaning every URL unconditionally returned `valid = true`. The validation was a no-op.

**Conclusion:** URL validation by fetching in the SW is not possible without a CORS-enabled relay. Since the Supabase `urls` table contains only approved content, validation adds no value. Skip it.

### 2.3 `chrome.storage.session` vs `chrome.storage.local`

| | `session` | `local` |
|---|---|---|
| Cleared on | Browser restart | Never (manual only) |
| Max size | 10 MB | 10 MB |
| SW access | Yes | Yes |
| Popup access | Yes | Yes |
| Use for | Transient prefetch cache | Persistent auth, prefs |

Session storage is the right home for the prefetch cache. If the browser restarts, the prefetched URL is stale anyway.

### 2.4 Firefox differences

Firefox ships the same codebase from `manifest.firefox.json`; the build swaps the manifest and
targets `firefox121` (`build.mjs:50-51,134`). The differences that matter:

- **Background context.** Firefox only supports `background.scripts` (an event page), never
  `background.service_worker`, so the Firefox manifest declares `"scripts": ["background.js"]` with
  `"type": "module"`. An event page is not terminated on Chrome's ~30 s timer, but it must still be
  event-driven — no long-lived loops.
- **`chrome.storage.session`** is supported (Firefox 115+; this manifest requires 140), so the
  prefetch cache keeps the same semantics as Chrome, and the mirror in `storage.local` still
  restores the queue after a browser restart.
- **OAuth is a plain tab, not an identity window.** Neither manifest requests `identity`:
  `signInWithOAuth()` opens the authorize URL with `chrome.tabs.create` and
  `redirectTo: chrome.runtime.getURL('callback.html')` (`launchOAuthTab()` in
  `background/auth.ts`), so Firefox lands back
  on `moz-extension://<uuid>/callback.html` and `callback.ts` hands the code to the SW (rule E.5).
  A temporary install is assigned a new UUID each time it is loaded, so that exact callback URL has
  to be in Supabase's Redirect URLs before the flow will complete.
- **No `commands` key.** Firefox does not expose `chrome.commands` to this build, so the
  `Ctrl+Shift+R` shortcut exists only in Chrome and the listener is guarded
  (`chrome.commands?.onCommand`, guarded in `background.ts`).
- **Sentry ships, behind consent.** Both builds carry `@sentry/browser` through the named-import
  facade in `src/lib/sentry.ts`. Nothing is transmitted until `initSentry()` sees the opt-out
  preference (on by default, Chrome) plus, on Firefox, the optional `technicalAndInteraction`
  grant the popup asks for. `__PLATFORM__` is a build define, not a user-agent guess: it is the
  Sentry `dist` tag (`chrome` or `firefox`) and the `platform` tag (`extension-chrome` or
  `extension-firefox`). The client installs exactly three integrations - dedupe, functionToString,
  eventFilters - against `defaultIntegrations: false`, so no `httpContext`, no breadcrumbs, no
  `browserSession`, no tracing and no replay; `tracesSampleRate` is 0, `sendDefaultPii` is false.
  The `beforeSend` scrubber is the second line: it deletes `user` and `request`, deletes
  URL/token/credential/storage-keyed `extra` fields at any depth, deletes `url`, `from` and `to`
  from breadcrumb data, and rewrites URL-shaped text to `[url]` in the message, in exception
  values, in breadcrumb messages and in tag values.

  The consent state machine is two bits in `src/lib/consent.ts`. `error_reporting` in
  `chrome.storage.local` is what the user asked for, absent meaning on (D5). The optional
  `technicalAndInteraction` grant is what the browser will actually allow. On Firefox the grant
  decides and a grant that cannot be read means no - fail closed; on Chrome the preference is the
  whole truth. A card on first popup open asks once (its answer is stored, so it never asks again);
  afterwards Settings -> Privacy -> Error reporting is the toggle, and both paths call
  `disableErrorReporting()`, which closes the client without touching the stored preference.

  **Accepted gap:** `permissions.request` needs a user gesture, so an error raised between install
  and the first popup click is not captured. The default is on, the grant is not; the popup is the
  only place the grant can be asked for. Stating it is the point - a user sees no error report until
  they have opened the popup once and kept the box ticked.
- **`browser_specific_settings.gecko`** pins the add-on ID `roam@roamtheweb.app`,
  `strict_min_version: "140.0"`, the `gecko_android` floor of `142.0`, and the
  `data_collection_permissions` block AMO has required for new submissions since 2025-11-03.

### 2.5 Manifest permissions

Both manifests declare the same four permissions, and nothing else:

| Permission | Why it is requested | Rule |
|---|---|---|
| `tabs` | Opens, focuses and closes the sign-in tab (`chrome.tabs.create` / `update` / `remove`), and reads the active tab for the current-page panel. | E.5 |
| `storage` | `chrome.storage.local` holds the Supabase session, preferences and the saved list; `chrome.storage.session` holds the prefetch queue and the `auth_flow` marker. | — |
| `alarms` | The 5-minute notification poll. Created on install, on start-up, and when the toggle is switched on — never at module scope, because re-creating an alarm resets its next fire time. | E.4 |
| `notifications` | Desktop notifications for follows, shares, badge unlocks, level-ups and challenge completions. | E.4 |

`identity` is deliberately absent: sign-in runs in a plain tab (2.4 for the Firefox
differences, 6.1 for the sequence), so the extension never needs the
`chromiumapp.org` redirect host. `activeTab` is not requested either — the extension
reads the active tab through `tabs` and never injects a script.

`callback.html` is the only web-accessible resource, matched to
`https://*.supabase.co/*` so the OAuth redirect can land on it. Nothing else inside
the extension is reachable from a page.

Adding a permission means passing the E.4 checklist: declared in a manifest,
exercised by code, and listed in the table below. Sign-in stays inside the single
tab that E.5 requires. The table is the tracked record of what the manifests
actually declare.


---

## 3. File Structure

```
extension/
├── build.mjs                  ← esbuild pipeline (Chrome + Firefox, watch mode)
├── manifest.json              ← Chrome MV3 manifest
├── manifest.firefox.json      ← Firefox MV3 manifest (gecko block, background.scripts, no commands, no identity permission)
├── package.json
├── tsconfig.json
├── vitest.config.ts
├── DESIGN.md                  ← this file
├── TESTING.md                 ← manual QA flows
├── icons/
│   ├── icon-16.png
│   ├── icon-32.png
│   ├── icon-48.png
│   └── icon-128.png
├── fonts/                     ← ROAM-OS faces, copied from android res/font
│   ├── space-grotesk.ttf      ← variable, covers 300–700 in one file
│   ├── ibm-plex-mono-regular.ttf
│   └── ibm-plex-mono-medium.ttf
├── src/
│   ├── theme.css              ← Palette, @font-face and CRT layers. Shared by popup + callback.
│   ├── background/
│   │   ├── background.ts      ← SW entry point. Message router, discovery, preferences.
│   │   ├── auth.ts            ← Session state, email/password, the single-tab OAuth flow.
│   │   ├── account.ts         ← Password change for email accounts.
│   │   ├── notify.ts          ← Desktop notifications and the alarm-driven poll.
│   │   ├── profile.ts         ← Profile read/write and the username claim.
│   │   ├── social.ts          ← Follow graph and activity feed.
│   │   └── handlers/          ← Collections, notifications, preferences.
│   ├── popup/
│   │   ├── popup.html         ← Static HTML. All states present, toggled with hidden attr.
│   │   ├── popup.css          ← Popup structure and state styles. No colours — see theme.css.
│   │   └── popup.ts           ← Popup entry point. UI state machine + event handlers.
│   ├── callback/
│   │   ├── callback.html      ← Minimal page shown during OAuth redirect.
│   │   └── callback.ts        ← Extracts tokens from URL, sends SAVE_SESSION to SW.
│   └── lib/
│       ├── auth-flow.ts       ← The `auth_flow` marker: key, TTL and shape check. Shared with callback.
│       ├── constants.ts       ← FALLBACK_CATEGORIES (8 hardcoded UUIDs).
│       ├── env.ts             ← Build-time env validation. Called once at SW startup.
│       ├── messages.ts        ← Discriminated union Request/Response types + sendToBackground().
│       ├── sentry.ts          ← Sentry init. Must be the first import in both entry points.
│       ├── supabase.ts        ← Supabase client factory. chromeStorageAdapter for session.
│       └── ui-theme.ts        ← ROAM-OS appearance switches. Pure; keys shared with Android.
├── dist/                      ← Chrome build output (gitignored)
└── dist-firefox/              ← Firefox build output (gitignored)
```

**Deleted vs. original:**

| File | Status | Reason |
|------|--------|--------|
| `src/lib/queue.ts` | **Deleted** | Pre-fetch queue whose loops were killed by the SW lifecycle. The prefetch is now 30 lines in background.ts. |
| `src/lib/queueManager.ts` | **Deleted** | Orchestrated the now-deleted loops. Zero callers remain. |
| `src/lib/logger.ts` | **Deleted** | A structured logger that was never imported anywhere in the actual hot path. console.warn + Sentry covers needs. |

---

## 4. Background Service Worker (`background.ts`)

### 4.1 Responsibilities

- Validate build-time environment variables at startup (`validateEnvironment()`).
- Register the `onMessage` listener — the single entry point for all popup requests.
- Register the `onConnect` listener — used to keep the SW alive while the popup is open, and to trigger URL prefetching when the popup opens.
- Handle every request type defined in `messages.ts` (auth, roam, rate, collections, preferences, social, notifications).
- Prefetch the next URL whenever the popup connects.

### 4.2 Startup sequence

Every SW activation (cold start or wake) runs module-level code once:

```
1. validateEnvironment()          — throws and crashes SW with clear message if vars missing
2. self.addEventListener(...)     — register unhandledrejection + error → Sentry
3. chrome.runtime.onMessage       — register message router
4. chrome.runtime.onConnect       — register keepalive + prefetch trigger
```

The `getSupabase()` call is lazy (first call creates the client). The Supabase client rehydrates its session from `chrome.storage.local` automatically via `chromeStorageAdapter`.

### 4.3 Message dispatch

```
chrome.runtime.onMessage
  → dispatch(req)          — wraps _dispatch; routes a failure through dispatchReport()
    → _dispatch(req)       — switch on req.type, returns Response<T>
```

All handlers return `{ ok: true, data: T }` or `{ ok: false, error: string; code?: string }`. The `error` string is always user-facing (no stack traces, no internal IDs). `code` is set only by the dispatcher.

`dispatchReport()` (`lib/dispatch-report.ts`) decides whether a failure reaches Sentry and at what level:

| Failure | Reported | Level |
| --- | --- | --- |
| `SIGN_IN_EMAIL`, `SIGN_UP_EMAIL`, `GET_PROFILE`, `GET_PROFILE_PUBLIC` | no | — |
| Unrecognised `req.type` (`code: 'UNKNOWN_MESSAGE_TYPE'`) | yes | `warning` |
| Every other handler failure | yes | `error` |

Expected failure types are left unreported because they fail in normal operation (wrong password, no profile yet). An unrecognised type is version skew, not a handler bug: the running worker is older than the popup that sent the message, so it is reported at `warning` to keep it out of the error stream while still leaving a trace (issue #105).

### 4.4 Prefetch design

**Problem:** Clicking Roam triggers an Edge Function call (~300–800ms). This delay is noticeable.

**Solution:** When the popup opens, the SW immediately fires a background `roam()` call and stores the result in `chrome.storage.session`. When the user clicks Roam, the handler reads from this cache first. If the cache has a valid entry (not older than 5 minutes), it returns instantly and fires the next prefetch without awaiting it. If the cache is empty or stale, it falls through to a live call.

```
chrome.runtime.onConnect
  └─ prefetchNext()                  ← fires immediately, does not block popup render

roam() handler:
  1. read chrome.storage.session['prefetch']
  2. if present AND age < 5min:
       a. delete from session storage
       b. call prefetchNext() (no await — fire and forget)
       c. return cached URL
  3. else: live Edge Function call
```

**prefetchNext() is safe to call concurrently.** If two `onConnect` events fire in quick succession (e.g. popup closed and reopened), both prefetches race to write the same key. The last write wins — both URLs come from the same pool, so there is no correctness problem.

**Why session storage, not local storage?** A prefetched URL from two days ago is useless (the page might be gone, the user's categories may have changed). Session storage is cleared on browser restart, which is the right TTL.

**Why only 1 URL, not 3?** The old design tried to maintain 3 hot + 5 warming because it assumed validation would reject many URLs. Since we've established that validation is a no-op in this context, 1 URL is correct. Approved DB content is reliable. A cache depth of 1 eliminates the most noticeable latency case (first click after opening the popup) without the complexity of managing a queue.

**The prefetch covers roaming modes too.** The standard `ROAM` call uses `prefetchNext()`. The `ROAM_COLLECTION` and `ROAM_CATEGORY` calls do NOT use the cache — those are context-specific and the cached URL was fetched without a collection/category constraint. They go live every time, and that is acceptable.

### 4.5 Domain diversity (lastRoamDomain)

To avoid serving two pages from the same domain in a row, the last-served domain is stored in `chrome.storage.local` under `lastRoamDomain`. The `roam()` Edge Function accepts an optional `exclude_domain` parameter. The prefetch call passes this value so the pre-fetched URL already respects the diversity constraint.

When `ROAM_COLLECTION` or `ROAM_CATEGORY` is called, the same `lastRoamDomain` exclusion applies.

### 4.6 Handler catalogue

The auth rows live in `background/auth.ts`; every other handler is either in this file
or in `background/handlers/`.

| Message type | Handler | Notes |
|---|---|---|
| `GET_STATE` | `getState()` | Returns `{ signedIn, email, userId, version }` from current session |
| `SIGN_IN_GOOGLE` | `signInWithOAuth('google')` | Opens the authorize URL in one new tab (deduped via the `auth_flow` marker); returns `signedIn: false` immediately |
| `SIGN_IN_EMAIL` | `signInWithEmail()` | Direct password auth |
| `SIGN_UP_EMAIL` | `signUpWithEmail()` | Returns `needsVerification: bool` |
| `EXCHANGE_CODE` | `exchangeCode()` | PKCE code → session (called from callback.ts) |
| `SAVE_SESSION` | `saveSession()` | Implicit grant tokens → session (called from callback.ts) |
| `SIGN_OUT` | `signOut()` | Calls `clearAuthStorage()` to wipe all session keys |
| `GET_CATEGORIES` | `getCategories()` | 20-minute in-memory TTL cache; falls back to FALLBACK_CATEGORIES |
| `GET_USER_INTERESTS` | `getUserInterests()` | Mode from `user_settings.interest_mode`, rows from `user_categories`; the mode is never inferred from row shape (issue #121) |
| `SET_USER_INTERESTS` | `setUserInterests(mode, pillarIds, topicIds)` | One `replace_user_interests()` RPC — mode and rows in a single transaction; an empty selection is refused |
| `ROAM` | `roam()` | Cache-first. Calls `prefetchNext()` on cache hit. |
| `ROAM_COLLECTION` | `roamCollection()` | Live call with `collection_id`. No prefetch. |
| `ROAM_CATEGORY` | `roamCategory()` | Live call with `category_id`. No prefetch. |
| `RATE` | `rate()` | POST to `rate` Edge Function |
| `CHECK_URL` | `checkUrl()` | Normalise → exact match → trailing-slash match in `urls` table |
| `SUBMIT_URL` | `submitUrl()` | UUID validation → POST to `submit-url` Edge Function |
| `SAVE_LATER` | `saveLater()` | Appends to `saved_urls` array in `chrome.storage.local` |
| `SET_PAYWALL_PREF` | `setPaywallPref()` | Writes to `chrome.storage.local` AND `user_settings` table |
| `SET_LANGUAGE_PREF` | `setLanguagePref()` | Same dual-write pattern |
| `GET_COLLECTIONS` | `getCollections()` | Reads `collections` + count join |
| `CREATE_COLLECTION` | `createCollection()` | Inserts into `collections`; auto-generates slug |
| `ADD_URL_TO_COLLECTION` | `addUrlToCollection()` | Normalise → lookup or create url row → insert collection_item |
| `GET_PROFILE` | `getProfile()` | Reads `profiles` by user ID |
| `SEND_FEEDBACK` | `sendFeedback()` | POST to `feedback` Edge Function |
| `REPORT_URL` | `reportUrl()` | POST to `report-url` Edge Function |

### 4.7 What is NOT in background.ts

- **No background loops.** No `setInterval`, no `while (true)`. The SW must be stateless between activations.
- **No URL validation.** Approved DB content doesn't need HTTP validation; no-cors makes it impossible anyway.
- **One bounded retry, and only for "no answer".** `callRoamApi()` runs through `withRetry()` (3 attempts, 500 ms backoff) and only for `FunctionsFetchError` / `FunctionsRelayError` — classified by name in `lib/edge-error.ts`, because the SDK's wording contains none of the words the retry predicate looks for. A function that answered (4xx/5xx, including the 404 that means the pool is empty) is never retried, and prefetch calls are single-attempt. Everything else is still the user's job: click Roam again.

---

## 5. Supabase Client (`supabase.ts`)

A singleton `SupabaseClient` instantiated once per SW activation via the lazy `getSupabase()` factory.

**Session persistence:** The client uses a custom `chromeStorageAdapter` backed by `chrome.storage.local`. Supabase v2 uses `getItem`/`setItem`/`removeItem`, all async — the adapter wraps them in Promises. This means the session (access token + refresh token) survives SW termination and is restored on the next activation automatically by the Supabase client's `autoRefreshToken` logic.

**Auth config:**
```typescript
{
  auth: {
    storage: chromeStorageAdapter,
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: false, // no URL in a service worker
    flowType: 'pkce',          // required for public clients
  }
}
```

**Why not one client per request?** `createClient` is expensive (allocates timers for token refresh). One client per SW activation is the correct model.

---

## 6. OAuth Flow

OAuth is the most complex flow because it spans three contexts: the SW, the popup, and a callback tab.

### 6.1 Google OAuth sequence

```
Popup                         SW (background.ts)            sign-in tab
  |                                |                            |
  |--SIGN_IN_GOOGLE--------------->|                            |
  |                                | signInWithOAuth('google')  |
  |                                | auth_flow marker pending?  |
  |                                |   yes -> focus that tab, return
  |                                | supabase.auth.signInWithOAuth({ redirectTo: callback.html })
  |                                | -> { url: 'https://accounts.google.com/...' }
  |                                | chrome.tabs.create({ url })-------------------->|
  |                                | record auth_flow { tabId, windowId, startedAt }
  |<--{ ok: true, signedIn: false }-|                            |
  | window.close()                 |                   [user completes OAuth]
  |                                |                   supabase.co redirects to
  |                                |                   chrome-extension://<id>/callback.html?code=...
  |                                |<--EXCHANGE_CODE-----------|
  |                                | session stored in chrome.storage.local
  |                                |--{ ok: true }------------->|
  |                                |                   auth_flow cleared, then
  |                                |                   location.replace('/profile')
```

Only one sign-in tab can exist. `signInWithOAuth()` reuses an in-flight promise and the
`auth_flow` marker (5-minute TTL), so a retry from `sendToBackground`, a double click, or a
popup reopened mid-flow focuses the tab that is already open instead of launching another.

### 6.2 callback.ts

`callback.ts` runs as a tab on `callback.html`. It:
1. Reads `location.search` for `code` (PKCE) and `location.hash` for `access_token` +
   `refresh_token` (implicit grant).
2. Sends `EXCHANGE_CODE` or `SAVE_SESSION` to the SW via `chrome.runtime.sendMessage`.
3. On success, removes the `auth_flow` marker and navigates the tab to
   `https://roamtheweb.app/profile`. It never calls `window.close()` - a tab the extension
   opened cannot close itself.
4. On error, shows the message inline with a button that closes the tab through
   `chrome.tabs.remove`.

The 10-second timeout on the `sendMessage` call guards against the SW not responding (e.g.
first-ever activation where Chrome needs extra time to start it).

### 6.3 Popup behaviour during OAuth

The popup closes itself (`window.close()`) as soon as the sign-in tab is open. Signed-in
state is read from `GET_STATE` the next time the popup opens, so there is no polling timer.

---

## 7. Popup State Machine (`popup.ts`)

### 7.1 States

The popup has 7 mutually exclusive top-level states, each corresponding to a `<div id="state-*">` element in the HTML. Exactly one is visible at a time.

```
signedout ──[btn-signin]────────────────────────────▶ auth
                                                        │
                               [btn-auth-email] ───────▶ email-auth
                               [btn-auth-google/github]  │
                                      │                  │
                                      ▼                  ▼
                               [OAuth callback]    [form submit]
                                      │                  │
                                      └────────┬─────────┘
                                               ▼
                                         categories ◀──[btn-category-prefs from main]
                                               │
                                         [save]│
                                               ▼
                                            main ◀──────── boot (if signedIn && hasCats)
                                               │
                          ┌────────────────────┼────────────────────┐
                          │                    │                    │
                       error              noresults             feedback
```

### 7.2 Boot sequence

On `DOMContentLoaded`:
1. `chrome.runtime.connect({ name: 'popup-keepalive' })` — keeps SW alive for the duration of the popup session.
2. `boot()` — sends `GET_STATE` to SW.
   - `signedIn: false` → show `state-signedout`.
   - `signedIn: true` → `checkAndRouteAfterSignIn()`:
     - Parallel fetch: `GET_USER_INTERESTS` + `GET_CATEGORIES`.
     - `selectedIds.length > 0` → populate chips + show `state-main`.
     - `selectedIds.length === 0` → populate chips + show `state-categories` (first-time onboarding).

### 7.3 Panels

Within `state-main`, two optional panels overlap the primary controls:

- `panel-submit` — shown when 👍 is pressed on an unknown URL. Displays category chips and a submit button.
- `panel-config` — shown when ⚙️ is pressed. Contains current-page actions, roam modes, and account settings.

Panels are mutually exclusive. `showPanel(null)` hides both.

### 7.4 Dropdown helper

Two config panel actions (`Add to collection` and `Roam a collection`) both need a dismissable floating dropdown menu built from a list of collections. Rather than duplicating the imperative DOM code, a single helper handles both:

```typescript
function showDropdown(
  anchor: HTMLElement,
  items: { label: string; value: string }[],
  onPick: (value: string) => void,
  extra?: { label: string; onPick: () => void }  // optional "+ New collection" footer row
): void
```

Positions the menu below the anchor button using `getBoundingClientRect()`. Dismisses on any outside click using a one-time `document` listener. Items call `onPick(value)` and the menu removes itself.

### 7.5 Thumbs-up flow

```
user on a KNOWN url:        check → rate +1 → close
user on an UNKNOWN url:     check → show panel-submit → user picks category → submitUrl → close
user on a non-http url:     check returns !known, show panel-submit, submit may fail gracefully
```

Both the flash animation and the rate call are awaited in parallel for known URLs (`Promise.all`), so the popup closes only after both are done.

### 7.6 Thumbs-down flow

Optimistic: Roam fires immediately in parallel with the check+rate so the user doesn't wait for the rate call to complete before navigating.

```
fire ROAM (parallel)
fire CHECK_URL (parallel)
  → if known: RATE -1
await ROAM result
navigate tab → close popup
```

---

## 8. Message Protocol (`messages.ts`)

### 8.1 Types

The union below is copied from `src/lib/messages.ts`, which is the source of truth. Keep this block in step when a type is added or removed.

```typescript
export type Request = 
  | { type: 'GET_STATE' }
  | { type: 'SIGN_IN_GOOGLE' }
  | { type: 'SIGN_IN_EMAIL'; email: string; password: string }
  | { type: 'SIGN_UP_EMAIL'; email: string; password: string }
  | { type: 'GET_CATEGORIES' }
  | { type: 'GET_USER_INTERESTS' }
  | { type: 'GET_USER_SETTINGS' }
  | { type: 'SET_USER_INTERESTS'; mode: 'pillars' | 'topics'; pillarIds: string[]; topicIds: string[] }
  | { type: 'GET_ALL_SUBCATEGORIES' }
  | { type: 'SIGN_OUT' }
  | { type: 'ROAM'; categoryId?: string; subcategoryId?: string }
  | { type: 'ROAM_COLLECTION'; collectionId: string }
  | { type: 'ROAM_CATEGORY'; categoryId: string }
  | { type: 'RATE'; url_id: string; vote: 1 | -1 }
  | { type: 'CHECK_URL'; url: string }
  | { type: 'SUBMIT_URL'; url: string; categoryId: string; subcategoryId?: string }
  | { type: 'SAVE_LATER'; url: string; title?: string }
  | { type: 'GET_SAVED_URLS' }
  | { type: 'REMOVE_SAVED_URL'; savedUrlId: string }
  | { type: 'SET_PAYWALL_PREF'; skip: boolean }
  | { type: 'SET_LANGUAGE_PREF'; languages: string[] }
  | { type: 'SET_DISCOVERY_MODE'; mode: 'discovery' | 'deep_dive' }
  | { type: 'SET_AUTO_TRANSLATE'; enabled: boolean }
  | { type: 'GET_COLLECTIONS' }
  | { type: 'CREATE_COLLECTION'; name: string }
  | { type: 'ADD_URL_TO_COLLECTION'; url: string; collectionId: string }
  | { type: 'EXCHANGE_CODE'; code: string }
  | { type: 'SAVE_SESSION'; accessToken: string; refreshToken: string }
  | { type: 'GET_PROFILE' }
  | { type: 'SEND_FEEDBACK'; message: string; email?: string; platform: string }
  | { type: 'REPORT_URL'; url_id: string }
  | { type: 'SET_PROFILE_PUBLIC'; isPublic: boolean }
  | { type: 'SHARE_URL_WITH_USER'; url: string; recipientId: string }
  | { type: 'GET_SHARE_RECIPIENTS'; search?: string }
  | { type: 'FOLLOW_USER'; userId: string }
  | { type: 'UNFOLLOW_USER'; userId: string }
  | { type: 'GET_FOLLOWERS' }
  | { type: 'GET_FOLLOWING' }
  | { type: 'GET_ACTIVITY_FEED'; limit?: number }
  | { type: 'GET_PROFILE_PUBLIC' }
  | { type: 'GET_NOTIFICATIONS' }
  | { type: 'GET_UNREAD_COUNT' }
  | { type: 'MARK_NOTIFICATIONS_READ' }
  | { type: 'DELETE_NOTIFICATION'; notificationId: string }
  | { type: 'MARK_NOTIFICATION_READ'; notificationId: string }
  | { type: 'CLEAR_NOTIFICATIONS' }
  | { type: 'GET_BADGES' }
  | { type: 'GET_CHALLENGES' }
  | { type: 'GET_URL_HISTORY'; limit?: number }
  | { type: 'CLEAR_URL_HISTORY' }
  | { type: 'DELETE_COLLECTION'; collectionId: string }
  | { type: 'RENAME_COLLECTION'; collectionId: string; name: string }
  | { type: 'UPDATE_COLLECTION_PUBLIC'; collectionId: string; isPublic: boolean }
  | { type: 'GET_PROFILE_STATS' }
  | { type: 'GET_MY_PROFILE' }
  | { type: 'SET_PROFILE_FIELDS'; displayName: string; bio: string }
  | { type: 'CLAIM_USERNAME'; username: string }
  | { type: 'CHANGE_PASSWORD'; currentPassword: string; newPassword: string }
  | { type: 'SET_DESKTOP_NOTIFICATIONS'; enabled: boolean }
  | { type: 'GET_SUBCATEGORIES_FOR_CATEGORY'; categoryId: string };

export type Response<T = unknown> =
  | { ok: true; data: T }
  | { ok: false; error: string; code?: string };
```

### 8.2 Adding a new message type

1. Add the discriminated union member to `Request` in `messages.ts`.
2. Add the corresponding `case` to `_dispatch()` in `background.ts`.
3. Add the handler function below the switch.
4. Call from the popup with `sendToBackground<ReturnType>({ type: '...' })`.

### 8.3 sendToBackground

Retries once with a 300ms pause between attempts. This handles the common case where Chrome has terminated the SW and needs a moment to restart it before the second attempt lands. Both failures are captured to Sentry. The returned error on double failure is user-facing and safe to display.

One case is not retried: a page with no extension runtime at all (`isExtensionContext()` in `extension-context.ts` returns false). A built `popup.html` opened over `file://` has no `chrome` global, so every attempt would throw `ReferenceError` and the retry could never succeed. The call returns `{ ok: false, error: 'Roam is not running as an installed extension.' }` on the first attempt and captures nothing — before that guard those loads filed phantom production issues (issue #75).

### 8.4 Version handshake

The popup document is re-read from disk every time it opens; an MV3 service worker can outlive a rebuild and keep answering from the previous bundle. When that happens the worker meets request types it has no `case` for, and before the handshake it answered with a user-facing string indistinguishable from a real failure.

- `build.mjs` injects `__EXTENSION_VERSION__` (the same value as `sentryRelease`) into every bundle, and empties `outdir` before writing so no stale artifact survives a rebuild.
- `lib/version.ts` exposes it as `BUILD_VERSION`, plus `isStaleWorker(workerVersion)`. An absent version counts as stale — that worker predates the handshake.
- `getState()` returns `version` in `StateData`, which is the worker's own `BUILD_VERSION`.
- `boot()` and `renderProfileScreen()` compare the two. A mismatch captures a `warning` tagged `context: version-skew` and toasts "Roam was updated. Close and reopen the extension." instead of leaving the user with a silent failure.

---

## 9. Environment & Build

### 9.1 Build-time injection

Three variables are injected by esbuild's `define` at build time:

| Variable | Source | Required |
|---|---|---|
| `__SUPABASE_URL__` | `../.env → SUPABASE_URL` | Yes (build fails) |
| `__SUPABASE_ANON_KEY__` | `../.env → SUPABASE_ANON_KEY` | Yes (build fails) |
| `__SENTRY_DSN__` | `../.env → SENTRY_DSN` | No (warn only) |

`validateEnvironment()` in `env.ts` is called at SW startup and throws if `SUPABASE_URL` or `SUPABASE_ANON_KEY` are absent or malformed, immediately crashing the SW with a descriptive message. Sentry DSN absence is a warning only.

### 9.2 Build commands

```bash
cd extension

# Development (Chrome, watch mode — rebuilds on save)
pnpm dev            # → node build.mjs --watch

# Production (Chrome)
pnpm build          # → node build.mjs

# Production (Firefox)
pnpm build -- --firefox  # → node build.mjs --firefox

# Production (Chrome) with source maps kept local, nothing uploaded to Sentry
pnpm build -- --no-upload  # → node build.mjs --no-upload
```

### 9.3 Entry points

esbuild compiles three independent bundles, each as IIFE (required for extension contexts):

| Entry | Output | Context |
|---|---|---|
| `src/background/background.ts` | `dist/background.js` | Service worker |
| `src/popup/popup.ts` | `dist/popup.js` | Popup window |
| `src/callback/callback.ts` | `dist/callback.js` | OAuth callback tab |

Static files (HTML, CSS, icons, manifest) are copied as-is by `copyStatics()`.

### 9.4 Source maps & Sentry

Both production builds upload source maps to Sentry via `@sentry/esbuild-plugin` and then delete the `.map` files from the output directory, so they are not included in the store submission zip. The upload targets the release named in `package.json` with `dist` set to the build target, so Chrome's and Firefox's maps for one version do not overwrite each other. A local build would publish maps for uncommitted code over the shipped release; `--no-upload` skips the plugin and leaves the `.map` files on disk for local debugging. A build with no `SENTRY_AUTH_TOKEN` uploads nothing and says so.

Both builds also exclude `*.map` from `createZip()`, so neither submission package carries them however the build was run - including a build with no `SENTRY_AUTH_TOKEN`, where the plugin's own post-upload deletion never runs.

Errors from the Firefox build are reported through the same consent-gated facade as Chrome (see 2.4), tagged `dist: firefox`, so a crash group can be told apart without a user agent a Firefox background page cannot read.

The DSN is inlined into every bundle (`__SENTRY_DSN__`, read by `lib/env.ts` for startup validation); the SDK transmits nothing until consent resolves, and then only the scrubbed event described above.

`Sentry.init()` is gated on the extension context as well as the DSN (`isExtensionContext()` in `sentry.ts`). Because the DSN is inlined into every non-watch build, an ungated init meant a `dist/` page opened from disk reported to the production project tagged `environment=production` and `platform=extension-chrome` — events no installed extension could reproduce (issue #75). Loading a built page outside the extension now reports nothing, the same outcome as a Firefox build: use the console.

---

## 10. Error Handling

### 10.1 Layers

| Layer | Mechanism |
|---|---|
| SW unhandled rejections | `self.addEventListener('unhandledrejection', ...)` → Sentry |
| SW runtime errors | `self.addEventListener('error', ...)` → Sentry |
| Per-message failures | `dispatch()` wrapper logs non-expected failures to Sentry |
| Popup unhandled rejections | `window.addEventListener('unhandledrejection', ...)` → Sentry |
| sendToBackground failure | Returns `{ ok: false, error: '...' }` after 2 attempts; captured to Sentry |
| No extension runtime | Returns `{ ok: false, error: 'Roam is not running as an installed extension.' }` on the first attempt; never captured |

### 10.2 What goes to Sentry vs. what is shown to the user

- **Sentry:** unexpected errors, failed API calls, SW crashes, double-send failures.
- **User:** human-readable error string from the `{ ok: false, error }` response. Never internal IDs, stack traces, or raw Supabase error codes.
- **Expected failures (not to Sentry):** wrong password (`SIGN_IN_EMAIL`), unverified email (`SIGN_UP_EMAIL`), no profile yet (`GET_PROFILE`).
- **Never to Sentry:** anything from a page with no extension runtime — a `dist/` page opened over `file://`, a preview harness, or a tab whose extension context was invalidated (issue #75).

---

## 11. Storage Layout

All persistent state lives in `chrome.storage.local` unless noted.

| Key | Type | Contents | Cleared by |
|---|---|---|---|
| `sb-*-auth-token` | string | Supabase session (access + refresh tokens) | `clearAuthStorage()` on sign-out |
| `lastRoamDomain` | string | Domain of last-served URL (domain diversity) | Never (fine to persist; just a hint) |
| `saved_urls` | string[] | URLs saved for later (local-only feature) | Never |
| `skip_paywalled` | boolean | User's paywall preference | On sign-out (optional cleanup) |
| `preferred_languages` | string[] | User's language preferences | On sign-out (optional cleanup) |
| `prefetch` | `{data, cachedAt}` | **session storage** — prefetched RoamData | Browser restart; or on consumption |

---

## 12. Categories Cache

Categories change rarely (never in practice post-launch). The SW caches the `GET /categories` result in a module-level variable with a 20-minute TTL. Because the module is re-executed on each SW activation, the cache is effectively cleared every time the SW restarts anyway.

If the DB fetch fails for any reason, `FALLBACK_CATEGORIES` from `constants.ts` is returned. These are the 8 hardcoded category rows with their real UUIDs from the migration — the popup will always have something to show.

---

## 13. URL Normalisation

The normaliser runs in `background.ts` (local helper, not a shared file). It is called by `checkUrl()`, `submitUrl()`, and `addUrlToCollection()`.

Rules applied in order:
1. Parse with `new URL()` — reject anything that throws.
2. Reject non-HTTP/HTTPS protocols.
3. Force `https:`.
4. Lowercase hostname.
5. Strip `www.` prefix.
6. Remove known tracking parameters: `utm_source`, `utm_medium`, `utm_campaign`, `utm_term`, `utm_content`, `fbclid`, `gclid`, `mc_cid`, `mc_eid`, `ref`.
7. Remove hash fragment.
8. Remove trailing slash from path (except root `/`).

This matches the normaliser in `supabase/functions/_shared/normalise.ts` (canonical Deno version) and `scripts/lib/seed.js` (Node seeder version). If tracking params are added to one, add to all three.

---

## 14. Testing

See `TESTING.md` for the full manual QA checklist. Key flows:

1. **Cold start** — close browser, reopen, click extension icon. SW should restart cleanly, popup shows correct state.
2. **OAuth sign-in** — click Google, complete flow in the new tab, popup should update to categories or main state.
3. **Email sign-in** — enter credentials, expect immediate main state.
4. **Roam (cache hit)** — open popup, wait 1 second, click Roam. Should be near-instant.
5. **Roam (cache miss)** — open popup, click Roam immediately. Should still work (live call).
6. **Thumbs up (known URL)** — on a Roam-served page, click 👍, popup closes.
7. **Thumbs up (unknown URL)** — on an arbitrary page, click 👍, category picker appears.
8. **Thumbs down** — click 👎 on any page, navigate immediately to new URL.
9. **Submit URL** — pick category, submit, popup closes.
10. **Collections** — add to collection, create new, roam from collection.
11. **Report link** — click report, confirm text shows, navigates to next URL.
12. **Feedback** — open form, submit, see success message, auto-return to main.
13. **Sign out** — click sign out, see signed-out state, reopen shows same.
14. **Firefox parity** — build with `pnpm build -- --firefox`, load `dist-firefox/manifest.json` as a temporary add-on in `about:debugging`, then run the checklist in `TESTING-FIREFOX.md`.

---

## 15. Appearance (ROAM-OS theme)

The popup wears the ROAM-OS skin by default: phosphor-teal and gold on abyss,
Space Grotesk for prose, IBM Plex Mono for the machine talking to itself, and a
status bar that names the screen you are on. Roam Classic (the pre-ROAM-OS
palette) is one toggle away, in the config panel's **Display** section.

**Palette source.** `src/theme.css` holds every colour, radius and font stack,
mirroring the web's `globals.css :root` and Android's `ui/theme/Color.kt`. The
ROAM-OS values live on `:root`; `[data-theme='classic']` overrides them with the
legacy popup palette. `popup.css` holds no colours at all — it only consumes
tokens, so switching theme is an attribute swap rather than a stylesheet swap.

**Fonts.** `fonts/*.ttf` are copies of `android/app/src/main/res/font`. Space
Grotesk is a single variable file covering 300–700; IBM Plex Mono ships regular
and medium. `build.mjs` copies them flat into `dist/` beside `icon-*.png`, which
is why `@font-face` references them by bare filename, and why `createZip()`'s
flat-file sweep needs no special case. The duplication from the Android tree is
deliberate: no build step reaches across workspaces, and a silent 404 would drop
the popup back to system faces.

**Settings.** Four `chrome.storage.local` keys, identical to the ones Android
reads, so the same vocabulary means the same switch on both surfaces:

| Key | Default | Controls |
|---|---|---|
| `app_theme_variant` | `roam_os` | `roam_os` or `classic` |
| `crt_effects` | `true` | scanlines + grain + vignette |
| `crt_static` | `false` | animated analog snow |
| `crt_flicker` | `false` | brightness-dip flutter |

`lib/ui-theme.ts` is pure — resolve functions plus an attribute map — and
`popup.ts` does the storage I/O. The animated layers default off: the popup is
open for a few seconds, and a screen that strobes is not a quiet one. They are
also disabled while the master switch is off, so they can never sit in a state
that paints nothing.

**Effects are popup-only.** This is the one surface where ROAM-OS does not run
the full-screen treatment. The overlay is a single `position: fixed`,
`pointer-events: none` div inside `popup.html`, gated by `data-fx`, `data-static`
and `data-flicker` on `<html>` so CSS alone decides. It never mounts on
`callback.html` (which opens as a full browser tab), there is no content script,
and no `web_accessible_resources` entry was added. The gating attributes are
static in the HTML so the first paint is already correct; the async storage read
can only ever downgrade to Classic.


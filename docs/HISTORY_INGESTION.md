# Browsing History Ingestion

**Status:** current
**Last Updated:** 2026-12-22

Roam reads no browsing history today. This document records the only route each platform may use
to bring browsing history into Roam, the consent copy that ships with that route, and what is
deliberately not built.

## Platform routes

| Platform | Route | Permission / intent | Status |
|---|---|---|---|
| Windows, Chrome / Edge / Brave | The extension reads the history of the browser it runs in through `chrome.history` | `history` extension permission, disclosed at install | Planned; not declared or built yet |
| Windows, Firefox | The extension reads its own browser's history through `browser.history` | `history` extension permission, plus the `browsingActivity` data collection it already declares | Planned; not declared or built yet |
| Windows, any browser | Optional native reader for the browser's SQLite history file (`History` for Chromium, `places.sqlite` for Firefox) | Explicit opt-in inside Roam; Windows has no OS prompt for reading these files | Planned; not built |
| Android | Share target: the system share sheet sends a shared URL or text to Roam (`ACTION_SEND`, `text/plain`) | The user picking Roam in the share sheet is the consent | Registered in `android/app/src/main/AndroidManifest.xml` |
| Android, reading browser history | Not built | None | Deliberately not built |

No cross-browser API exists. An extension sees only the browser it is installed in, so "all
browsers" means one extension per browser or the native reader. On Android, another browser's
history is app-private and the platform has had no third-party browser history permission since
Android 6.0.

### Windows: extension route

Each Roam extension reads only its own browser, from `chrome.history` (Chromium browsers) or
`browser.history` (Firefox). The `history` permission is not declared until that reader ships,
because a permission the extension does not exercise cannot be justified in review. Adding it
changes the install warning from "Read your browsing history" (already shown for `tabs`) to
"Read and change your browsing history on all signed-in devices", which includes synced visits;
the consent prompt below is shown before the first read, and history ingestion stays opt-in.

The extension classifies from URL and title only; it injects no content script and reads no page
content.

### Windows: native reader route

A native reader is the only way to read browsers that do not run the Roam extension. It opens each
browser's history file read-only or takes a snapshot with the SQLite backup API / `VACUUM INTO`,
never modifies the live database, and copies the journal or WAL file with the database when one
exists. Only URL, title and visit time are parsed locally; derived tags and aggregates are what
upload, and a local-only mode keeps everything on the machine.

### Android: share target route

`MainActivity` registers an `ACTION_SEND` intent filter for `text/plain`. `ShareTarget.extractUrl`
pulls the first `http(s)` URL out of the shared text and the activity opens it in Roam through
`MainViewModel.navigateTo`. The extras are cleared after the URL is read so an activity recreation
does not open the same URL twice. The share action is per page and user-initiated.

## Consent copy

### Chrome Web Store (when the `history` permission ships)

- Install warning (from the `history` permission): "Read and change your browsing history on all
  signed-in devices."
- Prominent in-product prompt, shown before the first read and re-confirmable in settings:

  > **Let Roam read Chrome history?** Roam will read the titles and addresses of pages visited in
  > this browser, and the time of each visit, to tag them and suggest pages you have not seen. It
  > does not read page content. You can turn this off and delete the derived data at any time.

- Limited Use statement, linked from the listing and settings: "Roam's use of browsing activity
  is limited to its single purpose: suggesting and tagging pages from the user's own history.
  Roam does not sell browsing data, does not use it for advertising, and does not transfer it to
  third parties except as required to operate the feature."
- Listing disclosure: name browsing-history access and its use on the Chrome Web Store page.

### Firefox Add-ons (when the `history` permission ships)

The Firefox manifest already declares `browsingActivity` as required data collection. History
reading is part of Roam's primary function, not a separate purpose:

- Primary-function statement: "Roam reads the titles and addresses of pages visited in Firefox,
  and the time of each visit, to tag them and suggest pages you have not seen. This is how the
  add-on's discovery works. Page content is not read."
- In-product prompt, shown before the first read and re-confirmable in settings:

  > **Let Roam read Firefox history?** Roam will read the titles, addresses and visit times of
  > pages in this browser to tag them and suggest pages you have not seen. It does not read page
  > content. You can turn this off and delete the derived data at any time.

- The popup offers a visible control to turn history reading off.

### Google Play (Android)

External history import is not built. If a history-import feature is ever added, it requires an
in-app disclosure and affirmative consent before access begins:

  > **Import browsing history?** Roam would read the pages you visited in another browser so it
  > can tag them and suggest pages you have not seen. Only the page address and title are used;
  > they are stored in your Roam account. You can stop and delete the data at any time.

The share target is user-initiated per page and shows no disclosure dialog. The Play Data safety
form lists browsing activity as collected only if a history-import feature ships.

## Extension permissions

Both manifests declare exactly these entries. `history` is not declared, because no code
exercises it yet.

| Permission | Used by | Justification |
|---|---|---|
| `tabs` | `auth.ts`, `background.ts`, `popup.ts` | Read the active tab URL to exclude the current site from a roam, navigate the active tab, and open the sign-in tab |
| `storage` | `background.ts`, `popup.ts` | Supabase session, prefetch cache, user preferences, rating and history queues |
| `alarms` | `background/notify.ts`, `background.ts` | Poll for unread notifications every 5 minutes without a background loop |
| `notifications` | `background/notify.ts`, `background.ts` | Surface follows, shares, badges, level-ups and challenge completions as opt-in desktop notifications |
| host permission `https://*.supabase.co/*` | `background.ts` | Talk to the Supabase API and Edge Functions |

Adding `history` means adding it to both manifests, adding the consent prompt above, and adding a
test that exercises it with the reader.

## Deliberately not built

- A cross-browser history API, or an extension reading another browser's history.
- Reading another browser's profile or history database from Android.
- `AccessibilityService` screen scraping.
- `UsageStatsManager` / `PACKAGE_USAGE_STATS` (it reports app usage, not URLs).
- Reading history silently on first run or before an explicit opt-in.
- A full raw-history upload; only derived tags and aggregates leave the device.

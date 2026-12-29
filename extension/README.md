# Roam Extension — Source Code Build Instructions

This document is provided for Mozilla AMO reviewers to reproduce the Firefox extension build from source.

## Build Environment

| Item | Value |
|------|-------|
| OS | Windows 11 or Ubuntu 24.04 LTS (both supported) |
| Node.js | v24.x (tested on v24.15.0) |
| pnpm | v10.x (tested on v10.33.2) |
| Architecture | x64 or ARM64 |

The default Mozilla reviewer environment (Ubuntu 24.04 ARM64, Node 24.x) is fully compatible.

## Prerequisites

### 1. Install pnpm

pnpm is the package manager used by this project. Install it via npm:

```bash
npm install -g pnpm
```

### 2. Create the environment file

The build reads two public configuration values from a `.env` file located **one directory above** the `extension/` folder (i.e. at the repo root). Both values are the Supabase public anon key — they are already embedded in the distributed extension and visible to all users.

Create `../.env` (relative to this `extension/` directory) with the following content:

```
SUPABASE_URL=https://your-project.supabase.co
SUPABASE_ANON_KEY=sb_publishable_YOUR_KEY_HERE
```

These are the same values baked into the submitted extension package.

### 3. Install dependencies

From the `extension/` directory:

```bash
pnpm install
```

This will install all dependencies as pinned in `pnpm-lock.yaml`.

## Building the Firefox Extension

```bash
pnpm run build -- --firefox
```

This produces the `dist-firefox/` directory containing:

- `manifest.json` (copied from `manifest.firefox.json`)
- `background.js` — background script bundle (`background.scripts`; Firefox has no service worker)
- `popup.js`, `popup.html`, `popup.css` — popup UI
- `callback.js`, `callback.html` — OAuth callback handler
- `icon-16.png`, `icon-32.png`, `icon-48.png`, `icon-128.png`
- `roam-extension-firefox.zip` — the final extension package

## Verifying the Build

The generated `dist-firefox/roam-extension-firefox.zip` should match the submitted extension zip. You can compare the two using any diff tool on the unzipped contents.

Source maps (`background.js.map`, `popup.js.map`, `callback.js.map`) are written next to the bundles
and never enter the ZIP: `createZip()` in `build.mjs` filters `*.map`, and the same files are passed to
the Sentry plugin as `filesToDeleteAfterUpload`. A build with no `SENTRY_AUTH_TOKEN` uploads nothing and
produces the same ZIP; the token only decides whether Sentry receives the maps. `SENTRY_DSN` is the
public ingest key already compiled into the build, so no secret is needed. For a local build that
uploads nothing, add `--no-upload`:

```bash
pnpm run build -- --firefox --no-upload
```

## What the Package Transmits

Error reporting is off until the user grants the optional `technicalAndInteraction` data-collection
permission; the consent card on first open asks for it, and Settings -> Privacy -> "Send error
reports", or removing the permission in `about:addons`, turns it off again without a restart.

When it is on, one event carries the error type, the message, the stack trace, the extension version
(Sentry release, dist `firefox`) and the tag `platform: extension-firefox`. It carries no URL, no page
title, no user id and no breadcrumb data: `src/lib/sentry.ts` sets `sendDefaultPii: false`,
`tracesSampleRate: 0` and `defaultIntegrations: false` with three integrations, and its `beforeSend`
scrubber deletes `user`, `request`, URL-keyed `extra` fields at any depth and breadcrumb URL keys, and
rewrites URL-shaped text to `[url]`. The packaged bundle contains no `sentry-cdn`, no
`showReportDialog`, no `rrweb` and no `eval(`.

## Build Script Overview

- `build.mjs` — esbuild orchestration script (bundles TypeScript, copies statics, creates zip)
- `analyze-bundle.mjs` - reads the esbuild metafile (`dist/meta.json`, written by `build.mjs`) and prints per-bundle sizes plus the largest inputs
- `src/background/background.ts` — service worker (auth, routing, queue management)
- `src/popup/popup.ts` — popup UI logic
- `src/callback/callback.ts` — OAuth PKCE callback handler
- `src/lib/` — shared utilities (Supabase client, message types, queue)

## Bundle Size Analysis

Every production build writes `meta.json` next to the bundles (it is not included in the zip). Summarize it with:

```bash
pnpm run analyze            # Chrome build: dist/meta.json
pnpm run analyze -- --firefox
pnpm run analyze -- --json
```

The report lists each shipped bundle's size (and gzip size when the bundle is present), its share of the total, and the five largest contributing inputs.

## Third-Party Libraries

All third-party code is loaded from npm and listed in `package.json`. No libraries have been modified. Dependencies:

- `@supabase/supabase-js` — Supabase client (auth, database, edge functions)
- `@sentry/browser` — Error monitoring SDK (source of the `innerHTML` warnings flagged by the validator — this is internal Sentry SDK code, not extension code)
- `esbuild` — TypeScript bundler (build-time only)
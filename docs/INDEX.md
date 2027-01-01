# Roam — Documentation Index

**Status:** current

Roam is a "stumble upon the good parts of the web" product: a browser extension, an Android app, and a web portal, all backed by Supabase (PostgreSQL + Deno Edge Functions).

This index is the entry point to the repository documentation. Start with the quick links, then follow the link to the specific doc you need.

## Quick links

- [README](../README.md) — product overview, quick start, and repository structure.
- [ROADMAP.md](ROADMAP.md) — product roadmap.
- [ARCHITECTURE.md](ARCHITECTURE.md) — system architecture and data flow.
- [ALGORITHM.md](ALGORITHM.md) — discovery scoring model (v17).
- [API.md](API.md) — Edge Function + RPC contracts.
- [BADGE_SYSTEM_ARCHITECTURE.md](BADGE_SYSTEM_ARCHITECTURE.md) — XP economy and badge evaluation.
- [GLOSSARY.md](GLOSSARY.md) — product and scoring terminology.
- [STORE_SUBMISSION_GUIDE.md](STORE_SUBMISSION_GUIDE.md) — store listing material.
- [VISUAL-RECORDING.md](VISUAL-RECORDING.md) — automated screenshot + video capture.
- [DOCS.md](DOCS.md) — documentation conventions and contribution guidelines.

**Last Updated:** 2026-12-24

## Reference docs

| File | Description |
|---|---|
| [ROADMAP.md](ROADMAP.md) | Product roadmap |
| [ARCHITECTURE.md](ARCHITECTURE.md) | System architecture and data flow |
| [ALGORITHM.md](ALGORITHM.md) | Discovery scoring model (v17) |
| [API.md](API.md) | Edge Function + RPC contracts |
| [BADGE_SYSTEM_ARCHITECTURE.md](BADGE_SYSTEM_ARCHITECTURE.md) | Badge system and XP economy |
| [GLOSSARY.md](GLOSSARY.md) | Product and scoring terminology |
| [STORE_SUBMISSION_GUIDE.md](STORE_SUBMISSION_GUIDE.md) | Store submission guide |
| [TAG_SYSTEM.md](TAG_SYSTEM.md) | Tag graph: tables, deployment state, tagging tiers, pending tag-boost work |
| [HISTORY_INGESTION.md](HISTORY_INGESTION.md) | Per-platform browsing history routes, consent copy, store disclosures |
| [RLS_HARDENING.md](RLS_HARDENING.md) | RLS rules, policy template and the offline corpus audit |
| [OFFLINE_SYNC.md](OFFLINE_SYNC.md) | Durable outbox, idempotent replay, updated_at cursor and soft deletes |
| [BACKGROUND_SYNC.md](BACKGROUND_SYNC.md) | Android WorkManager schedule, backfill, sync-on-open and manual sync |
| [HELP_FAQ.md](HELP_FAQ.md) | User help and FAQ: accounts, discovery, collections, profiles, platforms |
| [user-guide.md](user-guide.md) | Human guide to running, operating, and building on Roam |
| [SECRETS_AUDIT.md](SECRETS_AUDIT.md) | Secret inventory, rotation procedure, and scan coverage |
| [VISUAL-RECORDING.md](VISUAL-RECORDING.md) | Automated screenshot/video capture for every web + Android screen |
| [DEPLOYMENT.md](DEPLOYMENT.md) | How each surface deploys to production and how to roll back |
| [INFRASTRUCTURE.md](INFRASTRUCTURE.md) | Production services, schedules and monitoring |
| [HOSTING_COSTS.md](HOSTING_COSTS.md) | Recurring services, cost drivers and storage projection |
| [DEPENDENCY_LICENSES.md](DEPENDENCY_LICENSES.md) | Generated workspace dependency license inventory and policy |
| [RELEASE_READINESS.md](RELEASE_READINESS.md) | The 33 release-readiness checks, each with its state and the proof behind it |
| [LAUNCH.md](LAUNCH.md) | Launch plan for the next store version: audience, channel, assets, success measure, rollback |

## Component docs

- [Supabase backend](../supabase/README.md) — schema and migration working notes.
- [Web app](../web/README.md) — Next.js route map and UI spec.
- [Android app](../android/README.md) — Kotlin + Compose native app reference.
- [Browser extension](../extension/README.md) — Chrome + Firefox MV3 build and design.
- [Extension testing](../extension/TESTING.md) — manual QA flows (Chrome-first).
- [Firefox testing](../extension/TESTING-FIREFOX.md) — Firefox build, install, debug, and sign-off checklist.

## Governance & operations

- [CONTRIBUTING.md](../CONTRIBUTING.md) — how to file PRs and the contributor licence grant.
- [CODE_OF_CONDUCT.md](../CODE_OF_CONDUCT.md) — expected behaviour and reporting.
- [SECURITY.md](../SECURITY.md) — how to report vulnerabilities.
- [RUNBOOK.md](../RUNBOOK.md) — operational incidents and their resolutions.

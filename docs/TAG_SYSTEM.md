# Tag System

**Status:** current
**Last Updated:** 2026-12-22

## Status

| Item | Status |
|---|---|
| Schema (`tags`, `url_tags`, `tag_relations`, `subcategory_tag_mapping`, `tagging_jobs`) | ✅ Deployed |
| Seeded tags + subcategory→tag mappings | ✅ Deployed |
| URL tags backfilled from subcategories | ✅ Deployed |
| Legacy `url_tags` surrogate key removed | ✅ Deployed |
| Tag-boost wired into `roam()` discovery | ⏳ Pending (Phase E) |

## Tables

| Table | Purpose |
|---|---|
| `tags` | Tag definitions (slug, name, category) |
| `url_tags` | Many-to-many URL↔tag assignments; composite primary key `(url_id, tag_id)` |
| `tag_relations` | Relations between tags (parent/child, related) |
| `subcategory_tag_mapping` | Subcategory ↔ tag mapping used for backfill |
| `tagging_jobs` | Batch tagging job queue |

## Current state

The tag-graph schema was deployed in `20261008000000_tag_graph_schema.sql` with seeded tags, subcategory→tag mappings, and tag relations. URL tags were backfilled from subcategories in `20261008000004_backfill_url_tags_from_subcategories.sql`, superseding the legacy tagging system. The legacy `url_tags` table was dropped in `20260919000000_drop_legacy_url_tags.sql`, and the `url_tags` surrogate primary key was replaced with the composite key `(url_id, tag_id)` in `20261016000001_replace_url_tags_surrogate_pkey.sql` (see `RUNBOOK.md` for the rollback procedure).

## Tagging pipeline

The extension injects no content script and Roam fetches no page content, so the classifier
input is the address, the title and already-stored metadata only. The pipeline has four tiers:

| Tier | Method | Runs on | Status |
|---|---|---|---|
| 1 | Deterministic URL + title rules (`web/src/lib/tag-rules.ts`) | Every URL | Ships first |
| 2 | Embeddings (MiniLM class, 384 dimensions) | Every URL | Planned |
| 3 | Small supervised / few-shot classifier (SetFit style, about 8 examples per tag) | Roam's tag vocabulary | Planned |
| 4 | Local LLM | Bulk label creation and low-confidence rows only | Planned |

**Tier 1 ships first.** A rule carries one or more tag slugs and matches the hostname (exact or
subdomain), the path plus query, the title, or a required combination of those groups. The table
is ordered, the returned slugs follow that order, duplicates are removed and a page carries at
most 5 tags. A page the rules do not recognise gets no tags rather than a guess. The classifier
never needs a page fetch, and the fixture set in `web/src/__tests__/fixtures/tag-urls.json` pins
the expected tags; `web/src/__tests__/tag-rules.test.ts` proves the output is deterministic and
that no network call is made.

**Higher tiers are not built yet.** Embeddings cover every URL, the few-shot classifier handles
the fixed vocabulary, and a local LLM is reserved for bulk label creation or rows the earlier
tiers cannot place with confidence.

## Pending work

**Wire the tag system into `roam()` (`tag_boost` — Phase E).** Per `docs/ROADMAP.md`, discovery weighting does not yet incorporate tag boost. Tags are stored and backfilled but are not used to influence which URL is served. See ROADMAP immediate next step #1.

## See also

- `supabase/SCHEMA.md` — tagging tables reference.
- `supabase/CHANGELOG.md` — tag-graph deployment history.
- `docs/ROADMAP.md` — Phase E tag-boost wiring.
- `RUNBOOK.md` — rollback procedures for tag migrations.
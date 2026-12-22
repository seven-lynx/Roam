# Offline Sync and Outbox

**Status:** current
**Last Updated:** 2026-12-22

## Why an outbox

`supabase-js` retries only GET, HEAD and OPTIONS with backoff. POST, PATCH, PUT, DELETE and
`.rpc()` calls are not retried, so an offline write needs a durable queue that owns retry and
idempotency. Realtime is not the default either: Postgres Changes needs publication membership,
a select grant and an RLS policy, and DELETE events are not RLS-filtered (Realtime cannot apply
RLS to them), so Realtime is opt-in and off by default.

## Write path

- Every client-created row gets a client UUID before it reaches the queue. A replay sends the
  same id and the server applies an `ON CONFLICT` upsert, so a retry after a lost response lands
  on the same row instead of creating a second one. The rate function already upserts on
  `(user_id, url_id)`, so replayed ratings converge.
- Web: `web/src/lib/sync-outbox.ts` stores the queue under one storage key. `enqueueOutbox`
  replaces a queued entry with the same id instead of adding a duplicate, and `flushOutbox`
  sends in order, removes a sent entry and increments `attempts` on a failure. The queue is
  re-read before saving, so entries enqueued while a flush is in flight are kept.
- Android: `PendingRatingStore` stores the pending ratings queue in SharedPreferences under
  `pending_ratings` as a JSON array, so killing the process loses nothing. `MainViewModel`
  enqueues ratings that failed while offline and flushes them on connectivity. A newer vote for
  the same URL replaces the older queued vote.

## Pull path

- Pull on foreground or app open with a keyset cursor `(updated_at, id)`. The id tie-break stops
  rows that share a timestamp from being skipped. `mergePull` ignores rows at or before the
  cursor, keeps the newer row by `updated_at`, and treats a non-null `deleted_at` as a
  tombstone: the row leaves the live set and its id is reported as deleted.
- Soft deletes, not hard deletes: a hard-deleted row is invisible to an incremental pull, and
  Realtime cannot apply RLS to DELETE events.
- Web helpers: `applyPull`, `mergePull`, `storedRows` and `storedCursor`.

## Realtime

Off by default. `isRealtimeEnabled(storage)` is false until `setRealtimeEnabled(storage, true)`
is called. Before enabling it for a table, add the table to the `supabase_realtime` publication,
keep the select grant and RLS policy in place, and use soft deletes so correctness does not
depend on DELETE filtering.

## Tests

- `web/src/__tests__/sync-outbox.test.ts`: queue persistence, idempotent replay, the
  `updated_at` cursor and soft-delete merge, the Realtime default, and the Android store's
  storage-backed shape.
- `android/app/src/test/java/app/roam/android/data/PendingRatingStoreTest.kt`: the Android
  store across a reload, per-URL replacement and removal.

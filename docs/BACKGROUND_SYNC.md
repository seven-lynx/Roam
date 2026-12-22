# Background Sync

**Status:** current
**Last Updated:** 2026-12-22

Android background sync runs through WorkManager only. It replays the durable rating outbox
described in [OFFLINE_SYNC.md](OFFLINE_SYNC.md) and is designed around what the OS actually
allows rather than around waking the device whenever we want.

## Scheduler

`android/app/src/main/java/app/roam/android/worker/SyncWorker.kt` owns every schedule:

| Work | Request | Constraints | Policy |
|---|---|---|---|
| Hourly periodic sync | `PeriodicWorkRequestBuilder(1 h, 15 min flex)` unique work `roam_sync_periodic` | network connected | `KEEP` |
| Charging-only backfill | one-time unique work `roam_sync_backfill` | network connected + charging | `KEEP` |
| Sync on open | one-time unique work `roam_sync_on_open`, enqueued from `RoamApplication` | network connected | `KEEP` |
| Manual "Sync now" | one-time unique work `roam_sync_now` via `SyncWorker.syncNow(context)` | network connected | `REPLACE` |

WorkManager's periodic floor is 15 minutes. An hour with a 15-minute flex window is the recommended
default for routine sync: Doze may defer a run to the next maintenance window, and App Standby
buckets can restrict job time and network. A charging-only backfill runs in a reliable window
while the device is charging and on the network, and sync on open plus a manual "Sync now" cover
the restricted-bucket and Doze cases where periodic work is deferred or blocked.

Each run, `SyncWorker` reads the pending ratings queue from `PendingRatingStore` and replays each
entry through the `rate` function. A successful entry is removed; an offline failure stays queued
and the worker returns `Result.retry()` while entries remain; a non-retryable error is dropped and
reported. Replays are idempotent because each entry carries a client UUID and the rate function
upserts on `(user_id, url_id)`.

## Not used for sync

- **Foreground service** (`dataSync` or any other type): blocked from a background start on
  Android 12+, capped at 6 hours per 24 hours for `dataSync` on Android 15+, and it needs a
  persistent visible notification. Routine sync does not use one.
- **Exact alarms** (`AlarmManager`, `setExactAndAllowWhileIdle`, `SCHEDULE_EXACT_ALARM`): periodic
  sync has no need for exact timing, and exact alarms are restricted and Play-policy sensitive.
- **Battery-optimization exemption** (`REQUEST_IGNORE_BATTERY_OPTIMIZATIONS`, direct exemption
  from Doze and App Standby): Play prohibits requesting it unless the core function is adversely
  affected. Routine sync does not ask for it.
- **No new permission**: sync adds no manifest permission beyond what the app already declares
  (`INTERNET`, `ACCESS_NETWORK_STATE`, `VIBRATE`, `POST_NOTIFICATIONS`).

## Tests

`web/src/__tests__/background-sync.test.ts` checks the scheduler values, the app-open wiring, the
manual entry point, and that the sync sources and manifest contain no foreground service, exact
alarm or exemption request.

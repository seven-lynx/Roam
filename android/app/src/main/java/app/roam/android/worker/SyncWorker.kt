package app.roam.android.worker

import android.content.Context
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import app.roam.android.data.PendingRatingStore
import app.roam.android.data.repository.RoamRepository
import io.sentry.Sentry
import java.io.IOException
import java.util.concurrent.TimeUnit

/**
 * Background sync the OS allows: replay the persistent rating outbox.
 *
 * WorkManager only. No foreground service, exact alarm or battery-optimization exemption is
 * requested for sync. See docs/BACKGROUND_SYNC.md for the schedule and the reasoning.
 */
class SyncWorker(
    context: Context,
    params: WorkerParameters,
) : CoroutineWorker(context, params) {

    override suspend fun doWork(): Result {
        val prefs = applicationContext.getSharedPreferences("roam_saved", Context.MODE_PRIVATE)
        val store = PendingRatingStore(prefs)
        if (store.all().isEmpty()) return Result.success()
        val repo = RoamRepository()
        if (!repo.hasSession()) return Result.success()

        for (entry in store.all()) {
            runCatching { repo.rate(entry.urlId, entry.value) }
                .onSuccess { store.remove(entry.id) }
                .onFailure { error ->
                    if (!isOfflineError(error)) {
                        // A rejected write will not succeed on retry: drop it so the outbox
                        // cannot wedge behind a permanent error.
                        store.remove(entry.id)
                        Sentry.captureException(error)
                    }
                }
        }
        return if (store.all().isEmpty()) Result.success() else Result.retry()
    }

    private fun isOfflineError(error: Throwable): Boolean {
        var current: Throwable? = error
        while (current != null) {
            if (current is IOException) return true
            current = current.cause
        }
        return false
    }

    companion object {
        const val PERIOD_HOURS = 1L
        const val FLEX_MINUTES = 15L
        const val WORK_PERIODIC = "roam_sync_periodic"
        const val WORK_BACKFILL = "roam_sync_backfill"
        const val WORK_ON_OPEN = "roam_sync_on_open"
        const val WORK_NOW = "roam_sync_now"

        private val networkConstraints = Constraints.Builder()
            .setRequiredNetworkType(NetworkType.CONNECTED)
            .build()

        /**
         * Hourly periodic sync with a 15-minute flex window and a network constraint. WorkManager's
         * minimum period is 15 minutes; Doze may defer a run to the next maintenance window.
         */
        fun schedule(context: Context) {
            runCatching {
                val request = PeriodicWorkRequestBuilder<SyncWorker>(
                    PERIOD_HOURS,
                    TimeUnit.HOURS,
                    FLEX_MINUTES,
                    TimeUnit.MINUTES,
                )
                    .setConstraints(networkConstraints)
                    .build()
                WorkManager.getInstance(context).enqueueUniquePeriodicWork(
                    WORK_PERIODIC,
                    ExistingPeriodicWorkPolicy.KEEP,
                    request,
                )
            }.onFailure { /* WorkManager is unavailable in some test hosts; scheduling is best-effort. */ }
        }

        /** Charging-only backfill when the device is in a reliable window and on the network. */
        fun scheduleChargingBackfill(context: Context) {
            runCatching {
                val constraints = Constraints.Builder()
                    .setRequiredNetworkType(NetworkType.CONNECTED)
                    .setRequiresCharging(true)
                    .build()
                val request = OneTimeWorkRequestBuilder<SyncWorker>()
                    .setConstraints(constraints)
                    .build()
                WorkManager.getInstance(context).enqueueUniqueWork(
                    WORK_BACKFILL,
                    ExistingWorkPolicy.KEEP,
                    request,
                )
            }.onFailure { /* WorkManager is unavailable in some test hosts; scheduling is best-effort. */ }
        }

        /** Sync once on app open, so a restricted bucket or Doze deferral is not the only path. */
        fun syncOnOpen(context: Context) {
            runCatching {
                val request = OneTimeWorkRequestBuilder<SyncWorker>()
                    .setConstraints(networkConstraints)
                    .build()
                WorkManager.getInstance(context).enqueueUniqueWork(
                    WORK_ON_OPEN,
                    ExistingWorkPolicy.KEEP,
                    request,
                )
            }.onFailure { /* WorkManager is unavailable in some test hosts; scheduling is best-effort. */ }
        }

        /** Manual "Sync now": run a fresh one-time sync as soon as the network allows. */
        fun syncNow(context: Context) {
            runCatching {
                val request = OneTimeWorkRequestBuilder<SyncWorker>()
                    .setConstraints(networkConstraints)
                    .build()
                WorkManager.getInstance(context).enqueueUniqueWork(
                    WORK_NOW,
                    ExistingWorkPolicy.REPLACE,
                    request,
                )
            }.onFailure { /* WorkManager is unavailable in some test hosts; scheduling is best-effort. */ }
        }
    }
}

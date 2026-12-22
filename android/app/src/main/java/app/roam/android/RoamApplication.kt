package app.roam.android

import android.app.Application
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.os.Build
import app.roam.android.BuildConfig
import app.roam.android.data.supabase
import app.roam.android.util.Env
import app.roam.android.util.AppIconManager
import app.roam.android.util.SoundManager
import app.roam.android.worker.SyncWorker
import app.roam.android.worker.TokenRefreshWorker
import io.sentry.android.core.SentryAndroid

class RoamApplication : Application() {

    override fun onCreate() {
        super.onCreate()
        // Apply the launcher icon matching the saved theme before the activity launches.
        applyThemeIcon()
        // Validate environment variables first, before any other initialization
        Env.validateAtStartup()

        // Initialise the Supabase singleton eagerly so the client is ready
        // before any Activity or ViewModel touches it.
        supabase

        // Initialise Sentry error tracking.
        // DSN is injected from local.properties at build time via BuildConfig.
        // If SENTRY_DSN is empty (e.g. local dev without a key), Sentry is a no-op.
        // JVM unit tests never report: Robolectric instantiates this class on the host,
        // so without the guard the SDK ships test-harness failures — mocked exceptions,
        // heap exhaustion, mockk coroutine errors — to the live project as if they were
        // crash reports from a device (ROAM-EXTENSION-J/K/M).
        if (BuildConfig.SENTRY_DSN.isNotEmpty() && !isRunningUnitTest()) {
            try {
                SentryAndroid.init(this) { options ->
                    options.dsn = BuildConfig.SENTRY_DSN
                    options.environment = if (BuildConfig.DEBUG) "development" else "production"
                    options.tracesSampleRate = if (BuildConfig.DEBUG) 1.0 else 0.1
                    options.isEnableUserInteractionTracing = false
                    // Drop noise auto-captured by the OkHttp integration:
                    // - SentryHttpClientException (HTTP 500s from Sentry's own ingestion) — ROAM-ANDROID-7
                    // - HttpRequestException with DNS failure messages — ROAM-ANDROID-Q/6/H
                    //   These are transient network conditions the app already handles gracefully.
                    // Real app-thrown exceptions still reach Sentry via Sentry.captureException().
                    options.beforeSend = io.sentry.SentryOptions.BeforeSendCallback { event, _ ->
                        val exc = event.exceptions?.firstOrNull()
                        val excType = exc?.type
                        val excValue = exc?.value ?: ""

                        // Drop Sentry's own internal HTTP client errors (ROAM-ANDROID-7)
                        if (excType == "SentryHttpClientException") return@BeforeSendCallback null

                        // Drop DNS resolution failures — transient network conditions
                        // that the app already surfaces to the user as "Network unreachable"
                        // (ROAM-ANDROID-Q, ROAM-ANDROID-6, ROAM-ANDROID-H)
                        if (excType == "HttpRequestException" && (
                            excValue.contains("Unable to resolve host", ignoreCase = true) ||
                            excValue.contains("No address associated", ignoreCase = true) ||
                            excValue.contains("UnknownHostException", ignoreCase = true)
                        )) return@BeforeSendCallback null

                        // Drop misleading 401s auto-captured by the OkHttp integration (ROAM-ANDROID-5).
                        // - "invalid input syntax for type uuid": concurrent refresh race.
                        // - "Discovery failed": pool exhausted (should be 404, backend returns 401).
                        if (excType == "UnauthorizedRestException" && (
                            excValue.contains("invalid input syntax for type uuid", ignoreCase = true) ||
                            excValue.contains("Discovery failed", ignoreCase = true)
                        )) return@BeforeSendCallback null

                        // Drop CancellationException — normal coroutine lifecycle behavior
                        // when the user navigates away from a screen mid-request (ROAM-ANDROID-Z).
                        // These are not bugs; they're expected structured concurrency patterns.
                        if (excType == "CancellationException") return@BeforeSendCallback null

                        event
                    }
                }
            } catch (e: Exception) {
                // If Sentry init fails (e.g. WebView missing on some devices/emulators),
                // log it and continue. Don't let it crash the whole app.
                android.util.Log.e("RoamApplication", "Failed to initialize Sentry", e)
            }
        }

        // Schedule silent token refresh every 12 h (idempotent — KEEP policy)
        TokenRefreshWorker.schedule(this)

        // Background sync the OS allows: hourly periodic, charging-only backfill and sync on open.
        // No foreground service, exact alarm or battery-optimization exemption is requested.
        SyncWorker.schedule(this)
        SyncWorker.scheduleChargingBackfill(this)
        SyncWorker.syncOnOpen(this)

        createNotificationChannel()

        // Track app foreground so sound effects never play over other apps.
        registerActivityLifecycleCallbacks(object : android.app.Application.ActivityLifecycleCallbacks {
            private var started = 0
            override fun onActivityStarted(activity: android.app.Activity) {
                if (++started == 1) SoundManager.setForeground(true)
            }
            override fun onActivityStopped(activity: android.app.Activity) {
                if (--started == 0) SoundManager.setForeground(false)
            }
            override fun onActivityCreated(activity: android.app.Activity, savedInstanceState: android.os.Bundle?) {}
            override fun onActivityResumed(activity: android.app.Activity) {}
            override fun onActivityPaused(activity: android.app.Activity) {}
            override fun onActivitySaveInstanceState(activity: android.app.Activity, outState: android.os.Bundle) {}
            override fun onActivityDestroyed(activity: android.app.Activity) {}
        })
    }

    /**
     * True when this process is a JVM unit test. Robolectric — the only runner here that
     * builds the real [RoamApplication] off-device — sits on the host classpath, so the
     * probe succeeds under `testDebugUnitTest` and fails on every device and emulator.
     * Reporting has to stay off there; see the note above [SentryAndroid.init].
     */
    private fun isRunningUnitTest(): Boolean =
        runCatching { Class.forName("org.robolectric.Robolectric") }.isSuccess

    private fun applyThemeIcon() {
        val roamOs = getSharedPreferences("roam_saved", Context.MODE_PRIVATE)
            .getString("app_theme_variant", "roam_os") == "roam_os"
        AppIconManager.apply(this, roamOs)
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val name = "Roam Notifications"
            val descriptionText = "Notifications for new content and updates"
            val importance = NotificationManager.IMPORTANCE_DEFAULT
            val channel = NotificationChannel("roam_notifications", name, importance).apply {
                description = descriptionText
            }
            val notificationManager: NotificationManager =
                getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            notificationManager.createNotificationChannel(channel)
        }
    }
}
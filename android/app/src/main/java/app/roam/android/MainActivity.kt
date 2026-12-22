package app.roam.android
import android.content.Intent
import android.os.Bundle
import android.util.Log
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.core.net.toUri
import androidx.lifecycle.lifecycleScope
import app.roam.android.data.AuthCallback
import app.roam.android.data.AuthCallbackResult
import app.roam.android.data.ShareTarget
import app.roam.android.data.supabase
import app.roam.android.ui.screen.CategoryOnboardingScreen
import app.roam.android.ui.screen.MainScreen
import app.roam.android.ui.screen.OnboardingScreen
import app.roam.android.ui.screen.SplashScreen
import app.roam.android.ui.screen.WalkthroughScreen
import app.roam.android.ui.theme.RoamTheme
import app.roam.android.ui.theme.roamOsPalette
import app.roam.android.viewmodel.AuthState
import app.roam.android.viewmodel.AuthViewModel
import app.roam.android.viewmodel.MainViewModel
import io.github.jan.supabase.auth.auth
import io.github.jan.supabase.auth.status.SessionStatus
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
private const val TAG = "MainActivity"
class MainActivity : ComponentActivity() {
    companion object {
        // Guards against re-processing the same OAuth callback after configuration changes.
        private var lastHandledAuthUri: String? = null
        private const val AUTH_PREFS = "roam_auth"
        private const val LAST_CALLBACK_CODE = "last_callback_code"
    }

    private val authVm: AuthViewModel by viewModels()
    private val mainVm: MainViewModel by viewModels()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        // Wait for Supabase to finish restoring its session from SharedPreferences before
        // attempting the PKCE code exchange. If we call handleDeeplinks() while the Auth
        // plugin is still in Initializing state, the code_verifier hasn't been loaded yet
        // and Supabase throws "both auth code and code verifier should be non-empty".
        lifecycleScope.launch {
            supabase.auth.sessionStatus.first { it !is SessionStatus.Initializing }
            handleShareIntent(intent)
            handleDeepLink(intent)
        }
        setContent {
            val authState by authVm.authState.collectAsState()
            val appTheme by mainVm.appTheme.collectAsState()
            val themeVariant by mainVm.themeVariant.collectAsState()
            val osColorScheme by mainVm.osColorScheme.collectAsState()
            // Determine dark theme based on user's app theme preference.
            // "system" follows device setting, "dark" forces dark, "light" forces light.
            // Unauthenticated/loading states force dark for a polished splash/onboarding look.
            val isDarkTheme = when (authState) {
                AuthState.Unauthenticated, AuthState.Loading -> true
                else -> when (appTheme) {
                    "dark" -> true
                    "light" -> false
                    else -> androidx.compose.foundation.isSystemInDarkTheme() // "system"
                }
            }
            RoamTheme(variant = themeVariant, darkTheme = isDarkTheme, osPalette = roamOsPalette(osColorScheme)) {
                Log.d(TAG, "AuthState = $authState")
                when (authState) {
                    AuthState.Loading -> SplashScreen(variant = themeVariant)
                    AuthState.Unauthenticated -> OnboardingScreen()
                    AuthState.NeedsOnboarding -> WalkthroughScreen(
                        vm = mainVm,
                        onComplete = { authVm.markOnboardingComplete() },
                    )
                    AuthState.EditingInterests -> CategoryOnboardingScreen(
                        vm = mainVm,
                        onComplete = { authVm.markOnboardingComplete() },
                    )
                    AuthState.Authenticated -> MainScreen(
                        vm = mainVm,
                        activity = this,
                        onSignOut = {
                            lifecycleScope.launch {
                                // Clear WebView cookies and cache so stale Supabase session
                                // cookies don't conflict with the native PKCE token layer.
                                android.webkit.CookieManager.getInstance().removeAllCookies(null)
                                android.webkit.CookieManager.getInstance().flush()
                                authVm.signOut()
                            }
                        },
                        onNavigateToInterests = {
                            authVm.setStatus(AuthState.EditingInterests)
                        },
                        onReplayWalkthrough = {
                            authVm.setStatus(AuthState.NeedsOnboarding)
                        }
                    )
                }
            }
        }
    }
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleShareIntent(intent)
        handleDeepLink(intent)
    }

    /**
     * Android share target: another app sent text, usually a URL, to Roam. The URL comes from
     * ShareTarget; the extra is cleared so an activity recreation does not open it again.
     */
    private fun handleShareIntent(intent: Intent?) {
        if (intent?.action != Intent.ACTION_SEND || intent.type != "text/plain") return
        val url = ShareTarget.extractUrl(intent.getStringExtra(Intent.EXTRA_TEXT)) ?: return
        intent.removeExtra(Intent.EXTRA_TEXT)
        mainVm.navigateTo(url)
    }

    private fun handleDeepLink(intent: Intent?) {
        val uri = intent?.data ?: intent?.getStringExtra("notification_url")?.toUri() ?: return
        val rawUri = uri.toString()
        if (rawUri == lastHandledAuthUri) {
            Log.d(TAG, "Skipping duplicate deep link")
            return
        }
        
        if (uri.scheme == AuthCallback.SCHEME) {
            val code = AuthCallback.extractCode(uri.scheme, uri.host, uri.getQueryParameter("code"))
            lastHandledAuthUri = rawUri
            Log.d(TAG, "Processing auth deep link (code present=${code != null})")
            lifecycleScope.launch {
                // Ensure Supabase has finished loading session storage before exchanging the
                // PKCE code — the code_verifier must already be in memory at this point.
                supabase.auth.sessionStatus.first { it !is SessionStatus.Initializing }
                val prefs = getSharedPreferences(AUTH_PREFS, MODE_PRIVATE)
                val result = AuthCallback.exchange(
                    code = code,
                    alreadyHandled = { prefs.getString(LAST_CALLBACK_CODE, null) == it },
                    markHandled = { prefs.edit().putString(LAST_CALLBACK_CODE, it).commit() },
                    hasCodeVerifier = { supabase.auth.codeVerifierCache.loadCodeVerifier() != null },
                    exchange = { supabase.auth.exchangeCodeForSession(it) },
                    onError = { e ->
                        Log.e(TAG, "Failed to process auth callback deep link", e)
                        io.sentry.Sentry.captureException(e)
                    },
                )
                when (result) {
                    AuthCallbackResult.Ignored -> Log.d(TAG, "Auth callback ignored")
                    AuthCallbackResult.Exchanged -> Log.d(TAG, "Auth callback exchanged")
                    is AuthCallbackResult.Failed -> Unit // logged and captured above
                }
                // Consume the deep link so activity recreation does not replay the same callback.
                if (intent != null) {
                    intent.data = null
                }
                lastHandledAuthUri = null
            }
        } else {
            // Standard web URL or other deep link (e.g. from notification)
            Log.d(TAG, "Processing non-auth deep link: $uri")
            // If it's a user profile URL, navigate to the public profile screen
            if (rawUri.contains("/u/")) {
                val username = rawUri.substringAfterLast("/")
                    .substringBefore("?").substringBefore("#") 
                if (username.isNotBlank()) {
                    mainVm.setPendingProfileUsername(username)
                    return
                }
            }
            mainVm.navigateTo(rawUri)
        }
    }
}
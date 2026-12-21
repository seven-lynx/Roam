package app.roam.android.data

import kotlinx.coroutines.CancellationException

/** Outcome of processing the Supabase PKCE callback deep link. */
sealed interface AuthCallbackResult {
    /** Not an auth callback, already handled, or no stored code verifier to exchange with. */
    data object Ignored : AuthCallbackResult

    /** The code was exchanged and the SDK stored the session. */
    data object Exchanged : AuthCallbackResult

    /** The exchange failed; the caller reported [error]. */
    data class Failed(val error: Throwable) : AuthCallbackResult
}

/**
 * Handles `app.roam.android://callback?code=...` without the SDK's unsupervised exchange.
 *
 * The Supabase Kotlin SDK's `handleDeeplinks` launches `exchangeCodeForSession` on the Auth
 * plugin's own scope, so a rejected code escapes the caller's `runCatching` and crashes the
 * process. Running the exchange on the caller's coroutine keeps the failure catchable, and the
 * replay and verifier checks stop a stale callback from making a request that cannot succeed.
 */
object AuthCallback {
    const val SCHEME = "app.roam.android"
    const val HOST = "callback"

    fun extractCode(scheme: String?, host: String?, code: String?): String? {
        if (scheme != SCHEME || host != HOST) return null
        return code?.takeIf { it.isNotBlank() }
    }

    suspend fun exchange(
        code: String?,
        alreadyHandled: (String) -> Boolean,
        markHandled: (String) -> Unit,
        hasCodeVerifier: suspend () -> Boolean,
        exchange: suspend (String) -> Unit,
        onError: (Throwable) -> Unit = {},
    ): AuthCallbackResult {
        if (code == null) return AuthCallbackResult.Ignored
        if (alreadyHandled(code)) return AuthCallbackResult.Ignored
        if (!hasCodeVerifier()) {
            markHandled(code)
            return AuthCallbackResult.Ignored
        }
        markHandled(code)
        return try {
            exchange(code)
            AuthCallbackResult.Exchanged
        } catch (e: CancellationException) {
            throw e
        } catch (e: Throwable) {
            onError(e)
            AuthCallbackResult.Failed(e)
        }
    }
}

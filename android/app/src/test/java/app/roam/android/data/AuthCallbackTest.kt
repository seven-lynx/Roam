package app.roam.android.data

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Regression coverage for issue #170: a PKCE exchange rejection must be returned as a failed
 * result instead of crashing from the SDK scope, and replayed or verifier-less callbacks must
 * not reach the token endpoint.
 */
class AuthCallbackTest {

    @Test
    fun `extractCode accepts only the auth callback scheme host and non blank code`() {
        assertEquals("abc123", AuthCallback.extractCode("app.roam.android", "callback", "abc123"))
        assertNull(AuthCallback.extractCode("https", "callback", "abc123"))
        assertNull(AuthCallback.extractCode("app.roam.android", "other", "abc123"))
        assertNull(AuthCallback.extractCode("app.roam.android", "callback", null))
        assertNull(AuthCallback.extractCode("app.roam.android", "callback", "   "))
    }

    @Test
    fun `exchange returns exchanged and marks the code on success`() = runTest {
        var handled = false
        var exchangedWith: String? = null
        val result = AuthCallback.exchange(
            code = "code-1",
            alreadyHandled = { false },
            markHandled = { handled = true },
            hasCodeVerifier = { true },
            exchange = { exchangedWith = it },
        )
        assertEquals(AuthCallbackResult.Exchanged, result)
        assertTrue(handled)
        assertEquals("code-1", exchangedWith)
    }

    @Test
    fun `exchange catches a rejected verifier and reports it instead of throwing`() = runTest {
        val rejection = RuntimeException("code challenge does not match previously saved code verifier")
        var reported: Throwable? = null
        val result = AuthCallback.exchange(
            code = "code-1",
            alreadyHandled = { false },
            markHandled = {},
            hasCodeVerifier = { true },
            exchange = { throw rejection },
            onError = { reported = it },
        )
        assertTrue(result is AuthCallbackResult.Failed)
        assertSame(rejection, (result as AuthCallbackResult.Failed).error)
        assertSame(rejection, reported)
    }

    @Test
    fun `exchange ignores a code that was already handled`() = runTest {
        var calls = 0
        val result = AuthCallback.exchange(
            code = "code-1",
            alreadyHandled = { it == "code-1" },
            markHandled = {},
            hasCodeVerifier = { true },
            exchange = { calls++ },
        )
        assertEquals(AuthCallbackResult.Ignored, result)
        assertEquals(0, calls)
    }

    @Test
    fun `exchange ignores a stale callback when no code verifier is stored`() = runTest {
        var calls = 0
        var handled: String? = null
        val result = AuthCallback.exchange(
            code = "old-code",
            alreadyHandled = { false },
            markHandled = { handled = it },
            hasCodeVerifier = { false },
            exchange = { calls++ },
        )
        assertEquals(AuthCallbackResult.Ignored, result)
        assertEquals(0, calls)
        assertEquals("old-code", handled)
    }

    @Test
    fun `exchange propagates cancellation`() = runTest {
        var cancelled = false
        try {
            AuthCallback.exchange(
                code = "code-1",
                alreadyHandled = { false },
                markHandled = {},
                hasCodeVerifier = { true },
                exchange = { throw CancellationException("scope left") },
            )
        } catch (_: CancellationException) {
            cancelled = true
        }
        assertTrue(cancelled)
    }
}

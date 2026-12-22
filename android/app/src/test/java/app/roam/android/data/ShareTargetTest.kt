package app.roam.android.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ShareTargetTest {

    @Test
    fun `extractUrl finds a bare url`() {
        assertEquals("https://example.com/a/b?c=1", ShareTarget.extractUrl("https://example.com/a/b?c=1"))
    }

    @Test
    fun `extractUrl finds a url inside shared text`() {
        assertEquals(
            "https://roamtheweb.app",
            ShareTarget.extractUrl("Worth a look: https://roamtheweb.app and more"),
        )
    }

    @Test
    fun `extractUrl strips trailing punctuation`() {
        assertEquals("https://example.com/page", ShareTarget.extractUrl("See (https://example.com/page)."))
        assertEquals("https://example.com/page", ShareTarget.extractUrl("https://example.com/page,"))
    }

    @Test
    fun `extractUrl ignores text without an http url`() {
        assertNull(ShareTarget.extractUrl(null))
        assertNull(ShareTarget.extractUrl("   "))
        assertNull(ShareTarget.extractUrl("just words"))
        assertNull(ShareTarget.extractUrl("ftp://example.com/file"))
        assertNull(ShareTarget.extractUrl("https://"))
    }
}

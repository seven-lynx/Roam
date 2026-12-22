package app.roam.android.data

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import org.junit.Before
import org.junit.Test
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class PendingRatingStoreTest {
    private lateinit var context: Context

    @Before
    fun setUp() {
        context = ApplicationProvider.getApplicationContext()
        preferences().edit().clear().commit()
    }

    private fun preferences() =
        context.getSharedPreferences("roam_pending_ratings_test", Context.MODE_PRIVATE)

    private fun newStore() = PendingRatingStore(preferences())

    @Test
    fun `queued rating survives a new store over the same preferences`() {
        val entry = newStore().enqueue("url-1", 1)
        val reloaded = newStore().all()
        assertEquals(listOf(entry), reloaded)
        assertEquals(1, reloaded.single().value)
        assertTrue(reloaded.single().id.isNotBlank())
    }

    @Test
    fun `two enqueues get different client ids`() {
        val store = newStore()
        val first = store.enqueue("url-1", 1)
        val second = store.enqueue("url-2", -1)
        assertNotEquals(first.id, second.id)
        assertEquals(2, store.all().size)
    }

    @Test
    fun `enqueue replaces a queued vote for the same url`() {
        val store = newStore()
        store.enqueue("url-1", 1)
        store.enqueue("url-1", -1)
        assertEquals(1, store.all().size)
        assertEquals(-1, store.all().single().value)
    }

    @Test
    fun `remove deletes one entry and keeps the rest`() {
        val store = newStore()
        val first = store.enqueue("url-1", 1)
        val second = store.enqueue("url-2", -1)
        store.remove(first.id)
        assertEquals(listOf(second.id), store.all().map { it.id })
        assertTrue(store.all().none { it.id == first.id })
    }
}

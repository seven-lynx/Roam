package app.roam.android.data

import android.content.SharedPreferences
import java.util.UUID
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json

/** One queued rating. [id] is a client UUID so a replay can be deduplicated by the server. */
@Serializable
data class PendingRating(
    val id: String,
    val urlId: String,
    val value: Int,
    val createdAt: Long,
)

/**
 * SharedPreferences-backed outbox for ratings that failed while offline.
 *
 * The queue is stored as one JSON array and rewritten on every change, so killing the process
 * loses nothing: the next launch reads it back through [all]. The rate Edge Function upserts on
 * (user_id, url_id), so replaying an entry the server already applied is safe.
 */
class PendingRatingStore(private val prefs: SharedPreferences) {
    private val json = Json { ignoreUnknownKeys = true }

    fun all(): List<PendingRating> {
        val raw = prefs.getString(KEY, null) ?: return emptyList()
        return runCatching { json.decodeFromString<List<PendingRating>>(raw) }
            .getOrDefault(emptyList())
    }

    /** Adds a rating, replacing an earlier queued vote for the same URL (the newest wins). */
    fun enqueue(urlId: String, value: Int): PendingRating {
        val entry = PendingRating(
            id = UUID.randomUUID().toString(),
            urlId = urlId,
            value = value,
            createdAt = System.currentTimeMillis(),
        )
        val next = all().filterNot { it.urlId == urlId } + entry
        persist(next)
        return entry
    }

    fun remove(id: String) {
        val current = all()
        val next = current.filterNot { it.id == id }
        if (next.size != current.size) persist(next)
    }

    private fun persist(entries: List<PendingRating>) {
        prefs.edit().putString(KEY, json.encodeToString(entries)).apply()
    }

    companion object {
        const val KEY = "pending_ratings"
    }
}

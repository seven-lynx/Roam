package app.roam.android.data

/**
 * Android share target helper.
 *
 * Android has no third-party browser history API, so a shared URL from the system share sheet is
 * the only route into Roam. The share action is the user's consent; this helper only extracts the
 * first http(s) URL from the shared text.
 */
object ShareTarget {
    private val URL_RE = Regex("""https?://[^\s<>"]+""", RegexOption.IGNORE_CASE)
    private val TRAILING = charArrayOf('.', ',', ';', ':', ')', ']', '}', '\'')

    /** Returns the first http(s) URL in [text], or null when there is none or it is too short. */
    fun extractUrl(text: String?): String? {
        if (text.isNullOrBlank()) return null
        val match = URL_RE.find(text) ?: return null
        val url = match.value.trimEnd(*TRAILING)
        return url.takeIf { it.length > "https://".length }
    }
}

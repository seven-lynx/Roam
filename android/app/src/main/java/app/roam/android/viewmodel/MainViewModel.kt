package app.roam.android.viewmodel

import android.app.Application
import android.content.Context
import android.net.Uri
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import app.roam.android.R
import app.roam.android.data.repository.RetryableRoamException
import app.roam.android.data.repository.RoamRepository
import app.roam.android.data.repository.SubmitResult
import app.roam.android.data.repository.isRetryableFailure
import app.roam.android.model.Badge
import app.roam.android.model.CelebrationEvent
import app.roam.android.model.CategoryItem
import app.roam.android.model.ChallengeData
import app.roam.android.model.SubcategoryItem
import app.roam.android.model.Collection
import app.roam.android.model.CollectionItem
import app.roam.android.model.GameId
import app.roam.android.model.GameXpAward
import app.roam.android.model.GameXpKind
import app.roam.android.model.LevelSystem
import app.roam.android.model.RoamExhaustion
import app.roam.android.model.RoamUrl
import app.roam.android.model.SavedUrl
import app.roam.android.model.UrlHistoryEntry
import app.roam.android.model.deserializeHistory
import app.roam.android.model.serializeHistory
import app.roam.android.model.AppNotification
import app.roam.android.model.UserProfile
import app.roam.android.data.PendingRatingStore
import app.roam.android.data.supabase
import app.roam.android.ui.component.CrtFx
import app.roam.android.ui.component.HardwareFx
import app.roam.android.ui.theme.RoamThemeVariant
import app.roam.android.util.SoundManager
import app.roam.android.util.AppIconManager
import app.roam.android.util.connectivityFlow
import io.github.jan.supabase.auth.auth
import io.github.jan.supabase.auth.status.SessionStatus
import io.github.jan.supabase.exceptions.UnauthorizedRestException
import io.sentry.Sentry
import io.sentry.SentryLevel
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.isActive
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.receiveAsFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonPrimitive


sealed interface WebNavCommand {
    object Back : WebNavCommand
    object Forward : WebNavCommand
    object Reload : WebNavCommand
}

sealed interface RoamState {
    data object Idle : RoamState
    data object Loading : RoamState
    data class Loaded(val roamUrl: RoamUrl) : RoamState
    /** 404 - nothing to serve. [exhaustion] says why when the server explained (#120). */
    data class Exhausted(val exhaustion: RoamExhaustion? = null) : RoamState
    data class Error(val message: String) : RoamState
}

data class ProfileStats(val roamed: Int = 0, val submitted: Int = 0)

class MainViewModel(
    application: Application,
    private val repo: RoamRepository,
) : AndroidViewModel(application) {
    /** Single-arg constructor required by AndroidViewModelFactory (reflection). */
    constructor(application: Application) : this(application, RoamRepository())

    private val prefs = application.getSharedPreferences("roam_saved", Context.MODE_PRIVATE)
    private val SAVED_KEY = "saved_urls"
    private val WEB_DARK_KEY = "web_dark_mode"
    private val JS_ENABLED_KEY = "js_enabled"
    private val AUTO_TRANSLATE_KEY = "auto_translate"
    private val TRANSLATE_LANG_KEY = "translate_language"
    private val SHEET_GESTURE_MODE_KEY = "sheet_gesture_mode"  // "slide" or "tap"
    private val PREFETCH_WEBVIEW_KEY  = "prefetch_webview"
    private val NOTIFICATIONS_ENABLED_KEY = "notifications_enabled"
    private val URL_HISTORY_KEY = "url_history"
    private val APP_THEME_KEY = "app_theme"  // "system", "dark", "light"
    private val APP_THEME_VARIANT_KEY = "app_theme_variant"  // "classic", "roam_os"
    private val CRT_EFFECTS_KEY = "crt_effects"
    private val CRT_SCANLINES_KEY = "crt_scanlines"
    private val CRT_GRAIN_KEY = "crt_grain"
    private val CRT_VIGNETTE_KEY = "crt_vignette"
    private val CRT_FLICKER_KEY = "crt_flicker"
    private val CRT_FISHEYE_KEY = "crt_fisheye"
    private val CRT_EFFECTS_RESTORE_KEY = "crt_effects_restore"  // screen-effect state to restore on return to ROAM-OS
    private val DEVICE_FRAME_KEY = "device_frame"
    private val SURROUND_MATCH_DECK_KEY = "surround_match_deck"
    private val WEAR_KEY = "wear_and_tear"
    private val BEZEL_FISHEYE_KEY = "bezel_fisheye"
    private val HARDWARE_ANTENNA_KEY = "hardware_antenna"
    private val HARDWARE_NIXIE_KEY = "hardware_nixie"
    private val HARDWARE_ACTIVITY_LED_KEY = "hardware_activity_led"
    private val HARDWARE_VACUUM_TUBE_KEY = "hardware_vacuum_tube"
    private val HARDWARE_FX_MASTER_KEY = "hardware_fx_master"
    private val BACKLIGHT_KEY = "backlit_keys"
    private val BACKLIGHT_COLOR_KEY = "backlight_color"
    private val LAST_URL_KEY = "last_url"
    private val LAST_URL_TITLE_KEY = "last_url_title"
    private val LAST_URL_ID_KEY = "last_url_id"
    private val SOUND_EFFECTS_KEY = "sound_effects"
    private val SOUND_VOLUME_KEY = "sound_volume"          // 0..100
    private val SOUND_DECK_KEY = "sound_deck"
    private val SOUND_RATING_KEY = "sound_rating"
    private val SOUND_LOADING_KEY = "sound_loading"
    private val SOUND_CELEBRATION_KEY = "sound_celebration"
    private val SOUND_ACTION_KEY = "sound_action"
    private val HAPTIC_FEEDBACK_KEY = "haptic_feedback"
    private val CELEBRATION_ANIMATIONS_KEY = "celebration_animations"
    private val CELEBRATION_WATERMARK_KEY = "celebration_watermark"
    private val DECK_LAYOUT_KEY = "deck_layout"  // "trapezoid", "trapezoid_inverted", "line", "grid"
    private val DECK_SIZE_KEY = "deck_size"      // "small", "medium", "large"
    private val DECK_SHAPE_KEY = "deck_shape"    // "round", "square"
    private val DECK_LABELS_KEY = "deck_labels"
    private val SYSTEM_MESSAGE_SPEED_KEY = "system_message_speed"
    private val SYSTEM_MESSAGE_DISPLAY_KEY = "system_message_display"
    private val DECK_TEXTURE_KEY = "deck_texture"
    private val OS_COLOR_KEY = "os_color_scheme"
    private val HARDWARE_COLOR_KEY = "hardware_color_scheme"
    private val MAX_HISTORY_ENTRIES = 100

    /** Fail-open ceiling for the WebView reveal latch — see [beginPageLoad]. */
    private val REVEAL_TIMEOUT_MS = 12_000L

    /**
     * How long the ROAM-OS overlay holds a committed page before revealing it.
     * The scan screen needs one beat to play "MOUNT COMPLETE" with the overlay
     * still up; re-showing the overlay *after* the reveal instead leaves a frame
     * of live page between the two loading screens, which reads as a flicker.
     */
    private val FINISH_BEAT_MS = 500L

    private val _state = MutableStateFlow<RoamState>(RoamState.Idle)
    val state: StateFlow<RoamState> = _state.asStateFlow()

    private val _savedUrls = MutableStateFlow<List<SavedUrl>>(loadSavedUrls())
    val savedUrls: StateFlow<List<SavedUrl>> = _savedUrls.asStateFlow()

    private val _urlHistory = MutableStateFlow<List<UrlHistoryEntry>>(loadUrlHistory())
    val urlHistory: StateFlow<List<UrlHistoryEntry>> = _urlHistory.asStateFlow()

    /** True while a save-for-later confirmation should be visible */
    private val _savedConfirmation = MutableStateFlow(false)
    val savedConfirmation: StateFlow<Boolean> = _savedConfirmation.asStateFlow()

    /** True while a dead-link report confirmation should be visible */
    private val _reportConfirmation = MutableStateFlow(false)
    val reportConfirmation: StateFlow<Boolean> = _reportConfirmation.asStateFlow()

    /** One-shot message shown after a submit-url attempt (null = nothing to show) */
    private val _submitToast = MutableStateFlow<String?>(null)
    val submitToast: StateFlow<String?> = _submitToast.asStateFlow()

    /** The current user's rating for the page on screen: 1 = up, -1 = down, 0 = none. */
    private val _userRating = MutableStateFlow(0)
    val userRating: StateFlow<Int> = _userRating.asStateFlow()

    /** Latches false at the start of every navigation/roam/translate and flips true
     *  only once the WebView reports the target page visible. Drives the loading
     *  overlay so it never flashes mid-transition. */
    private val _webViewReady = MutableStateFlow(true)
    val webViewReady: StateFlow<Boolean> = _webViewReady.asStateFlow()

    /** Fail-open timer armed by [beginPageLoad] and cancelled by [onPageRevealed]. */
    private var revealTimeoutJob: Job? = null

    /** Holds a committed page back for one beat so ROAM-OS can play MOUNT COMPLETE. */
    private var revealHoldJob: Job? = null

    /** True while that finish beat is playing with the loading overlay still up. */
    private val _revealFinishing = MutableStateFlow(false)
    val revealFinishing: StateFlow<Boolean> = _revealFinishing.asStateFlow()

    private fun beginPageLoad() {
        _webViewReady.value = false
        // A new navigation outranks a finish beat that is still playing — the
        // beat's trailing `_webViewReady = true` would otherwise reveal the page
        // we just started loading.
        revealHoldJob?.cancel()
        revealHoldJob = null
        _revealFinishing.value = false
        // The overlay is cleared only by the WebView's onPageCommitVisible /
        // onPageFinished callbacks. Backgrounding or locking the screen mid-load lets
        // the engine drop the load without firing either one, and the app then sits on
        // the boot/scan screen until the process is killed. Fail open instead.
        revealTimeoutJob?.cancel()
        revealTimeoutJob = viewModelScope.launch {
            delay(REVEAL_TIMEOUT_MS)
            if (!_webViewReady.value) {
                android.util.Log.w(
                    "MainViewModel",
                    "Reveal timed out after ${REVEAL_TIMEOUT_MS}ms — clearing the loading overlay",
                )
                revealHoldJob?.cancel()
                revealHoldJob = null
                _revealFinishing.value = false
                _isTranslating.value = false
                _webViewReady.value = true
            }
        }
    }

    /**
     * Called by the WebView when the target page is actually visible.
     *
     * On ROAM-OS the reveal is held for [FINISH_BEAT_MS] so the scan overlay can
     * play its MOUNT COMPLETE beat before the page appears. The overlay stays up
     * for the whole beat: revealing first and covering the page again flashes a
     * frame of live content between the two loading screens.
     *
     * [playFinishBeat] is false for a failed load and for a resume of an
     * already-committed page, both of which must reveal immediately.
     */
    fun onPageRevealed(playFinishBeat: Boolean = true) {
        // onPageCommitVisible and onPageFinished both land here; the second one
        // must not restart the beat.
        if (playFinishBeat && _revealFinishing.value) return
        if (playFinishBeat &&
            _themeVariant.value == RoamThemeVariant.ROAM_OS &&
            _state.value is RoamState.Loaded
        ) {
            // The fail-open timer stays armed through the beat: if the hold job
            // below never completes, the 12 s ceiling still opens the latch.
            _revealFinishing.value = true
            revealHoldJob = viewModelScope.launch {
                delay(FINISH_BEAT_MS)
                revealHoldJob = null
                revealTimeoutJob?.cancel()
                revealTimeoutJob = null
                _revealFinishing.value = false
                _isTranslating.value = false
                _webViewReady.value = true
            }
            return
        }
        // Immediate reveal — a failed load, or a resume of a page that is already
        // on screen. Drop any beat still playing so it cannot fire out of order.
        revealHoldJob?.cancel()
        revealHoldJob = null
        _revealFinishing.value = false
        revealTimeoutJob?.cancel()
        revealTimeoutJob = null
        _webViewReady.value = true
        _isTranslating.value = false
    }

    /** True when the ROAM-OS translate-language picker is open over the webview. */
    private val _showTranslatePicker = MutableStateFlow(false)
    val showTranslatePicker: StateFlow<Boolean> = _showTranslatePicker.asStateFlow()

    /** Session rating tally for the nixie tube (0–99, rolls over like a real counter). */
    private val _upvoteCount = MutableStateFlow(0)
    val upvoteCount: StateFlow<Int> = _upvoteCount.asStateFlow()

    /** User's collections (lazy-loaded when config sheet opens) */
    private val _collections = MutableStateFlow<List<Collection>>(emptyList())
    val collections: StateFlow<List<Collection>> = _collections.asStateFlow()

    /** Collection currently open for browsing in SavedScreen (null = list view) */
    private val _selectedCollection = MutableStateFlow<Collection?>(null)
    val selectedCollection: StateFlow<Collection?> = _selectedCollection.asStateFlow()

    private val _collectionItems = MutableStateFlow<List<CollectionItem>>(emptyList())
    val collectionItems: StateFlow<List<CollectionItem>> = _collectionItems.asStateFlow()

    private val _collectionItemsLoading = MutableStateFlow(false)
    val collectionItemsLoading: StateFlow<Boolean> = _collectionItemsLoading.asStateFlow()

    /** Controls whether the "add to collection" dialog is visible */
    private val _showAddToCollection = MutableStateFlow(false)
    val showAddToCollection: StateFlow<Boolean> = _showAddToCollection.asStateFlow()

    /** The URL currently loaded in the WebView (may differ from state while loading next) */
    private val _currentUrl = MutableStateFlow<String?>(null)
    val currentUrl: StateFlow<String?> = _currentUrl.asStateFlow()

    /** The canonical (un-translated) URL from the discovery API — never a Google Translate wrapper */
    private val _rawUrl = MutableStateFlow<String?>(null)
    val rawUrl: StateFlow<String?> = _rawUrl.asStateFlow()
    private val _webNavChannel = Channel<WebNavCommand>(Channel.BUFFERED)
    val webNavFlow = _webNavChannel.receiveAsFlow()

    fun webNavBack()    { _webNavChannel.trySend(WebNavCommand.Back) }
    fun webNavForward() { _webNavChannel.trySend(WebNavCommand.Forward) }
    fun webNavReload()  { _webNavChannel.trySend(WebNavCommand.Reload) }

    /** Active collection filter (null = global discovery) */
    private val _activeCollectionId = MutableStateFlow<String?>(null)
    val activeCollectionId: StateFlow<String?> = _activeCollectionId.asStateFlow()

    /** Controls whether the submit bottom sheet is visible */
    private val _showSubmitSheet = MutableStateFlow(false)
    val showSubmitSheet: StateFlow<Boolean> = _showSubmitSheet.asStateFlow()

    /** True when the submit sheet was opened by upvoting a page the catalog
     *  doesn't know yet — the sheet then congratulates the operator on finding
     *  a new signal. False for the ordinary COMMS → Submit URL path. */
    private val _submitSignalFound = MutableStateFlow(false)
    val submitSignalFound: StateFlow<Boolean> = _submitSignalFound.asStateFlow()

    /** Controls whether the config bottom sheet is visible */
    private val _showConfigSheet = MutableStateFlow(false)
    val showConfigSheet: StateFlow<Boolean> = _showConfigSheet.asStateFlow()

    /** True while the ROAM-OS cartridge shelf (`PROGRAMS // CARTRIDGES`) or one
     *  of its running programs is on screen. Lives here rather than inside
     *  [DiscoverTab] so the control deck sits above it: the deck's MENU key acts
     *  as a home key and can dismiss the overlay. */
    private val _programsOpen = MutableStateFlow(false)
    val programsOpen: StateFlow<Boolean> = _programsOpen.asStateFlow()

    /** Whether admin features are unlocked in the config bottom sheet.
     *  Persists in-memory until the app process is killed or the user signs out.
     *  Not written to SharedPreferences — ephemeral by design. */
    private val _adminModeEnabled = MutableStateFlow(false)
    val adminModeEnabled: StateFlow<Boolean> = _adminModeEnabled.asStateFlow()

    fun setAdminMode(enabled: Boolean) {
        _adminModeEnabled.value = enabled
    }

    /** Whether the moderator bottom-sheet section is unlocked (tap version 5× in Settings).
     *  Only set for users whose role is 'moderator'. Cleared on sign-out. */
    private val _moderatorModeEnabled = MutableStateFlow(false)
    val moderatorModeEnabled: StateFlow<Boolean> = _moderatorModeEnabled.asStateFlow()

    fun setModeratorMode(enabled: Boolean) {
        _moderatorModeEnabled.value = enabled
    }

    /** True when the signed-in user has app_metadata.role = 'moderator'.
     *  Set on session load; cleared on sign-out. Not persisted. */
    private val _isModerator = MutableStateFlow(false)
    val isModerator: StateFlow<Boolean> = _isModerator.asStateFlow()

    /**
     * True while a Supabase session is authenticated. Gates in-OS game XP: a
     * guest plays exactly the same games but earns nothing, matching the web's
     * `GUEST SESSION` behaviour. Not persisted.
     */
    private val _isSignedIn = MutableStateFlow(false)
    val isSignedIn: StateFlow<Boolean> = _isSignedIn.asStateFlow()

    /**
     * Reads app_metadata.role from the current session and unlocks admin/mod panels.
     * Prefer the authenticated session user (always present after sign-in); fall back
     * to currentUserOrNull(). Safe to call repeatedly — e.g. when opening the You tab.
     */
    fun checkUserRole() {
        val role = try {
            val status = supabase.auth.sessionStatus.value
            val user = when (status) {
                is SessionStatus.Authenticated -> status.session.user
                else -> supabase.auth.currentUserOrNull()
            }
            user?.appMetadata?.get("role")?.jsonPrimitive?.contentOrNull
        } catch (e: Exception) {
            android.util.Log.w("MainViewModel", "checkUserRole failed: ${e.message}")
            null
        }
        android.util.Log.d("MainViewModel", "checkUserRole → role=$role")
        _isModerator.value = role == "moderator"
        // Only elevate; never demote admin/mod mid-session unless role is known non-privileged.
        // Clear first so a role change (or sign-out path) cannot leave stale unlocks.
        _adminModeEnabled.value = role == "admin"
        _moderatorModeEnabled.value = role == "moderator" || role == "admin"
    }


    /** User preference: skip paywalled sites */
    private val _skipPaywalled = MutableStateFlow(false)
    val skipPaywalled: StateFlow<Boolean> = _skipPaywalled.asStateFlow()

    /** User preference: render web pages in dark mode */
    private val _webDarkMode = MutableStateFlow(prefs.getBoolean(WEB_DARK_KEY, true))
    val webDarkMode: StateFlow<Boolean> = _webDarkMode.asStateFlow()

    fun setWebDarkMode(enabled: Boolean) {
        _webDarkMode.value = enabled
        prefs.edit().putBoolean(WEB_DARK_KEY, enabled).apply()
    }

    /** User preference: app theme mode ("system", "dark", "light") */
    private val _appTheme = MutableStateFlow(prefs.getString(APP_THEME_KEY, "system") ?: "system")
    val appTheme: StateFlow<String> = _appTheme.asStateFlow()

    fun setAppTheme(theme: String) {
        _appTheme.value = theme
        prefs.edit().putString(APP_THEME_KEY, theme).apply()
    }

    /** User preference: visual theme ("classic" vs "roam_os") */
    private val _themeVariant = MutableStateFlow(
        when (prefs.getString(APP_THEME_VARIANT_KEY, "roam_os")) {
            "roam_os" -> RoamThemeVariant.ROAM_OS
            else -> RoamThemeVariant.CLASSIC
        }
    )
    val themeVariant: StateFlow<RoamThemeVariant> = _themeVariant.asStateFlow()

    fun setThemeVariant(variant: RoamThemeVariant) {
        val previous = _themeVariant.value
        _themeVariant.value = variant
        prefs.edit()
            .putString(APP_THEME_VARIANT_KEY, if (variant == RoamThemeVariant.ROAM_OS) "roam_os" else "classic")
            .apply()
        if (previous != variant) syncScreenEffectsToShell(variant)
        AppIconManager.apply(getApplication(), variant == RoamThemeVariant.ROAM_OS)
    }

    /**
     * Screen effects only exist on the ROAM-OS shell. Leaving for Roam Classic
     * switches them off and remembers what the user had; coming back to ROAM-OS
     * restores that setting.
     */
    private fun syncScreenEffectsToShell(variant: RoamThemeVariant) {
        when (variant) {
            RoamThemeVariant.CLASSIC -> {
                prefs.edit().putBoolean(CRT_EFFECTS_RESTORE_KEY, _crtEffectsEnabled.value).apply()
                setCrtEffectsEnabled(false)
            }
            RoamThemeVariant.ROAM_OS ->
                setCrtEffectsEnabled(prefs.getBoolean(CRT_EFFECTS_RESTORE_KEY, true))
        }
    }

    /** User preference: deck key layout ("trapezoid", "trapezoid_inverted", "line", "grid"). */
    private val _deckLayout = MutableStateFlow(prefs.getString(DECK_LAYOUT_KEY, "line") ?: "line")
    val deckLayout: StateFlow<String> = _deckLayout.asStateFlow()

    fun setDeckLayout(layout: String) {
        _deckLayout.value = layout
        prefs.edit().putString(DECK_LAYOUT_KEY, layout).apply()
    }

    /** User preference: deck key size ("small", "medium", "large"). */
    private val _deckSize = MutableStateFlow(prefs.getString(DECK_SIZE_KEY, "medium") ?: "medium")
    val deckSize: StateFlow<String> = _deckSize.asStateFlow()

    fun setDeckSize(size: String) {
        _deckSize.value = size
        prefs.edit().putString(DECK_SIZE_KEY, size).apply()
    }

    /** User preference: deck key shape ("round", "square"). */
    private val _deckShape = MutableStateFlow(prefs.getString(DECK_SHAPE_KEY, "round") ?: "round")
    val deckShape: StateFlow<String> = _deckShape.asStateFlow()

    fun setDeckShape(shape: String) {
        _deckShape.value = shape
        prefs.edit().putString(DECK_SHAPE_KEY, shape).apply()
    }

    /** User preference: show text labels under the control deck keys. */
    private val _deckLabelsEnabled = MutableStateFlow(prefs.getBoolean(DECK_LABELS_KEY, false))
    val deckLabelsEnabled: StateFlow<Boolean> = _deckLabelsEnabled.asStateFlow()

    fun setDeckLabelsEnabled(enabled: Boolean) {
        _deckLabelsEnabled.value = enabled
        prefs.edit().putBoolean(DECK_LABELS_KEY, enabled).apply()
    }

    /** User preference: show cosmetic wear & tear on the ROAM-OS chassis. */
    private val _wearEnabled = MutableStateFlow(prefs.getBoolean(WEAR_KEY, false))
    val wearEnabled: StateFlow<Boolean> = _wearEnabled.asStateFlow()

    fun setWearEnabled(enabled: Boolean) {
        _wearEnabled.value = enabled
        prefs.edit().putBoolean(WEAR_KEY, enabled).apply()
    }

    /** User preference: warp the chassis bezel with the screen's fisheye curve. */
    private val _bezelFisheyeEnabled = MutableStateFlow(prefs.getBoolean(BEZEL_FISHEYE_KEY, true))
    val bezelFisheyeEnabled: StateFlow<Boolean> = _bezelFisheyeEnabled.asStateFlow()

    fun setBezelFisheyeEnabled(enabled: Boolean) {
        _bezelFisheyeEnabled.value = enabled
        prefs.edit().putBoolean(BEZEL_FISHEYE_KEY, enabled).apply()
    }

    /** Cosmetic hardware embellishments shown on the chassis bezel. */
    private val _hardwareFx = MutableStateFlow(
        HardwareFx(
            antenna = prefs.getBoolean(HARDWARE_ANTENNA_KEY, true),
            nixie = prefs.getBoolean(HARDWARE_NIXIE_KEY, false),
            activityLed = prefs.getBoolean(HARDWARE_ACTIVITY_LED_KEY, false),
            vacuumTube = prefs.getBoolean(HARDWARE_VACUUM_TUBE_KEY, false),
        )
    )
    val hardwareFx: StateFlow<HardwareFx> = _hardwareFx.asStateFlow()

    fun setHardwareAntenna(enabled: Boolean) {
        _hardwareFx.value = _hardwareFx.value.copy(antenna = enabled)
        prefs.edit().putBoolean(HARDWARE_ANTENNA_KEY, enabled).apply()
    }

    fun setHardwareNixie(enabled: Boolean) {
        _hardwareFx.value = _hardwareFx.value.copy(nixie = enabled)
        prefs.edit().putBoolean(HARDWARE_NIXIE_KEY, enabled).apply()
    }

    fun setHardwareActivityLed(enabled: Boolean) {
        _hardwareFx.value = _hardwareFx.value.copy(activityLed = enabled)
        prefs.edit().putBoolean(HARDWARE_ACTIVITY_LED_KEY, enabled).apply()
    }

    fun setHardwareVacuumTube(enabled: Boolean) {
        _hardwareFx.value = _hardwareFx.value.copy(vacuumTube = enabled)
        prefs.edit().putBoolean(HARDWARE_VACUUM_TUBE_KEY, enabled).apply()
    }

    /** Master switch: show/hide all chassis embellishments at once (off by default). */
    private val _hardwareFxMaster = MutableStateFlow(prefs.getBoolean(HARDWARE_FX_MASTER_KEY, false))
    val hardwareFxMaster: StateFlow<Boolean> = _hardwareFxMaster.asStateFlow()

    fun setHardwareFxMaster(enabled: Boolean) {
        _hardwareFxMaster.value = enabled
        prefs.edit().putBoolean(HARDWARE_FX_MASTER_KEY, enabled).apply()
    }

    /** User preference: CRT effects (scanlines/grain/vignette/flicker) */
    private val _crtEffectsEnabled = MutableStateFlow(prefs.getBoolean(CRT_EFFECTS_KEY, true))
    val crtEffectsEnabled: StateFlow<Boolean> = _crtEffectsEnabled.asStateFlow()

    fun setCrtEffectsEnabled(enabled: Boolean) {
        _crtEffectsEnabled.value = enabled
        prefs.edit().putBoolean(CRT_EFFECTS_KEY, enabled).apply()
    }

    /** Per-effect CRT strength (1 = subtle, 10 = very pronounced). */
    private val _crtFx = MutableStateFlow(
        CrtFx(
            scanlines = prefs.getInt(CRT_SCANLINES_KEY, 5),
            grain = prefs.getInt(CRT_GRAIN_KEY, 5),
            vignette = prefs.getInt(CRT_VIGNETTE_KEY, 5),
            flicker = prefs.getInt(CRT_FLICKER_KEY, 5),
            fisheye = prefs.getInt(CRT_FISHEYE_KEY, 5),
        )
    )
    val crtFx: StateFlow<CrtFx> = _crtFx.asStateFlow()

    fun setCrtScanlines(value: Int) {
        _crtFx.value = _crtFx.value.copy(scanlines = value)
        prefs.edit().putInt(CRT_SCANLINES_KEY, value).apply()
    }

    fun setCrtGrain(value: Int) {
        _crtFx.value = _crtFx.value.copy(grain = value)
        prefs.edit().putInt(CRT_GRAIN_KEY, value).apply()
    }

    fun setCrtVignette(value: Int) {
        _crtFx.value = _crtFx.value.copy(vignette = value)
        prefs.edit().putInt(CRT_VIGNETTE_KEY, value).apply()
    }

    fun setCrtFlicker(value: Int) {
        _crtFx.value = _crtFx.value.copy(flicker = value)
        prefs.edit().putInt(CRT_FLICKER_KEY, value).apply()
    }

    fun setCrtFisheye(value: Int) {
        _crtFx.value = _crtFx.value.copy(fisheye = value)
        prefs.edit().putInt(CRT_FISHEYE_KEY, value).apply()
    }

    /** User preference: device frame (chassis/bezel) vs frameless */
    private val _deviceFrameEnabled = MutableStateFlow(prefs.getBoolean(DEVICE_FRAME_KEY, true))
    val deviceFrameEnabled: StateFlow<Boolean> = _deviceFrameEnabled.asStateFlow()

    fun setDeviceFrameEnabled(enabled: Boolean) {
        _deviceFrameEnabled.value = enabled
        prefs.edit().putBoolean(DEVICE_FRAME_KEY, enabled).apply()
    }

    /** Tint the black surround outside the bezel to match the deck's hardware colour. */
    private val _surroundMatchDeck = MutableStateFlow(prefs.getBoolean(SURROUND_MATCH_DECK_KEY, false))
    val surroundMatchDeck: StateFlow<Boolean> = _surroundMatchDeck.asStateFlow()

    fun setSurroundMatchDeck(enabled: Boolean) {
        _surroundMatchDeck.value = enabled
        prefs.edit().putBoolean(SURROUND_MATCH_DECK_KEY, enabled).apply()
    }

    /** User preference: auto-translate pages */
    private val _autoTranslate = MutableStateFlow(prefs.getBoolean(AUTO_TRANSLATE_KEY, false))
    val autoTranslate: StateFlow<Boolean> = _autoTranslate.asStateFlow()

    fun setAutoTranslate(enabled: Boolean) {
        _autoTranslate.value = enabled
        prefs.edit().putBoolean(AUTO_TRANSLATE_KEY, enabled).apply()
        // If enabling, immediately translate the current page
        if (enabled) {
            val raw = _rawUrl.value ?: return
            _currentUrl.value = translateUrl(raw)
            _isTranslating.value = true
            beginPageLoad()
        } else {
            // If disabling, revert to the raw URL
            _currentUrl.value = _rawUrl.value
        }
    }

    /** Marks the scripted onboarding walkthrough complete (server-side). */
    fun completeWalkthrough() {
        viewModelScope.launch { runCatching { repo.completeWalkthrough() } }
    }

    /** True while the current URL is wrapped through Google Translate. */
    val isTranslated: Boolean
        get() = _currentUrl.value?.startsWith("https://translate.google.com/translate?") == true

    /** Toggles between the raw (discovery) URL and the Google Translate wrapper. */
    fun toggleTranslation() {
        val raw = _rawUrl.value ?: return
        val toTranslated = !isTranslated
        _currentUrl.value = if (toTranslated) translateUrl(raw) else raw
        if (toTranslated) {
            _isTranslating.value = true
            beginPageLoad()
        } else {
            pushSystemMessage("SOURCE RESTORED // RAW SIGNAL")
        }
    }

    /** Translates the current page to [targetLang]. Uses the persisted preference. */
    fun translateTo(targetLang: String = _translateLanguage.value) {
        val raw = _rawUrl.value ?: return
        // Persist the language choice so future toggles use the same language
        _translateLanguage.value = targetLang
        prefs.edit().putString(TRANSLATE_LANG_KEY, targetLang).apply()
        _currentUrl.value = translateUrl(raw)
        _isTranslating.value = true
        beginPageLoad()
        pushSystemMessage("TRANSLATOR ENGAGED // ${DeckReadout.truncateName(targetLang.uppercase(), 8)}")
    }

    /** User preference: enable JavaScript in the WebView (default on) */
    private val _jsEnabled = MutableStateFlow(prefs.getBoolean(JS_ENABLED_KEY, true))
    val jsEnabled: StateFlow<Boolean> = _jsEnabled.asStateFlow()

    fun setJsEnabled(enabled: Boolean) {
        _jsEnabled.value = enabled
        prefs.edit().putBoolean(JS_ENABLED_KEY, enabled).apply()
    }

    /** User preference: load the next queued URL in a background WebView to warm the cache */
    private val _prefetchWebView = MutableStateFlow(prefs.getBoolean(PREFETCH_WEBVIEW_KEY, true))
    val prefetchWebView: StateFlow<Boolean> = _prefetchWebView.asStateFlow()

    fun setPrefetchWebView(enabled: Boolean) {
        _prefetchWebView.value = enabled
        prefs.edit().putBoolean(PREFETCH_WEBVIEW_KEY, enabled).apply()
        if (!enabled) _nextPrefetchUrl.value = null
    }

    /** The next URL in the hot queue, exposed so the UI can warm-load it in a background WebView */
    private val _nextPrefetchUrl = MutableStateFlow<String?>(null)
    val nextPrefetchUrl: StateFlow<String?> = _nextPrefetchUrl.asStateFlow()

    private val _clearCookiesChannel = Channel<Unit>(Channel.CONFLATED)
    val clearCookiesFlow = _clearCookiesChannel.receiveAsFlow()

    fun clearCookies() {
        _clearCookiesChannel.trySend(Unit)
        pushSystemMessage("COOKIE JAR WIPED // COLD HANDSHAKE")
    }

    /** User preference: target language for Google Translate (default: English) */
    private val _translateLanguage = MutableStateFlow(prefs.getString(TRANSLATE_LANG_KEY, "en") ?: "en")
    val translateLanguage: StateFlow<String> = _translateLanguage.asStateFlow()

    fun setTranslateLanguage(lang: String) {
        _translateLanguage.value = lang
        prefs.edit().putString(TRANSLATE_LANG_KEY, lang).apply()
        // If the current page is already translated, re-translate with the new language
        if (isTranslated) {
            val raw = _rawUrl.value ?: return
            _currentUrl.value = translateUrl(raw)
            _isTranslating.value = true
            beginPageLoad()
        }
    }

    /** User preference: sheet gesture mode ("slide" = drag to open, "tap" = tap handle to toggle) */
    private val _sheetGestureMode = MutableStateFlow(prefs.getString(SHEET_GESTURE_MODE_KEY, "slide") ?: "slide")
    val sheetGestureMode: StateFlow<String> = _sheetGestureMode.asStateFlow()

    fun setSheetGestureMode(mode: String) {
        _sheetGestureMode.value = mode
        prefs.edit().putString(SHEET_GESTURE_MODE_KEY, mode).apply()
    }

    /** Wraps [url] through Google Translate. */
    fun translateUrl(url: String): String =
        "https://translate.google.com/translate?sl=auto&tl=${_translateLanguage.value}&u=${Uri.encode(url)}"

    /** True while a Google Translate page is loading (drives the translating animation). */
    private val _isTranslating = MutableStateFlow(false)
    val isTranslating: StateFlow<Boolean> = _isTranslating.asStateFlow()

    fun clearTranslating() { _isTranslating.value = false }

    /** User preference: list of language codes to include (e.g. ["en", "fr"]) */
    private val _preferredLanguages = MutableStateFlow(listOf("en"))
    val preferredLanguages: StateFlow<List<String>> = _preferredLanguages.asStateFlow()

    /** Available categories (starts as hardcoded fallback, replaced by DB data on init) */
    private val _categories = MutableStateFlow(CategoryItem.FALLBACK)
    val categories: StateFlow<List<CategoryItem>> = _categories.asStateFlow()

    /** All subcategories (loaded on init, filtered in UI by categoryId) */
    private val _subcategories = MutableStateFlow<List<SubcategoryItem>>(emptyList())
    val subcategories: StateFlow<List<SubcategoryItem>> = _subcategories.asStateFlow()

    // ── Focus Mode ────────────────────────────────────────────────────────────
    // Ephemeral — resets to off on every app launch. No SharedPreferences.

    private val _focusModeEnabled = MutableStateFlow(false)
    val focusModeEnabled: StateFlow<Boolean> = _focusModeEnabled.asStateFlow()

    private val _focusCategoryId = MutableStateFlow<String?>(null)
    val focusCategoryId: StateFlow<String?> = _focusCategoryId.asStateFlow()

    private val _focusSubcategoryId = MutableStateFlow<String?>(null)
    val focusSubcategoryId: StateFlow<String?> = _focusSubcategoryId.asStateFlow()

    fun setFocusMode(enabled: Boolean) {
        _focusModeEnabled.value = enabled
        if (!enabled) {
            _focusCategoryId.value = null
            _focusSubcategoryId.value = null
            // Cancel existing prefill and clear the filtered queues. The unfiltered
            // refill only restarts when prefetch is switched on: the workers are
            // user-controlled and must never respawn behind a disabled prefetch.
            prefetchJob?.cancel()
            viewModelScope.launch {
                prefetchMutex.withLock { clearQueuesLocked() }
                if (_prefetchWebView.value) startPrefillQueue()
            }
            pushSystemMessage("FOCUS RELEASED // FULL SWEEP")
        }
        // When enabling: don't touch queues yet — they stay with the current
        // (possibly unfiltered) contents. setFocusCategory() will clear + refill
        // with filtered URLs once the user actually picks a category.
    }

    /** Sets the active focus category and clears/refills the prefetch queue.
     *  When focus mode is enabled, also activates it if not already active. */
    fun setFocusCategory(categoryId: String?) {
        _focusCategoryId.value = categoryId
        _focusSubcategoryId.value = null  // reset subcategory when category changes
        if (categoryId != null) {
            // Activate focus mode if picking a category while mode was toggled on
            if (!_focusModeEnabled.value) _focusModeEnabled.value = true
            pushSystemMessage("FOCUS LOCK // SIGNAL NARROWED")
            // Sequentially cancel → clear → restart to avoid the race between
            // the clear coroutine (Main) and startPrefillQueue (IO dispatcher).
            // The restart stays behind the prefetch toggle, like roam() does.
            prefetchJob?.cancel()
            viewModelScope.launch {
                prefetchMutex.withLock { clearQueuesLocked() }
                if (_prefetchWebView.value) startPrefillQueue()
            }
        }
    }

    fun setFocusSubcategory(subcategoryId: String?) {
        _focusSubcategoryId.value = subcategoryId
        if (_focusModeEnabled.value && _focusCategoryId.value != null) {
            // Same sequential pattern as setFocusCategory — cancel, clear, restart
            // in a single coroutine to avoid the Main/IO dispatcher race. The restart
            // stays behind the prefetch toggle, like roam() does.
            prefetchJob?.cancel()
            viewModelScope.launch {
                prefetchMutex.withLock { clearQueuesLocked() }
                if (_prefetchWebView.value) startPrefillQueue()
            }
        }
    }

    // ── Prefetch queues ───────────────────────────────────────────────────────
    // Hot queue  (HOT_TARGET = 12): HEAD-validated URLs served instantly on tap.
    // Warm queue (WARM_TARGET = 15): fetched from the API but not yet validated.
    // Phase 2 validates URLs concurrently to maximize throughput.

    private val HOT_TARGET  = 12
    private val WARM_TARGET = 15

    // `internal` (not private) so MainViewModelTest can seed the queues without
    // standing up the IO prefill workers; production code mutates them only inside
    // prefetchMutex.
    internal val hotQueue    = ArrayDeque<RoamUrl>()
    internal val warmQueue   = ArrayDeque<RoamUrl>()
    private val prefetchMutex = Mutex()

    /** Hot queue size (URLs validated and instantly servable) — exposed for the diegetic deck. */
    private val _hotQueueSize = MutableStateFlow(0)
    val hotQueueSize: StateFlow<Int> = _hotQueueSize.asStateFlow()

    /** Warm queue size (URLs fetched but not yet validated). */
    private val _warmQueueSize = MutableStateFlow(0)
    val warmQueueSize: StateFlow<Int> = _warmQueueSize.asStateFlow()
    private var prefetchJob: Job? = null
    private var sessionStatusJob: Job? = null
    private var connectivityJob: Job? = null

    /** Publishes the queue sizes for the deck. Must be called with [prefetchMutex] held. */
    private fun updateQueueSizesLocked() {
        _hotQueueSize.value = hotQueue.size
        _warmQueueSize.value = warmQueue.size
    }

    /** Empties both queues and republishes the deck readout. Caller must hold [prefetchMutex]. */
    private fun clearQueuesLocked() {
        hotQueue.clear()
        warmQueue.clear()
        updateQueueSizesLocked()
    }

    /**
     * Domains currently held in either queue, in the form the server stores them,
     * for the batch call's `exclude_domains` (issue #125).
     *
     * Prefetch records nothing server-side since #122, so a second batch has no
     * memory of the first and can return domains we are already holding. Those
     * candidates are then all rejected by the domain guard in the warm-fill loop,
     * which leaves the queue short and re-requests every 500 ms for nothing.
     *
     * Caller must hold [prefetchMutex].
     */
    internal fun bufferedDomainsLocked(): List<String> {
        val out = LinkedHashSet<String>()
        for (entry in hotQueue) hostDomain(entry.url)?.let { out.add(it) }
        for (entry in warmQueue) hostDomain(entry.url)?.let { out.add(it) }
        return out.toList()
    }

    /**
     * The host form of [url] — lowercased, `www.` stripped — which is exactly what
     * the `set_url_domain` trigger writes to `urls.domain`, and what `roam()`'s
     * `u.domain != ALL(v_excluded)` compares against.
     *
     * Deliberately NOT [extractDomain]: that one collapses to the registrable
     * domain (`someone.itch.io` → `itch.io`), so an exclusion built from it matches
     * no row at all for a subdomain host. It stays the right helper for the
     * client-side guards, which must treat sibling subdomains as one domain.
     */
    private fun hostDomain(url: String?): String? {
        url ?: return null
        return runCatching {
            android.net.Uri.parse(url).host?.lowercase()?.removePrefix("www.")
        }.getOrNull()
    }

    /** Current exclude-domain for the running prefill (updated without restarting). */
    @Volatile private var prefetchExcludeDomain: String? = null

    /** Dead-link failure counts (urlId → consecutive HEAD failures), for later culling. */
    private val deadLinkFailures = java.util.concurrent.ConcurrentHashMap<String, Int>()

    /** URLs culled this session after repeated HEAD failures. */
    private val culledUrlIds = java.util.concurrent.ConcurrentHashMap.newKeySet<String>()

    private val DEAD_LINK_FAILURE_THRESHOLD = 5

    /** Current user's profile */
    private val _profile = MutableStateFlow<UserProfile?>(null)
    val profile: StateFlow<UserProfile?> = _profile.asStateFlow()

    /** True while the profile + social stats are being fetched. */
    private val _profileLoading = MutableStateFlow(false)
    val profileLoading: StateFlow<Boolean> = _profileLoading.asStateFlow()

    /** Whether the user's profile is public */
    private val _profileIsPublic = MutableStateFlow(true)
    val profileIsPublic: StateFlow<Boolean> = _profileIsPublic.asStateFlow()

    /** IDs of categories the user has selected (whole-category, no subcategory filter) */
    private val _userCategoryIds = MutableStateFlow<Set<String>>(emptySet())
    val userCategoryIds: StateFlow<Set<String>> = _userCategoryIds.asStateFlow()

    /** IDs of subcategories the user has selected when in topic mode */
    private val _userTopicIds = MutableStateFlow<Set<String>>(emptySet())
    val userTopicIds: StateFlow<Set<String>> = _userTopicIds.asStateFlow()

    /** Whether the user is in 'pillars' (whole category) or 'topics' (specific subcategory) mode */
    private val _interestMode = MutableStateFlow("pillars")
    val interestMode: StateFlow<String> = _interestMode.asStateFlow()

    /** True when local interest state has unsaved changes */
    private val _interestsDirty = MutableStateFlow(false)
    val interestsDirty: StateFlow<Boolean> = _interestsDirty.asStateFlow()

    /** True while interests are being saved to the server */
    private val _interestsSaving = MutableStateFlow(false)
    val interestsSaving: StateFlow<Boolean> = _interestsSaving.asStateFlow()

    /** Counts of pages roamed and submitted by the current user */
    private val _profileStats = MutableStateFlow(ProfileStats())
    val profileStats: StateFlow<ProfileStats> = _profileStats.asStateFlow()

    /** User's earned and in-progress badges */
    private val _badges = MutableStateFlow<List<Badge>>(emptyList())
    val badges: StateFlow<List<Badge>> = _badges.asStateFlow()

    private val _badgesLoading = MutableStateFlow(false)
    val badgesLoading: StateFlow<Boolean> = _badgesLoading.asStateFlow()

    private val _badgesError = MutableStateFlow<String?>(null)
    val badgesError: StateFlow<String?> = _badgesError.asStateFlow()

    /** Active challenges with progress */
    private val _challenges = MutableStateFlow<List<ChallengeData>>(emptyList())
    val challenges: StateFlow<List<ChallengeData>> = _challenges.asStateFlow()

    private val _challengesLoading = MutableStateFlow(false)
    val challengesLoading: StateFlow<Boolean> = _challengesLoading.asStateFlow()

    private val _leaderboard = MutableStateFlow<List<app.roam.android.model.LeaderboardEntry>>(emptyList())
    val leaderboard: StateFlow<List<app.roam.android.model.LeaderboardEntry>> = _leaderboard.asStateFlow()

    private val _leaderboardLoading = MutableStateFlow(false)
    val leaderboardLoading: StateFlow<Boolean> = _leaderboardLoading.asStateFlow()

    private val _leaderboardError = MutableStateFlow<String?>(null)
    val leaderboardError: StateFlow<String?> = _leaderboardError.asStateFlow()

    // ── Social: follow system ──────────────────────────────────────────────

    private val _followerCount = MutableStateFlow(0)
    val followerCount: StateFlow<Int> = _followerCount.asStateFlow()

    private val _followingCount = MutableStateFlow(0)
    val followingCount: StateFlow<Int> = _followingCount.asStateFlow()

    private val _followers = MutableStateFlow<List<app.roam.android.model.FollowUser>>(emptyList())
    val followers: StateFlow<List<app.roam.android.model.FollowUser>> = _followers.asStateFlow()

    private val _following = MutableStateFlow<List<app.roam.android.model.FollowUser>>(emptyList())
    val following: StateFlow<List<app.roam.android.model.FollowUser>> = _following.asStateFlow()

    private val _followListsLoading = MutableStateFlow(false)
    val followListsLoading: StateFlow<Boolean> = _followListsLoading.asStateFlow()

    private val _publicProfile = MutableStateFlow<app.roam.android.model.PublicProfile?>(null)
    val publicProfile: StateFlow<app.roam.android.model.PublicProfile?> = _publicProfile.asStateFlow()

    private val _publicProfileLoading = MutableStateFlow(false)
    val publicProfileLoading: StateFlow<Boolean> = _publicProfileLoading.asStateFlow()

    private val _publicProfileError = MutableStateFlow<String?>(null)
    val publicProfileError: StateFlow<String?> = _publicProfileError.asStateFlow()

    private val _followStatus = MutableStateFlow("none")
    val followStatus: StateFlow<String> = _followStatus.asStateFlow()

    private val _followLoading = MutableStateFlow(false)
    val followLoading: StateFlow<Boolean> = _followLoading.asStateFlow()

    // ── Social: share URL ──────────────────────────────────────────────────

    private val _showShareUrlSheet = MutableStateFlow(false)
    val showShareUrlSheet: StateFlow<Boolean> = _showShareUrlSheet.asStateFlow()

    private val _showCommsMenu = MutableStateFlow(false)
    val showCommsMenu: StateFlow<Boolean> = _showCommsMenu.asStateFlow()

    private val _shareRecipients = MutableStateFlow<List<app.roam.android.model.FollowUser>>(emptyList())
    val shareRecipients: StateFlow<List<app.roam.android.model.FollowUser>> = _shareRecipients.asStateFlow()

    private val _shareRecipientsLoading = MutableStateFlow(false)
    val shareRecipientsLoading: StateFlow<Boolean> = _shareRecipientsLoading.asStateFlow()

    // ── Social: user search ────────────────────────────────────────────────

    private val _userSearchResults = MutableStateFlow<List<app.roam.android.model.FollowUser>>(emptyList())
    val userSearchResults: StateFlow<List<app.roam.android.model.FollowUser>> = _userSearchResults.asStateFlow()

    private val _userSearchLoading = MutableStateFlow(false)
    val userSearchLoading: StateFlow<Boolean> = _userSearchLoading.asStateFlow()

    // ── Activity feed ──────────────────────────────────────────────────────

    private val _activityFeed = MutableStateFlow<List<app.roam.android.model.ActivityFeedItem>>(emptyList())
    val activityFeed: StateFlow<List<app.roam.android.model.ActivityFeedItem>> = _activityFeed.asStateFlow()

    private val _activityFeedLoading = MutableStateFlow(false)
    val activityFeedLoading: StateFlow<Boolean> = _activityFeedLoading.asStateFlow()

    private val _activityFeedError = MutableStateFlow<String?>(null)
    val activityFeedError: StateFlow<String?> = _activityFeedError.asStateFlow()

    fun loadLeaderboard(period: String) {
        viewModelScope.launch {
            _leaderboardLoading.value = true
            _leaderboardError.value = null
            runCatching { repo.getLeaderboard(period) }
                .onSuccess { _leaderboard.value = it }
                .onFailure { _leaderboardError.value = it.message ?: "Failed to load leaderboard" }
            _leaderboardLoading.value = false
        }
    }

    /** Whether push notifications are enabled */
    private val _notificationsEnabled = MutableStateFlow(prefs.getBoolean(NOTIFICATIONS_ENABLED_KEY, true))
    val notificationsEnabled: StateFlow<Boolean> = _notificationsEnabled.asStateFlow()

    fun setNotificationsEnabled(enabled: Boolean) {
        _notificationsEnabled.value = enabled
        prefs.edit().putBoolean(NOTIFICATIONS_ENABLED_KEY, enabled).apply()
        // Sync push token state with the server so the push-notify edge
        // function knows whether to deliver push messages for this user.
        viewModelScope.launch {
            if (enabled) {
                // Re-register the current FCM token (if we have one stored).
                // FCMService stores the pending token in "roam_fcm" prefs.
                val fcmPrefs = getApplication<android.app.Application>()
                    .getSharedPreferences("roam_fcm", android.content.Context.MODE_PRIVATE)
                val token = fcmPrefs.getString("pending_fcm_token", null)
                if (token != null) {
                    runCatching { repo.registerPushToken(token) }
                }
            } else {
                // Delete all Android push tokens so the edge function stops
                // sending push messages to this user.
                runCatching { repo.unregisterPushTokens() }
            }
        }
    }

    /** Whether celebratory sound effects are enabled. */
    private val _soundEffectsEnabled = MutableStateFlow(prefs.getBoolean(SOUND_EFFECTS_KEY, true))
    val soundEffectsEnabled: StateFlow<Boolean> = _soundEffectsEnabled.asStateFlow()

    fun setSoundEffectsEnabled(enabled: Boolean) {
        _soundEffectsEnabled.value = enabled
        prefs.edit().putBoolean(SOUND_EFFECTS_KEY, enabled).apply()
    }

    /** Master sound volume (0–100). */
    private val _soundVolume = MutableStateFlow(prefs.getInt(SOUND_VOLUME_KEY, 100))
    val soundVolume: StateFlow<Int> = _soundVolume.asStateFlow()

    fun setSoundVolume(vol: Int) {
        _soundVolume.value = vol.coerceIn(0, 100)
        prefs.edit().putInt(SOUND_VOLUME_KEY, _soundVolume.value).apply()
        SoundManager.setVolume(_soundVolume.value / 100f)
    }

    /** Per-category sound switches. */
    private val _soundDeckEnabled = MutableStateFlow(prefs.getBoolean(SOUND_DECK_KEY, true))
    val soundDeckEnabled: StateFlow<Boolean> = _soundDeckEnabled.asStateFlow()
    private val _soundRatingEnabled = MutableStateFlow(prefs.getBoolean(SOUND_RATING_KEY, true))
    val soundRatingEnabled: StateFlow<Boolean> = _soundRatingEnabled.asStateFlow()
    private val _soundLoadingEnabled = MutableStateFlow(prefs.getBoolean(SOUND_LOADING_KEY, true))
    val soundLoadingEnabled: StateFlow<Boolean> = _soundLoadingEnabled.asStateFlow()
    private val _soundCelebrationEnabled = MutableStateFlow(prefs.getBoolean(SOUND_CELEBRATION_KEY, true))
    val soundCelebrationEnabled: StateFlow<Boolean> = _soundCelebrationEnabled.asStateFlow()
    private val _soundActionEnabled = MutableStateFlow(prefs.getBoolean(SOUND_ACTION_KEY, true))
    val soundActionEnabled: StateFlow<Boolean> = _soundActionEnabled.asStateFlow()

    fun setSoundDeckEnabled(enabled: Boolean) {
        _soundDeckEnabled.value = enabled
        prefs.edit().putBoolean(SOUND_DECK_KEY, enabled).apply()
        SoundManager.setCategoryEnabled(SoundManager.Category.DECK, enabled)
    }
    fun setSoundRatingEnabled(enabled: Boolean) {
        _soundRatingEnabled.value = enabled
        prefs.edit().putBoolean(SOUND_RATING_KEY, enabled).apply()
        SoundManager.setCategoryEnabled(SoundManager.Category.RATING, enabled)
    }
    fun setSoundLoadingEnabled(enabled: Boolean) {
        _soundLoadingEnabled.value = enabled
        prefs.edit().putBoolean(SOUND_LOADING_KEY, enabled).apply()
        SoundManager.setCategoryEnabled(SoundManager.Category.LOADING, enabled)
    }
    fun setSoundCelebrationEnabled(enabled: Boolean) {
        _soundCelebrationEnabled.value = enabled
        prefs.edit().putBoolean(SOUND_CELEBRATION_KEY, enabled).apply()
        SoundManager.setCategoryEnabled(SoundManager.Category.CELEBRATION, enabled)
    }
    fun setSoundActionEnabled(enabled: Boolean) {
        _soundActionEnabled.value = enabled
        prefs.edit().putBoolean(SOUND_ACTION_KEY, enabled).apply()
        SoundManager.setCategoryEnabled(SoundManager.Category.ACTION, enabled)
    }

    /** Pushes persisted sound settings into SoundManager once at startup. */
    private fun syncSoundManager() {
        SoundManager.setVolume(_soundVolume.value / 100f)
        SoundManager.setCategoryEnabled(SoundManager.Category.DECK, _soundDeckEnabled.value)
        SoundManager.setCategoryEnabled(SoundManager.Category.RATING, _soundRatingEnabled.value)
        SoundManager.setCategoryEnabled(SoundManager.Category.LOADING, _soundLoadingEnabled.value)
        SoundManager.setCategoryEnabled(SoundManager.Category.CELEBRATION, _soundCelebrationEnabled.value)
        SoundManager.setCategoryEnabled(SoundManager.Category.ACTION, _soundActionEnabled.value)
    }

    init { syncSoundManager() }

    /** Whether haptic (vibration) feedback is enabled. */
    private val _hapticFeedbackEnabled = MutableStateFlow(prefs.getBoolean(HAPTIC_FEEDBACK_KEY, true))
    val hapticFeedbackEnabled: StateFlow<Boolean> = _hapticFeedbackEnabled.asStateFlow()

    fun setHapticFeedbackEnabled(enabled: Boolean) {
        _hapticFeedbackEnabled.value = enabled
        prefs.edit().putBoolean(HAPTIC_FEEDBACK_KEY, enabled).apply()
    }

    /** Whether full-screen celebration animations play for badges/levels/challenges. */
    private val _celebrationAnimationsEnabled = MutableStateFlow(prefs.getBoolean(CELEBRATION_ANIMATIONS_KEY, true))
    val celebrationAnimationsEnabled: StateFlow<Boolean> = _celebrationAnimationsEnabled.asStateFlow()

    fun setCelebrationAnimationsEnabled(enabled: Boolean) {
        _celebrationAnimationsEnabled.value = enabled
        prefs.edit().putBoolean(CELEBRATION_ANIMATIONS_KEY, enabled).apply()
    }

    /** Unread notification count */
    private val _unreadNotificationCount = MutableStateFlow(0)
    val unreadNotificationCount: StateFlow<Int> = _unreadNotificationCount.asStateFlow()

    /** List of recent notifications */
    private val _notifications = MutableStateFlow<List<AppNotification>>(emptyList())
    val notifications: StateFlow<List<AppNotification>> = _notifications.asStateFlow()

    /** True while notifications are being fetched */
    private val _notificationsLoading = MutableStateFlow(false)
    val notificationsLoading: StateFlow<Boolean> = _notificationsLoading.asStateFlow()

    // ── Celebrations ──────────────────────────────────────────────────────────

    /** The celebration currently being shown (null = none). */
    private val _celebration = MutableStateFlow<CelebrationEvent?>(null)
    val celebration: StateFlow<CelebrationEvent?> = _celebration.asStateFlow()

    /** Transient "+N XP" flash for the diegetic deck (null = hidden). */
    private val _xpFlash = MutableStateFlow<Int?>(null)
    val xpFlash: StateFlow<Int?> = _xpFlash.asStateFlow()
    private var xpFlashJob: Job? = null

    /** Shows "+N XP" in the deck for a moment. */
    fun flashXp(amount: Int) {
        if (amount <= 0) return
        pushSystemMessage("+$amount XP GAINED")
        _xpFlash.value = amount
        xpFlashJob?.cancel()
        xpFlashJob = viewModelScope.launch {
            delay(1200)
            _xpFlash.value = null
        }
    }

    // ── System-message readout (deck pager/marquee) ──────────────────────
    // Copy and stream formatting live in DeckReadout so the deck's text can be
    // unit-tested without an emulator; this class only feeds it live state.
    private val _systemMessage = MutableStateFlow(
        DeckReadout.stream(emptyList(), DeckReadout.BASE_FLAVOR.first())
    )
    val systemMessage: StateFlow<String> = _systemMessage.asStateFlow()

    /** Deck readout scroll/advance speed (1 = slow, 10 = fast). */
    private val _systemMessageSpeed = MutableStateFlow(prefs.getInt(SYSTEM_MESSAGE_SPEED_KEY, 5))
    val systemMessageSpeed: StateFlow<Int> = _systemMessageSpeed.asStateFlow()

    private val systemMessageQueue = ArrayDeque<String>()
    private var streamJob: Job? = null

    /** Line currently on the strip, so the next idle pick never repeats it. */
    private var lastFlavor: String? = null

    /** How long one queued message holds the strip before the next scrolls on. */
    private val READOUT_DRAIN_MS = 4_000L

    /** Ambient idle rotation, used only while nothing is queued. */
    private val READOUT_IDLE_MS = 12_000L

    /** Idle rotation stops after this many ticks (~96 s) — see [ensureStreamLoop]. */
    private val READOUT_IDLE_TICKS = 8

    fun setSystemMessageSpeed(value: Int) {
        _systemMessageSpeed.value = value.coerceIn(1, 10)
        prefs.edit().putInt(SYSTEM_MESSAGE_SPEED_KEY, _systemMessageSpeed.value).apply()
    }

    /** System-message readout style ("eink" = paper/ink strip, "led" = 7-segment glow). */
    private val _systemMessageDisplay = MutableStateFlow(prefs.getString(SYSTEM_MESSAGE_DISPLAY_KEY, "eink") ?: "eink")
    val systemMessageDisplay: StateFlow<String> = _systemMessageDisplay.asStateFlow()

    fun setSystemMessageDisplay(value: String) {
        _systemMessageDisplay.value = value
        prefs.edit().putString(SYSTEM_MESSAGE_DISPLAY_KEY, value).apply()
    }

    /** Chassis/deck material texture ("metal", "plastic", "wood", "leather"). */
    private val _deckTexture = MutableStateFlow(prefs.getString(DECK_TEXTURE_KEY, "plastic") ?: "plastic")
    val deckTexture: StateFlow<String> = _deckTexture.asStateFlow()

    fun setDeckTexture(value: String) {
        _deckTexture.value = value
        prefs.edit().putString(DECK_TEXTURE_KEY, value).apply()
    }

    /** OS display + terminal accent palette key (see RoamOsPalette presets). */
    private val _osColorScheme = MutableStateFlow(prefs.getString(OS_COLOR_KEY, "phosphor") ?: "phosphor")
    val osColorScheme: StateFlow<String> = _osColorScheme.asStateFlow()

    fun setOsColorScheme(value: String) {
        _osColorScheme.value = value
        prefs.edit().putString(OS_COLOR_KEY, value).apply()
    }

    /** Hardware (chassis/deck) accent palette key (see RoamOsPalette presets). */
    private val _hardwareColorScheme = MutableStateFlow(prefs.getString(HARDWARE_COLOR_KEY, "phosphor") ?: "phosphor")
    val hardwareColorScheme: StateFlow<String> = _hardwareColorScheme.asStateFlow()

    fun setHardwareColorScheme(value: String) {
        _hardwareColorScheme.value = value
        prefs.edit().putString(HARDWARE_COLOR_KEY, value).apply()
    }

    /** Deck-key backlight toggle. */
    private val _backlightEnabled = MutableStateFlow(prefs.getBoolean(BACKLIGHT_KEY, false))
    val backlightEnabled: StateFlow<Boolean> = _backlightEnabled.asStateFlow()

    fun setBacklightEnabled(enabled: Boolean) {
        _backlightEnabled.value = enabled
        prefs.edit().putBoolean(BACKLIGHT_KEY, enabled).apply()
    }

    /** Deck-key backlight colour key (see BACKLIGHT_COLORS). */
    private val _backlightColor = MutableStateFlow(prefs.getString(BACKLIGHT_COLOR_KEY, "ice_blue") ?: "ice_blue")
    val backlightColor: StateFlow<String> = _backlightColor.asStateFlow()

    fun setBacklightColor(value: String) {
        _backlightColor.value = value
        prefs.edit().putString(BACKLIGHT_COLOR_KEY, value).apply()
    }

    /** Enqueues a message for the deck readout (FIFO, dupes dropped, capped). */
    fun pushSystemMessage(message: String) {
        if (message.isBlank()) return
        if (systemMessageQueue.lastOrNull() == message) return
        systemMessageQueue.addLast(message)
        while (systemMessageQueue.size > 12) systemMessageQueue.removeFirst()
        renderSystemReadout()
        ensureStreamLoop()
    }

    /**
     * Advances the readout: one queued message per [READOUT_DRAIN_MS], then a
     * bounded window of idle telemetry so the flavor pool keeps cycling instead
     * of freezing on the last line. The window is deliberately bounded — an
     * endless `delay` loop here makes Robolectric's `advanceUntilIdle()` spin
     * forever (see `MainViewModelTest`), and it stops the strip churning once
     * the operator has gone quiet.
     */
    private fun ensureStreamLoop() {
        streamJob?.cancel()
        streamJob = viewModelScope.launch {
            while (isActive && systemMessageQueue.isNotEmpty()) {
                delay(READOUT_DRAIN_MS)
                if (systemMessageQueue.isNotEmpty()) {
                    systemMessageQueue.removeFirst()
                }
                renderSystemReadout()
            }
            var ticks = 0
            while (isActive && systemMessageQueue.isEmpty() && ticks < READOUT_IDLE_TICKS) {
                delay(READOUT_IDLE_MS)
                if (systemMessageQueue.isNotEmpty()) return@launch
                renderSystemReadout()
                ticks++
            }
        }
    }

    /** Re-renders the strip: queued messages first, otherwise a fresh idle line. */
    private fun renderSystemReadout() {
        val queued = systemMessageQueue.toList()
        _systemMessage.value = DeckReadout.stream(
            messages = queued,
            flavor = if (queued.isEmpty()) nextIdleFlavor() else (lastFlavor ?: ""),
        )
    }

    /** Next idle line, never repeating the one currently on the strip. */
    private fun nextIdleFlavor(): String {
        val flavor = DeckReadout.nextFlavor(DeckReadout.idleMessages(deckStatus()), lastFlavor)
        lastFlavor = flavor
        return flavor
    }

    /**
     * Snapshot of what the deck is allowed to report. Everything here is real
     * app state, phrased diegetically by [DeckReadout.idleMessages].
     */
    private fun deckStatus(): DeckStatus {
        val profile = _profile.value
        val level = profile?.level ?: 0
        val xpToNext = if (profile != null && level > 0) {
            (LevelSystem.xpForLevel(level + 1) - profile.xpTotal).coerceAtLeast(0L)
        } else {
            null
        }
        return DeckStatus(
            signedIn = _isSignedIn.value,
            online = _isOnline.value,
            savedCount = _savedUrls.value.size,
            unreadCount = _unreadNotificationCount.value,
            hotQueueSize = _hotQueueSize.value,
            warmQueueSize = _warmQueueSize.value,
            level = level,
            streakDays = profile?.streakDays ?: 0,
            xpToNextLevel = xpToNext,
            focusActive = _focusModeEnabled.value,
            collectionActive = _activeCollectionId.value != null,
            translating = _isTranslating.value,
        )
    }

    private val celebrationQueue = ArrayDeque<CelebrationEvent>()

    /** Called by the overlay when the user dismisses it / it auto-dismisses. */
    fun onCelebrationDismissed() {
        if (celebrationQueue.isEmpty()) {
            _celebration.value = null
        } else {
            presentCelebration(celebrationQueue.removeFirst())
        }
    }

    private fun enqueueCelebration(event: CelebrationEvent) {
        celebrationQueue.addLast(event)
        if (_celebration.value == null) {
            presentCelebration(celebrationQueue.removeFirst())
        }
    }

    private fun presentCelebration(event: CelebrationEvent) {
        _celebration.value = event
        playCelebrationFeedback(event)
        val xp = when (event) {
            is CelebrationEvent.BadgeUnlocked -> event.badge.xpReward
            is CelebrationEvent.ChallengeComplete -> event.xpReward
            is CelebrationEvent.LevelUp -> 0
        }
        if (xp > 0) flashXp(xp)
    }

    private fun playCelebrationFeedback(event: CelebrationEvent) {
        val app = getApplication<Application>()
        val resId = when (event) {
            is CelebrationEvent.BadgeUnlocked -> R.raw.badge_earn
            is CelebrationEvent.LevelUp -> R.raw.level_up
            is CelebrationEvent.ChallengeComplete -> R.raw.challenge_complete
        }
        if (_soundEffectsEnabled.value) SoundManager.play(app, resId)
        celebrationHaptic(app, event)
    }

    /**
     * Polls recent notifications for new badge/level/challenge events and enqueues
     * celebrations. Uses a persisted `created_at` watermark so events are never
     * celebrated twice across app restarts.
     */
    fun checkForNewCelebrations() {
        if (!repo.hasSession()) return
        viewModelScope.launch {
            val notifications = runCatching { repo.getNotifications(limit = 20) }
                .getOrDefault(emptyList())
            if (notifications.isEmpty()) return@launch

            val watermark = prefs.getString(CELEBRATION_WATERMARK_KEY, null)
            if (watermark == null) {
                // First run — don't celebrate the user's entire history. Record the
                // newest notification and start watching from here.
                notifications.firstOrNull()?.let {
                    prefs.edit().putString(CELEBRATION_WATERMARK_KEY, it.createdAt).apply()
                }
                return@launch
            }

            val fresh = notifications.filter { it.createdAt > watermark }
            if (fresh.isEmpty()) return@launch

            fresh.maxByOrNull { it.createdAt }?.let {
                prefs.edit().putString(CELEBRATION_WATERMARK_KEY, it.createdAt).apply()
            }

            // Oldest first so a level-up + badge earned together play in order.
            fresh.sortedBy { it.createdAt }.forEach { notification ->
                val event = celebrationFor(notification) ?: return@forEach
                if (_celebrationAnimationsEnabled.value) {
                    enqueueCelebration(event)
                } else {
                    playCelebrationFeedback(event)
                    showTransientToast(celebrationToastText(event))
                }
            }

            refreshGamificationState()
        }
    }

    private fun celebrationFor(notification: AppNotification): CelebrationEvent? = when (notification.type) {
        "badge_unlocked" -> CelebrationEvent.BadgeUnlocked(
            Badge(
                name = notification.data?.badgeName ?: "New Badge",
                icon = notification.data?.badgeIcon ?: "\uD83C\uDFC5",
                xpReward = notification.data?.xpReward ?: 0,
            ),
        )
        "level_up" -> notification.data?.newLevel?.let {
            CelebrationEvent.LevelUp(it, _profile.value?.xpTotal ?: 0L)
        }
        "challenge_complete" -> CelebrationEvent.ChallengeComplete(
            title = notification.title.removePrefix("Challenge Complete: ").removeSuffix("!"),
            xpReward = notification.data?.xp ?: 0,
        )
        else -> null
    }

    private fun celebrationToastText(event: CelebrationEvent): String = when (event) {
        is CelebrationEvent.BadgeUnlocked -> "Badge unlocked: ${event.badge.name}" +
            if (event.badge.xpReward > 0) " (+${event.badge.xpReward} XP)" else ""
        is CelebrationEvent.LevelUp -> "Level up! You're now Level ${event.newLevel}"
        is CelebrationEvent.ChallengeComplete -> "Challenge complete: ${event.title}" +
            if (event.xpReward > 0) " (+${event.xpReward} XP)" else ""
    }

    private fun refreshGamificationState() {
        viewModelScope.launch {
            runCatching { _profile.value = repo.getProfile() }
            runCatching { _badges.value = repo.getBadges() }
            runCatching { _challenges.value = repo.getChallenges() }
        }
    }

    /** Toggles profile public/private. */
    fun toggleProfilePublic() {
        val next = !_profileIsPublic.value
        _profileIsPublic.value = next
        viewModelScope.launch {
            runCatching { repo.updateProfilePublic(next) }
                .onFailure {
                    _profileIsPublic.value = !next // revert on failure
                    _profileSaveError.value = "Failed to update visibility"
                }
        }
    }

    /** Debounce job for profile auto-save */
    private var profileSaveJob: Job? = null

    /** Profile save error message (null = no error), surfaced in ProfileScreen */
    private val _profileSaveError = MutableStateFlow<String?>(null)
    val profileSaveError: StateFlow<String?> = _profileSaveError.asStateFlow()

    /** Non-null when interests failed to load, surfaced in ProfileScreen */
    private val _profileInterestsError = MutableStateFlow<String?>(null)
    val profileInterestsError: StateFlow<String?> = _profileInterestsError.asStateFlow()

    /** Cancels the previous roam() coroutine when a new one starts, preventing
     *  concurrent API calls from racing and overwriting each other's results. */
    private var roamJob: Job? = null

    /** Timestamp of the last user-initiated roam for client-side cooldown. */
    private var lastRoamMillis = 0L

    // ── Connectivity + offline queue (14.9) ───────────────────────────────────

    /** True when the device has an active internet connection */
    private val _isOnline = MutableStateFlow(true)
    val isOnline: StateFlow<Boolean> = _isOnline.asStateFlow()

    /** Ratings that failed while offline, persisted so a killed process keeps them. */
    private val pendingRatingStore = PendingRatingStore(prefs)
    private val pendingRatingsMutex = Mutex()

    init {
        // Seed the SYS strip with a real reading before anything is queued.
        renderSystemReadout()
        ensureStreamLoop()
        viewModelScope.launch {
            runCatching { repo.getCategories() }
                .onSuccess { if (it.isNotEmpty()) _categories.value = it }
        }
        viewModelScope.launch {
            runCatching { repo.getSubcategories() }
                .onSuccess { if (it.isNotEmpty()) _subcategories.value = it }
        }
        viewModelScope.launch {
            runCatching {
                val settings = repo.getUserSettings()
                _skipPaywalled.value = settings.skipPaywalled
                _preferredLanguages.value = settings.preferredLanguages.ifEmpty { listOf("en") }
            }
        }
        // Prime the prefetch queue so first roam() is instant.
        // Only start when the user has enabled prefetching — the parallel API calls
        // in the prefill loop consume OkHttp connection slots and starve the main
        // roam() request if they kick off unconditionally.
        if (_prefetchWebView.value) startPrefillQueue()

        // Continuously observe auth session so admin/mod panels unlock after sign-in
        // (MainViewModel is created before auth finishes) and clear on sign-out.
        sessionStatusJob = viewModelScope.launch {
            supabase.auth.sessionStatus.collect { status ->
                when (status) {
                    is SessionStatus.Authenticated -> {
                        _isSignedIn.value = true
                        checkUserRole()
                        fetchUnreadNotificationCount()
                    }
                    is SessionStatus.NotAuthenticated,
                    is SessionStatus.RefreshFailure -> {
                        _isSignedIn.value = false
                        _adminModeEnabled.value = false
                        _moderatorModeEnabled.value = false
                        _isModerator.value = false
                    }
                    SessionStatus.Initializing -> { /* wait */ }
                }
            }
        }


        // Restore the last-viewed URL from SharedPreferences so the WebView
        // shows the previous page immediately instead of starting from scratch.
        // Only restore when we have a valid session — don't show a stale page
        // from a previous user.
        if (repo.hasSession()) {
            restoreLastUrlIfAvailable()
        }

        // Sync saved-for-later list from the server so saves from the web app
        // and other devices are visible without a reinstall.
        if (repo.hasSession()) {
            viewModelScope.launch {
                runCatching {
                    val serverUrls = repo.getSavedUrls()
                    if (serverUrls.isNotEmpty()) {
                        val local = _savedUrls.value
                        // Server is source of truth; merge so locally-saved items that
                        // haven't been pushed yet (e.g. offline saves) are preserved.
                        val merged = (serverUrls + local).distinctBy { it.url }
                        _savedUrls.value = merged
                        persistSavedUrls(merged)
                    }
                }
            }
        }

        // Observe connectivity; flush queued ratings when back online (14.9)
        connectivityJob = viewModelScope.launch {
            var prevOnline = true
            connectivityFlow(application).collect { online ->
                val changed = online != prevOnline
                prevOnline = online
                _isOnline.value = online
                if (changed) {
                    pushSystemMessage(if (online) "UPLINK RESTORED // ONLINE" else "UPLINK DOWN // OFFLINE")
                }
                if (online) {
                    flushPendingRatings()
                    // If a roam failed while offline, auto-retry now that we're back online
                    // so the status bar clears the error instead of staying stuck.
                    if (_state.value is RoamState.Error) roam()
                }
            }
        }

        // Preload sound effects so the first celebration has its audio ready.
        SoundManager.init(application)

        // Periodically poll for new badge/level/challenge notifications when signed in.
        if (repo.hasSession()) {
            viewModelScope.launch {
                while (isActive) {
                    delay(60_000)
                    checkForNewCelebrations()
                }
            }
        }
    }

    fun roam(excludeDomain: String? = null) {
        haptic(getApplication())
        _userRating.value = 0

        // ── Client-side debounce: ignore rapid-fire taps within 1 second ──────
        // Latch the loading overlay only after the guard: a debounced tap used to
        // arm the overlay and then return without ever starting a load, leaving the
        // boot screen up until the process was killed.
        val now = System.currentTimeMillis()
        if (now - lastRoamMillis < 1000L) return
        lastRoamMillis = now
        beginPageLoad()
        pushSystemMessage("SCANNING…")

        // Default to excluding the current domain so the bottom-bar Roam button
        // behaves the same as Thumbs Down / Report Broken Link — otherwise the
        // API may return another dead URL from the same domain.
        val effectiveExclude = excludeDomain ?: extractDomain(_rawUrl.value)

        roamJob?.cancel()
        roamJob = viewModelScope.launch {
            // Try to pop from the hot queue for an instant transition, skipping any entry from
            // the excluded domain or matching the current URL.
            val prefetched = prefetchMutex.withLock {
                var result: RoamUrl? = null
                while (hotQueue.isNotEmpty()) {
                    val candidate = hotQueue.removeFirst()
                    val candDomain = extractDomain(candidate.url)
                    val sameDomain = effectiveExclude != null && candDomain == effectiveExclude
                    val sameUrl = candidate.url == _rawUrl.value
                    if (!sameDomain && !sameUrl) {
                        result = candidate
                        break
                    }
                }
                updateQueueSizesLocked()
                result
            }

            if (prefetched != null) {
                _rawUrl.value = prefetched.url
                _currentUrl.value = prefetched.url
                _state.value = RoamState.Loaded(prefetched)
                _userRating.value = prefetched.userRating ?: 0
                playSfx(R.raw.load_complete)
                recordUrlVisit(prefetched.url, prefetched.title ?: prefetched.url)
                // Issue #122: a prefetched URL carries no discovery state, so the
                // serve is recorded here — the only place it reaches the screen.
                // Guarded so a bookkeeping failure cannot break the serve.
                viewModelScope.launch { runCatching { repo.markUrlSeen(prefetched.id) } }
                // If background WebView preloading is enabled, expose the next hot-queue entry
                // so the UI can start warming it in an invisible WebView right now.
                if (_prefetchWebView.value) {
                    _nextPrefetchUrl.value = prefetchMutex.withLock { hotQueue.firstOrNull()?.url }
                    startPrefillQueue(excludeDomain = extractDomain(prefetched.url))
                }
                return@launch
            }

            _state.value = RoamState.Loading
            playSfx(R.raw.load_start)
            
            // Wait for the session to be fully ready before making the network call.
            // ensureAuthenticated() inside repo.roam() also handles the Initializing
            // case with its own wait loop — this is just an early exit to avoid
            // churning through retries when the session clearly isn't ready yet.
            var sessionWaitAttempts = 0
            while (!repo.hasSession() && sessionWaitAttempts < 25) {
                delay(200)
                sessionWaitAttempts++
            }
            android.util.Log.d("MainViewModel", "Session wait complete: hasSession=${repo.hasSession()} attempts=$sessionWaitAttempts")

            var lastException: Throwable? = null
            var result: RoamUrl? = null
            var success = false
            // Retry up to 3 times with increasing delays to handle transient auth/network issues.
            // Ktor (SupabaseClient.kt) already enforces a 60s request timeout per attempt.
            for (attempt in 0 until 3) {
                if (attempt > 0) delay(1000L * attempt)
                val outcome = runCatching {
                    repo.roam(
                        collectionId = _activeCollectionId.value,
                        excludeDomain = effectiveExclude,
                        categoryId = if (_focusModeEnabled.value && _focusCategoryId.value != null) _focusCategoryId.value else null,
                        subcategoryId = if (_focusModeEnabled.value && _focusSubcategoryId.value != null) _focusSubcategoryId.value else null,
                    )
                }
                // Re-throw CancellationException so coroutine cancellation (e.g. ViewModel cleared)
                // propagates correctly — runCatching swallows it otherwise.
                outcome.exceptionOrNull()?.let {
                    if (it is kotlinx.coroutines.CancellationException) throw it
                }
                if (outcome.isSuccess) {
                    result = outcome.getOrNull()
                    success = true
                    break
                }
                lastException = outcome.exceptionOrNull()
                // Don't retry offline errors — they won't resolve with retries
                if (lastException != null && isOfflineError(lastException)) break
                // Note: IllegalStateException (token unavailable) is now prevented upstream
                // by the ensureAuthenticated() call inside repo.roam(), so we let all
                // 3 attempts fire rather than bailing early.
                if (lastException != null) {
                    val detail = when (lastException) {
                        is UnauthorizedRestException -> "401 (UnauthorizedRestException)"
                        is IllegalStateException -> "IllegalStateException"
                        else -> lastException.javaClass.simpleName
                    }
                    android.util.Log.w("MainViewModel", "Roam attempt ${attempt + 1} failed [$detail]: ${lastException.message}")
                }
            }

            if (success) {
                val roamUrl = result
                if (roamUrl == null || roamUrl.url.isEmpty()) {
                    android.util.Log.i("MainViewModel", "Roam pool exhausted")
                    _state.value = RoamState.Exhausted(roamUrl?.exhaustion)
                } else {
                    android.util.Log.i("MainViewModel", "Roam success: ${roamUrl.url}")
                    _rawUrl.value = roamUrl.url
                    _currentUrl.value = roamUrl.url
                    _state.value = RoamState.Loaded(roamUrl)
                    _userRating.value = roamUrl.userRating ?: 0
                    playSfx(R.raw.load_complete)
                    persistLastUrl(roamUrl.url, roamUrl.title, roamUrl.id)
                    recordUrlVisit(roamUrl.url, roamUrl.title ?: roamUrl.url)
                    // Prefetch is user-controlled: never restart the prefill workers
                    // when it is switched off.
                    if (_prefetchWebView.value) {
                        startPrefillQueue(excludeDomain = extractDomain(roamUrl.url))
                    }
                    loadChallenges()
                    checkForNewCelebrations()
                }
            } else {
                val e = lastException ?: Exception("Unknown error")

                // RetryableRoamException means the server returned 503 (RPC exception,
                // timeout, or circuit breaker). Show a retryable error — NOT the
                // "exhausted" end-of-content screen. The server now only returns 404
                // with an explicit `exhausted` marker for genuine pool exhaustion.
                if (e is RetryableRoamException) {
                    android.util.Log.w("MainViewModel", "Roam retryable error: ${e.message}")
                    _state.value = RoamState.Error(e.message ?: "Discovery temporarily unavailable. Please try again.")
                    return@launch
                }

                val isOffline = isOfflineError(e)
                val isTimeout = e.javaClass.name.contains("Timeout", ignoreCase = true)
                    || e.message?.contains("timed out", ignoreCase = true) == true
                val isDnsError = e.message?.contains("Unable to resolve host", ignoreCase = true) == true
                    || e.message?.contains("No address associated", ignoreCase = true) == true
                    || e.message?.contains("Unknown host", ignoreCase = true) == true
                
                // The UUID syntax error ("invalid input syntax for type uuid: ''") means
                // Supabase's runtime validated a JWT with an empty sub claim — this is a
                // transient state caused by the refresh-token race fix, not a real sign-out.
                // Show a non-alarmist retry message instead of "Session expired".
                val isUuidSyntaxError = e is UnauthorizedRestException &&
                    e.message?.contains("invalid input syntax for type uuid", ignoreCase = true) == true
                val msg = when {
                    isDnsError -> "Network unreachable. Check WiFi/cellular connection."
                    isTimeout -> "Request timed out. Check your network connection."
                    isUuidSyntaxError -> "Couldn't connect to your account. Please retry."
                    e is UnauthorizedRestException -> "Session expired. Please sign in again."
                    // IllegalStateException means the local token never materialized — not
                    // necessarily an expired session. Retry is more useful than signing out.
                    e is IllegalStateException -> "Couldn't connect to your account. Please retry."
                    isOffline -> "You appear to be offline. Please check your connection."
                    else -> e.message ?: "Something went wrong. Please try again."
                }
                _state.value = RoamState.Error(msg)
                // Don't forward our own server-side error messages to Sentry — they are already
                // logged by the edge function's console.error and captured server-side.
                // IllegalStateException (no refresh token) is also not worth capturing — it just
                // means the user's session has fully expired; sign-in will recover it.
                val isKnownServerMessage = e.message == "Discovery failed. Please try again."
                    || e.message == "Discovery timed out. Please try again."
                // UnauthorizedRestException: repo already attempted a refresh — if it still
                // fails here the session is gone (no refresh token). Not a bug, just sign-in needed.
                // IllegalStateException: no refresh token at all — same outcome.
                val isExpiredSession = e is UnauthorizedRestException || e is IllegalStateException
                if (!isKnownServerMessage && !isExpiredSession && !isOffline) {
                    Sentry.captureException(e)
                }
            }
        }
    }

    /**
     * Cancels any running fill job and starts a fresh one.
     *
     * Runs Phase 1 (warm fill) and Phase 2 (hot promotion) concurrently
     * to maximize throughput and responsiveness.
     */
    private fun startPrefillQueue(excludeDomain: String? = null) {
        prefetchExcludeDomain = excludeDomain
        // Idempotent: if a prefill loop is already running, just update the
        // exclude-domain and let the workers pick it up. Restarting on every
        // roam was resetting the pipeline and stalling the buffer.
        if (prefetchJob?.isActive == true) return
        prefetchJob = viewModelScope.launch(Dispatchers.IO) {
            // Wait for session to be fully authenticated before starting prefetch.
            // checking currentUserOrNull isn't enough; we need an active session token
            // for the edge functions to accept the request.
            while (!repo.hasSession()) {
                delay(500)
            }
            
            // Give Supabase a tiny bit more time to propagate the token to all plugins.
            delay(100)

            // Launch concurrent workers for warm filling and hot promotion
            coroutineScope {
                // Phase 1: Warm Fill (parallel fetching from API)
                launch {
                    var warmFails = 0
                    while (true) {
                        val warmSize = prefetchMutex.withLock { warmQueue.size }
                        if (warmSize >= WARM_TARGET) {
                            delay(1000)
                            continue
                        }
                        if (warmFails >= 5) {
                            delay(5000) // Back off on repeated failures
                            warmFails = 0
                            continue
                        }

                        // Fetch candidates in a single batch API call using the edge
                        // function's `count` parameter. This replaces N individual API
                        // calls with 1 batched call, reducing cold-start pressure.
                        val batchSize = minOf(5, WARM_TARGET - warmSize)
                        // #125: tell the server which domains we already hold. Without it
                        // a redundant batch is non-empty, so `warmFails` never trips and the
                        // loop re-requests every 500 ms while the queue stays starved.
                        // The single `exclude_domain` below rides along separately; the
                        // edge function merges the two.
                        val excludeDomains = prefetchMutex.withLock { bufferedDomainsLocked() }
                        val candidates = runCatching {
                            repo.roamBatch(
                                count = batchSize,
                                collectionId = _activeCollectionId.value,
                                excludeDomain = prefetchExcludeDomain,
                                excludeDomains = excludeDomains,
                                categoryId = if (_focusModeEnabled.value) _focusCategoryId.value else null,
                                subcategoryId = if (_focusModeEnabled.value) _focusSubcategoryId.value else null,
                                prefetch = true,
                            )
                        }.getOrElse { emptyList() }

                        if (candidates.isEmpty()) {
                            warmFails++
                            delay(1000)
                        } else {
                            warmFails = 0
                            prefetchMutex.withLock {
                                candidates.forEach { candidate ->
                                    if (candidate.id in culledUrlIds) return@forEach
                                    val domain = extractDomain(candidate.url)
                                    val domainAlreadyQueued = domain != null && (
                                        warmQueue.any { extractDomain(it.url) == domain } ||
                                        hotQueue.any { extractDomain(it.url) == domain }
                                    )
                                    if (!domainAlreadyQueued && warmQueue.size < WARM_TARGET) {
                                        warmQueue.addLast(candidate)
                                    }
                                }
                                updateQueueSizesLocked()
                            }
                            delay(500) // Pace to avoid hammering
                        }
                    }
                }

                // Phase 2: Hot Promotion (parallel validation)
                launch {
                    var hotFails = 0
                    while (true) {
                        val (hotSize, warmSize) = prefetchMutex.withLock { hotQueue.size to warmQueue.size }
                        if (hotSize >= HOT_TARGET) {
                            delay(1000)
                            continue
                        }
                        if (warmSize == 0) {
                            delay(500)
                            continue
                        }

                        // Pull a batch from warm to validate
                        val batch = prefetchMutex.withLock {
                            val size = minOf(4, warmQueue.size, HOT_TARGET - hotQueue.size)
                            val pulled = (1..size).mapNotNull {
                                if (warmQueue.isNotEmpty()) warmQueue.removeFirst() else null
                            }
                            updateQueueSizesLocked()
                            pulled
                        }

                        if (batch.isNotEmpty()) {
                            val validationResults = batch.map { url ->
                                async { url to checkUrlReachability(url.url) }
                            }.awaitAll()

                            prefetchMutex.withLock {
                                var successCount = 0
                                // Batched: one report_url_failures() call per
                                // validation cycle instead of one per culled URL.
                                val newlyCulled = mutableListOf<String>()
                                validationResults.forEach { (url, reachability) ->
                                    val domain = extractDomain(url.url)
                                    val domainInHot = domain != null && hotQueue.any { extractDomain(it.url) == domain }
                                    // HEAD_BLOCKED (405/403/501) is treated as servable —
                                    // the page is almost certainly alive, just HEAD-averse.
                                    if (reachability != Reachability.UNREACHABLE && !domainInHot && hotQueue.size < HOT_TARGET) {
                                        hotQueue.addLast(url)
                                        successCount++
                                        deadLinkFailures.remove(url.id)
                                    } else if (reachability == Reachability.UNREACHABLE) {
                                        // Track genuine failures so dead pages can be
                                        // culled on the backend once enough distinct
                                        // users have hit them.
                                        val fails = (deadLinkFailures[url.id] ?: 0) + 1
                                        if (fails >= DEAD_LINK_FAILURE_THRESHOLD) {
                                            deadLinkFailures.remove(url.id)
                                            culledUrlIds.add(url.id)
                                            newlyCulled.add(url.id)
                                            android.util.Log.i("MainViewModel", "Culling dead link after $fails HEAD failures: ${url.url}")
                                        } else {
                                            deadLinkFailures[url.id] = fails
                                        }
                                    }
                                }
                                hotFails = if (successCount > 0) 0 else hotFails + 1
                                updateQueueSizesLocked()

                                if (newlyCulled.isNotEmpty()) {
                                    viewModelScope.launch { runCatching { repo.reportUrlFailures(newlyCulled) } }
                                }
                            }
                        }
                        
                        if (hotFails >= 5) {
                            delay(2000)
                            hotFails = 0
                        }
                    }
                }
            }
        }
    }

    /** Tri-state result of a HEAD probe. */
    private enum class Reachability { REACHABLE, HEAD_BLOCKED, UNREACHABLE }

    /**
     * HEAD-checks [url] with a short timeout.
     * - REACHABLE:    < 400
     * - HEAD_BLOCKED: 405/403/501 — HEAD unsupported; assume the page is alive
     *                 (avoids false negatives — the client will just serve it).
     * - UNREACHABLE:  anything else (timeout, DNS, 404, other 5xx)
     */
    private suspend fun checkUrlReachability(url: String): Reachability = withContext(Dispatchers.IO) {
        runCatching {
            val conn = URL(url).openConnection() as HttpURLConnection
            conn.requestMethod = "HEAD"
            conn.connectTimeout = 1_000
            conn.readTimeout = 1_000
            conn.instanceFollowRedirects = true
            conn.setRequestProperty("User-Agent", "Mozilla/5.0")
            val code = conn.responseCode
            conn.disconnect()
            when {
                code < 400 -> Reachability.REACHABLE
                code == 405 || code == 403 || code == 501 -> Reachability.HEAD_BLOCKED
                else -> Reachability.UNREACHABLE
            }
        }.getOrDefault(Reachability.UNREACHABLE)
    }

    fun thumbsUp(context: Context) {
        if (!repo.hasSession()) return  // signed out — ignore
        val loaded = _state.value as? RoamState.Loaded ?: run {
            // Unknown page — show submit sheet, congratulating the find
            _submitSignalFound.value = true
            _showSubmitSheet.value = true
            pushSystemMessage("UNCHARTED SIGNAL // FILE THE FIND")
            return
        }
        if (loaded.roamUrl.id.isBlank()) {
            // Placeholder pages (navigateTo, restoreLastUrlIfAvailable) are Loaded
            // with an empty id. There is nothing to rate, and posting it is a 400
            // from the rate function — ROAM-ANDROID-5 / -16, 75 events.
            _submitSignalFound.value = true
            _showSubmitSheet.value = true
            pushSystemMessage("UNCHARTED SIGNAL // FILE THE FIND")
            return
        }
        if (_userRating.value == 1) return  // already up-voted — no-op
        _userRating.value = 1
        _upvoteCount.value = (_upvoteCount.value + 1) % 100
        pushSystemMessage("RATED UP // SIGNAL SAVED")
        viewModelScope.launch {
            haptic(context)
            val result = runCatching { repo.rate(loaded.roamUrl.id, 1) }
            if (result.isFailure) {
                val err = result.exceptionOrNull()
                // Queue for retry when offline or the server is unavailable; report
                // unexpected errors. isRetryableFailure() also catches a 504 that
                // supabase-kt labels UnauthorizedRestException.
                if (err != null && err.isRetryableFailure()) {
                    pendingRatingsMutex.withLock {
                        pendingRatingStore.enqueue(loaded.roamUrl.id, 1)
                    }
                } else if (err != null && !isSessionGone(err)) {
                    Sentry.captureException(err)
                }
            }
            // Thumbs up just records the rating — no navigation, user may still be reading
            loadChallenges()
            checkForNewCelebrations()
        }
    }

    fun thumbsDown(context: Context) {
        if (!repo.hasSession()) return  // signed out — ignore
        val loaded = _state.value as? RoamState.Loaded
        val excludeDomain = extractDomain(_rawUrl.value)
        if (_userRating.value == -1) return  // already down-voted — no-op
        _userRating.value = -1
        _upvoteCount.value = (_upvoteCount.value + 99) % 100
        pushSystemMessage("RATED DOWN // NEXT")
        viewModelScope.launch {
            haptic(context)
            // A placeholder page (navigateTo, restoreLastUrlIfAvailable) has no id to
            // rate; down-voting still advances to the next page.
            if (loaded != null && loaded.roamUrl.id.isNotBlank()) {
                // Fire the rating in the background — don't wait for it before showing next page
                launch {
                    val result = runCatching { repo.rate(loaded.roamUrl.id, -1) }
                    if (result.isFailure) {
                        val err = result.exceptionOrNull()
                        if (err != null && err.isRetryableFailure()) {
                            pendingRatingsMutex.withLock {
                                pendingRatingStore.enqueue(loaded.roamUrl.id, -1)
                            }
                        } else if (err != null && !isSessionGone(err)) {
                            Sentry.captureException(err)
                        }
                    }
                }
            }
            loadChallenges()
            checkForNewCelebrations()
            roam(excludeDomain = excludeDomain)
        }
    }

    /** Re-reads the current user's rating for the page on screen. Called on resume /
     *  unlock so the deck's pressed keys survive backgrounding. */
    fun refreshUserRating() {
        val loaded = (_state.value as? RoamState.Loaded) ?: return
        val urlId = loaded.roamUrl.id
        if (urlId.isBlank()) return
        viewModelScope.launch {
            val rating = runCatching { repo.getUserRating(urlId) }.getOrNull() ?: 0
            _userRating.value = rating
        }
    }

    fun submitUrl(url: String, categoryId: String, subcategoryId: String? = null) {
        if (!repo.hasSession()) return  // signed out — ignore
        viewModelScope.launch {
            val result = runCatching { repo.submitUrl(url, categoryId, subcategoryId) }
            _showSubmitSheet.value = false
            result.fold(
                onSuccess = { outcome ->
                    if (outcome is SubmitResult.Queued) playSfx(R.raw.save_url)
                    _submitToast.value = when (outcome) {
                        is SubmitResult.Queued -> outcome.message
                        is SubmitResult.Duplicate -> outcome.message
                        is SubmitResult.Failed -> {
                            reportSubmitFailure(outcome)
                            "Couldn't submit: ${outcome.message}"
                        }
                    }
                },
                onFailure = { err ->
                    Sentry.captureException(err)
                    _submitToast.value = "Couldn't submit: ${err.message ?: "unknown error"}"
                },
            )
            checkForNewCelebrations()
        }
        viewModelScope.launch {
            delay(4000)
            _submitToast.value = null
        }
    }

    /**
     * Records a failed submission with enough detail to identify it next time.
     *
     * The old capture sent the toast copy and nothing else, so every failure whose
     * response could not be parsed — including gateway errors with no body at all —
     * collapsed into one `info`-level group quoting a user-facing string: 80 events,
     * no stack, no status, nothing to act on. The status now leads the message so
     * distinct failures group separately, and the server's own copy plus the
     * response body ride along as extras.
     */
    private fun reportSubmitFailure(outcome: SubmitResult.Failed) {
        if (!shouldReportSubmitFailure(outcome.httpStatus)) return
        val status = outcome.httpStatus?.toString() ?: "none"
        Sentry.withScope { scope ->
            scope.setTag("http.status", status)
            scope.setExtra("server_message", outcome.message)
            outcome.detail?.takeIf { it.isNotBlank() }?.let { scope.setExtra("response_body", it) }
            Sentry.captureMessage("submit-url failed: HTTP $status", SentryLevel.WARNING)
        }
    }

    fun setSkipPaywalled(value: Boolean) {
        _skipPaywalled.value = value
        viewModelScope.launch {
            runCatching { repo.upsertUserSettings(skipPaywalled = value) }
        }
    }

    fun setPreferredLanguages(langs: List<String>) {
        val final = langs.ifEmpty { listOf("en") }
        _preferredLanguages.value = final
        viewModelScope.launch {
            runCatching { repo.upsertUserSettings(preferredLanguages = final) }
        }
    }

    fun setCollectionFilter(collectionId: String?) {
        _activeCollectionId.value = collectionId
        prefetchJob?.cancel()
        viewModelScope.launch { prefetchMutex.withLock { clearQueuesLocked() } }
        // Prefetch is user-controlled: never restart the prefill workers when it is
        // switched off. The next roam() carries the new filter anyway.
        if (_prefetchWebView.value) startPrefillQueue()
    }

    /** Called when the WebView finishes rendering the current page. 
     *  Proactively exposes the next hot-queue URL so the hidden prefetch WebView 
     *  can start warming the disk cache while the user is still reading.
     *  This replaces the reactive approach where _nextPrefetchUrl was only set
     *  when the user tapped Roam — which meant the cache and the main WebView
     *  were racing, and the prefetch rarely finished first. */
    fun onPageFinishedForPrefetch() {
        if (_prefetchWebView.value) {
            viewModelScope.launch {
                val nextUrl = prefetchMutex.withLock { hotQueue.firstOrNull()?.url }
                if (nextUrl != null) {
                    _nextPrefetchUrl.value = nextUrl
                }
            }
        }
    }

    fun openSubmitSheet() { _submitSignalFound.value = false; _showSubmitSheet.value = true }
    fun closeSubmitSheet() { _showSubmitSheet.value = false; _submitSignalFound.value = false }
    fun openConfigSheet() { _showConfigSheet.value = true; loadCollections() }
    fun closeConfigSheet() { _showConfigSheet.value = false }

    /** Opens the cartridge shelf, dismissing the launcher it was reached from. */
    fun openPrograms() {
        _showConfigSheet.value = false
        _programsOpen.value = true
    }

    /** Leaves the cartridge shelf — and any running program — back to the page. */
    fun closePrograms() { _programsOpen.value = false }

    fun toggleCommsMenu() { _showCommsMenu.value = !_showCommsMenu.value }
    fun closeCommsMenu() { _showCommsMenu.value = false }

    fun openTranslatePicker() { _showTranslatePicker.value = true }
    fun closeTranslatePicker() { _showTranslatePicker.value = false }

    /** Called by the WebView when the user navigates to a page not in the discovery pool */
    fun onWebViewUrlChanged(url: String) {
        // During an active roam (Loading state), ignore stale onPageFinished callbacks
        // from the previous page. These would otherwise revert _currentUrl after roam()
        // has already advanced _rawUrl to the new destination.
        // During normal browsing (Loaded state), always accept URL changes — this ensures
        // WebView back/forward navigation and link clicks update _currentUrl correctly.
        if (_state.value is RoamState.Loading && url != _rawUrl.value) return
        _currentUrl.value = url
        recordUrlVisit(url, (_state.value as? RoamState.Loaded)?.roamUrl?.title ?: url)
    }

    private fun vibrate(context: Context, effect: VibrationEffect) {
        if (!_hapticFeedbackEnabled.value) return
        val vibrator = if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.S) {
            (context.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as VibratorManager).defaultVibrator
        } else {
            @Suppress("DEPRECATION")
            context.getSystemService(Context.VIBRATOR_SERVICE) as Vibrator
        }
        vibrator.vibrate(effect)
    }

    private fun haptic(context: Context) {
        vibrate(context, VibrationEffect.createOneShot(40, VibrationEffect.DEFAULT_AMPLITUDE))
    }

    /** Heavier, lower-frequency tick for the Roam key — like a big mechanical switch. */
    private fun heavyHaptic(context: Context) {
        vibrate(context, VibrationEffect.createWaveform(longArrayOf(0, 70, 40, 60), -1))
    }

    /** Plays a UI feedback sound (gated on SFX) plus a haptic tick (gated on haptics). */
    fun uiFeedback(soundRes: Int) {
        if (_soundEffectsEnabled.value) SoundManager.play(getApplication(), soundRes)
        if (soundRes == R.raw.click_heavy) heavyHaptic(getApplication()) else haptic(getApplication())
    }

    /** Plays a themed sound effect gated on the in-app sound toggle (no haptic). */
    private fun playSfx(soundRes: Int) {
        if (_soundEffectsEnabled.value) SoundManager.play(getApplication(), soundRes)
    }

    /** Distinct haptic patterns per celebration type. */
    private fun celebrationHaptic(context: Context, event: CelebrationEvent) {
        val pattern = when (event) {
            is CelebrationEvent.BadgeUnlocked -> longArrayOf(0, 60, 60, 60)
            is CelebrationEvent.LevelUp -> longArrayOf(0, 80, 60, 80, 60, 80)
            is CelebrationEvent.ChallengeComplete -> longArrayOf(0, 40, 50, 40, 50, 40)
        }
        vibrate(context, VibrationEffect.createWaveform(pattern, -1))
    }

    fun saveForLater() {
        // Use _currentUrl (what the user is actually viewing) rather than _rawUrl
        // (the original discovery URL). If the user clicked a link within the page
        // and navigated to a different URL on the same domain, we should save the
        // page they're looking at, not the original entry point.
        //
        // If the current URL is a Google Translate wrapper, extract the underlying
        // URL so we save the actual page, not translate.google.com.
        val raw = _rawUrl.value
        val rawUrl = _currentUrl.value ?: raw ?: return
        val url = if (rawUrl.startsWith("https://translate.google.com/translate?")) {
            Uri.parse(rawUrl).getQueryParameter("u") ?: rawUrl
        } else {
            rawUrl
        }
        // Use the discovered page title if the user is still on the original
        // discovered page; otherwise fall back to the URL itself.
        val rawTitle = (_state.value as? RoamState.Loaded)?.roamUrl?.title
        val isOnDiscoveredPage = url == raw
        val title = (if (isOnDiscoveredPage && !rawTitle.isNullOrBlank()) rawTitle else url)
            .take(200)  // Guard against huge titles
        val urlId = if (isOnDiscoveredPage) (_state.value as? RoamState.Loaded)?.roamUrl?.id else null
        val entry = SavedUrl(url = url, title = title)
        val current = _savedUrls.value
        val isNew = current.none { it.url == url }
        if (isNew) {
            val updated = listOf(entry) + current   // Newest first
            _savedUrls.value = updated
            persistSavedUrls(updated)
        }
        // Sync to server in the background (fire-and-forget)
        viewModelScope.launch {
            runCatching { repo.saveUrl(url, title, urlId) }
        }
        _savedConfirmation.value = true
        pushSystemMessage(
            if (isNew) "CLIPPING STOWED // ${_savedUrls.value.size} FILED"
            else "ALREADY FILED // ARCHIVE HOLDS IT"
        )
        playSfx(R.raw.save_url)
        loadChallenges()
        checkForNewCelebrations()
        viewModelScope.launch {
            kotlinx.coroutines.delay(2000)
            _savedConfirmation.value = false
        }
    }

    fun removeSavedUrl(url: String) {
        val updated = _savedUrls.value.filter { it.url != url }
        _savedUrls.value = updated
        persistSavedUrls(updated)
        showTransientToast("Removed from saved")
        pushSystemMessage("CLIPPING PULLED // ${updated.size} LEFT")
        viewModelScope.launch {
            runCatching { repo.unsaveUrl(url) }
        }
    }

    /**
     * Awards in-OS game XP through the unified `game-action` edge function —
     * the same entry point the webapp uses, so XP, badge evaluation and
     * level-up celebrations are identical on both surfaces.
     *
     * Fire-and-forget: awards are idempotent per `runId`, so a game never waits
     * on (or fails because of) the network. Badges and level-ups arrive through
     * the notification pipeline that [CelebrationEvent] already consumes.
     */
    fun awardGameXp(
        game: GameId,
        kind: GameXpKind,
        runId: String,
        level: Int? = null,
        score: Int? = null,
        onAwarded: ((GameXpAward) -> Unit)? = null,
    ) {
        viewModelScope.launch {
            val award = repo.awardGameXp(game, kind, runId, level, score) ?: return@launch
            onAwarded?.invoke(award)
        }
    }

    fun reportBrokenLink() {
        val loaded = _state.value as? RoamState.Loaded ?: return
        val urlId = loaded.roamUrl.id
        val excludeDomain = extractDomain(_rawUrl.value)
        _showConfigSheet.value = false
        if (urlId.isBlank()) {
            // Placeholder page (restore / navigateTo): report-url answers 400 for a
            // blank url_id and the runCatching below hid it, so the app announced a
            // report that never happened. Say so and move on instead.
            pushSystemMessage("NO POOL ID // REPORT SKIPPED")
            viewModelScope.launch { roam(excludeDomain = excludeDomain) }
            return
        }
        _reportConfirmation.value = true
        pushSystemMessage("DEAD LINK REPORTED // NEXT SWEEP")
        viewModelScope.launch {
            // Fire the report in the background — don't wait for it before showing next page
            launch { runCatching { repo.reportUrl(urlId) } }
            roam(excludeDomain = excludeDomain)
            kotlinx.coroutines.delay(2000)
            _reportConfirmation.value = false
        }
    }

    fun sendFeedback(message: String, email: String?, onResult: (success: Boolean) -> Unit) {
        viewModelScope.launch {
            val result = runCatching { repo.sendFeedback(message, email) }
            onResult(result.isSuccess)
        }
    }

    fun openAddToCollection() {
        viewModelScope.launch {
            runCatching { _collections.value = repo.getCollections() }
        }
        _showAddToCollection.value = true
    }
    fun closeAddToCollection() { _showAddToCollection.value = false }

    fun loadCollections() {
        viewModelScope.launch {
            runCatching { _collections.value = repo.getCollections() }
        }
    }

    /** Opens a collection detail view — loads its URLs. */
    fun openCollection(collection: Collection) {
        _selectedCollection.value = collection
        _collectionItems.value = emptyList()
        _collectionItemsLoading.value = true
        pushSystemMessage("COLLECTION STREAM // ${DeckReadout.truncateName(collection.name)}")
        viewModelScope.launch {
            runCatching { _collectionItems.value = repo.getCollectionItems(collection.id) }
            _collectionItemsLoading.value = false
        }
    }

    /** Returns from the collection detail view to the collection list. */
    fun closeCollection() {
        _selectedCollection.value = null
        _collectionItems.value = emptyList()
        _collectionItemsLoading.value = false
    }

    /**
     * Navigates the WebView directly to [url] without going through the discovery queue.
     * Useful for opening internal web pages (e.g. profile/collections management).
     */
    fun navigateTo(url: String) {
        _userRating.value = 0
        beginPageLoad()
        _rawUrl.value = url
        _currentUrl.value = url
        val placeholder = RoamUrl(id = "", url = url)
        _state.value = RoamState.Loaded(placeholder)
        // Resolve the pool row before persisting, so report/save/rate work on a page
        // opened from history or a notification — and so an internal page
        // (roamtheweb.app) never becomes what the next cold start restores.
        rehydratePlaceholderPage(placeholder)
    }

    /**
     * Navigates to [url] after first injecting the Supabase session cookie and
     * waiting for the CookieManager to flush. Prevents the "loads before auth" race
     * that causes blank/unauthorized pages on roamtheweb.app.
     */
    fun navigateToWebWithAuth(url: String) {
        app.roam.android.util.WebAuthUtil.injectSessionAndWait()
        navigateTo(url)
    }

    /**
     * Looks up each URL in [urls] in the database, then adds each found entry
     * to the given collection.
     */
    fun addSavedUrlsToCollection(collectionId: String, urls: List<String>) {
        viewModelScope.launch {
            urls.forEach { url ->
                runCatching {
                    val roamUrl = repo.checkUrl(url)
                    if (roamUrl != null) repo.addUrlToCollection(collectionId, roamUrl.id)
                }
            }
            // Refresh counts so the collections list shows the updated tally immediately.
            runCatching { _collections.value = repo.getCollections() }
        }
    }

    /**
     * Creates a new collection then adds all [urls] to it.
     */
    fun createCollectionAndAddSaved(name: String, urls: List<String>) {
        viewModelScope.launch {
            val createResult = runCatching {
                val col = repo.createCollection(name)
                urls.forEach { url ->
                    runCatching {
                        val roamUrl = repo.checkUrl(url)
                        if (roamUrl != null) repo.addUrlToCollection(col.id, roamUrl.id)
                    }
                }
            }
            createResult.onFailure { e ->
                Sentry.captureException(e)
                showTransientToast("Couldn't create collection: ${e.message ?: "unknown error"}")
            }
            createResult.onSuccess {
                showTransientToast("Created collection '$name'")
                pushSystemMessage("COLLECTION FORGED // ${DeckReadout.truncateName(name)}")
            }
            // Reload so item_count and sort order are accurate after creation + inserts.
            runCatching { _collections.value = repo.getCollections() }
        }
    }

    fun addCurrentUrlToCollection(collectionId: String) {
        val loaded = _state.value as? RoamState.Loaded ?: return
        val urlId = loaded.roamUrl.id
        viewModelScope.launch {
            if (urlId.isBlank()) {
                // The collection function rejects a blank url_id with a 400; the
                // runCatching below swallowed it and the toast still said "Added to X".
                showTransientToast("This page isn't in the pool — couldn't add it")
                _showAddToCollection.value = false
                closeConfigSheet()
                return@launch
            }
            runCatching { repo.addUrlToCollection(collectionId, urlId) }
            runCatching { _collections.value = repo.getCollections() }
            // Find and show the collection name in the success message
            val collectionName = _collections.value.firstOrNull { it.id == collectionId }?.name
            if (collectionName != null) {
                showTransientToast("Added to $collectionName")
            }
            _showAddToCollection.value = false
            closeConfigSheet()
        }
    }

    fun createCollectionAndAdd(name: String) {
        val loaded = _state.value as? RoamState.Loaded
        viewModelScope.launch {
            val result = runCatching {
                val col = repo.createCollection(name)
                // Only attach a page that carries a pool id: the collection function
                // 400s on a blank one, which used to read as "couldn't create".
                loaded?.roamUrl?.id?.takeIf { it.isNotBlank() }
                    ?.let { repo.addUrlToCollection(col.id, it) }
            }
            result.onFailure { e ->
                Sentry.captureException(e)
                showTransientToast("Couldn't create collection: ${e.message ?: "unknown error"}")
            }
            result.onSuccess {
                showTransientToast("Created collection '$name'")
                pushSystemMessage("COLLECTION FORGED // ${DeckReadout.truncateName(name)}")
            }
            runCatching { _collections.value = repo.getCollections() }
            _showAddToCollection.value = false
            closeConfigSheet()
        }
    }

    fun renameCollection(collectionId: String, name: String) {
        viewModelScope.launch {
            val result = runCatching { repo.renameCollection(collectionId, name) }
            result.onFailure { e ->
                Sentry.captureException(e)
                showTransientToast("Couldn't rename: ${e.message ?: "unknown error"}")
            }
            runCatching { _collections.value = repo.getCollections() }
        }
    }

    fun deleteCollection(collectionId: String) {
        // Clear the active filter if the deleted collection was selected.
        if (_activeCollectionId.value == collectionId) setCollectionFilter(null)
        // Optimistic removal so the UI updates instantly.
        val previous = _collections.value
        _collections.value = previous.filter { it.id != collectionId }
        pushSystemMessage("COLLECTION SCRUBBED FROM ARCHIVE")
        viewModelScope.launch {
            val result = runCatching { repo.deleteCollection(collectionId) }
            result.onFailure { e ->
                Sentry.captureException(e)
                _collections.value = previous  // Roll back optimistic removal
                showTransientToast("Couldn't delete: ${e.message ?: "unknown error"}")
            }
        }
    }

    fun updateCollectionPublic(collectionId: String, isPublic: Boolean) {
        viewModelScope.launch {
            val result = runCatching { repo.updateCollectionPublic(collectionId, isPublic) }
            result.onFailure { e ->
                Sentry.captureException(e)
                showTransientToast("Couldn't update: ${e.message ?: "unknown error"}")
            }
            // Refresh collections to sync state
            runCatching { _collections.value = repo.getCollections() }
        }
    }

    fun removeItemFromCollection(collectionId: String, urlId: String) {
        viewModelScope.launch {
            val result = runCatching { repo.removeItemFromCollection(collectionId, urlId) }
            result.onFailure { e ->
                Sentry.captureException(e)
                showTransientToast("Couldn't remove item: ${e.message ?: "unknown error"}")
            }
            // Refresh collection items to reflect the removal
            runCatching { _collectionItems.value = repo.getCollectionItems(collectionId) }
        }
    }

    /** Shows a 4-second toast via the existing submitToast flow. */
    /** Fetches unread count on init and when entering subscribed screens. */
    fun fetchUnreadNotificationCount() {
        viewModelScope.launch {
            if (!repo.hasSession()) return@launch
            runCatching {
                val count = repo.getUnreadNotificationCount()
                _unreadNotificationCount.value = count
                if (count > 0) pushSystemMessage("$count NEW NOTIFICATIONS")
            }
        }
    }

    /** Loads recent notifications for the notifications screen. */
    fun loadNotifications() {
        viewModelScope.launch {
            _notificationsLoading.value = true
            runCatching {
                _notifications.value = repo.getNotifications()
            }
            _notificationsLoading.value = false
        }
    }

    /** Marks all notifications as read and clears the unread count. */
    fun markAllNotificationsRead() {
        val cleared = _unreadNotificationCount.value
        _unreadNotificationCount.value = 0
        _notifications.value = _notifications.value.map { it.copy(read = true) }
        viewModelScope.launch {
            runCatching { repo.markAllNotificationsRead() }
        }
        pushSystemMessage(
            if (cleared > 0) "TRAY READ // $cleared LOGGED" else "TRAY ALREADY CLEAN"
        )
    }

    /** Deletes a single notification locally and on the server. */
    fun deleteNotification(notificationId: String) {
        _notifications.value = _notifications.value.filter { it.id != notificationId }
        viewModelScope.launch {
            runCatching { repo.deleteNotification(notificationId) }
        }
        // Refresh unread count since we may have just deleted an unread one
        fetchUnreadNotificationCount()
    }

    /** Marks a single notification as read locally and on the server. */
    fun markNotificationRead(notificationId: String) {
        _notifications.value = _notifications.value.map {
            if (it.id == notificationId) it.copy(read = true) else it
        }
        viewModelScope.launch {
            runCatching { repo.markNotificationRead(notificationId) }
        }
        fetchUnreadNotificationCount()
    }

    /** Deletes all notifications locally and on the server. */
    fun clearAllNotifications() {
        _notifications.value = emptyList()
        _unreadNotificationCount.value = 0
        viewModelScope.launch {
            runCatching { repo.deleteAllNotifications() }
        }
        pushSystemMessage("TRAY EMPTIED // CARRIER QUIET")
    }

    fun showTransientToast(message: String) {
        _submitToast.value = message
        viewModelScope.launch {
            delay(4000)
            if (_submitToast.value == message) _submitToast.value = null
        }
    }

    /**
     * Resets discovery state so the next sign-in triggers a fresh roam rather than
     * showing a stale page from the previous session. Called on sign-out.
     *
     * Cancels any in-flight roam/prefetch jobs, clears the URL queues, and resets
     * all transient UI state to its initial values so [DiscoverTab]'s LaunchedEffect
     * (which watches for RoamState.Idle) fires a new roam() automatically.
     */
    fun resetForNewSession() {
        roamJob?.cancel()
        prefetchJob?.cancel()
        viewModelScope.launch { prefetchMutex.withLock { clearQueuesLocked() } }
        _state.value = RoamState.Idle
        _rawUrl.value = null
        _currentUrl.value = null
        _nextPrefetchUrl.value = null
        _userRating.value = 0
        // Drop any finish beat left playing from the previous session.
        revealHoldJob?.cancel()
        revealHoldJob = null
        _revealFinishing.value = false
        // Drop any ROAM-OS overlay so the next sign-in lands on the page, not on
        // a cartridge shelf left open by the previous session.
        _showConfigSheet.value = false
        _programsOpen.value = false
        _showCommsMenu.value = false
        _showTranslatePicker.value = false
        _showSubmitSheet.value = false
        _showShareUrlSheet.value = false
        _adminModeEnabled.value = false
        _moderatorModeEnabled.value = false
        _isModerator.value = false
        // Clear the persisted last URL so the next sign-in starts fresh
        prefs.edit().remove(LAST_URL_KEY).remove(LAST_URL_TITLE_KEY).remove(LAST_URL_ID_KEY).apply()
        pushSystemMessage("SESSION SEALED // CARRIER DROPPED")
    }

    fun roamWithinCategory() {
        if (!repo.hasSession()) return  // signed out — ignore
        _userRating.value = 0
        beginPageLoad()
        pushSystemMessage("SWEEP RETUNED TO CATEGORY")
        val loaded = _state.value as? RoamState.Loaded
        val categoryId = loaded?.roamUrl?.categoryId
        _activeCollectionId.value = null
        prefetchJob?.cancel()
        viewModelScope.launch { prefetchMutex.withLock { clearQueuesLocked() } }
        _showConfigSheet.value = false
        viewModelScope.launch {
            _state.value = RoamState.Loading
            runCatching {
                repo.roam(
                    collectionId = null,
                    excludeDomain = extractDomain(_rawUrl.value),
                    categoryId = categoryId,
                )
            }.onSuccess { result ->
                if (result == null || result.url.isEmpty()) _state.value = RoamState.Exhausted(result?.exhaustion)
                else {
                    _rawUrl.value = result.url
                    _currentUrl.value = result.url
                    _state.value = RoamState.Loaded(result)
                }
            }.onFailure { e ->
                _state.value = RoamState.Error(e.message ?: "Something went wrong. Please try again.")
            }
        }
    }

    fun roamCollection(collectionId: String) {
        setCollectionFilter(collectionId)
        _showConfigSheet.value = false
        roam()
    }

    fun loadBadges() {
        viewModelScope.launch {
            _badgesLoading.value = true
            _badgesError.value = null
            runCatching { repo.getBadges() }
                .onSuccess { _badges.value = it }
                .onFailure { _badgesError.value = it.message ?: "Failed to load badges" }
            _badgesLoading.value = false
        }
    }

    fun loadChallenges() {
        viewModelScope.launch {
            _challengesLoading.value = true
            runCatching { repo.getChallenges() }
                .onSuccess { _challenges.value = it }
                .onFailure { android.util.Log.w("MainViewModel", "challenges load failed: ${it.message}") }
            _challengesLoading.value = false
        }
    }

    // ── Profile (14.6) ────────────────────────────────────────────────────────

    /** Loads profile, user categories, and stats in parallel. */
    fun loadProfile() {
        _profileInterestsError.value = null
        _profileLoading.value = true
        loadBadges()
        viewModelScope.launch {
            runCatching {
                coroutineScope {
                    val profileDeferred = async { repo.getProfile() }
                    val statsDeferred = async { repo.getProfileStats() }
                    val profile = profileDeferred.await()
                    _profile.value = profile
                    val (roamed, submitted) = statsDeferred.await()
                    _profileStats.value = ProfileStats(roamed = roamed, submitted = submitted)
                    // Social counts depend on the profile id — fetch in parallel.
                    val userId = profile?.id
                    if (userId != null) {
                        val fc = async { repo.getFollowerCount(userId) }
                        val fg = async { repo.getFollowingCount(userId) }
                        _followerCount.value = fc.await()
                        _followingCount.value = fg.await()
                    }
                }
            }
            _profileLoading.value = false
        }
        viewModelScope.launch {
            // Wait for the session to be fully authenticated before querying
            // user_categories. On reinstall / fresh update the token may not
            // be propagated yet, and the repo silently returns emptySet() when
            // currentUserOrNull is null — which makes the user's previously
            // saved category selections appear unsaved.
            var sessionWait = 0
            while (!repo.hasSession() && sessionWait < 10) {
                delay(150)
                sessionWait++
            }
            runCatching { loadInterestState() }.onFailure {
                _profileInterestsError.value = "Couldn't load your saved interests. Pull to refresh."
            }
        }
    }

    /**
     * Reads the persisted mode and both selections.
     *
     * The mode comes from `user_settings.interest_mode` (issue #121) instead of
     * being inferred from row shape, so one stray topic row can no longer flip the
     * whole picker into topics mode. Rows that do not belong to the stored mode are
     * ignored rather than allowed to change it.
     */
    private suspend fun loadInterestState() {
        val mode = repo.getInterestMode() ?: "pillars"
        val (pillars, topics) = repo.getUserInterests()
        _interestMode.value = mode
        _userCategoryIds.value = if (mode == "pillars") pillars else emptySet()
        _userTopicIds.value = if (mode == "topics") topics else emptySet()
    }

    /** Re-runs the interests query, incrementing a version so ProfileScreen re-reads. */
    fun reloadInterests() {
        _profileInterestsError.value = null
        viewModelScope.launch {
            var sessionWait = 0
            while (!repo.hasSession() && sessionWait < 10) {
                delay(150)
                sessionWait++
            }
            runCatching { loadInterestState() }.onFailure {
                _profileInterestsError.value = "Couldn't load your saved interests. Pull to refresh."
            }
        }
    }

    /**
     * Called on every keystroke in the profile edit fields.
     * Debounces 800 ms then persists to Supabase.
     */
    fun onProfileFieldChanged(username: String, displayName: String, bio: String?) {
        _profile.value = _profile.value?.copy(
            username = username,
            displayName = displayName,
            bio = bio,
        )
        _profileSaveError.value = null
        profileSaveJob?.cancel()
        profileSaveJob = viewModelScope.launch {
            delay(800)
            val result = runCatching { repo.updateProfile(username, displayName, bio) }
            result.onFailure { e ->
                val message = e.message.orEmpty()
                val isUniqueViolation = message.contains("duplicate key", ignoreCase = true)
                    || message.contains("unique", ignoreCase = true)
                    || message.contains("violates", ignoreCase = true)
                if (isUniqueViolation) {
                    _profileSaveError.value = "Username '$username' is already taken. Please choose another."
                    // Revert local state to the last known server value so the text field
                    // doesn't show the rejected username. Only revert if we still have a profile.
                    val latest = runCatching { repo.getProfile() }.getOrNull()
                    if (latest != null) {
                        _profile.value = latest
                    }
                } else {
                    _profileSaveError.value = "Couldn't save: ${e.message ?: "unknown error"}"
                    Sentry.captureException(e)
                }
            }
        }
    }

    /**
     * Toggles a pillar category locally. Nothing is written until [saveInterests].
     *
     * It used to write the row immediately through `setUserCategory()`, which meant
     * a single unintended tap changed what `roam()` served before any save, with no
     * undo (issue #121). Topics already behaved this way.
     */
    fun toggleCategory(categoryId: String, selected: Boolean) {
        _userCategoryIds.value = if (selected) {
            _userCategoryIds.value + categoryId
        } else {
            _userCategoryIds.value - categoryId
        }
        _interestsDirty.value = true
    }

    /** Toggles a topic (subcategory) selection in topic mode. Does not auto-save. */
    fun toggleTopic(subcategoryId: String, selected: Boolean) {
        _userTopicIds.value = if (selected) {
            _userTopicIds.value + subcategoryId
        } else {
            _userTopicIds.value - subcategoryId
        }
        _interestsDirty.value = true
    }

    /**
     * Selects everything in the active mode — all categories, or all topics.
     *
     * "Everything" used to be the by-product of saving nothing, which `roam()`
     * reads as "no filter" and the UI could not show; it is now a real choice.
     */
    fun selectAllInterests() {
        if (_interestMode.value == "pillars") {
            _userCategoryIds.value = _categories.value.map { it.id }.toSet()
        } else {
            _userTopicIds.value = _subcategories.value.map { it.id }.toSet()
        }
        _interestsDirty.value = true
    }

    /** Switches between pillar and topic modes, clearing the other mode's selection. */
    fun setInterestMode(mode: String) {
        _interestMode.value = mode
        if (mode == "topics") _userCategoryIds.value = emptySet()
        else _userTopicIds.value = emptySet()
        _interestsDirty.value = true
    }

    /**
     * Saves the current selection through `replace_user_interests()` — one
     * transaction for the mode and the rows, so a failure cannot leave zero or
     * partial rows (issue #121).
     */
    fun saveInterests() {
        val mode = _interestMode.value
        val pillars = _userCategoryIds.value
        val topics = _userTopicIds.value
        if (mode == "pillars" && pillars.isEmpty()) return
        if (mode == "topics" && topics.isEmpty()) return
        _interestsSaving.value = true
        viewModelScope.launch {
            runCatching { repo.saveUserInterests(mode, pillars, topics) }
                .onSuccess {
                    _interestsDirty.value = false
                    _profileInterestsError.value = null
                    pushSystemMessage("INTEREST VECTOR UPDATED // SWEEP RETUNED")
                }
                .onFailure {
                    // A silent failure here used to look like a successful save.
                    _profileInterestsError.value = "Couldn't save your interests. Try again."
                }
            _interestsSaving.value = false
        }
    }

    // ── Pending ratings flush (14.9) ──────────────────────────────────────────

    private fun flushPendingRatings() {
        viewModelScope.launch {
            var flushed = 0
            pendingRatingsMutex.withLock {
                val snapshot = pendingRatingStore.all()
                if (snapshot.isEmpty()) return@withLock
                snapshot.forEach { pending ->
                    runCatching { repo.rate(pending.urlId, pending.value) }
                        .onSuccess {
                            pendingRatingStore.remove(pending.id)
                            flushed++
                        }
                        .onFailure { e ->
                            // Keep the entry in the store while offline or the server is unavailable;
                            // drop permanent failures so the outbox cannot wedge behind a 4xx.
                            if (!e.isRetryableFailure()) {
                                pendingRatingStore.remove(pending.id)
                                if (!isSessionGone(e)) Sentry.captureException(e)
                            }
                        }
                }
            }
            if (flushed > 0) {
                pushSystemMessage("$flushed QUEUED RATINGS FLUSHED // UPLINK CLEAN")
            }
        }
    }

    // ── URL History ───────────────────────────────────────────────────────────

    /**
     * Normalizes a URL to prevent duplicate history entries caused by trivial
     * variations: trailing slashes, scheme differences, and common tracking /
     * analytics query parameters (utm_*, fbclid, ref, source).
     *
     * If the URL cannot be parsed, the raw string is returned with trailing
     * slashes stripped as a best-effort fallback.
     */
    private fun normalizeUrl(url: String): String {
        if (url.isBlank()) return url
        return try {
            val parsed = java.net.URI(url)
            val scheme = (parsed.scheme ?: "https").lowercase()
            val host = (parsed.host ?: "").lowercase().removePrefix("www.")
            // Preserve the path but strip a single trailing slash
            val path = parsed.rawPath?.trimEnd('/') ?: ""
            // Drop known analytics / tracking query parameters
            // Canonical tracking-param strip list — keep in sync with:
            // - Extension: extension/src/background/background.ts (normalizeUrl STRIP)
            // - Web:     web/src/lib/constants.ts (TRACKING_PARAMS export)
            val trackingKeys = setOf(
                "utm_source", "utm_medium", "utm_campaign", "utm_term",
                "utm_content", "utm_id", "fbclid", "gclid", "ref", "source",
                "mc_cid", "mc_eid"
            )
            val cleanQuery = parsed.rawQuery
                ?.split('&')
                ?.filter { p -> p.substringBefore('=').lowercase() !in trackingKeys }
                ?.joinToString("&")
                ?.takeIf { it.isNotEmpty() }
            val base = "$scheme://$host$path"
            if (cleanQuery != null) "$base?$cleanQuery" else base
        } catch (_: Exception) {
            // Malformed URL — just strip trailing slash as a minimal normalization
            url.trimEnd('/')
        }
    }

    fun recordUrlVisit(url: String, title: String) {
        val normalized = normalizeUrl(url)
        if (normalized.isBlank()) return
        val trimmedTitle = title.take(200)
        val entry = UrlHistoryEntry(url = normalized, title = trimmedTitle)
        val current = _urlHistory.value.toMutableList()
        // Remove existing entries that normalize to the same canonical URL
        current.removeAll { normalizeUrl(it.url) == normalized }
        current.add(0, entry)
        // Trim to max entries
        if (current.size > MAX_HISTORY_ENTRIES) {
            current.subList(MAX_HISTORY_ENTRIES, current.size).clear()
        }
        _urlHistory.value = current
        persistUrlHistory(current)
    }

    fun clearUrlHistory() {
        _urlHistory.value = emptyList()
        prefs.edit().remove(URL_HISTORY_KEY).apply()
        pushSystemMessage("TRACE LOG PURGED // CLEAN SLATE")
    }

    private fun loadUrlHistory(): List<UrlHistoryEntry> {
        val raw = prefs.getString(URL_HISTORY_KEY, null) ?: return emptyList()
        return deserializeHistory(raw)
    }

    private fun persistUrlHistory(list: List<UrlHistoryEntry>) {
        prefs.edit().putString(URL_HISTORY_KEY, serializeHistory(list)).apply()
    }

    // ── Local persistence ─────────────────────────────────────────────────────

    private val savedUrlsJson = Json { ignoreUnknownKeys = true }

    private fun loadSavedUrls(): List<SavedUrl> {
        val raw = prefs.getString(SAVED_KEY, null) ?: return emptyList()
        return runCatching { savedUrlsJson.decodeFromString<List<SavedUrl>>(raw) }
            .getOrDefault(emptyList())
    }

    private fun persistSavedUrls(list: List<SavedUrl>) {
        prefs.edit().putString(SAVED_KEY, savedUrlsJson.encodeToString(list)).apply()
    }

    /** Persists the last-viewed pool page so it can be restored after process death.
     *  [id] is the point: a restored state without it cannot rate, report or save the
     *  page (report-url and collection answer 400 for a blank id and the caller
     *  swallowed it), so it is stored beside the url instead of being rebuilt blank. */
    private fun persistLastUrl(url: String, title: String?, id: String?) {
        val editor = prefs.edit()
            .putString(LAST_URL_KEY, url)
            .putString(LAST_URL_TITLE_KEY, title ?: url)
        // Pair the id with its url or drop it — never carry a stale one forward.
        if (!id.isNullOrBlank()) editor.putString(LAST_URL_ID_KEY, id) else editor.remove(LAST_URL_ID_KEY)
        editor.apply()
    }

    /** Restores the last-viewed URL from SharedPreferences if one exists.
     *  Called in [init] only when a session is present so the WebView shows
     *  the previous page instead of starting from scratch. */
    private fun restoreLastUrlIfAvailable() {
        val url = prefs.getString(LAST_URL_KEY, null) ?: return
        val title = prefs.getString(LAST_URL_TITLE_KEY, url) ?: url
        val id = prefs.getString(LAST_URL_ID_KEY, null).orEmpty()
        _rawUrl.value = url
        _currentUrl.value = url
        val restored = RoamUrl(id = id, url = url, title = title)
        _state.value = RoamState.Loaded(restored)
        val idLabel = id.ifBlank { "none" }
        android.util.Log.d("MainViewModel", "Restored last URL from prefs: $url (id=$idLabel)")
        if (id.isBlank()) {
            // Prefs written before LAST_URL_ID_KEY existed (builds <= 1.6.0+36) have no
            // id; resolve one so the page's actions work instead of no-oping.
            rehydratePlaceholderPage(restored)
        }
    }

    /**
     * Resolves [url] to its row in the `urls` table so a placeholder page can act on a
     * real id. [RoamRepository.checkUrl] selects id/url/category_id only — no title —
     * so callers keep the title they already had.
     */
    private suspend fun resolvePoolUrl(url: String): RoamUrl? =
        runCatching { repo.checkUrl(url) }.getOrNull()

    /**
     * Upgrades [placeholder] — a [RoamState.Loaded] page carrying no id, from
     * [restoreLastUrlIfAvailable] or [navigateTo] — to a real pool row, and persists the
     * id so the next cold start starts with one.
     *
     * The state is replaced only while that same page is still on screen: a roam that
     * lands first must win. A URL that no longer resolves (left the pool, or an internal
     * roamtheweb.app page) is left alone — it is never persisted as the last page, so an
     * app page cannot be what the next launch restores.
     */
    private fun rehydratePlaceholderPage(placeholder: RoamUrl) {
        val url = placeholder.url
        if (url.isBlank()) return
        viewModelScope.launch {
            val known = resolvePoolUrl(url) ?: return@launch
            val current = (_state.value as? RoamState.Loaded)?.roamUrl ?: return@launch
            if (current.id.isNotBlank() || current.url != url) return@launch
            _state.value = RoamState.Loaded(
                current.copy(id = known.id, categoryId = known.categoryId),
            )
            persistLastUrl(current.url, current.title, known.id)
            refreshUserRating()
        }
    }

    private fun extractDomain(url: String?): String? {
        url ?: return null
        return runCatching {
            var host = android.net.Uri.parse(url).host ?: return null
            // Remove www. prefix if present
            if (host.startsWith("www.")) {
                host = host.substring(4)
            }
            val parts = host.split(".")
            // For subdomains like "username.itch.io", extract "itch.io" (registrable domain).
            // Simple heuristic: if 3+ parts, take the last 2. Doesn't handle all multi-part TLDs
            // perfectly (e.g., .co.uk), but works for ~95% of cases.
            if (parts.size >= 3) {
                parts.takeLast(2).joinToString(".")
            } else {
                host
            }
        }.getOrNull()
    }

    /**
     * Returns true if [e] or any exception in its cause chain is an [IOException].
     * Ktor wraps [java.net.UnknownHostException] (DNS failure / no network) inside
     * its own HttpRequestException, which does not itself extend IOException, so a
     * plain `e is IOException` check misses these offline errors.
     */
    private fun isOfflineError(e: Throwable): Boolean {
        var t: Throwable? = e
        while (t != null) {
            if (t is IOException) return true
            t = t.cause
        }
        return false
    }

    /**
     * True when the failure means the user must sign in again (401) or the local
     * token never materialized, rather than a bug worth reporting to Sentry.
     */
    private fun isSessionGone(e: Throwable): Boolean =
        (e is UnauthorizedRestException && e.statusCode == 401) || e is IllegalStateException

    // ── Social: Follow system (methods) ───────────────────────────────────

    /** Loads follower and following counts for the current user. Called from loadProfile(). */
    fun loadProfileSocial() {
        val userId = _profile.value?.id ?: return
        viewModelScope.launch {
            runCatching {
                val fc = repo.getFollowerCount(userId)
                val fg = repo.getFollowingCount(userId)
                _followerCount.value = fc
                _followingCount.value = fg
            }
        }
    }

    /** Loads the list of followers for a given user. */
    fun loadFollowers(userId: String) {
        viewModelScope.launch {
            _followListsLoading.value = true
            runCatching { _followers.value = repo.getFollowers(userId) }
            _followListsLoading.value = false
        }
    }

    /** Loads the list of users a given user is following. */
    fun loadFollowing(userId: String) {
        viewModelScope.launch {
            _followListsLoading.value = true
            runCatching { _following.value = repo.getFollowing(userId) }
            _followListsLoading.value = false
        }
    }

    /** Loads a user's public profile by username. */
    fun loadPublicProfile(username: String) {
        _publicProfileLoading.value = true
        _publicProfileError.value = null
        _publicProfile.value = null
        viewModelScope.launch {
            val result = runCatching { repo.getPublicProfile(username) }
            result.onSuccess { profile ->
                _publicProfile.value = profile
                if (profile != null) {
                    _followStatus.value = repo.getFollowStatus(profile.id)
                }
            }
            result.onFailure {
                _publicProfileError.value = it.message ?: "Failed to load profile"
                Sentry.captureException(it)
            }
            _publicProfileLoading.value = false
        }
    }

    /** Follows a user (immediate — no pending/approval flow). */
    fun followUser(targetUserId: String) {
        _followLoading.value = true
        viewModelScope.launch {
            runCatching { repo.follow(targetUserId) }
                .onSuccess {
                    _followStatus.value = "following"
                    val current = _publicProfile.value
                    if (current != null) {
                        _publicProfile.value = current.copy(followerCount = current.followerCount + 1)
                    }
                    _followerCount.value = _followerCount.value + 1
                    pushSystemMessage("RELAY LINKED // FOLLOWING")
                }
                .onFailure { showTransientToast("Couldn't follow: ${it.message}") }
            _followLoading.value = false
        }
    }

    /** Unfollows a user. */
    fun unfollowUser(targetUserId: String) {
        _followLoading.value = true
        viewModelScope.launch {
            runCatching { repo.unfollow(targetUserId) }
                .onSuccess {
                    _followStatus.value = "none"
                    val current = _publicProfile.value
                    if (current != null && current.followerCount > 0) {
                        _publicProfile.value = current.copy(followerCount = current.followerCount - 1)
                    }
                    if (_followerCount.value > 0) _followerCount.value = _followerCount.value - 1
                    pushSystemMessage("RELAY SEVERED // LINK CLOSED")
                }
                .onFailure { showTransientToast("Couldn't unfollow: ${it.message}") }
            _followLoading.value = false
        }
    }

    // ── Social: Share URL (methods) ───────────────────────────────────────

    fun openShareUrlSheet() {
        _showShareUrlSheet.value = true
        loadShareRecipients()
    }

    fun closeShareUrlSheet() {
        _showShareUrlSheet.value = false
    }

    private fun loadShareRecipients(query: String? = null) {
        viewModelScope.launch {
            _shareRecipientsLoading.value = true
            runCatching {
                _shareRecipients.value = repo.getShareRecipients(query)
            }
            _shareRecipientsLoading.value = false
        }
    }

    /** Shares the current URL with another user. */
    fun shareUrlWithUser(recipientId: String) {
        val loaded = _state.value as? RoamState.Loaded ?: return
        viewModelScope.launch {
            runCatching { repo.shareUrl(recipientId, loaded.roamUrl.id, loaded.roamUrl.url) }
                .onSuccess {
                    showTransientToast("Sent!")
                    pushSystemMessage("SIGNAL RELAYED TO CONTACT")
                    closeShareUrlSheet()
                }
                .onFailure { showTransientToast("Couldn't send: ${it.message}") }
        }
    }

    // ── Social: User search ────────────────────────────────────────────────

    fun searchUsers(query: String) {
        if (query.isBlank()) {
            _userSearchResults.value = emptyList()
            return
        }
        viewModelScope.launch {
            _userSearchLoading.value = true
            runCatching { _userSearchResults.value = repo.searchUsers(query) }
            _userSearchLoading.value = false
        }
    }

    // ── Activity feed ──────────────────────────────────────────────────────

    fun loadActivityFeed() {
        viewModelScope.launch {
            _activityFeedLoading.value = true
            _activityFeedError.value = null
            runCatching { _activityFeed.value = repo.getActivityFeed() }
                .onFailure { _activityFeedError.value = it.message ?: "Failed to load activity" }
            _activityFeedLoading.value = false
        }
    }

    // ── Web navigation with auto sign-in ──────────────────────────────────

    /**
     * Navigates the WebView to [url], automatically injecting the Supabase
     * session cookie if the URL is on roamtheweb.app so the user is signed in.
     */
    fun navigateToWeb(url: String) {
        if (url.contains("roamtheweb.app")) {
            app.roam.android.util.WebAuthUtil.injectSession()
        }
        navigateTo(url)
    }

    /** Returns the current user's public profile URL. */
    fun getOwnProfileUrl(): String {
        val username = _profile.value?.username ?: return "https://roamtheweb.app"
        return "https://roamtheweb.app/u/$username"
    }

    /** Sets the username that should be navigated to when MainScreen loads (from deep link). */
    fun setPendingProfileUsername(username: String) {
        _pendingProfileUsername.value = username
    }

    fun consumePendingProfileUsername(): String? {
        val u = _pendingProfileUsername.value
        _pendingProfileUsername.value = null
        return u
    }

    private val _pendingProfileUsername = MutableStateFlow<String?>(null)

    /** Copies the current user's profile URL to clipboard (expects Context from UI layer). */
    fun copyProfileLink(context: Context) {
        val username = _profile.value?.username ?: return
        val url = "https://roamtheweb.app/u/$username"
        val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as android.content.ClipboardManager
        clipboard.setPrimaryClip(android.content.ClipData.newPlainText("profile link", url))
        showTransientToast("Profile link copied")
    }

    // ── Admin / Moderator ─────────────────────────────────────────────────────

    private val _adminQueue = MutableStateFlow<List<app.roam.android.model.AdminQueueItem>>(emptyList())
    val adminQueue: StateFlow<List<app.roam.android.model.AdminQueueItem>> = _adminQueue.asStateFlow()

    private val _adminQueueLoading = MutableStateFlow(false)
    val adminQueueLoading: StateFlow<Boolean> = _adminQueueLoading.asStateFlow()

    private val _adminReports = MutableStateFlow<List<app.roam.android.model.AdminReportItem>>(emptyList())
    val adminReports: StateFlow<List<app.roam.android.model.AdminReportItem>> = _adminReports.asStateFlow()

    private val _adminReportsLoading = MutableStateFlow(false)
    val adminReportsLoading: StateFlow<Boolean> = _adminReportsLoading.asStateFlow()

    private val _adminQueueError = MutableStateFlow<String?>(null)
    val adminQueueError: StateFlow<String?> = _adminQueueError.asStateFlow()

    private val _adminStats = MutableStateFlow<app.roam.android.model.AdminStats?>(null)
    val adminStats: StateFlow<app.roam.android.model.AdminStats?> = _adminStats.asStateFlow()

    private val _adminActionLoading = MutableStateFlow(false)
    val adminActionLoading: StateFlow<Boolean> = _adminActionLoading.asStateFlow()

    fun loadAdminQueue() {
        viewModelScope.launch {
            _adminQueueLoading.value = true
            runCatching { _adminQueue.value = repo.getAdminQueue() }
                .onFailure { e ->
                    _adminQueueError.value = e.message ?: "Failed to load queue"
                    Sentry.captureException(e)
                }
                .onSuccess { _adminQueueError.value = null }
            _adminQueueLoading.value = false
        }
    }

    fun loadAdminStats() {
        viewModelScope.launch {
            runCatching { _adminStats.value = repo.getAdminStats() }
                .onFailure { e -> Sentry.captureException(e) }
        }
    }

    fun loadAdminReports() {
        viewModelScope.launch {
            _adminReportsLoading.value = true
            runCatching { _adminReports.value = repo.getAdminReports() }
                .onFailure { e -> Sentry.captureException(e) }
            _adminReportsLoading.value = false
        }
    }

    fun approveSubmission(id: String) {
        viewModelScope.launch {
            _adminActionLoading.value = true
            val result = repo.approveSubmission(id)
            _adminActionLoading.value = false
            if (result.ok) {
                loadAdminQueue()
                loadAdminStats()
                pushSystemMessage("SUBMISSION APPROVED // ARCHIVE GREW")
            } else {
                showTransientToast(result.error ?: "Failed to approve")
            }
        }
    }

    fun rejectSubmission(id: String) {
        viewModelScope.launch {
            _adminActionLoading.value = true
            val result = repo.rejectSubmission(id)
            _adminActionLoading.value = false
            if (result.ok) {
                loadAdminQueue()
                loadAdminStats()
                pushSystemMessage("SUBMISSION REJECTED // FILED AWAY")
            } else {
                showTransientToast(result.error ?: "Failed to reject")
            }
        }
    }

    fun restoreReportedLink(urlId: String) {
        viewModelScope.launch {
            _adminActionLoading.value = true
            val result = repo.restoreReportedLink(urlId)
            _adminActionLoading.value = false
            if (result.ok) {
                loadAdminReports()
                pushSystemMessage("LINK RESTORED TO THE WIRE")
            } else {
                showTransientToast(result.error ?: "Failed to restore")
            }
        }
    }

    fun deleteReportedLink(urlId: String) {
        viewModelScope.launch {
            _adminActionLoading.value = true
            val result = repo.deleteReportedLink(urlId)
            _adminActionLoading.value = false
            if (result.ok) {
                loadAdminReports()
                pushSystemMessage("LINK BURNED // REMOVED")
            } else {
                showTransientToast(result.error ?: "Failed to delete")
            }
        }
    }

    override fun onCleared() {
        super.onCleared()
        sessionStatusJob?.cancel()
        connectivityJob?.cancel()
        streamJob?.cancel()
        prefetchJob?.cancel()
        roamJob?.cancel()
    }

}

/**
 * True when a submit-url failure deserves a Sentry warning. 400 is submit-url's
 * input validation (not a URL, or not http/https), 422 is Safe Browsing and 429
 * the hourly cap; each is an expected answer that the toast already carries, and
 * reporting them turned a typo into an error group (ROAM-ANDROID-19 / #182).
 */
internal fun shouldReportSubmitFailure(httpStatus: Int?): Boolean =
    httpStatus != 400 && httpStatus != 422 && httpStatus != 429

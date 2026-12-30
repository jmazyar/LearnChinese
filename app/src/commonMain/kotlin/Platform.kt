package io.github.jmazyar.learnchinese

import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.text.font.FontFamily
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.flow.Flow
import kotlinx.serialization.DeserializationStrategy

// What each platform (Android, web) provides: bundled files, stored settings, audio, and a few
// small functions. The implementations are in androidMain (AndroidPlatform.kt) and wasmJsMain.

// ---- Bundled files ----

/** The app's bundled files (`app/src/main/assets`). Paths are relative to it, e.g. `course/course.json`. */
interface Assets {
    /** The whole file as UTF-8 text; throws if it is missing. */
    suspend fun readText(path: String): String

    /** The whole file; throws if it is missing. */
    suspend fun readBytes(path: String): ByteArray

    /** Reads the file line by line; throws if it is missing. Android streams it instead of holding one big string. */
    suspend fun <T> readLines(path: String, read: (Sequence<String>) -> T): T = read(readText(path).lineSequence())

    /** Decodes a JSON file; throws if it is missing or malformed. Android streams it. */
    suspend fun <T> readJson(path: String, deserializer: DeserializationStrategy<T>): T =
        ContentJson.json.decodeFromString(deserializer, readText(path))

    /** True if the file exists. */
    suspend fun exists(path: String): Boolean = runCatching { readBytes(path) }.isSuccess
}

// ---- Stored settings and progress ----

enum class PrefType { BOOLEAN, INT, FLOAT, STRING, STRING_SET }

/** A typed key of a [KeyValueStore]. On Android these are the DataStore preference keys of the same name. */
class PrefKey<T : Any>(val name: String, val type: PrefType)

fun booleanKey(name: String) = PrefKey<Boolean>(name, PrefType.BOOLEAN)
fun intKey(name: String) = PrefKey<Int>(name, PrefType.INT)
fun floatKey(name: String) = PrefKey<Float>(name, PrefType.FLOAT)
fun stringKey(name: String) = PrefKey<String>(name, PrefType.STRING)
fun stringSetKey(name: String) = PrefKey<Set<String>>(name, PrefType.STRING_SET)

/** Stored values by key name: Boolean, Int, Float, String or Set<String>. */
class Prefs(private val values: Map<String, Any>) {
    @Suppress("UNCHECKED_CAST")
    operator fun <T : Any> get(key: PrefKey<T>): T? = values[key.name] as T?

    fun asMap(): Map<String, Any> = values
}

/** A copy of the stored values that [KeyValueStore.edit] changes; it records each change for the store. */
class MutablePrefs(initial: Map<String, Any>) {
    /** One changed key; [value] null means removed. */
    class Change(val key: PrefKey<*>, val value: Any?)

    private val values = initial.toMutableMap()
    private val changed = LinkedHashMap<String, Change>()

    /** The changes in the order made (the last one per key). */
    val changes: Collection<Change> get() = changed.values

    @Suppress("UNCHECKED_CAST")
    operator fun <T : Any> get(key: PrefKey<T>): T? = values[key.name] as T?

    operator fun <T : Any> set(key: PrefKey<T>, value: T) {
        values[key.name] = value
        changed[key.name] = Change(key, value)
    }

    fun remove(key: PrefKey<*>) {
        values.remove(key.name)
        changed[key.name] = Change(key, null)
    }

    fun asMap(): Map<String, Any> = values
}

/** Small typed values stored on the device (progress and settings). */
interface KeyValueStore {
    /** The stored values, updated after every edit; an unreadable store counts as empty. */
    val data: Flow<Prefs>

    /** Changes values atomically: [transform] reads and changes a copy, which is then stored. */
    suspend fun edit(transform: (MutablePrefs) -> Unit)
}

// ---- Audio ----

/**
 * The platform's low-level audio, used by [AudioPlayer] (which holds the shared logic: what to
 * play, sequences and pauses). Called on the main thread.
 */
interface AudioEngine {
    /**
     * Recording paths by path without extension, e.g. `generated/audio/words/你好` →
     * `generated/audio/words/你好.mp3`, for `generated/audio/syllables` and `generated/audio/words`.
     * Empty until known; Android lists the folders on first use.
     */
    val recordings: Map<String, String>

    /** Loads [recordings] ahead of time; called once, in the background, when the app starts. */
    suspend fun preload()

    /** True while a recording or speech is playing or about to start. */
    val isBusy: Boolean

    /**
     * Starts one recording (an asset path), replacing the one playing; false if it cannot be
     * played. [onDone] runs on the main thread when it ends (also after a playback error).
     */
    fun playClip(path: String, onDone: () -> Unit = {}): Boolean

    /** Speaks Chinese [text] with text-to-speech, replacing speech that is playing. */
    fun speak(text: String)

    /** Stops speech, and drops speech still waiting for the engine to start. */
    fun stopSpeech()

    /** Stops the recording and the speech. */
    fun stopAll()
}

// ---- Small platform functions ----

/** For blocking work such as reading files: Dispatchers.IO on Android. */
expect val ioDispatcher: CoroutineDispatcher

/** Today's date in the device's time zone, as days since 1970-01-01 (like LocalDate.toEpochDay()). */
expect fun todayEpochDay(): Long

/** True for Chinese characters (Unicode script Han). */
expect fun Char.isHan(): Boolean

/** Decodes a PNG (or another bundled image format); null if it can't be decoded. */
expect fun decodeImage(bytes: ByteArray): ImageBitmap?

/** Logs a failure that is not shown to the user. */
expect fun logWarning(message: String, error: Throwable)

/** The platform's back handling, used by [BackHandler]. */
@Composable
expect fun PlatformBackHandler(enabled: Boolean, onBack: () -> Unit)

/** Handles the system back gesture or button while [enabled]. */
@Composable
fun BackHandler(enabled: Boolean = true, onBack: () -> Unit) = PlatformBackHandler(enabled, onBack)

// ---- What a platform adds to the shared UI ----

/** Extras a platform passes to [App]. Android uses the defaults, so the app behaves as it always has. */
class PlatformUi(
    /** The font of every text style (the web canvas cannot use the browser's fonts); null keeps the platform's own. */
    val fontFamily: FontFamily? = null,
    /**
     * True where system back does not pop the navigation by itself (the web, through browser history):
     * the app then handles it with a [BackHandler]. Android's NavHost already does, so it stays false there.
     */
    val navigationBack: Boolean = false,
    /** More settings on the About page, below the text size (none at the moment). */
    val settings: (@Composable (AppContainer) -> Unit)? = null,
)

// ---- Dates ----

/** ISO dates (`2024-05-31`) and epoch days (days since 1970-01-01), as stored for the streak. */
object EpochDays {
    private val ISO = Regex("""(\d{4})-(\d{2})-(\d{2})""")

    /** The epoch day of an ISO date; null if [text] is not a valid date. */
    fun parse(text: String): Long? {
        val match = ISO.matchEntire(text) ?: return null
        val (y, m, d) = match.destructured
        val year = y.toInt()
        val month = m.toInt()
        val day = d.toInt()
        if (month !in 1..12 || day !in 1..daysInMonth(year, month)) return null
        return fromCivil(year, month, day)
    }

    /** The ISO date of an epoch day, like LocalDate.toString() for years 0 to 9999. */
    fun format(epochDay: Long): String {
        val (year, month, day) = toCivil(epochDay)
        return year.toString().padStart(4, '0') + "-" + month.toString().padStart(2, '0') + "-" + day.toString().padStart(2, '0')
    }

    private fun isLeap(year: Int) = year % 4 == 0 && (year % 100 != 0 || year % 400 == 0)

    private fun daysInMonth(year: Int, month: Int) = when (month) {
        2 -> if (isLeap(year)) 29 else 28
        4, 6, 9, 11 -> 30
        else -> 31
    }

    // Howard Hinnant's days_from_civil / civil_from_days (proleptic Gregorian calendar).
    private fun fromCivil(year: Int, month: Int, day: Int): Long {
        val y = (if (month <= 2) year - 1 else year).toLong()
        val era = (if (y >= 0) y else y - 399) / 400
        val yoe = y - era * 400
        val doy = (153 * (month + if (month > 2) -3 else 9) + 2) / 5 + day - 1
        val doe = yoe * 365 + yoe / 4 - yoe / 100 + doy
        return era * 146097 + doe - 719468
    }

    private fun toCivil(epochDay: Long): Triple<Int, Int, Int> {
        val z = epochDay + 719468
        val era = (if (z >= 0) z else z - 146096) / 146097
        val doe = z - era * 146097
        val yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365
        val doy = doe - (365 * yoe + yoe / 4 - yoe / 100)
        val mp = (5 * doy + 2) / 153
        val day = (doy - (153 * mp + 2) / 5 + 1).toInt()
        val month = (if (mp < 10) mp + 3 else mp - 9).toInt()
        val year = (yoe + era * 400 + if (month <= 2) 1 else 0).toInt()
        return Triple(year, month, day)
    }
}

// ---- Text helpers that replace JVM-only calls ----

/** Percent-encodes [text] for a navigation route argument, like Android's Uri.encode (UTF-8; keeps A-Z a-z 0-9 and _-!.~'()*). */
fun encodeRouteArg(text: String): String = buildString {
    for (byte in text.encodeToByteArray()) {
        val b = byte.toInt() and 0xFF
        val c = b.toChar()
        if (b < 0x80 && (c in 'A'..'Z' || c in 'a'..'z' || c in '0'..'9' || c in "_-!.~'()*")) {
            append(c)
        } else {
            append('%')
            append(HEX_DIGITS[b shr 4])
            append(HEX_DIGITS[b and 0xF])
        }
    }
}

private const val HEX_DIGITS = "0123456789ABCDEF"

/** The Unicode code points of [text] (surrogate pairs joined). */
fun codePoints(text: String): List<Int> {
    val points = ArrayList<Int>(text.length)
    var i = 0
    while (i < text.length) {
        val c = text[i]
        if (c.isHighSurrogate() && i + 1 < text.length && text[i + 1].isLowSurrogate()) {
            points += 0x10000 + ((c.code - 0xD800) shl 10) + (text[i + 1].code - 0xDC00)
            i += 2
        } else {
            points += c.code
            i++
        }
    }
    return points
}

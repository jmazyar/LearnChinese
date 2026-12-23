package io.github.jmazyar.learnchinese

import android.app.Application
import android.content.Context
import android.media.MediaPlayer
import android.speech.tts.TextToSpeech
import androidx.datastore.preferences.core.MutablePreferences
import androidx.datastore.preferences.core.booleanPreferencesKey
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.intPreferencesKey
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.core.stringSetPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import java.time.LocalDate
import java.util.Locale
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.decodeFromString
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json

// Data layer: course models, content loading, progress, audio, and the app-wide container.
// Course content lives in app/src/main/assets/course as JSON; see the README for the format.

@Serializable
data class Course(val units: List<CourseUnit>)

@Serializable
data class CourseUnit(
    val id: String,
    val title: String,
    val description: String = "",
    val lessons: List<LessonRef>,
)

@Serializable
data class LessonRef(val id: String, val title: String, val file: String)

@Serializable
data class Lesson(
    val id: String,
    val title: String,
    val intro: List<IntroCard> = emptyList(),
    val exercises: List<Exercise>,
)

/** A short explanation shown before the exercises. [image] is an emoji or an asset path. */
@Serializable
data class IntroCard(
    val hanzi: String? = null,
    val pinyin: String? = null,
    val english: String? = null,
    val image: String? = null,
    val audio: String? = null,
    val note: String? = null,
)

/** Every exercise may carry an optional `explain` note, shown after the answer. */
@Serializable
sealed class Exercise

/** Pick the right option for a prompt (meaning of a word, or the character for a meaning). */
@Serializable
@SerialName("choice")
data class ChoiceExercise(
    val prompt: String,
    val pinyin: String? = null,
    val image: String? = null,
    val speak: String? = null,
    val audio: String? = null,
    val instruction: String = "Select the correct meaning",
    val options: List<String>,
    val answer: Int,
    val explain: String? = null,
) : Exercise()

/** Hear a word and pick it. */
@Serializable
@SerialName("listen")
data class ListenExercise(
    val speak: String,
    val audio: String? = null,
    val instruction: String = "What do you hear?",
    val options: List<String>,
    val answer: Int,
    val explain: String? = null,
) : Exercise()

/** Hear a syllable and pick its tone. [pinyin] is numbered, e.g. `ma3`. */
@Serializable
@SerialName("tone")
data class ToneExercise(
    val pinyin: String,
    val hanzi: String? = null,
    val audio: String? = null,
    val explain: String? = null,
) : Exercise()

/** Build the Chinese sentence for [english] from word tiles. */
@Serializable
@SerialName("arrange")
data class ArrangeExercise(
    val english: String,
    val answer: List<String>,
    val distractors: List<String> = emptyList(),
    val explain: String? = null,
) : Exercise()

/** Write a character stroke by stroke. */
@Serializable
@SerialName("write")
data class WriteExercise(
    val character: String,
    val pinyin: String? = null,
    val english: String? = null,
    val explain: String? = null,
) : Exercise()

/** Stroke outlines (SVG paths) and median lines of one character, from Make Me a Hanzi. */
@Serializable
// Medians are [x, y] points; a few characters in the source data use decimals (e.g. 懂), so Float.
data class CharStrokes(val strokes: List<String>, val medians: List<List<List<Float>>>)

object ContentJson {
    val json = Json {
        ignoreUnknownKeys = true
        classDiscriminator = "type"
    }
}

/** Reads bundled content from the APK's assets. Call from a background thread. */
class ContentRepository(private val context: Context) {
    @Volatile private var course: Course? = null

    fun course(): Course =
        course ?: ContentJson.json.decodeFromString<Course>(readAsset("course/course.json")).also { course = it }

    fun lesson(id: String): Lesson {
        val ref = course().units.flatMap { it.lessons }.first { it.id == id }
        return ContentJson.json.decodeFromString(readAsset("course/${ref.file}"))
    }

    @Volatile private var vocabulary: List<Word>? = null

    /** Every word taught in the course, in course order. */
    fun vocabulary(): List<Word> = vocabulary ?: course().units.flatMap { it.lessons }
        .flatMap { ref -> runCatching { Scheduler.wordsOf(lesson(ref.id)) }.getOrDefault(emptyList()) }
        .distinctBy { it.hanzi }
        .also { vocabulary = it }

    /** Stroke data generated in CI; empty if missing. */
    fun strokes(): Map<String, CharStrokes> = try {
        ContentJson.json.decodeFromString(readAsset("generated/strokes.json"))
    } catch (e: Exception) {
        // Missing or malformed data must never crash the app: the writing screens show a message instead.
        emptyMap()
    }

    /** The CC-CEDICT dictionary generated in CI; null if missing. */
    fun dictionary(): Dictionary? = try {
        context.assets.open("generated/cedict.tsv").bufferedReader().useLines { Dictionary.parse(it) }
    } catch (e: Exception) {
        null
    }

    private fun readAsset(path: String): String = context.assets.open(path).bufferedReader().use { it.readText() }
}

data class Progress(val completed: Set<String> = emptySet(), val xp: Int = 0, val streak: Int = 0)

private val Context.progressStore by preferencesDataStore(name = "progress")

/** Completed lessons, XP and the daily streak, stored on the device. */
class ProgressRepository(private val context: Context) {
    private val completedKey = stringSetPreferencesKey("completed_lessons")
    private val xpKey = intPreferencesKey("xp")
    private val streakKey = intPreferencesKey("streak")
    private val lastDayKey = stringPreferencesKey("last_day")

    private val deckKey = stringPreferencesKey("review_deck")
    private val seenTipsKey = stringSetPreferencesKey("seen_tips")
    private val soundKey = booleanPreferencesKey("sound_effects")

    val progress: Flow<Progress> = context.progressStore.data.map { p ->
        val last = p[lastDayKey]?.let(LocalDate::parse)
        val alive = last != null && !last.isBefore(LocalDate.now().minusDays(1))
        Progress(p[completedKey] ?: emptySet(), p[xpKey] ?: 0, if (alive) p[streakKey] ?: 0 else 0)
    }

    /** Learned words and their review schedule, keyed by hanzi. */
    val deck: Flow<Map<String, ReviewCard>> = context.progressStore.data.map { p -> decodeDeck(p[deckKey]) }

    /** Exercise kinds ([ExerciseKind.name]) whose "How this works" card was already shown. */
    val seenTips: Flow<Set<String>> = context.progressStore.data.map { p -> p[seenTipsKey] ?: emptySet() }

    /** Whether answer sound effects are on (default on). */
    val soundOn: Flow<Boolean> = context.progressStore.data.map { p -> p[soundKey] ?: true }

    suspend fun markTipSeen(kind: String) {
        context.progressStore.edit { p -> p[seenTipsKey] = (p[seenTipsKey] ?: emptySet()) + kind }
    }

    /** Shows every "How this works" card again. */
    suspend fun resetTips() {
        context.progressStore.edit { p -> p.remove(seenTipsKey) }
    }

    suspend fun setSoundOn(on: Boolean) {
        context.progressStore.edit { p -> p[soundKey] = on }
    }

    suspend fun completeLesson(id: String, xp: Int, words: List<Word> = emptyList()) {
        context.progressStore.edit { p ->
            p[completedKey] = (p[completedKey] ?: emptySet()) + id
            if (words.isNotEmpty()) {
                p[deckKey] = encodeDeck(Scheduler.learn(decodeDeck(p[deckKey]), words, LocalDate.now().toEpochDay()))
            }
            addXp(p, xp)
        }
    }

    /** XP and streak for a finished review; reviews are not lessons on the path. */
    suspend fun completeReview(xp: Int) {
        context.progressStore.edit { p -> addXp(p, xp) }
    }

    /** Records one answer for the given words; words not in the deck are ignored. */
    suspend fun recordAnswer(words: Collection<String>, correct: Boolean) {
        if (words.isEmpty()) return
        context.progressStore.edit { p ->
            val deck = decodeDeck(p[deckKey])
            if (words.any { it in deck }) {
                p[deckKey] = encodeDeck(Scheduler.record(deck, words, correct, LocalDate.now().toEpochDay()))
            }
        }
    }

    private fun addXp(p: MutablePreferences, xp: Int) {
        p[xpKey] = (p[xpKey] ?: 0) + xp
        val today = LocalDate.now()
        val last = p[lastDayKey]?.let(LocalDate::parse)
        p[streakKey] = when (last) {
            today -> p[streakKey] ?: 1
            today.minusDays(1) -> (p[streakKey] ?: 0) + 1
            else -> 1
        }
        p[lastDayKey] = today.toString()
    }

    private fun decodeDeck(text: String?): Map<String, ReviewCard> =
        if (text.isNullOrEmpty()) {
            emptyMap()
        } else {
            runCatching { ContentJson.json.decodeFromString<List<ReviewCard>>(text) }.getOrDefault(emptyList())
                .associateBy { it.word.hanzi }
        }

    private fun encodeDeck(deck: Map<String, ReviewCard>): String = ContentJson.json.encodeToString(deck.values.toList())
}

/**
 * Plays pronunciations. Bundled recordings are used first:
 *  - an explicit asset path from the lesson,
 *  - `generated/audio/words/<hanzi>.<ext>` for words and sentences,
 *  - `generated/audio/syllables/<pinyin>.<ext>` (numbered, ü written v, e.g. `ma3`, `lv4`) for single syllables.
 * Without a recording, the phone's text-to-speech engine speaks the Chinese text.
 */
class AudioPlayer(private val context: Context) : TextToSpeech.OnInitListener {
    private var tts: TextToSpeech? = null
    private var ttsReady = false
    private var ttsFailed = false
    private var pending: String? = null
    private var player: MediaPlayer? = null

    private val index: Map<String, String> by lazy {
        buildMap {
            for (dir in listOf("generated/audio/syllables", "generated/audio/words")) {
                context.assets.list(dir).orEmpty().forEach { name -> put("$dir/${name.substringBeforeLast('.')}", "$dir/$name") }
            }
        }
    }

    fun play(text: String, asset: String? = null, syllable: String? = null) {
        val path = asset ?: index["generated/audio/words/$text"] ?: syllable?.let { index["generated/audio/syllables/${audioSyllable(it)}"] }
        if (path != null && playAsset(path)) return
        speak(text)
    }

    private fun audioSyllable(numbered: String) = numbered.lowercase().replace("u:", "v").replace('ü', 'v')

    private fun playAsset(path: String): Boolean = try {
        context.assets.openFd(path).use { fd ->
            player?.release()
            player = MediaPlayer().apply {
                setDataSource(fd.fileDescriptor, fd.startOffset, fd.length)
                setOnCompletionListener { it.release(); if (player === it) player = null }
                prepare()
                start()
            }
        }
        true
    } catch (e: Exception) {
        // Missing, compressed or unplayable file: fall back to text-to-speech.
        player?.release()
        player = null
        false
    }

    private fun speak(text: String) {
        val engine = tts
        when {
            // With no TTS engine, onInit(ERROR) may run inside the constructor, before `tts` is set.
            engine == null || ttsFailed -> {
                engine?.shutdown()
                ttsReady = false
                ttsFailed = false
                pending = text
                tts = TextToSpeech(context, this)
            }
            !ttsReady -> pending = text
            else -> engine.speak(text, TextToSpeech.QUEUE_FLUSH, null, "speak")
        }
    }

    override fun onInit(status: Int) {
        if (status == TextToSpeech.SUCCESS) {
            tts?.setLanguage(Locale.SIMPLIFIED_CHINESE)
            ttsReady = true
            pending?.let { tts?.speak(it, TextToSpeech.QUEUE_FLUSH, null, "speak") }
        } else {
            ttsFailed = true // retried on the next speak()
        }
        pending = null
    }
}

/** App-wide objects, created once in [LearnChineseApp]. */
class AppContainer(context: Context) {
    private val appContext = context.applicationContext
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    val content = ContentRepository(appContext)
    val progress = ProgressRepository(appContext)
    val audio = AudioPlayer(appContext)
    val sounds = SoundEffects()
    val strokes: Deferred<Map<String, CharStrokes>> = scope.async(start = CoroutineStart.LAZY) { content.strokes() }
    val dictionary: Deferred<Dictionary?> = scope.async(start = CoroutineStart.LAZY) { content.dictionary() }
}

class LearnChineseApp : Application() {
    lateinit var container: AppContainer
        private set

    override fun onCreate() {
        super.onCreate()
        container = AppContainer(this)
    }
}

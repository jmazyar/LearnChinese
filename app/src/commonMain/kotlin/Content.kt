package io.github.jmazyar.learnchinese

import android.app.Application
import android.content.Context
import android.media.MediaPlayer
import android.os.Handler
import android.os.Looper
import android.speech.tts.TextToSpeech
import android.util.Log
import androidx.datastore.preferences.core.MutablePreferences
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.booleanPreferencesKey
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.emptyPreferences
import androidx.datastore.preferences.core.floatPreferencesKey
import androidx.datastore.preferences.core.intPreferencesKey
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.core.stringSetPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import java.io.IOException
import java.time.LocalDate
import java.util.Locale
import kotlinx.coroutines.CoroutineExceptionHandler
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.decodeFromString
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.decodeFromStream

// Data layer: course models, content loading, progress, audio, and the app-wide container.
// Course content lives in app/src/main/assets/course as JSON; see the README for the format.

/** A group of units for one stage of learning, e.g. Beginner (HSK 1). Units point to it by [id]. */
@Serializable
data class CourseLevel(val id: String, val title: String, val subtitle: String = "", val description: String = "")

@Serializable
data class Course(val levels: List<CourseLevel> = emptyList(), val units: List<CourseUnit>)

@Serializable
data class CourseUnit(
    val id: String,
    val title: String,
    val description: String = "",
    val lessons: List<LessonRef>,
    /** The [CourseLevel.id] this unit belongs to; empty for none. */
    val level: String = "",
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

    @Volatile private var lessonFiles: Map<String, String>? = null

    /** The lesson with [id]; throws if there is none or its file can't be read. */
    fun lesson(id: String): Lesson {
        val files = lessonFiles ?: course().units.flatMap { it.lessons }.associate { it.id to it.file }.also { lessonFiles = it }
        val file = requireNotNull(files[id]) { "No lesson $id in the course" }
        return ContentJson.json.decodeFromString(readAsset("course/$file"))
    }

    @Volatile private var vocabulary: List<Word>? = null

    /** Every word taught in the course, in course order. */
    fun vocabulary(): List<Word> = vocabulary ?: course().units.flatMap { it.lessons }
        .flatMap { ref -> runCatching { Scheduler.wordsOf(lesson(ref.id)) }.getOrDefault(emptyList()) }
        .distinctBy { it.hanzi }
        .also { vocabulary = it }

    /** Stroke data generated in CI; empty if missing. Streamed, so the large file is never held as one string. */
    @OptIn(ExperimentalSerializationApi::class)
    fun strokes(): Map<String, CharStrokes> = try {
        context.assets.open("generated/strokes.json").buffered().use {
            ContentJson.json.decodeFromStream<Map<String, CharStrokes>>(it)
        }
    } catch (e: Exception) {
        // Missing or malformed data must never crash the app: the writing screens show a message instead.
        emptyMap()
    }

    /** The CC-CEDICT dictionary generated in CI; null if missing. */
    fun dictionary(): Dictionary? = try {
        val common = commonWords()
        context.assets.open("generated/cedict.tsv").bufferedReader().useLines { Dictionary.parse(it, common) }
    } catch (e: Exception) {
        null
    }

    /** Words with a recording (HSK words and course texts), which the dictionary ranks first; empty if missing. */
    private fun commonWords(): Set<String> = try {
        context.assets.open("generated/audio/words.tsv").bufferedReader().useLines { lines ->
            lines.map { it.substringBefore('\t').trim() }.filter { it.isNotEmpty() }.toHashSet()
        }
    } catch (e: Exception) {
        emptySet()
    }

    private fun readAsset(path: String): String = context.assets.open(path).bufferedReader().use { it.readText() }
}

data class Progress(val completed: Set<String> = emptySet(), val xp: Int = 0, val streak: Int = 0)

/** The app's text size steps, as factors on top of the phone's font size. */
object TextScale {
    val STEPS = listOf(0.85f, 1f, 1.15f, 1.3f, 1.5f, 1.75f)

    fun clamp(scale: Float): Float = STEPS.minByOrNull { kotlin.math.abs(it - scale) } ?: 1f

    /** The next step up (+1) or down (-1), staying within the steps. */
    fun step(scale: Float, direction: Int): Float {
        val i = STEPS.indexOf(clamp(scale))
        return STEPS[(i + direction).coerceIn(0, STEPS.lastIndex)]
    }

    fun percent(scale: Float): Int = kotlin.math.round(clamp(scale) * 100).toInt()
}

private val Context.progressStore by preferencesDataStore(name = "progress")

/** Completed lessons, XP and the daily streak, stored on the device. */
class ProgressRepository(private val context: Context) {
    private val completedKey = stringSetPreferencesKey("completed_lessons")
    private val xpKey = intPreferencesKey("xp")
    private val streakKey = intPreferencesKey("streak")
    private val lastDayKey = stringPreferencesKey("last_day")

    private val deckKey = stringPreferencesKey("review_deck")
    private val savedKey = stringPreferencesKey("saved_words")
    private val seenTipsKey = stringSetPreferencesKey("seen_tips")
    private val soundKey = booleanPreferencesKey("sound_effects")
    private val textScaleKey = floatPreferencesKey("text_scale")
    private val finishedStoriesKey = stringSetPreferencesKey("finished_stories")

    /** The stored preferences; an unreadable file counts as empty rather than crashing the app. */
    private val data: Flow<Preferences> = context.progressStore.data.catch { e ->
        if (e is IOException) emit(emptyPreferences()) else throw e
    }

    val progress: Flow<Progress> = data.map { p ->
        val last = parseDay(p[lastDayKey])
        val alive = last != null && !last.isBefore(LocalDate.now().minusDays(1))
        Progress(p[completedKey] ?: emptySet(), p[xpKey] ?: 0, if (alive) p[streakKey] ?: 0 else 0)
    }

    /** Learned words and their review schedule, keyed by hanzi. */
    val deck: Flow<Map<String, ReviewCard>> = data.map { p -> decodeDeck(p[deckKey]) }

    /** Words saved from the dictionary (or stories) to practise, keyed by hanzi, oldest first. */
    val saved: Flow<Map<String, Word>> = data.map { p -> SavedWords.decode(p[savedKey]) }

    /** Exercise kinds ([ExerciseKind.name]) whose "How this works" card was already shown. */
    val seenTips: Flow<Set<String>> = data.map { p -> p[seenTipsKey] ?: emptySet() }

    /** How far each unfinished lesson with a saved session is (0 to 1), by lesson id. */
    val sessionProgress: Flow<Map<String, Float>> = data.map { p ->
        p.asMap().entries.mapNotNull { (key, value) ->
            val id = key.name.removePrefix(SESSION_PREFIX)
            if (id == key.name || value !is String) null else SessionSnapshots.decode(value)?.let { id to it.progress }
        }.toMap()
    }

    /** Whether answer sound effects are on (default on). */
    val soundOn: Flow<Boolean> = data.map { p -> p[soundKey] ?: true }

    /** Text size for the whole app, as a factor on top of the phone's own font size (1 = normal). */
    val textScale: Flow<Float> = data.map { p -> TextScale.clamp(p[textScaleKey] ?: 1f) }

    /** Ids of the stories ([Story.id]) read to the end. */
    val finishedStories: Flow<Set<String>> = data.map { p -> p[finishedStoriesKey] ?: emptySet() }

    suspend fun markStoryFinished(id: String) {
        context.progressStore.edit { p -> p[finishedStoriesKey] = (p[finishedStoriesKey] ?: emptySet()) + id }
    }

    private fun sessionKey(lessonId: String) = stringPreferencesKey(SESSION_PREFIX + lessonId)

    /** The saved unfinished run of a lesson, or null. */
    suspend fun savedSession(lessonId: String): SessionSnapshot? =
        data.first()[sessionKey(lessonId)]?.let(SessionSnapshots::decode)

    /**
     * Saves the run of a lesson; null clears it. [latest] is read inside the write, so when writes
     * from several coroutines finish out of order, the last one still stores the newest state.
     */
    suspend fun writeSession(lessonId: String, latest: () -> String?) {
        context.progressStore.edit { p ->
            val text = latest()
            if (text == null) {
                p.remove(sessionKey(lessonId))
            } else {
                p[sessionKey(lessonId)] = text
            }
        }
    }

    /**
     * Saves or unsaves a word. Saving also adds it to the review deck, due today, so it comes up
     * in the next review; unsaving keeps its review card.
     */
    suspend fun setSaved(word: Word, saved: Boolean) {
        context.progressStore.edit { p ->
            p[savedKey] = SavedWords.encode(SavedWords.updated(SavedWords.decode(p[savedKey]), word, saved))
            if (saved) {
                val today = LocalDate.now().toEpochDay()
                p[deckKey] = encodeDeck(Scheduler.learn(decodeDeck(p[deckKey]), listOf(word), today, firstReviewIn = 0))
            }
        }
    }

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

    suspend fun setTextScale(scale: Float) {
        context.progressStore.edit { p -> p[textScaleKey] = TextScale.clamp(scale) }
    }

    suspend fun completeLesson(id: String, xp: Int, words: List<Word> = emptyList()) {
        context.progressStore.edit { p ->
            p[completedKey] = (p[completedKey] ?: emptySet()) + id
            p.remove(sessionKey(id))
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
        val last = parseDay(p[lastDayKey])
        p[streakKey] = when (last) {
            today -> p[streakKey] ?: 1
            today.minusDays(1) -> (p[streakKey] ?: 0) + 1
            else -> 1
        }
        p[lastDayKey] = today.toString()
    }

    private fun parseDay(text: String?): LocalDate? = text?.let { runCatching { LocalDate.parse(it) }.getOrNull() }

    private fun decodeDeck(text: String?): Map<String, ReviewCard> =
        if (text.isNullOrEmpty()) {
            emptyMap()
        } else {
            runCatching { ContentJson.json.decodeFromString<List<ReviewCard>>(text) }.getOrDefault(emptyList())
                .associateBy { it.word.hanzi }
        }

    private fun encodeDeck(deck: Map<String, ReviewCard>): String = ContentJson.json.encodeToString(deck.values.toList())

    private companion object {
        const val SESSION_PREFIX = "lesson_session_"
    }
}

/**
 * Plays pronunciations. Bundled recordings are used first:
 *  - an explicit asset path from the lesson,
 *  - `generated/audio/words/<hanzi>.<ext>` for words and sentences,
 *  - `generated/audio/syllables/<pinyin>.<ext>` (numbered, ü written v, e.g. `ma3`, `lv4`) for single syllables,
 *    and chained one after another (after tone sandhi) for dictionary words and sentences without a recording.
 * Without a recording, the phone's text-to-speech engine speaks the Chinese text.
 */
class AudioPlayer(private val context: Context) : TextToSpeech.OnInitListener {
    private var tts: TextToSpeech? = null
    private var ttsReady = false
    private var ttsFailed = false
    private var pending: String? = null
    private var player: MediaPlayer? = null

    /** Recording paths by name without extension; listing the folders is slow, see [preload]. */
    private val index: Map<String, String> by lazy {
        buildMap {
            for (dir in listOf("generated/audio/syllables", "generated/audio/words")) {
                context.assets.list(dir).orEmpty().forEach { name -> put("$dir/${name.substringBeforeLast('.')}", "$dir/$name") }
            }
        }
    }

    /** Lists the recordings ahead of time; call from a background thread. */
    fun preload() {
        index
    }

    /**
     * When true nothing is played, and turning it on stops what is playing. Lessons set this from
     * their sound toggle and clear it when they close, so other screens are not affected.
     */
    @Volatile
    var muted = false
        set(value) {
            field = value
            if (value) stop()
        }

    /**
     * True while a recording or speech is playing or about to start. Between the clips of a
     * sequence it is false for a moment ([SEQUENCE_GAP_MS]), so callers polling it should wait
     * for it to stay false. Call from the main thread.
     */
    val isBusy: Boolean
        get() = pending != null ||
            runCatching { player?.isPlaying == true }.getOrDefault(false) ||
            runCatching { tts?.isSpeaking == true }.getOrDefault(false)

    /** Stops any recording or speech that is playing. */
    fun stop() {
        cancelSequence()
        runCatching { player?.release() }
        player = null
        pending = null
        runCatching { tts?.stop() }
    }

    fun play(text: String, asset: String? = null, syllable: String? = null) {
        if (muted) return
        cancelSequence()
        val path = asset ?: index["generated/audio/words/$text"] ?: syllable?.let { index["generated/audio/syllables/${audioSyllable(it)}"] }
        if (path != null && playAsset(path)) return
        speak(text)
    }

    private fun audioSyllable(numbered: String) = numbered.lowercase().replace("u:", "v").replace('ü', 'v')

    private fun wordPath(text: String): String? = index["generated/audio/words/$text"]

    private fun syllablePath(numbered: String): String? = index["generated/audio/syllables/${audioSyllable(numbered)}"]

    /**
     * Pronounces a dictionary word: its own recording if there is one, otherwise its syllable
     * recordings chained after tone sandhi, otherwise text-to-speech. [numbered] is CC-CEDICT pinyin.
     */
    fun speakWord(text: String, numbered: String?) {
        if (muted) return
        if (numbered.isNullOrBlank() || wordPath(text) != null) {
            play(text)
            return
        }
        playClips(pronunciationPlan(listOf(text to numbered)) { false }, text)
    }

    /**
     * Pronounces dictionary-segmented text: each known word from its recording or its syllables,
     * all in one sequence. Unknown characters and Latin text are skipped; if nothing is playable,
     * the whole [text] goes to text-to-speech.
     */
    fun speakSentence(segments: List<Segment>, text: String) {
        if (muted) return
        if (wordPath(text.trim()) != null) {
            play(text.trim()) // the whole text has its own recording, e.g. a sentence from a lesson
            return
        }
        val plan = pronunciationPlan(segments.map { it.text to it.entry?.pinyin }) { wordPath(it) != null }
        playClips(plan, text)
    }

    private fun playClips(clips: List<Clip>, text: String) {
        playSequence(clips.mapNotNull(::clipPath), text)
    }

    private fun clipPath(clip: Clip): String? = when (clip) {
        is Clip.Word -> wordPath(clip.text)
        is Clip.Syllable -> syllablePath(clip.numbered)
    }

    /** True if [text] has its own word or sentence recording. */
    fun hasWord(text: String): Boolean = wordPath(text) != null

    /**
     * Plays [groups] of clips one after another (e.g. the playable parts of a tip), with a longer
     * pause between groups. Clips without a recording are skipped; if nothing plays, [fallbackText]
     * is spoken with text-to-speech. Call from the main thread.
     */
    fun playGroups(groups: List<List<Clip>>, fallbackText: String? = null) {
        if (muted) return
        val paths = mutableListOf<String>()
        val pauses = mutableSetOf<Int>()
        for (group in groups) {
            val clips = group.mapNotNull(::clipPath)
            if (clips.isEmpty()) continue
            if (paths.isNotEmpty()) pauses += paths.size
            paths += clips
        }
        cancelSequence()
        pending = null
        runCatching { tts?.stop() }
        playFrom(paths, 0, sequence, fallbackText, playedAny = false, pauses = pauses)
    }

    // Sequences run on the main thread: MediaPlayer callbacks arrive on the looper of the thread
    // that created the player (the UI thread here), and the gaps are posted to the main looper.
    private val handler = Handler(Looper.getMainLooper())
    /** Bumped by every new play or stop, so callbacks of an older sequence do nothing. */
    private var sequence = 0

    private fun cancelSequence() {
        sequence++
        handler.removeCallbacksAndMessages(null)
    }

    /**
     * Plays asset files one after another with a short gap. Missing or broken files are skipped;
     * if none plays, [fallbackText] is spoken with text-to-speech. Call from the main thread.
     */
    fun playSequence(paths: List<String>, fallbackText: String? = null) {
        if (muted) return
        cancelSequence()
        pending = null
        runCatching { tts?.stop() }
        playFrom(paths, 0, sequence, fallbackText, playedAny = false)
    }

    /** [pauses]: indexes of the paths that start a new group, played after [GROUP_GAP_MS] instead of [SEQUENCE_GAP_MS]. */
    private fun playFrom(
        paths: List<String>,
        start: Int,
        id: Int,
        fallbackText: String?,
        playedAny: Boolean,
        pauses: Set<Int> = emptySet(),
    ) {
        if (id != sequence || muted) return
        for (i in start until paths.size) {
            val next = i + 1
            val gap = if (next in pauses) GROUP_GAP_MS else SEQUENCE_GAP_MS
            val started = startAsset(paths[i]) { done ->
                done.release()
                if (player === done) player = null
                if (id == sequence) handler.postDelayed({ playFrom(paths, next, id, fallbackText, true, pauses) }, gap)
            }
            if (started) return
        }
        if (!playedAny && fallbackText != null) speak(fallbackText)
    }

    /** Starts one asset, replacing the current player; false if it cannot be played. */
    private fun startAsset(path: String, onDone: (MediaPlayer) -> Unit): Boolean {
        runCatching { player?.release() }
        player = null
        val mp = MediaPlayer()
        return try {
            context.assets.openFd(path).use { fd ->
                mp.setDataSource(fd.fileDescriptor, fd.startOffset, fd.length)
                // Without an error listener, a playback error also ends in onCompletion.
                mp.setOnCompletionListener { onDone(it) }
                mp.prepare()
                mp.start()
            }
            player = mp
            true
        } catch (e: Exception) {
            // Released here, so a file that fails to prepare does not leak its player.
            runCatching { mp.release() }
            false
        }
    }

    private fun playAsset(path: String): Boolean {
        runCatching { player?.release() }
        player = null
        // Built in a local first, so a failure releases this player instead of leaking it.
        val next = MediaPlayer()
        return try {
            context.assets.openFd(path).use { fd ->
                next.setDataSource(fd.fileDescriptor, fd.startOffset, fd.length)
            }
            next.setOnCompletionListener { it.release(); if (player === it) player = null }
            next.prepare()
            next.start()
            player = next
            true
        } catch (e: Exception) {
            // Missing, compressed or unplayable file: fall back to text-to-speech.
            runCatching { next.release() }
            false
        }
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

    private companion object {
        const val SEQUENCE_GAP_MS = 40L
        const val GROUP_GAP_MS = 450L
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
    /** For work that must outlive a screen, such as saving progress. A failed save is logged, never a crash. */
    val scope = CoroutineScope(
        SupervisorJob() + Dispatchers.IO + CoroutineExceptionHandler { _, e -> Log.w("LearnChinese", "Background task failed", e) },
    )
    val content = ContentRepository(appContext)
    val progress = ProgressRepository(appContext)
    val audio = AudioPlayer(appContext)
    val sounds = SoundEffects()
    val strokes: Deferred<Map<String, CharStrokes>> = scope.async(start = CoroutineStart.LAZY) { content.strokes() }
    val dictionary: Deferred<Dictionary?> = scope.async(start = CoroutineStart.LAZY) { content.dictionary() }

    init {
        scope.launch { audio.preload() }
    }
}

class LearnChineseApp : Application() {
    lateinit var container: AppContainer
        private set

    override fun onCreate() {
        super.onCreate()
        container = AppContainer(this)
    }
}

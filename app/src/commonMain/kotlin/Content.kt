package io.github.jmazyar.learnchinese

import kotlin.concurrent.Volatile
import kotlinx.coroutines.CoroutineExceptionHandler
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.decodeFromString
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.serializer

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

/** Reads the bundled content ([Assets]). Call from a background dispatcher ([ioDispatcher]). */
class ContentRepository(private val assets: Assets) {
    @Volatile private var course: Course? = null

    suspend fun course(): Course =
        course ?: ContentJson.json.decodeFromString<Course>(assets.readText("course/course.json")).also { course = it }

    @Volatile private var lessonFiles: Map<String, String>? = null

    /** The lesson with [id]; throws if there is none or its file can't be read. */
    suspend fun lesson(id: String): Lesson {
        val files = lessonFiles ?: course().units.flatMap { it.lessons }.associate { it.id to it.file }.also { lessonFiles = it }
        val file = requireNotNull(files[id]) { "No lesson $id in the course" }
        return ContentJson.json.decodeFromString<Lesson>(assets.readText("course/$file"))
    }

    @Volatile private var vocabulary: List<Word>? = null

    /** Every word taught in the course, in course order. */
    suspend fun vocabulary(): List<Word> = vocabulary ?: course().units.flatMap { it.lessons }
        .flatMap { ref -> runCatching { Scheduler.wordsOf(lesson(ref.id)) }.getOrDefault(emptyList()) }
        .distinctBy { it.hanzi }
        .also { vocabulary = it }

    /** Stroke data generated in CI; empty if missing. Streamed on Android, so the large file is never held as one string. */
    suspend fun strokes(): Map<String, CharStrokes> = try {
        assets.readJson("generated/strokes.json", serializer<Map<String, CharStrokes>>())
    } catch (e: Exception) {
        // Missing or malformed data must never crash the app: the writing screens show a message instead.
        emptyMap()
    }

    /** The CC-CEDICT dictionary generated in CI; null if missing. */
    suspend fun dictionary(): Dictionary? = try {
        val common = commonWords()
        assets.readLines("generated/cedict.tsv") { Dictionary.parse(it, common) }
    } catch (e: Exception) {
        null
    }

    /** Words with a recording (HSK words and course texts), which the dictionary ranks first; empty if missing. */
    private suspend fun commonWords(): Set<String> = try {
        assets.readLines("generated/audio/words.tsv") { lines ->
            lines.map { it.substringBefore('\t').trim() }.filter { it.isNotEmpty() }.toHashSet()
        }
    } catch (e: Exception) {
        emptySet()
    }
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

/**
 * Completed lessons, XP and the daily streak, stored on the device. The key names are those of the
 * Android DataStore file "progress", so they must not change.
 */
class ProgressRepository(private val store: KeyValueStore) {
    private val completedKey = stringSetKey("completed_lessons")
    private val xpKey = intKey("xp")
    private val streakKey = intKey("streak")
    private val lastDayKey = stringKey("last_day")

    private val deckKey = stringKey("review_deck")
    private val savedKey = stringKey("saved_words")
    private val seenTipsKey = stringSetKey("seen_tips")
    private val soundKey = booleanKey("sound_effects")
    private val textScaleKey = floatKey("text_scale")
    private val unlockAllKey = booleanKey("unlock_all")
    private val finishedStoriesKey = stringSetKey("finished_stories")

    /** The stored values; an unreadable store counts as empty rather than crashing the app. */
    private val data: Flow<Prefs> = store.data

    val progress: Flow<Progress> = data.map { p ->
        val last = parseDay(p[lastDayKey])
        val alive = last != null && last >= todayEpochDay() - 1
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
            val id = key.removePrefix(SESSION_PREFIX)
            if (id == key || value !is String) null else SessionSnapshots.decode(value)?.let { id to it.progress }
        }.toMap()
    }

    /** Whether answer sound effects are on (default on). */
    val soundOn: Flow<Boolean> = data.map { p -> p[soundKey] ?: true }

    /** Text size for the whole app, as a factor on top of the phone's own font size (1 = normal). */
    val textScale: Flow<Float> = data.map { p -> TextScale.clamp(p[textScaleKey] ?: 1f) }

    /** Whether every lesson can be opened without finishing the ones before it (default off). */
    val unlockAll: Flow<Boolean> = data.map { p -> p[unlockAllKey] ?: false }

    /** Ids of the stories ([Story.id]) read to the end. */
    val finishedStories: Flow<Set<String>> = data.map { p -> p[finishedStoriesKey] ?: emptySet() }

    suspend fun markStoryFinished(id: String) {
        store.edit { p -> p[finishedStoriesKey] = (p[finishedStoriesKey] ?: emptySet()) + id }
    }

    private fun sessionKey(lessonId: String) = stringKey(SESSION_PREFIX + lessonId)

    /** The saved unfinished run of a lesson, or null. */
    suspend fun savedSession(lessonId: String): SessionSnapshot? =
        data.first()[sessionKey(lessonId)]?.let(SessionSnapshots::decode)

    /**
     * Saves the run of a lesson; null clears it. [latest] is read inside the write, so when writes
     * from several coroutines finish out of order, the last one still stores the newest state.
     */
    suspend fun writeSession(lessonId: String, latest: () -> String?) {
        store.edit { p ->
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
        store.edit { p ->
            p[savedKey] = SavedWords.encode(SavedWords.updated(SavedWords.decode(p[savedKey]), word, saved))
            if (saved) {
                val today = todayEpochDay()
                p[deckKey] = encodeDeck(Scheduler.learn(decodeDeck(p[deckKey]), listOf(word), today, firstReviewIn = 0))
            }
        }
    }

    suspend fun markTipSeen(kind: String) {
        store.edit { p -> p[seenTipsKey] = (p[seenTipsKey] ?: emptySet()) + kind }
    }

    /** Shows every "How this works" card again. */
    suspend fun resetTips() {
        store.edit { p -> p.remove(seenTipsKey) }
    }

    suspend fun setSoundOn(on: Boolean) {
        store.edit { p -> p[soundKey] = on }
    }

    suspend fun setUnlockAll(on: Boolean) {
        store.edit { p -> p[unlockAllKey] = on }
    }

    suspend fun setTextScale(scale: Float) {
        store.edit { p -> p[textScaleKey] = TextScale.clamp(scale) }
    }

    suspend fun completeLesson(id: String, xp: Int, words: List<Word> = emptyList()) {
        store.edit { p ->
            p[completedKey] = (p[completedKey] ?: emptySet()) + id
            p.remove(sessionKey(id))
            if (words.isNotEmpty()) {
                p[deckKey] = encodeDeck(Scheduler.learn(decodeDeck(p[deckKey]), words, todayEpochDay()))
            }
            addXp(p, xp)
        }
    }

    /** XP and streak for a finished review; reviews are not lessons on the path. */
    suspend fun completeReview(xp: Int) {
        store.edit { p -> addXp(p, xp) }
    }

    /** Records one answer for the given words; words not in the deck are ignored. */
    suspend fun recordAnswer(words: Collection<String>, correct: Boolean) {
        if (words.isEmpty()) return
        store.edit { p ->
            val deck = decodeDeck(p[deckKey])
            if (words.any { it in deck }) {
                p[deckKey] = encodeDeck(Scheduler.record(deck, words, correct, todayEpochDay()))
            }
        }
    }

    private fun addXp(p: MutablePrefs, xp: Int) {
        p[xpKey] = (p[xpKey] ?: 0) + xp
        val today = todayEpochDay()
        val last = parseDay(p[lastDayKey])
        p[streakKey] = when (last) {
            today -> p[streakKey] ?: 1
            today - 1 -> (p[streakKey] ?: 0) + 1
            else -> 1
        }
        p[lastDayKey] = EpochDays.format(today)
    }

    /** The stored ISO date (`2024-05-31`) as an epoch day. */
    private fun parseDay(text: String?): Long? = text?.let(EpochDays::parse)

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
class AudioPlayer(private val engine: AudioEngine) {
    /** Recording paths by name without extension; see [AudioEngine.recordings] and [preload]. */
    private val index: Map<String, String> get() = engine.recordings

    /** Finds the recordings ahead of time; call from a background dispatcher. */
    suspend fun preload() {
        engine.preload()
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
        get() = engine.isBusy

    /** Stops any recording or speech that is playing. */
    fun stop() {
        cancelSequence()
        engine.stopAll()
    }

    fun play(text: String, asset: String? = null, syllable: String? = null) {
        if (muted) return
        cancelSequence()
        val path = asset ?: index["generated/audio/words/$text"] ?: syllable?.let { index["generated/audio/syllables/${audioSyllable(it)}"] }
        // A missing, compressed or unplayable file falls back to text-to-speech.
        if (path != null && engine.playClip(path)) return
        engine.speak(text)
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
        engine.stopSpeech()
        playFrom(paths, 0, sequence, fallbackText, playedAny = false, pauses = pauses)
    }

    // Sequences run on the main thread: the engine's completion callbacks arrive there, and the
    // gaps between clips are waited for on the main dispatcher.
    private val mainScope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private var gap: Job? = null
    /** Bumped by every new play or stop, so callbacks of an older sequence do nothing. */
    private var sequence = 0

    private fun cancelSequence() {
        sequence++
        gap?.cancel()
        gap = null
    }

    /**
     * Plays asset files one after another with a short gap. Missing or broken files are skipped;
     * if none plays, [fallbackText] is spoken with text-to-speech. Call from the main thread.
     */
    fun playSequence(paths: List<String>, fallbackText: String? = null) {
        if (muted) return
        cancelSequence()
        engine.stopSpeech()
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
            val wait = if (next in pauses) GROUP_GAP_MS else SEQUENCE_GAP_MS
            val started = engine.playClip(paths[i]) {
                if (id == sequence) {
                    gap = mainScope.launch {
                        delay(wait)
                        playFrom(paths, next, id, fallbackText, true, pauses)
                    }
                }
            }
            if (started) return
        }
        if (!playedAny && fallbackText != null) engine.speak(fallbackText)
    }

    private companion object {
        const val SEQUENCE_GAP_MS = 40L
        const val GROUP_GAP_MS = 450L
    }
}

/** App-wide objects, created once per app start by the platform (Android: LearnChineseApp; web: main()). */
class AppContainer(
    /** The bundled files. */
    val assets: Assets,
    store: KeyValueStore,
    audioEngine: AudioEngine,
    val sounds: SoundEffects,
) {
    /** For work that must outlive a screen, such as saving progress. A failed save is logged, never a crash. */
    val scope = CoroutineScope(
        SupervisorJob() + ioDispatcher + CoroutineExceptionHandler { _, e -> logWarning("Background task failed", e) },
    )
    val content = ContentRepository(assets)
    val progress = ProgressRepository(store)
    val audio = AudioPlayer(audioEngine)
    val strokes: Deferred<Map<String, CharStrokes>> = scope.async(start = CoroutineStart.LAZY) { content.strokes() }
    val dictionary: Deferred<Dictionary?> = scope.async(start = CoroutineStart.LAZY) { content.dictionary() }

    init {
        scope.launch { audio.preload() }
    }
}

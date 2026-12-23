package io.github.jmazyar.learnchinese

import kotlin.math.max
import kotlin.math.roundToInt
import kotlin.random.Random
import kotlinx.serialization.Serializable

// Spaced-repetition review. Pure Kotlin (no Android), so it can be unit-tested.
// Days are epoch days (LocalDate.toEpochDay()), passed in by the caller.

/** The lesson id that opens a review session instead of a course lesson. */
const val REVIEW_LESSON_ID = "review"

/** A word taught by an intro card. */
@Serializable
data class Word(
    val hanzi: String,
    val pinyin: String? = null,
    val english: String? = null,
    val image: String? = null,
)

/**
 * A learned word and its schedule. [box] counts correct reviews in a row; [interval] is the
 * current gap in days; [due] is the epoch day it should next be reviewed.
 */
@Serializable
data class ReviewCard(
    val word: Word,
    val box: Int = 0,
    val interval: Int = 0,
    val ease: Double = Scheduler.START_EASE,
    val due: Long = 0,
    val lapses: Int = 0,
)

/** Leitner / SM-2-lite scheduling. */
object Scheduler {
    const val START_EASE = 2.3
    const val MIN_EASE = 1.3
    const val SESSION_SIZE = 10

    /** Intervals in days after 1, 2, 3… correct reviews in a row; later ones grow by the ease. */
    val LADDER = listOf(1, 3, 7, 16, 35)

    /** Intro cards that teach a word with a meaning. */
    fun wordsOf(lesson: Lesson): List<Word> =
        lesson.intro.mapNotNull { c ->
            val hanzi = c.hanzi?.trim()
            if (hanzi.isNullOrEmpty() || c.english.isNullOrBlank()) null else Word(hanzi, c.pinyin, c.english, c.image)
        }.distinctBy { it.hanzi }

    /** Adds words not in the deck yet; their first review is tomorrow. */
    fun learn(deck: Map<String, ReviewCard>, words: List<Word>, today: Long): Map<String, ReviewCard> {
        val out = deck.toMutableMap()
        for (w in words) if (w.hanzi !in out) out[w.hanzi] = ReviewCard(w, due = today + 1)
        return out
    }

    /**
     * The card after one answer. A correct answer only moves the card up when it is due, so
     * answering the same word several times in a day does not push it far into the future.
     * A wrong answer always sends it back to a 1-day interval.
     */
    fun answer(card: ReviewCard, correct: Boolean, today: Long): ReviewCard =
        if (correct) {
            if (card.due > today) {
                card
            } else {
                val box = card.box + 1
                val interval = LADDER.getOrNull(box - 1) ?: max(card.interval + 1, (card.interval * card.ease).roundToInt())
                card.copy(box = box, interval = interval, due = today + interval, ease = card.ease + 0.05)
            }
        } else {
            card.copy(
                box = 0,
                interval = 1,
                due = today + 1,
                lapses = card.lapses + 1,
                ease = max(MIN_EASE, card.ease - 0.2),
            )
        }

    /** Applies an answer to the given words that are in the deck; others are ignored. */
    fun record(deck: Map<String, ReviewCard>, words: Collection<String>, correct: Boolean, today: Long): Map<String, ReviewCard> {
        val out = deck.toMutableMap()
        for (w in words) out[w]?.let { out[w] = answer(it, correct, today) }
        return out
    }

    fun dueCount(deck: Collection<ReviewCard>, today: Long): Int = deck.count { it.due <= today }

    /** Due cards, most overdue first, then the weaker ones. */
    fun due(deck: Collection<ReviewCard>, today: Long, limit: Int = SESSION_SIZE): List<ReviewCard> =
        deck.filter { it.due <= today }
            .sortedWith(compareBy<ReviewCard>({ it.due }, { it.box }, { -it.lapses }))
            .take(limit)

    /** The weakest cards, for practice when nothing is due. */
    fun weakest(deck: Collection<ReviewCard>, limit: Int = SESSION_SIZE): List<ReviewCard> =
        deck.sortedWith(compareBy<ReviewCard>({ it.box }, { -it.lapses }, { it.ease }, { it.due }))
            .take(limit)

    /** What a review session should practice: due cards, or the weakest ones if none are due. */
    fun session(deck: Collection<ReviewCard>, today: Long, limit: Int = SESSION_SIZE): List<ReviewCard> =
        due(deck, today, limit).ifEmpty { weakest(deck, limit) }

    /** The deck words an exercise tests (filter with the deck: other strings are ignored). */
    fun testedWords(exercise: Exercise): List<String> = when (exercise) {
        // The tested word is whichever side is Chinese text: the prompt ("好" -> pick the meaning)
        // or the correct option ("good" -> pick 好). "Chinese" means mostly Han characters, because
        // English meanings can contain a character too (e.g. "variant of 好").
        is ChoiceExercise -> listOfNotNull(
            when {
                exercise.prompt.isChineseText() -> exercise.prompt
                else -> exercise.options.getOrNull(exercise.answer)?.takeIf { it.isChineseText() }
            },
        )
        is ListenExercise -> listOf(exercise.speak)
        is ToneExercise -> listOfNotNull(exercise.hanzi)
        is WriteExercise -> listOf(exercise.character)
        is ArrangeExercise -> exercise.answer
    }.map { it.trim() }.distinct()

    private fun String.isChineseText(): Boolean {
        val visible = filterNot { it.isWhitespace() }
        val han = visible.count { Character.UnicodeScript.of(it.code) == Character.UnicodeScript.HAN }
        return han > 0 && han * 2 > visible.length
    }
}

/** Builds a review lesson out of existing exercise types. */
object ReviewBuilder {
    /**
     * One exercise per word, rotating through meaning, character, listening and (for single
     * characters) writing. Distractors come from [pool]: the deck, plus course words if needed.
     */
    fun build(words: List<Word>, pool: List<Word>, random: Random = Random.Default): Lesson {
        val others = (words + pool).distinctBy { it.hanzi }
        val exercises = words.mapIndexed { i, w ->
            val kinds = if (w.hanzi.length == 1) 4 else 3
            when ((i + random.nextInt(kinds)) % kinds) {
                0 -> meaning(w, others, random)
                1 -> character(w, others, random)
                2 -> listen(w, others, random)
                else -> WriteExercise(w.hanzi, w.pinyin, w.english)
            }
        }.shuffled(random)
        return Lesson(REVIEW_LESSON_ID, "Review", exercises = exercises)
    }

    private fun meaning(w: Word, pool: List<Word>, random: Random): Exercise {
        val correct = w.english ?: return character(w, pool, random)
        val wrong = pool.mapNotNull { it.english }.filter { it != correct }.distinct().shuffled(random).take(3)
        val options = (wrong + correct).shuffled(random)
        return ChoiceExercise(
            prompt = w.hanzi,
            pinyin = w.pinyin,
            speak = w.hanzi,
            options = options,
            answer = options.indexOf(correct),
        )
    }

    private fun character(w: Word, pool: List<Word>, random: Random): Exercise {
        val prompt = w.english ?: return listen(w, pool, random)
        val options = hanziOptions(w, pool, random)
        return ChoiceExercise(
            prompt = prompt,
            image = w.image,
            instruction = "Select the correct character",
            options = options,
            answer = options.indexOf(w.hanzi),
        )
    }

    private fun listen(w: Word, pool: List<Word>, random: Random): Exercise {
        val options = hanziOptions(w, pool, random)
        return ListenExercise(speak = w.hanzi, options = options, answer = options.indexOf(w.hanzi))
    }

    private fun hanziOptions(w: Word, pool: List<Word>, random: Random): List<String> {
        val wrong = pool.filter { it.hanzi != w.hanzi && (w.english == null || it.english != w.english) }
            .map { it.hanzi }.distinct().shuffled(random).take(3)
        return (wrong + w.hanzi).shuffled(random)
    }
}

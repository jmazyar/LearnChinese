package io.github.jmazyar.learnchinese

// How a lesson is taught: which steps come in which order, hints and explanations.
// Pure Kotlin (no Android), so it can be unit-tested.

enum class ExerciseKind { Choice, Listen, Tone, Arrange, Write }

fun Exercise.kind(): ExerciseKind = when (this) {
    is ChoiceExercise -> ExerciseKind.Choice
    is ListenExercise -> ExerciseKind.Listen
    is ToneExercise -> ExerciseKind.Tone
    is ArrangeExercise -> ExerciseKind.Arrange
    is WriteExercise -> ExerciseKind.Write
}

/** One screen of a lesson. */
sealed interface LessonStep {
    /** An intro card: a new word or a tip. */
    data class Teach(val card: IntroCard) : LessonStep

    /** A one-time "How this works" card before the first exercise of a kind. */
    data class Coach(val kind: ExerciseKind) : LessonStep

    data class Practice(val exercise: Exercise) : LessonStep
}

/** The result of one answer. */
enum class Outcome {
    Correct,
    Wrong,

    /** The learner chose not to answer (e.g. skipped writing). */
    Skipped,
    ;

    /** Counts as correct for XP, accuracy and spaced repetition. */
    val countsAsCorrect: Boolean get() = this == Correct

    /** Comes back at the end of the lesson. Skips are not re-queued, so a lesson always ends. */
    val requeue: Boolean get() = this == Wrong
}

/** Text for a "How this works" card. */
data class Coaching(val emoji: String, val title: String, val body: String, val points: List<String> = emptyList())

object LessonPlan {
    private val toneMarks = listOf("mā", "má", "mǎ", "mà")

    fun coaching(kind: ExerciseKind): Coaching = when (kind) {
        ExerciseKind.Choice -> Coaching(
            "👆",
            "Pick the right answer",
            "Read the word at the top (tap ▶ to hear it), then tap the answer you think is right and press Check.",
            listOf("Stuck? Tap 💡 Hint to see the word again.", "Mistakes are fine: wrong answers come back at the end."),
        )
        ExerciseKind.Listen -> Coaching(
            "👂",
            "Listen and choose",
            "You will hear a word. Tap ▶ to hear it again as often as you like, then pick the characters you heard.",
            listOf("Listen to the tones: the pitch changes the meaning."),
        )
        ExerciseKind.Tone -> Coaching(
            "🎵",
            "Hear the tone",
            "Mandarin has 4 tones. The same syllable means different things with a different pitch. " +
                "Listen to the pitch, then pick the matching mark.",
            PinyinChart.TONE_DESCRIPTIONS.mapIndexed { i, d -> "${toneMarks[i]}   $d" } +
                "ma   neutral tone: short and light, no mark",
        )
        ExerciseKind.Arrange -> Coaching(
            "🧩",
            "Build the sentence",
            "Tap words to build the sentence; tap a word again to remove it. Then press Check.",
            listOf("Chinese word order is often the same as English: who, then does what.", "Some tiles are extra."),
        )
        ExerciseKind.Write -> Coaching(
            "✍️",
            "Write the character",
            "Trace each stroke in order, starting from where the dot appears. Tap \"Show me\" to watch the strokes first.",
            listOf("Strokes usually go top to bottom and left to right.", "If you can't write now, skip: the word will come back later."),
        )
    }

    /** Every string of an exercise that may contain Chinese. */
    fun texts(exercise: Exercise): List<String> = when (exercise) {
        is ChoiceExercise -> listOfNotNull(exercise.prompt, exercise.speak) + exercise.options
        is ListenExercise -> listOf(exercise.speak) + exercise.options
        is ToneExercise -> listOfNotNull(exercise.hanzi)
        is ArrangeExercise -> exercise.answer + exercise.answer.joinToString("") + exercise.distractors
        is WriteExercise -> listOf(exercise.character)
    }

    /** Indexes of the [cards] an exercise needs: those whose hanzi appears in the exercise. */
    fun dependencies(exercise: Exercise, cards: List<IntroCard>): List<Int> {
        val texts = texts(exercise)
        return cards.indices.filter { i ->
            val hanzi = cards[i].hanzi?.trim()
            !hanzi.isNullOrEmpty() && texts.any { hanzi in it }
        }
    }

    /**
     * Interleaves teaching and practice: each exercise comes right after the last intro card it
     * needs, keeping the original exercise order otherwise. Exercises that need no card come after
     * all cards. Tip cards (no hanzi) keep their position. Before the first exercise of each kind
     * not in [seenKinds], a [LessonStep.Coach] card is inserted.
     */
    fun steps(lesson: Lesson, seenKinds: Set<ExerciseKind> = ExerciseKind.entries.toSet()): List<LessonStep> {
        val cards = lesson.intro
        val anchored = lesson.exercises.map { e ->
            (dependencies(e, cards).maxOrNull() ?: cards.lastIndex) to e
        }
        val ordered = buildList<LessonStep> {
            // Exercises are added in their original order within each card's group.
            anchored.filter { it.first < 0 }.forEach { add(LessonStep.Practice(it.second)) }
            cards.forEachIndexed { i, card ->
                add(LessonStep.Teach(card))
                anchored.filter { it.first == i }.forEach { add(LessonStep.Practice(it.second)) }
            }
        }
        val coached = seenKinds.toMutableSet()
        return buildList<LessonStep> {
            for (step in ordered) {
                if (step is LessonStep.Practice) {
                    val kind = step.exercise.kind()
                    if (coached.add(kind)) add(LessonStep.Coach(kind))
                }
                add(step)
            }
        }
    }

    /**
     * The cards for the word(s) an exercise tests, for hints and explanations: cards matching a
     * tested word exactly, else cards contained in one, else every card the exercise uses.
     */
    fun focusCards(exercise: Exercise, cards: List<IntroCard>, limit: Int = 3): List<IntroCard> {
        val words = cards.filter { !it.hanzi.isNullOrBlank() }.distinctBy { it.hanzi!!.trim() }
        val tested = Scheduler.testedWords(exercise)
        val exact = words.filter { it.hanzi!!.trim() in tested }
        val found = exact.ifEmpty {
            words.filter { c -> tested.any { c.hanzi!!.trim() in it } }.ifEmpty {
                dependencies(exercise, words).map { words[it] }
            }
        }
        return found.take(limit)
    }

    /** A short teaching note shown after an answer, or null if there is nothing to say. */
    fun explanation(exercise: Exercise, cards: List<IntroCard>): String? {
        exercise.explainText()?.takeIf { it.isNotBlank() }?.let { return it.trim() }
        val lines = focusCards(exercise, cards).mapNotNull(::describe).toMutableList()
        if (exercise is ToneExercise) {
            val tone = Pinyin.toneOf(exercise.pinyin)
            PinyinChart.TONE_DESCRIPTIONS.getOrNull(tone - 1)?.let { lines.add(0, "${Pinyin.syllableToMarked(exercise.pinyin)} · $it") }
        }
        return lines.distinct().joinToString("\n").ifEmpty { null }
    }

    /** `谢谢 xièxie — thank you`, or null for a card that teaches no word. */
    fun describe(card: IntroCard): String? {
        val hanzi = card.hanzi?.trim().orEmpty()
        if (hanzi.isEmpty()) return null
        val rest = listOfNotNull(card.pinyin?.takeIf { it.isNotBlank() }).joinToString("")
        val meaning = card.english?.takeIf { it.isNotBlank() }
        if (rest.isEmpty() && meaning == null) return null
        return buildString {
            append(hanzi)
            if (rest.isNotEmpty()) append(" ").append(rest)
            if (meaning != null) append(" — ").append(meaning)
        }
    }

    private fun Exercise.explainText(): String? = when (this) {
        is ChoiceExercise -> explain
        is ListenExercise -> explain
        is ToneExercise -> explain
        is ArrangeExercise -> explain
        is WriteExercise -> explain
    }

    /** Intro cards made from review words, so review sessions can show hints too. */
    fun cardsOf(words: List<Word>): List<IntroCard> =
        words.map { IntroCard(hanzi = it.hanzi, pinyin = it.pinyin, english = it.english, image = it.image) }

    fun xp(mistakes: Int, skipped: Int): Int = 10 + (5 - mistakes - skipped).coerceAtLeast(0)

    /** Percentage of answers that were right; skips count against it. */
    fun accuracy(correct: Int, mistakes: Int, skipped: Int): Int {
        val answered = correct + mistakes + skipped
        return if (answered == 0) 100 else correct * 100 / answered
    }
}

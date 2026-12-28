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
            !hanzi.isNullOrEmpty() && texts.any { text -> matchesPattern(hanzi, text) }
        }
    }

    /** `hanzi` is in `text`; a frame like 太…了 matches when its parts appear in order (太贵了). */
    fun matchesPattern(hanzi: String, text: String): Boolean {
        val parts = hanzi.split("…", "...").map { it.trim() }.filter { it.isNotEmpty() }
        if (parts.size <= 1) return hanzi in text
        var from = 0
        for (part in parts) {
            val at = text.indexOf(part, from)
            if (at < 0) return false
            from = at + part.length
        }
        return true
    }

    /**
     * Interleaves teaching and practice: each exercise comes right after the last intro card it
     * needs, keeping the original exercise order otherwise. Exercises that need no card come after
     * all cards. Tip cards (no hanzi) keep their position. Before the first exercise of each kind
     * not in [seenKinds], a [LessonStep.Coach] card is inserted.
     */
    fun steps(lesson: Lesson, seenKinds: Set<ExerciseKind> = ExerciseKind.entries.toSet()): List<LessonStep> {
        val cards = lesson.intro
        val anchors = anchorsWithTipPractice(lesson.exercises, cards)
        val anchored = anchors.zip(lesson.exercises)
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
     * The card index each exercise follows: the last card it needs. Then every tip card (grammar,
     * no hanzi) that would be followed by no exercise gets one moved behind it, so a tip is always
     * practised: the earlier exercise that shares the most characters with the tip's note
     * (sentence building preferred). An exercise is only moved later, never before a card it needs,
     * and never if that would leave its own card with nothing to practise, unless it matches the tip.
     */
    fun anchorsWithTipPractice(exercises: List<Exercise>, cards: List<IntroCard>): List<Int> {
        val anchors = exercises.map { e -> dependencies(e, cards).maxOrNull() ?: cards.lastIndex }.toMutableList()
        cards.forEachIndexed { tipIndex, tip ->
            if (!tip.hanzi.isNullOrBlank() || anchors.any { it == tipIndex }) return@forEachIndexed
            val han = tip.note.orEmpty().filter { it.isHan() }.toSet()
            val best = anchors.indices
                .filter { anchors[it] in 0 until tipIndex }
                .map { i ->
                    val text = texts(exercises[i]).joinToString("")
                    val overlap = han.count { it in text }
                    val groupSize = anchors.count { it == anchors[i] }
                    val ownCardIsTip = cards[anchors[i]].hanzi.isNullOrBlank()
                    Triple(i, overlap, groupSize > 1 || (overlap > 0 && !ownCardIsTip))
                }
                .filter { it.third }
                .maxWithOrNull(
                    compareBy<Triple<Int, Int, Boolean>> { it.second }
                        .thenBy { if (exercises[it.first] is ArrangeExercise) 1 else 0 }
                        .thenBy { anchors.count { a -> a == anchors[it.first] } }
                        .thenBy { it.first },
                )
            if (best != null) anchors[best.first] = tipIndex
        }
        return anchors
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

    /** The right answer of an exercise as the lesson screen shows it, e.g. `mǎ  马` for a tone. */
    fun correctAnswer(exercise: Exercise): String = when (exercise) {
        is ChoiceExercise -> exercise.options.getOrNull(exercise.answer).orEmpty()
        is ListenExercise -> exercise.options.getOrNull(exercise.answer).orEmpty()
        is ToneExercise -> Pinyin.syllableToMarked(exercise.pinyin) + (exercise.hanzi?.let { "  $it" } ?: "")
        is ArrangeExercise -> exercise.answer.joinToString("")
        is WriteExercise -> exercise.character
    }

    /**
     * Every step of a lesson, already "done", for browsing a finished lesson: teach cards as they are
     * and each exercise with its right answer revealed. No "How this works" cards.
     */
    fun browseSteps(lesson: Lesson): List<ShownStep> = steps(lesson).map { step ->
        when (step) {
            is LessonStep.Practice -> ShownStep(
                step,
                Feedback(
                    Outcome.Correct,
                    correctAnswer(step.exercise),
                    explanation(step.exercise, lesson.intro),
                    revealed = true,
                ),
            )
            is LessonStep.Teach, is LessonStep.Coach -> ShownStep(step)
        }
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

/**
 * What the learner saw after answering: the outcome, the right answer, a teaching note and,
 * when there is one, what the learner answered.
 */
data class Feedback(
    val outcome: Outcome,
    val correctAnswer: String,
    val explanation: String? = null,
    val given: String? = null,
    /** Shown while browsing: the answer is revealed, not given by the learner. */
    val revealed: Boolean = false,
)

/** A step that was shown in this session; [feedback] is the answer given, for exercises. */
data class ShownStep(val step: LessonStep, val feedback: Feedback? = null)

/**
 * The state of one lesson run: the queue of steps still to do (the live one first), scores and a
 * history of the steps already done, which the learner can look back through read-only.
 *
 * Positions `0 until history.size` are finished steps; position `history.size` is the live step.
 * Answers are only accepted on the live step and only once, so going back and forth never records
 * anything twice. Pure Kotlin, so it can be unit-tested.
 */
class LessonSession private constructor(
    steps: List<LessonStep>,
    /** Steps in the whole run, done or not. */
    val total: Int,
    /** Browsing a finished lesson: every step is in [history] and nothing can be answered. */
    val isBrowse: Boolean,
) {
    constructor(steps: List<LessonStep>) : this(steps, steps.size, false)

    private val queue = steps.toMutableList()
    private val shown = mutableListOf<ShownStep>()
    var done: Int = 0
        private set
    var correct: Int = 0
        private set
    var mistakes: Int = 0
        private set
    var skipped: Int = 0
        private set

    /** The answer to the live exercise, once given and until the learner continues. */
    var liveFeedback: Feedback? = null
        private set

    /** The position being viewed: an index into [history], or `history.size` for the live step. */
    var position: Int = 0
        private set

    val history: List<ShownStep> get() = shown

    /** The steps still to do, the live one first. */
    val upcoming: List<LessonStep> get() = queue
    val live: LessonStep? get() = queue.firstOrNull()
    val isFinished: Boolean get() = queue.isEmpty()
    val isLive: Boolean get() = position == shown.size
    val canGoBack: Boolean get() = position > 0

    /** While browsing, forward stops at the last step; otherwise at the live step. */
    val canGoForward: Boolean get() = position < shown.size - (if (isBrowse) 1 else 0)

    /** Progress of the live step, whatever is being viewed; while browsing, of the viewed step. */
    val progress: Float
        get() = when {
            total == 0 -> 0f
            isBrowse -> (position + 1).coerceAtMost(total).toFloat() / total
            else -> done.toFloat() / total
        }

    /** The step on screen, with its answer if it has one. */
    val viewed: ShownStep?
        get() = if (isLive) live?.let { ShownStep(it, liveFeedback) } else shown[position]

    fun back(): Boolean {
        if (!canGoBack) return false
        position--
        return true
    }

    fun forward(): Boolean {
        if (!canGoForward) return false
        position++
        return true
    }

    /** Moves past the live teaching or "How this works" card; returns it, or null if nothing moved. */
    fun advance(): LessonStep? {
        val step = live ?: return null
        if (!isLive || step is LessonStep.Practice) return null
        queue.removeAt(0)
        shown.add(ShownStep(step))
        done++
        position = shown.size
        return step
    }

    /**
     * Records the answer to the live exercise. Returns false, recording nothing, when not on the
     * live step, when it is not an exercise or when it was already answered.
     */
    fun answer(feedback: Feedback): Boolean {
        if (!isLive || liveFeedback != null || live !is LessonStep.Practice) return false
        when (feedback.outcome) {
            Outcome.Correct -> correct++
            Outcome.Wrong -> mistakes++
            Outcome.Skipped -> skipped++
        }
        liveFeedback = feedback
        return true
    }

    /** After an answer, moves on; a wrong answer comes back at the end. Returns false if nothing moved. */
    fun continueAfterFeedback(): Boolean {
        val feedback = liveFeedback ?: return false
        if (!isLive) return false
        val step = queue.removeAt(0)
        shown.add(ShownStep(step, feedback))
        if (feedback.outcome.requeue) queue.add(step) else done++
        liveFeedback = null
        position = shown.size
        return true
    }

    companion object {
        /** A read-only walk through [steps], starting at the first; see [LessonPlan.browseSteps]. */
        fun browse(steps: List<ShownStep>): LessonSession =
            LessonSession(emptyList(), steps.size, true).also { it.shown.addAll(steps) }

        /**
         * A session continued from saved state, or null when the state is not consistent: every
         * step not yet done is still in [queue], so `done + queue.size == total`, and every answer
         * counted is in [history] or is [liveFeedback].
         */
        fun restore(
            total: Int,
            queue: List<LessonStep>,
            history: List<ShownStep>,
            liveFeedback: Feedback?,
            position: Int,
            done: Int,
            correct: Int,
            mistakes: Int,
            skipped: Int,
        ): LessonSession? {
            if (queue.isEmpty() || position !in 0..history.size) return null
            if (listOf(done, correct, mistakes, skipped).any { it < 0 } || done + queue.size != total) return null
            if (liveFeedback != null && queue.first() !is LessonStep.Practice) return null
            val answers = history.mapNotNull { it.feedback } + listOfNotNull(liveFeedback)
            if (answers.count { it.outcome == Outcome.Correct } != correct) return null
            if (answers.count { it.outcome == Outcome.Wrong } != mistakes) return null
            if (answers.count { it.outcome == Outcome.Skipped } != skipped) return null
            return LessonSession(queue, total, false).also { s ->
                s.shown.addAll(history)
                s.liveFeedback = liveFeedback
                s.position = position
                s.done = done
                s.correct = correct
                s.mistakes = mistakes
                s.skipped = skipped
            }
        }
    }
}

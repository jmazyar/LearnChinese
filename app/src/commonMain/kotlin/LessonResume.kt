package io.github.jmazyar.learnchinese

import kotlinx.serialization.Serializable

// Saving an unfinished lesson so it can be continued later. Steps are stored as references into
// the lesson (card and exercise indexes), not as copies, and checked against the lesson on load.
// Pure Kotlin, so it can be unit-tested.

/** A step of a lesson by reference: [TEACH] and [PRACTICE] use [index], [COACH] uses [kind]. */
@Serializable
data class StepRef(val type: String, val index: Int = -1, val kind: String? = null) {
    companion object {
        const val TEACH = "teach"
        const val COACH = "coach"
        const val PRACTICE = "practice"
    }
}

@Serializable
data class SavedFeedback(
    val outcome: String,
    val correctAnswer: String,
    val explanation: String? = null,
    val given: String? = null,
)

@Serializable
data class SavedStep(val step: StepRef, val feedback: SavedFeedback? = null)

/** The saved state of an unfinished lesson run; see [LessonSession]. */
@Serializable
data class SessionSnapshot(
    val version: Int,
    val lessonId: String,
    /** Changes whenever the lesson content changes, so an old save is not applied to a new lesson. */
    val fingerprint: Int,
    val introCount: Int,
    val exerciseCount: Int,
    val total: Int,
    val queue: List<StepRef>,
    val history: List<SavedStep>,
    val liveFeedback: SavedFeedback? = null,
    val position: Int,
    val done: Int,
    val correct: Int = 0,
    val mistakes: Int = 0,
    val skipped: Int = 0,
    /** Words already graded for review in this run. */
    val graded: List<String> = emptyList(),
) {
    /** How far the run is, 0 to 1. */
    val progress: Float get() = if (total <= 0) 0f else (done.toFloat() / total).coerceIn(0f, 1f)
}

/** A continued session and the words it already graded for review. */
data class RestoredSession(val session: LessonSession, val graded: Set<String>)

object SessionSnapshots {
    const val VERSION = 1

    fun fingerprint(lesson: Lesson): Int =
        ContentJson.json.encodeToString(Lesson.serializer(), lesson).hashCode()

    fun encode(snapshot: SessionSnapshot): String = ContentJson.json.encodeToString(SessionSnapshot.serializer(), snapshot)

    /** The snapshot in [text], or null if it can't be read. */
    fun decode(text: String): SessionSnapshot? =
        runCatching { ContentJson.json.decodeFromString(SessionSnapshot.serializer(), text) }.getOrNull()

    /**
     * The state of [session] to save, or null when there is nothing worth saving: the run is
     * finished or nothing was done yet, or a step is not part of [lesson] (e.g. a review).
     * Pass [lessonFingerprint] when saving often: computing it serialises the whole lesson.
     */
    fun capture(
        lesson: Lesson,
        session: LessonSession,
        graded: Collection<String> = emptyList(),
        lessonFingerprint: Int = fingerprint(lesson),
    ): SessionSnapshot? {
        if (session.isBrowse || session.isFinished) return null
        if (session.history.isEmpty() && session.liveFeedback == null) return null
        val queue = session.upcoming.map { refOf(lesson, it) ?: return null }
        val history = session.history.map { shown ->
            SavedStep(refOf(lesson, shown.step) ?: return null, shown.feedback?.let(::save))
        }
        return SessionSnapshot(
            version = VERSION,
            lessonId = lesson.id,
            fingerprint = lessonFingerprint,
            introCount = lesson.intro.size,
            exerciseCount = lesson.exercises.size,
            total = session.total,
            queue = queue,
            history = history,
            liveFeedback = session.liveFeedback?.let(::save),
            position = session.position,
            done = session.done,
            correct = session.correct,
            mistakes = session.mistakes,
            skipped = session.skipped,
            graded = graded.toList(),
        )
    }

    /**
     * Continues a saved run of [lesson], or null if the snapshot does not fit it (the lesson
     * changed, an index is out of range, the counts don't add up): then start afresh. Never throws.
     */
    fun restore(lesson: Lesson, snapshot: SessionSnapshot): RestoredSession? = try {
        restoreOrNull(lesson, snapshot)
    } catch (e: Exception) {
        // A corrupt save must never crash the lesson.
        null
    }

    private fun restoreOrNull(lesson: Lesson, s: SessionSnapshot): RestoredSession? {
        if (s.version != VERSION || s.lessonId != lesson.id) return null
        if (s.introCount != lesson.intro.size || s.exerciseCount != lesson.exercises.size) return null
        if (s.fingerprint != fingerprint(lesson)) return null
        val queue = s.queue.map { stepOf(lesson, it) ?: return null }
        val history = s.history.map { saved ->
            val step = stepOf(lesson, saved.step) ?: return null
            val feedback = saved.feedback?.let { load(it) ?: return null }
            // Only exercises have answers.
            if ((feedback != null) != (step is LessonStep.Practice)) return null
            ShownStep(step, feedback)
        }
        val live = s.liveFeedback?.let { load(it) ?: return null }
        val session = LessonSession.restore(
            total = s.total,
            queue = queue,
            history = history,
            liveFeedback = live,
            position = s.position,
            done = s.done,
            correct = s.correct,
            mistakes = s.mistakes,
            skipped = s.skipped,
        ) ?: return null
        return RestoredSession(session, s.graded.toSet())
    }

    private fun refOf(lesson: Lesson, step: LessonStep): StepRef? = when (step) {
        is LessonStep.Teach -> lesson.intro.indexOf(step.card).takeIf { it >= 0 }?.let { StepRef(StepRef.TEACH, it) }
        is LessonStep.Coach -> StepRef(StepRef.COACH, kind = step.kind.name)
        is LessonStep.Practice -> lesson.exercises.indexOf(step.exercise).takeIf { it >= 0 }?.let { StepRef(StepRef.PRACTICE, it) }
    }

    private fun stepOf(lesson: Lesson, ref: StepRef): LessonStep? = when (ref.type) {
        StepRef.TEACH -> lesson.intro.getOrNull(ref.index)?.let { LessonStep.Teach(it) }
        StepRef.COACH -> ExerciseKind.entries.firstOrNull { it.name == ref.kind }?.let { LessonStep.Coach(it) }
        StepRef.PRACTICE -> lesson.exercises.getOrNull(ref.index)?.let { LessonStep.Practice(it) }
        else -> null
    }

    private fun save(f: Feedback) = SavedFeedback(f.outcome.name, f.correctAnswer, f.explanation, f.given)

    private fun load(f: SavedFeedback): Feedback? =
        Outcome.entries.firstOrNull { it.name == f.outcome }?.let { Feedback(it, f.correctAnswer, f.explanation, f.given) }
}

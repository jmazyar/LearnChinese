package io.github.jmazyar.learnchinese

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Saving and continuing an unfinished lesson, and browsing a finished one. */
class LessonResumeTest {

    private fun card(hanzi: String) = IntroCard(hanzi = hanzi, pinyin = "pin-$hanzi", english = "means-$hanzi")

    private fun choice(prompt: String, vararg options: String, answer: Int = 0) =
        ChoiceExercise(prompt = prompt, options = options.toList(), answer = answer)

    private val lesson = Lesson(
        "l1",
        "Lesson",
        intro = listOf(card("你"), card("好")),
        exercises = listOf(
            choice("你", "you", "me"),
            choice("好", "good", "bad"),
            WriteExercise("你"),
        ),
    )

    private fun fb(outcome: Outcome) = Feedback(outcome, "answer", "note", given = "mine")

    /** A run with a coach card, a wrong answer that comes back, and an answered live exercise. */
    private fun playedSession(): LessonSession {
        val s = LessonSession(LessonPlan.steps(lesson, seenKinds = setOf(ExerciseKind.Write)))
        s.advance() // teach 你
        s.advance() // coach Choice
        assertTrue(s.answer(fb(Outcome.Wrong))) // choice 你, comes back at the end
        s.continueAfterFeedback()
        assertTrue(s.live is LessonStep.Practice) // write 你
        s.answer(fb(Outcome.Skipped))
        s.continueAfterFeedback()
        s.advance() // teach 好
        s.answer(fb(Outcome.Correct)) // choice 好, not continued yet
        s.back()
        s.back()
        return s
    }

    private fun roundTrip(s: LessonSession, graded: Set<String> = emptySet()): RestoredSession? {
        val snapshot = SessionSnapshots.capture(lesson, s, graded)
        assertNotNull("an unfinished run is saved", snapshot)
        val decoded = SessionSnapshots.decode(SessionSnapshots.encode(snapshot!!))
        assertEquals(snapshot, decoded)
        return SessionSnapshots.restore(lesson, decoded!!)
    }

    @Test
    fun cachedFingerprintGivesTheSameSnapshot() {
        val s = playedSession()
        val fingerprint = SessionSnapshots.fingerprint(lesson)
        assertEquals(SessionSnapshots.capture(lesson, s), SessionSnapshots.capture(lesson, s, lessonFingerprint = fingerprint))
    }

    @Test
    fun snapshotRoundTripResumesAtTheSamePositionWithHistory() {
        val s = playedSession()
        val restored = roundTrip(s, setOf("你"))!!
        val r = restored.session

        assertEquals(setOf("你"), restored.graded)
        assertEquals(s.position, r.position)
        assertEquals(s.history, r.history)
        assertEquals(s.upcoming, r.upcoming)
        assertEquals(s.liveFeedback, r.liveFeedback)
        assertEquals(s.viewed, r.viewed)
        assertEquals(s.total, r.total)
        assertEquals(listOf(s.done, s.correct, s.mistakes, s.skipped), listOf(r.done, r.correct, r.mistakes, r.skipped))
        assertEquals(s.progress, r.progress, 0f)

        // Back works through what was seen before closing.
        while (r.back()) {
            // to the start
        }
        assertEquals(LessonStep.Teach(card("你")), r.viewed?.step)
        assertEquals(LessonStep.Coach(ExerciseKind.Choice), r.history[1].step)
        assertEquals(Outcome.Wrong, r.history[2].feedback?.outcome)

        // The answered live exercise is not answered again, then the run goes on to the end.
        while (r.forward()) {
            // back to the live step
        }
        assertTrue(r.isLive)
        assertFalse(r.answer(fb(Outcome.Wrong)))
        assertTrue(r.continueAfterFeedback())
        assertEquals("the wrong answer comes back", LessonStep.Practice(lesson.exercises[0]), r.live)
        r.answer(fb(Outcome.Correct))
        r.continueAfterFeedback()
        assertTrue(r.isFinished)
        assertEquals(listOf(2, 1, 1), listOf(r.correct, r.mistakes, r.skipped))
        assertNull("finished runs are not saved", SessionSnapshots.capture(lesson, r))
    }

    @Test
    fun nothingIsSavedBeforeTheFirstStep() {
        val s = LessonSession(LessonPlan.steps(lesson))
        assertNull(SessionSnapshots.capture(lesson, s))
        s.advance()
        assertTrue(SessionSnapshots.capture(lesson, s)!!.progress > 0f)
    }

    @Test
    fun incompatibleSnapshotsAreRejected() {
        val snapshot = SessionSnapshots.capture(lesson, playedSession())!!
        assertNotNull(SessionSnapshots.restore(lesson, snapshot))

        // The lesson changed.
        val fewer = lesson.copy(exercises = lesson.exercises.dropLast(1))
        assertNull(SessionSnapshots.restore(fewer, snapshot))
        val edited = lesson.copy(exercises = listOf(choice("你", "you", "him")) + lesson.exercises.drop(1))
        assertNull(SessionSnapshots.restore(edited, snapshot))
        assertNull(SessionSnapshots.restore(lesson.copy(id = "other"), snapshot))

        // Refs or counts that don't fit.
        val bad = listOf(
            snapshot.copy(queue = snapshot.queue + StepRef(StepRef.PRACTICE, 99)),
            snapshot.copy(queue = listOf(StepRef(StepRef.TEACH, -1))),
            snapshot.copy(history = snapshot.history + SavedStep(StepRef("nonsense", 0))),
            snapshot.copy(history = snapshot.history + SavedStep(StepRef(StepRef.COACH, kind = "Dance"))),
            snapshot.copy(position = snapshot.history.size + 1),
            snapshot.copy(position = -1),
            snapshot.copy(done = snapshot.done + 1),
            snapshot.copy(correct = snapshot.correct + 1),
            snapshot.copy(queue = emptyList(), total = snapshot.done),
            snapshot.copy(liveFeedback = snapshot.liveFeedback?.copy(outcome = "Maybe")),
            snapshot.copy(version = SessionSnapshots.VERSION + 1),
        )
        bad.forEach { assertNull(it.toString(), SessionSnapshots.restore(lesson, it)) }

        // Unreadable text.
        assertNull(SessionSnapshots.decode("not json"))
        assertNull(SessionSnapshots.decode("{\"lessonId\":\"l1\"}"))
    }

    @Test
    fun reviewSessionsAreNotSaved() {
        val review = Lesson(REVIEW_LESSON_ID, "Review", exercises = listOf(choice("马", "horse", "mom")))
        val s = LessonSession(LessonPlan.steps(review))
        s.answer(fb(Outcome.Correct))
        // Its exercises are not in the path lesson, so it can't be referenced.
        assertNull(SessionSnapshots.capture(lesson, s))
    }

    @Test
    fun browseAllowsForwardEverywhereAndRecordsNothing() {
        val steps = LessonPlan.browseSteps(lesson)
        val b = LessonSession.browse(steps)
        assertTrue(b.isBrowse)
        assertEquals(LessonPlan.steps(lesson).size, b.total)
        assertTrue("no coach cards", steps.none { it.step is LessonStep.Coach })
        steps.filter { it.step is LessonStep.Practice }.forEach { shown ->
            val f = shown.feedback!!
            assertTrue(f.revealed)
            assertEquals(LessonPlan.correctAnswer((shown.step as LessonStep.Practice).exercise), f.correctAnswer)
        }
        assertEquals("you", steps.first { it.step == LessonStep.Practice(lesson.exercises[0]) }.feedback?.correctAnswer)

        assertEquals(0, b.position)
        assertFalse(b.canGoBack)
        for (i in 1 until steps.size) {
            assertFalse(b.isLive)
            assertNull(b.advance())
            assertFalse(b.answer(fb(Outcome.Wrong)))
            assertFalse(b.continueAfterFeedback())
            assertTrue("forward on step $i", b.canGoForward)
            assertTrue(b.forward())
            assertEquals(steps[i], b.viewed)
        }
        assertFalse("stops at the last step", b.canGoForward)
        assertFalse(b.forward())
        assertEquals(1f, b.progress, 0.001f)
        assertTrue(b.back())
        assertTrue(b.forward())

        assertEquals(listOf(0, 0, 0, 0), listOf(b.done, b.correct, b.mistakes, b.skipped))
        assertNull("browsing is never saved", SessionSnapshots.capture(lesson, b))
    }
}

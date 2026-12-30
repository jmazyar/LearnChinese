package io.github.jmazyar.learnchinese

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Lesson step order (teach, then practise), hints, explanations and answer outcomes. */
class LessonPlanTest {

    @Test
    fun correctAnswerPerExerciseType() {
        assertEquals("good", LessonPlan.correctAnswer(ChoiceExercise("好", options = listOf("bad", "good"), answer = 1)))
        assertEquals("好", LessonPlan.correctAnswer(ListenExercise("好", options = listOf("好"), answer = 0)))
        assertEquals("mǎ  马", LessonPlan.correctAnswer(ToneExercise("ma3", hanzi = "马")))
        assertEquals("我好", LessonPlan.correctAnswer(ArrangeExercise("I'm good", listOf("我", "好"))))
        assertEquals("好", LessonPlan.correctAnswer(WriteExercise("好")))
    }

    @Test
    fun correctAnswerWithBadIndexDoesNotThrow() {
        // The lesson screen used to index options directly and crashed on bad lesson data.
        assertEquals("", LessonPlan.correctAnswer(ChoiceExercise("好", options = listOf("good"), answer = 3)))
        assertEquals("", LessonPlan.correctAnswer(ListenExercise("好", options = emptyList(), answer = 0)))
    }

    private fun card(hanzi: String) = IntroCard(hanzi = hanzi, pinyin = "pin-$hanzi", english = "means-$hanzi")

    private val tip = IntroCard(image = "💡", note = "A tip")

    private fun choice(prompt: String, vararg options: String, answer: Int = 0) =
        ChoiceExercise(prompt = prompt, options = options.toList(), answer = answer)

    private fun lesson(intro: List<IntroCard>, vararg exercises: Exercise) =
        Lesson("l", "Lesson", intro = intro, exercises = exercises.toList())

    private fun label(step: LessonStep): String = when (step) {
        is LessonStep.Teach -> "T:" + (step.card.hanzi ?: "tip")
        is LessonStep.Coach -> "C:" + step.kind.name
        is LessonStep.Practice -> when (val e = step.exercise) {
            is ChoiceExercise -> "P:" + e.prompt
            is ListenExercise -> "L:" + e.speak
            is ToneExercise -> "N:" + e.pinyin
            is ArrangeExercise -> "A:" + e.english
            is WriteExercise -> "W:" + e.character
        }
    }

    @Test
    fun exercisesFollowTheLastCardTheyNeed() {
        val l = lesson(
            listOf(card("你"), card("好"), tip, card("老师")),
            choice("你好", "hello", "bye"), // needs 你 and 好
            WriteExercise("你"), // needs 你
            choice("hello", "hi", "bye"), // needs nothing
            choice("老师", "teacher", "mom"), // needs 老师
            ListenExercise(speak = "我", options = listOf("我", "他"), answer = 0), // no card in this lesson
        )
        val steps = LessonPlan.steps(l).map(::label)
        assertEquals(
            listOf("T:你", "W:你", "T:好", "P:你好", "T:tip", "T:老师", "P:hello", "P:老师", "L:我"),
            steps,
        )
    }

    @Test
    fun optionsAnswerTilesAndToneHanziCountAsDependencies() {
        val l = lesson(
            listOf(card("马"), card("妈"), card("是")),
            ArrangeExercise(english = "It is a horse", answer = listOf("是", "马")),
            ToneExercise(pinyin = "ma1", hanzi = "妈"),
            choice("horse", "妈", "马", answer = 1),
        )
        val steps = LessonPlan.steps(l).map(::label)
        assertEquals(listOf("T:马", "T:妈", "N:ma1", "P:horse", "T:是", "A:It is a horse"), steps)
    }

    @Test
    fun withoutCardsExercisesKeepTheirOrder() {
        val exercises = arrayOf<Exercise>(choice("a", "x", "y"), WriteExercise("人"), choice("b", "x", "y"))
        val steps = LessonPlan.steps(lesson(emptyList(), *exercises))
        assertEquals(listOf("P:a", "W:人", "P:b"), steps.map(::label))
    }

    @Test
    fun tipOnlyLessonTeachesFirst() {
        val steps = LessonPlan.steps(lesson(listOf(tip), choice("a", "x", "y"), choice("b", "x", "y")))
        assertEquals(listOf("T:tip", "P:a", "P:b"), steps.map(::label))
    }

    @Test
    fun aGrammarTipAtTheEndGetsAMatchingExercise() {
        val grammar = IntroCard(image = "💡", note = "Add 的 between: 很大的苹果")
        val l = lesson(
            listOf(card("大"), card("苹果"), grammar),
            choice("大", "big", "small"),
            choice("苹果", "apple", "pear"),
            ArrangeExercise(english = "a very big apple", answer = listOf("很", "大", "的", "苹果")),
            WriteExercise("大"),
        )
        val steps = LessonPlan.steps(l).map(::label)
        assertEquals("T:tip", steps[steps.size - 2])
        assertEquals("A:a very big apple", steps.last())
    }

    @Test
    fun aTipNeverTakesTheOnlyExerciseOfAWordWithoutMatching() {
        val l = lesson(listOf(card("你"), tip), choice("你", "you", "me"))
        assertEquals(listOf("T:你", "P:你", "T:tip"), LessonPlan.steps(l).map(::label))
    }

    @Test
    fun framePatternsMatchTheirPartsInOrder() {
        assertTrue(LessonPlan.matchesPattern("太…了", "这个太贵了！"))
        assertTrue(LessonPlan.matchesPattern("快…了", "快下雨了。"))
        assertFalse(LessonPlan.matchesPattern("太…了", "了不起，太好"))
        assertTrue(LessonPlan.matchesPattern("你好", "你好吗"))
    }

    @Test
    fun everyCardAndExerciseIsKeptOnce() {
        val l = lesson(
            listOf(card("一"), tip, card("二"), card("三")),
            choice("三", "3", "2"), choice("一", "1", "2"), WriteExercise("二"), choice("x", "一", "二"),
        )
        val steps = LessonPlan.steps(l)
        assertEquals(l.intro.size + l.exercises.size, steps.size)
        assertEquals(l.intro, steps.filterIsInstance<LessonStep.Teach>().map { it.card })
        assertEquals(l.exercises.toSet(), steps.filterIsInstance<LessonStep.Practice>().map { it.exercise }.toSet())
    }

    @Test
    fun coachingComesBeforeTheFirstExerciseOfEachNewKind() {
        val l = lesson(
            emptyList(),
            choice("a", "x", "y"),
            WriteExercise("人"),
            choice("b", "x", "y"),
            WriteExercise("大"),
            ListenExercise(speak = "我", options = listOf("我", "他"), answer = 0),
        )
        val steps = LessonPlan.steps(l, seenKinds = setOf(ExerciseKind.Choice))
        assertEquals(listOf("P:a", "C:Write", "W:人", "P:b", "W:大", "C:Listen", "L:我"), steps.map(::label))

        val fresh = LessonPlan.steps(l, seenKinds = emptySet())
        assertEquals("C:Choice", label(fresh.first()))
        assertEquals(3, fresh.count { it is LessonStep.Coach })
    }

    @Test
    fun everyKindHasCoaching() {
        for (kind in ExerciseKind.entries) {
            val c = LessonPlan.coaching(kind)
            assertTrue(c.title.isNotBlank() && c.body.isNotBlank())
        }
        assertEquals(5, LessonPlan.coaching(ExerciseKind.Tone).points.size)
    }

    @Test
    fun focusCardsPreferTheTestedWord() {
        val cards = listOf(card("你"), card("好"), card("你好"), card("老师"), card("我"), tip)
        assertEquals(listOf("你好"), LessonPlan.focusCards(choice("你好", "hello", "bye"), cards).map { it.hanzi })
        assertEquals(
            listOf("老师"),
            LessonPlan.focusCards(choice("teacher", "妈妈", "老师", answer = 1), cards).map { it.hanzi },
        )
        assertEquals(
            listOf("老师", "我"),
            LessonPlan.focusCards(ArrangeExercise(english = "I am a teacher", answer = listOf("我", "是", "老师")), cards)
                .map { it.hanzi },
        )
        // Contained, not exact: 你们 contains 你.
        assertEquals(listOf("你"), LessonPlan.focusCards(WriteExercise("你们"), cards).map { it.hanzi })
        assertTrue(LessonPlan.focusCards(ToneExercise(pinyin = "ma3"), cards).isEmpty())
        assertTrue(LessonPlan.focusCards(choice("你好", "a", "b"), emptyList()).isEmpty())
    }

    @Test
    fun explanationUsesExplainThenCards() {
        val cards = listOf(card("谢谢"))
        val withNote = ChoiceExercise(prompt = "谢谢", options = listOf("thanks", "bye"), answer = 0, explain = "Said twice.")
        assertEquals("Said twice.", LessonPlan.explanation(withNote, cards))
        assertEquals("谢谢 pin-谢谢 — means-谢谢", LessonPlan.explanation(choice("谢谢", "thanks", "bye"), cards))
        assertNull(LessonPlan.explanation(choice("hello", "a", "b"), emptyList()))
        assertNull(LessonPlan.describe(tip))

        val tone = LessonPlan.explanation(ToneExercise(pinyin = "ma3"), emptyList())
        assertTrue("tone explanation: $tone", tone != null && "3rd tone" in tone)
    }

    @Test
    fun reviewWordsBecomeCards() {
        val cards = LessonPlan.cardsOf(listOf(Word("好", "hǎo", "good", "👍")))
        assertEquals(IntroCard(hanzi = "好", pinyin = "hǎo", english = "good", image = "👍"), cards.single())
    }

    @Test
    fun skipIsNotCorrectAndNotRequeued() {
        assertFalse(Outcome.Skipped.countsAsCorrect)
        assertFalse(Outcome.Skipped.requeue)
        assertTrue(Outcome.Wrong.requeue)
        assertFalse(Outcome.Wrong.countsAsCorrect)
        assertTrue(Outcome.Correct.countsAsCorrect)
        assertFalse(Outcome.Correct.requeue)
    }

    @Test
    fun skipLowersXpAndAccuracy() {
        assertEquals(15, LessonPlan.xp(mistakes = 0, skipped = 0))
        assertEquals(13, LessonPlan.xp(mistakes = 1, skipped = 1))
        assertEquals(10, LessonPlan.xp(mistakes = 9, skipped = 0))
        assertEquals(100, LessonPlan.accuracy(correct = 4, mistakes = 0, skipped = 0))
        assertEquals(75, LessonPlan.accuracy(correct = 3, mistakes = 0, skipped = 1))
        assertEquals(100, LessonPlan.accuracy(correct = 0, mistakes = 0, skipped = 0))
    }

    @Test
    fun skipSchedulesTheWordSoon() {
        val today = 20_000L
        val deck = mapOf("我" to ReviewCard(Word("我", english = "I"), box = 3, interval = 16, due = today))
        val after = Scheduler.record(deck, listOf("我"), Outcome.Skipped.countsAsCorrect, today).getValue("我")
        assertEquals(today + 1, after.due)
        assertEquals(0, after.box)
        assertEquals(1, after.lapses)
    }

    @Test
    fun soundClipsAreShortAndFade() {
        for (sfx in Sfx.entries) {
            val clip = SoundSynth.render(sfx)
            val ms = clip.size * 1000 / SoundSynth.SAMPLE_RATE
            assertTrue("$sfx is $ms ms", ms in 100..800)
            assertTrue("$sfx is silent", clip.any { it > 1000 })
            assertTrue("$sfx starts with a click", kotlin.math.abs(clip.first().toInt()) < 200)
            assertTrue("$sfx ends with a click", kotlin.math.abs(clip.last().toInt()) < 200)
        }
    }

    private fun session(): Pair<LessonSession, List<LessonStep>> {
        val steps = listOf(
            LessonStep.Teach(card("你")),
            LessonStep.Practice(choice("你", "you", "me")),
            LessonStep.Practice(choice("好", "good", "bad")),
        )
        return LessonSession(steps) to steps
    }

    private fun fb(outcome: Outcome) = Feedback(outcome, "answer", given = "mine")

    @Test
    fun forwardStopsAtTheLiveStepAndExercisesCannotBeSkipped() {
        val (s, steps) = session()
        assertFalse(s.canGoBack)
        assertFalse(s.canGoForward)
        assertFalse(s.forward())
        assertEquals(steps[0], s.advance())
        assertEquals(steps[1], s.viewed?.step)
        // An unanswered exercise can't be passed: no forward, no advance, no continue.
        assertFalse(s.canGoForward)
        assertFalse(s.forward())
        assertNull(s.advance())
        assertFalse(s.continueAfterFeedback())
        assertEquals(steps[1], s.live)

        assertTrue(s.back())
        assertFalse(s.isLive)
        assertEquals(ShownStep(steps[0]), s.viewed)
        assertTrue(s.forward())
        assertTrue(s.isLive)
        assertFalse(s.forward())
        assertEquals(1, s.position)
    }

    @Test
    fun goingBackAndForthNeverRecordsTwice() {
        val (s, steps) = session()
        s.advance()
        assertTrue(s.answer(fb(Outcome.Correct)))
        assertFalse("answered once", s.answer(fb(Outcome.Wrong)))
        assertTrue(s.continueAfterFeedback())
        assertFalse(s.continueAfterFeedback())

        // Looking back at the answered exercise shows the answer, read-only.
        assertTrue(s.back())
        assertEquals(ShownStep(steps[1], fb(Outcome.Correct)), s.viewed)
        assertFalse(s.answer(fb(Outcome.Wrong)))
        assertFalse(s.continueAfterFeedback())
        assertTrue(s.back())
        assertNull("teach cards are not passed again while looking back", s.advance())
        assertFalse(s.back())
        assertEquals(1, s.correct)
        assertEquals(0, s.mistakes)
        assertEquals(2, s.done)

        // Answering is only possible back on the live step.
        assertTrue(s.forward())
        assertTrue(s.forward())
        assertTrue(s.isLive)
        assertEquals(steps[2], s.live)
        assertTrue(s.answer(fb(Outcome.Correct)))
        assertEquals(2, s.correct)
    }

    @Test
    fun wrongAnswersComeBackAndProgressFollowsTheLiveStep() {
        val (s, steps) = session()
        s.advance()
        s.answer(fb(Outcome.Wrong))
        s.continueAfterFeedback()
        assertEquals(steps[2], s.live)
        val progress = s.progress
        assertEquals(1f / 3, progress, 0.001f)

        s.answer(fb(Outcome.Skipped))
        s.continueAfterFeedback()
        assertEquals("the wrong one comes back", steps[1], s.live)
        assertEquals(3, s.history.size)
        assertEquals(steps[1], s.history[1].step)
        assertEquals(Outcome.Wrong, s.history[1].feedback?.outcome)

        s.back()
        s.back()
        assertEquals("viewing doesn't move progress", 2f / 3, s.progress, 0.001f)
        assertEquals(Outcome.Wrong, s.viewed?.feedback?.outcome)
        while (s.forward()) {
            // walk back to the live step
        }
        assertTrue(s.isLive)
        assertNull(s.viewed?.feedback)
        s.answer(fb(Outcome.Correct))
        s.continueAfterFeedback()
        assertTrue(s.isFinished)
        assertNull(s.viewed)
        assertEquals(1f, s.progress, 0.001f)
        assertEquals(listOf(1, 1, 1), listOf(s.correct, s.mistakes, s.skipped))
    }

    @Test
    fun emptySessionIsFinished() {
        val s = LessonSession(emptyList())
        assertTrue(s.isFinished)
        assertNull(s.viewed)
        assertNull(s.advance())
        assertFalse(s.answer(fb(Outcome.Correct)))
        assertEquals(0f, s.progress, 0f)
    }
}

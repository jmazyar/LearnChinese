package io.github.jmazyar.learnchinese

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Lesson step order (teach, then practise), hints, explanations and answer outcomes. */
class LessonPlanTest {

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
}

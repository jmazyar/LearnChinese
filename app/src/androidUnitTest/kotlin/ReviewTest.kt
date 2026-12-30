package io.github.jmazyar.learnchinese

import java.time.LocalDate
import kotlin.random.Random
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The spaced-repetition scheduler and review builder. */
class ReviewTest {

    private val today = 20_000L

    private fun word(h: String) = Word(h, english = "meaning of $h")

    private fun cardOf(h: String, due: Long, box: Int = 0, lapses: Int = 0) =
        ReviewCard(word(h), box = box, due = due, lapses = lapses)

    @Test
    fun intervalsGrowWithCorrectAnswers() {
        var card = cardOf("好", due = today)
        var day = today
        val intervals = mutableListOf<Int>()
        repeat(7) {
            card = Scheduler.answer(card, correct = true, today = day)
            intervals += card.interval
            assertEquals(day + card.interval, card.due)
            day = card.due
        }
        assertEquals(listOf(1, 3, 7, 16, 35), intervals.take(5))
        for (i in 1 until intervals.size) assertTrue("intervals $intervals", intervals[i] > intervals[i - 1])
    }

    @Test
    fun correctAnswerBeforeDueDoesNotPromote() {
        val card = cardOf("好", due = today + 3, box = 2)
        assertEquals(card, Scheduler.answer(card, correct = true, today = today))
    }

    @Test
    fun lapseResetsToOneDay() {
        val card = ReviewCard(word("好"), box = 4, interval = 16, due = today)
        val after = Scheduler.answer(card, correct = false, today = today)
        assertEquals(0, after.box)
        assertEquals(1, after.interval)
        assertEquals(today + 1, after.due)
        assertEquals(1, after.lapses)
        assertTrue(after.ease < card.ease)
        // After a lapse, the ladder starts again from 1 day.
        assertEquals(1, Scheduler.answer(after, correct = true, today = today + 1).interval)
    }

    @Test
    fun learnAddsNewWordsDueTomorrowAndKeepsOld() {
        val old = cardOf("你", due = today - 5, box = 3)
        val deck = Scheduler.learn(mapOf("你" to old), listOf(word("你"), word("好")), today)
        assertEquals(old, deck["你"])
        assertEquals(today + 1, deck.getValue("好").due)
    }

    @Test
    fun recordIgnoresWordsNotInDeck() {
        val deck = mapOf("你" to cardOf("你", due = today))
        val after = Scheduler.record(deck, listOf("你", "我"), correct = false, today = today)
        assertEquals(setOf("你"), after.keys)
        assertEquals(1, after.getValue("你").lapses)
    }

    @Test
    fun dueSelectionIsMostOverdueFirst() {
        val deck = listOf(
            cardOf("a", due = today),
            cardOf("b", due = today - 10),
            cardOf("c", due = today + 1),
            cardOf("d", due = today - 3),
        )
        assertEquals(listOf("b", "d", "a"), Scheduler.due(deck, today).map { it.word.hanzi })
        assertEquals(3, Scheduler.dueCount(deck, today))
    }

    @Test
    fun sessionIsCappedAndFallsBackToWeakest() {
        val many = (1..30).map { cardOf("w$it", due = today - it) }
        val session = Scheduler.session(many, today)
        assertEquals(Scheduler.SESSION_SIZE, session.size)
        assertEquals("w30", session.first().word.hanzi)

        val notDue = listOf(
            cardOf("strong", due = today + 30, box = 5),
            cardOf("weak", due = today + 1, box = 0, lapses = 2),
            cardOf("mid", due = today + 7, box = 2),
        )
        assertEquals(listOf("weak", "mid", "strong"), Scheduler.session(notDue, today).map { it.word.hanzi })
    }

    @Test
    fun testedWordsPerExerciseType() {
        assertEquals(listOf("好"), Scheduler.testedWords(ChoiceExercise("好", options = listOf("good", "bad"), answer = 0)))
        assertEquals(listOf("好"), Scheduler.testedWords(ChoiceExercise("good", options = listOf("你", "好"), answer = 1)))
        assertEquals(listOf("好"), Scheduler.testedWords(ListenExercise("好", options = listOf("好"), answer = 0)))
        assertEquals(listOf("好"), Scheduler.testedWords(WriteExercise("好")))
        assertEquals(listOf("我", "好"), Scheduler.testedWords(ArrangeExercise("I'm good", listOf("我", "好"))))
    }

    @Test
    fun builtReviewHasOneValidExercisePerWord() {
        val words = listOf("你", "好", "我们", "爸爸", "妈妈").map(::word)
        val lesson = ReviewBuilder.build(words, words, Random(1))
        assertEquals(REVIEW_LESSON_ID, lesson.id)
        assertEquals(words.size, lesson.exercises.size)
        for (ex in lesson.exercises) {
            when (ex) {
                is ChoiceExercise -> assertTrue(ex.answer in ex.options.indices && ex.options.size == ex.options.toSet().size)
                is ListenExercise -> assertEquals(ex.speak, ex.options[ex.answer])
                is WriteExercise -> assertEquals(1, ex.character.length)
                else -> throw AssertionError("unexpected $ex")
            }
        }
        val tested = lesson.exercises.flatMap { Scheduler.testedWords(it) }.toSet()
        assertEquals(words.map { it.hanzi }.toSet(), tested)
    }
}

/** Saved words: storage and practice sessions. */
class SavedWordsTest {

    private val today = 20_000L

    @Test
    fun encodeDecodeKeepsOrderAndFields() {
        var saved = emptyMap<String, Word>()
        saved = SavedWords.updated(saved, Word("你好", "nǐhǎo", "hello"), true)
        saved = SavedWords.updated(saved, Word("猫", "māo", "cat"), true)
        val decoded = SavedWords.decode(SavedWords.encode(saved))
        assertEquals(listOf("你好", "猫"), decoded.keys.toList())
        assertEquals(Word("猫", "māo", "cat"), decoded["猫"])
        assertEquals(emptyMap<String, Word>(), SavedWords.decode(null))
        assertEquals(emptyMap<String, Word>(), SavedWords.decode("not json"))
    }

    @Test
    fun savingAgainUpdatesInPlaceAndUnsavingRemoves() {
        var saved = SavedWords.updated(emptyMap(), Word("a", english = "1"), true)
        saved = SavedWords.updated(saved, Word("b"), true)
        saved = SavedWords.updated(saved, Word("a", english = "2"), true)
        assertEquals(listOf("a", "b"), saved.keys.toList())
        assertEquals("2", saved.getValue("a").english)
        assertEquals(listOf("b"), SavedWords.updated(saved, Word("a"), false).keys.toList())
    }

    @Test
    fun learnCanScheduleForToday() {
        val deck = Scheduler.learn(emptyMap(), listOf(Word("猫")), today, firstReviewIn = 0)
        assertEquals(today, deck.getValue("猫").due)
        assertEquals(1, Scheduler.dueCount(deck.values, today))
    }

    @Test
    fun savedSessionTakesDueThenWeakest() {
        val words = (1..15).map { Word("w$it", english = "m$it") }
        val deck = mapOf(
            "w1" to ReviewCard(words[0], due = today + 5, box = 3),
            "w2" to ReviewCard(words[1], due = today - 2),
            "w3" to ReviewCard(words[2], due = today + 1, box = 0, lapses = 2),
            "w4" to ReviewCard(words[3], due = today + 9, box = 5),
        )
        // w5..w15 are not in the deck and count as due today.
        val session = ReviewBuilder.savedSession(words, deck, today)
        assertEquals(Scheduler.SESSION_SIZE, session.size)
        assertEquals("w2", session.first().hanzi)
        assertTrue("w4" !in session.map { it.hanzi })

        val notDue = ReviewBuilder.savedSession(words.take(4), deck, today)
        assertEquals(listOf("w2", "w3", "w1", "w4"), notDue.map { it.hanzi })
        assertEquals(emptyList<Word>(), ReviewBuilder.savedSession(emptyList(), deck, today))
    }

    @Test
    fun savedLessonUsesItsId() {
        val words = listOf("你", "好", "猫").map { Word(it, english = "meaning of $it") }
        val lesson = ReviewBuilder.build(words, words, Random(2), id = SAVED_LESSON_ID, title = "Saved words")
        assertEquals(SAVED_LESSON_ID, lesson.id)
        assertEquals(words.size, lesson.exercises.size)
    }

    @Test
    fun epochDaysMatchLocalDate() {
        // The streak's stored day ("last_day") was written with LocalDate.toString(); EpochDays must agree.
        var day = LocalDate.of(1999, 12, 25).toEpochDay()
        val end = LocalDate.of(2101, 3, 5).toEpochDay()
        while (day <= end) {
            val date = LocalDate.ofEpochDay(day)
            assertEquals(date.toString(), EpochDays.format(day))
            assertEquals(day, EpochDays.parse(date.toString()))
            day += 1
        }
        assertNull(EpochDays.parse("2023-02-29"))
        assertNull(EpochDays.parse("garbage"))
    }

    @Test
    fun routeArgsAndEmojiNamesAreEncoded() {
        assertEquals("%E4%BD%A0", encodeRouteArg("你"))
        assertEquals("a-b_c.d", encodeRouteArg("a-b_c.d"))
        assertEquals("%2F%20", encodeRouteArg("/ "))
        assertEquals("1f434", emojiFileName("🐴"))
        assertEquals("2764", emojiFileName("❤️"))
    }
}

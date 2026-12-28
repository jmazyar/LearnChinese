package io.github.jmazyar.learnchinese

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.random.Random

class PinyinLearnTest {

    private val audioName = Regex("[a-z]+[1-5]")

    @Test
    fun everyExampleIsAValidSyllableWithAnAudioFileName() {
        val examples = PinyinGuide.allExamples
        assertTrue(examples.size > 60)
        examples.forEach { e ->
            assertTrue("${e.spelling} should be valid", PinyinChart.isValid(e.spelling))
            assertTrue("${e.spelling}${e.tone} tone", e.tone in 1..5)
            assertTrue("${e.numbered} is not a file name", audioName.matches(e.numbered))
            assertEquals(PinyinChart.find(e.spelling)!!.numbered(e.tone), e.numbered)
        }
    }

    @Test
    fun uIsWrittenVInFileNamesAndMarkedInText() {
        val green = PinyinExample("lü", 4)
        assertEquals("lv4", green.numbered)
        assertEquals("lǜ", green.marked)
        assertEquals(listOf("mā", "má", "mǎ", "mà", "ma"), PinyinGuide.TONES.map { it.example.marked })
    }

    @Test
    fun initialsCoverTheChartAndExamplesUseTheirInitial() {
        val sounds = PinyinGuide.INITIAL_GROUPS.flatMap { it.sounds }
        assertEquals(PinyinChart.INITIALS.filter { it.isNotEmpty() } + listOf("y", "w"), sounds.map { it.letter })
        sounds.filter { it.letter !in setOf("y", "w") }.forEach {
            assertEquals(it.letter, PinyinChart.find(it.example.spelling)!!.initial)
        }
        // Aspirated pairs carry a note on both members.
        listOf("b", "p", "d", "t", "g", "k", "j", "q", "zh", "ch", "z", "c").forEach { letter ->
            assertTrue("$letter needs a note", sounds.first { it.letter == letter }.note.isNotEmpty())
        }
    }

    @Test
    fun finalsCoverTheChartAndExamplesUseTheirFinal() {
        val sounds = PinyinGuide.FINAL_GROUPS.flatMap { it.sounds }
        assertEquals(PinyinChart.FINALS.filter { it != "-i" }.toSet(), sounds.map { it.letter }.toSet())
        assertEquals(sounds.size, sounds.map { it.letter }.toSet().size)
        sounds.forEach { assertEquals(it.letter, PinyinChart.find(it.example.spelling)!!.final) }
    }

    @Test
    fun zeroInitialSpellings() {
        val map = PinyinGuide.zeroInitialSpellings.toMap()
        assertEquals("yi", map["i"])
        assertEquals("you", map["iu"])
        assertEquals("wu", map["u"])
        assertEquals("wei", map["ui"])
        assertEquals("yu", map["ü"])
        assertEquals("yuan", map["üan"])
        assertTrue("a" !in map)
    }

    @Test
    fun quizQuestionsHaveFourDistinctOptionsIncludingTheAnswer() {
        val groups = PinyinGuide.INITIAL_GROUPS.map { g -> g.sounds.map { it.example } }
        repeat(200) { seed ->
            val q = PinyinQuiz.question(groups, Random(seed))
            assertEquals(PinyinQuiz.OPTIONS, q.options.size)
            assertEquals(4, q.options.map { it.marked }.toSet().size)
            assertTrue(q.options.any { q.isCorrect(it) })
            assertEquals(1, q.options.count { q.isCorrect(it) })
        }
    }

    @Test
    fun quizDistractorsComeFromTheSameGroupFirst() {
        val curled = PinyinGuide.INITIAL_GROUPS.first { it.title == "Tongue curled" }.sounds.map { it.example }
        val groups = PinyinGuide.INITIAL_GROUPS.map { g -> g.sounds.map { it.example } }
        repeat(200) { seed ->
            val q = PinyinQuiz.question(groups, Random(seed))
            if (q.answer in curled) assertEquals(curled.toSet(), q.options.toSet())
        }
    }

    @Test
    fun quizWorksWithSmallPools() {
        val q = PinyinQuiz.question(listOf(listOf(PinyinExample("ma", 1), PinyinExample("ba", 1))), Random(1))
        assertEquals(2, q.options.size)
    }

    @Test
    fun toneQuestionOffersTheFourTonesOfOneSyllable() {
        repeat(50) { seed ->
            val q = PinyinQuiz.toneQuestion(PinyinGuide.TONE_QUIZ_SPELLINGS, Random(seed))
            assertEquals(listOf(1, 2, 3, 4), q.options.map { it.tone })
            assertEquals(1, q.options.map { it.spelling }.toSet().size)
            assertTrue(q.answer in q.options)
            assertTrue(PinyinGuide.TONE_QUIZ_SPELLINGS.all { PinyinChart.isValid(it) })
        }
    }

    @Test
    fun wrongChoiceIsNotCorrect() {
        val q = PinyinQuestion(PinyinExample("ma", 1), listOf(PinyinExample("ma", 1), PinyinExample("ma", 3)))
        assertTrue(q.isCorrect(PinyinExample("ma", 1, "妈")))
        assertTrue(!q.isCorrect(PinyinExample("ma", 3)))
    }

    @Test
    fun toneTypingExamplesConvertToTheirMarkedForm() {
        assertTrue(ToneTyping.EXAMPLES.size >= 6)
        ToneTyping.EXAMPLES.forEach { e ->
            assertEquals(e.typed, e.marked, ToneTyping.convert(e.typed))
            val tokens = Regex("[A-Za-zÜü:]+[0-5]").findAll(e.typed).count()
            val syllables = ToneTyping.syllables(e.typed)
            assertEquals("${e.typed} should be all valid syllables", tokens, syllables.size)
            syllables.forEach { assertTrue("$it is not a file name", audioName.matches(it)) }
        }
        // Without an apostrophe, the plain converter agrees.
        ToneTyping.EXAMPLES.filter { '\'' !in it.marked }.forEach { assertEquals(it.marked, Pinyin.toMarked(it.typed)) }
    }

    @Test
    fun toneTypingHandlesNeutralUmlautAndApostrophe() {
        assertEquals("ma", ToneTyping.convert("ma0"))
        assertEquals("ma", ToneTyping.convert("ma5"))
        assertEquals("ma", ToneTyping.convert("ma"))
        assertEquals("lǜ", ToneTyping.convert("lv4"))
        assertEquals("lǜ", ToneTyping.convert("lu:4"))
        assertEquals("nǚ", ToneTyping.convert("nv3"))
        assertEquals("lüè", ToneTyping.convert("lu:e4"))
        assertEquals("jù", ToneTyping.convert("ju4"))
        assertEquals("nǐhǎo", ToneTyping.convert("ni3hao3"))
        assertEquals("guì liù dōu", ToneTyping.convert("gui4 liu4 dou1"))
        assertEquals("xī'ān", ToneTyping.convert("xi1an1"))
        assertEquals("xī ān", ToneTyping.convert("xi1 an1"))
        assertEquals(listOf("ni3", "hao3"), ToneTyping.syllables("Ni3hao3"))
        assertEquals(listOf("nv3", "ma5"), ToneTyping.syllables("nü3 ma0 qx4"))
    }

    @Test
    fun toneTypingRulesArePartOfTheGuide() {
        assertTrue(PinyinGuide.TONE_TYPING_RULES.size >= 5)
        assertTrue(PinyinGuide.TONE_TYPING_RULES.flatMap { it.examples }.all { it in PinyinGuide.allExamples })
    }
}

package io.github.jmazyar.learnchinese

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PinyinChartTest {

    private val spellings = PinyinChart.syllables.map { it.spelling }

    @Test
    fun syllableCountIsInTheExpectedRange() {
        assertTrue("got ${spellings.size}", spellings.size in 395..415)
        assertEquals("duplicate spellings", spellings.size, spellings.toSet().size)
    }

    @Test
    fun validSyllablesExist() {
        listOf(
            "zhi", "chi", "shi", "ri", "zi", "ci", "si", "yu", "nü", "lü", "lüe", "nüe", "jue", "qu", "xu",
            "er", "weng", "yi", "wu", "you", "wei", "wen", "yue", "yuan", "yun", "fo", "diu", "dia",
        ).forEach { assertTrue("$it should be valid", PinyinChart.isValid(it)) }
    }

    @Test
    fun invalidSyllablesAreMissing() {
        listOf(
            "bü", "jü", "qü", "xü", "jüe", "yü", "ju:", "nue", "lue", "fong", "fiao", "lo", "ten", "chua",
            "bong", "ri1", "i", "u", "ü", "ui", "iu", "un", "ueng", "jiu:", "go", "ji_",
        ).forEach { assertFalse("$it should be invalid", PinyinChart.isValid(it)) }
    }

    @Test
    fun alternativeUSpellingsAreAccepted() {
        assertEquals("lüe", PinyinChart.find("lve")?.spelling)
        assertEquals("nü", PinyinChart.find("nu:")?.spelling)
    }

    @Test
    fun spellingRules() {
        assertEquals("yi", PinyinChart.spell("", "i"))
        assertEquals("ying", PinyinChart.spell("", "ing"))
        assertEquals("ya", PinyinChart.spell("", "ia"))
        assertEquals("you", PinyinChart.spell("", "iu"))
        assertEquals("wu", PinyinChart.spell("", "u"))
        assertEquals("wei", PinyinChart.spell("", "ui"))
        assertEquals("wen", PinyinChart.spell("", "un"))
        assertEquals("weng", PinyinChart.spell("", "ueng"))
        assertEquals("yuan", PinyinChart.spell("", "üan"))
        assertEquals("ju", PinyinChart.spell("j", "ü"))
        assertEquals("que", PinyinChart.spell("q", "üe"))
        assertEquals("lü", PinyinChart.spell("l", "ü"))
        assertEquals("zhi", PinyinChart.spell("zh", "-i"))
    }

    @Test
    fun numberedFileNameUsesVForU() {
        assertEquals("nv3", PinyinChart.find("nü")!!.numbered(3))
        assertEquals("lve4", PinyinChart.find("lüe")!!.numbered(4))
        assertEquals("ju1", PinyinChart.find("ju")!!.numbered(1))
    }

    @Test
    fun markedFormsPlaceToneMarks() {
        val ma = PinyinChart.find("ma")
        assertNotNull(ma)
        assertEquals(listOf("mā", "má", "mǎ", "mà"), (1..4).map { ma!!.marked(it) })
        assertEquals("nǚ", PinyinChart.find("nü")!!.marked(3))
        assertEquals("liù", PinyinChart.find("liu")!!.marked(4))
        assertEquals("guì", PinyinChart.find("gui")!!.marked(4))
    }

    @Test
    fun everyInitialHasSyllables() {
        PinyinChart.INITIALS.forEach { assertTrue(it, PinyinChart.withInitial(it).isNotEmpty()) }
        assertEquals(PinyinChart.syllables.size, PinyinChart.INITIALS.sumOf { PinyinChart.withInitial(it).size })
    }
}

package io.github.jmazyar.learnchinese

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PinyinTest {

    @Test
    fun syllableToMarkedPlacesToneMarks() {
        val cases = mapOf(
            "ni3" to "nǐ",
            "hao3" to "hǎo",
            "lv4" to "lǜ",
            "lu:4" to "lǜ",
            "nv3" to "nǚ",
            "Zhong1" to "Zhōng",
            "liu2" to "liú",
            "gui4" to "guì",
            "dou1" to "dōu",
            "er2" to "ér",
            "xue2" to "xué",
            "ma5" to "ma",
        )
        for ((numbered, marked) in cases) {
            assertEquals("syllableToMarked($numbered)", marked, Pinyin.syllableToMarked(numbered))
        }
    }

    @Test
    fun syllableToMarkedLeavesInvalidInputUnchanged() {
        assertEquals("hello", Pinyin.syllableToMarked("hello"))
        assertEquals("ni", Pinyin.syllableToMarked("ni"))
        assertEquals("ni6", Pinyin.syllableToMarked("ni6"))
        assertEquals("", Pinyin.syllableToMarked(""))
        assertEquals("ni3 hao3", Pinyin.syllableToMarked("ni3 hao3"))
    }

    @Test
    fun toMarkedConvertsSentenceAndKeepsPunctuation() {
        assertEquals("Nǐ hǎo, wǒ shì lǎoshī!", Pinyin.toMarked("Ni3 hao3, wo3 shi4 lao3shi1!"))
        assertEquals("nǐ hǎo ma?", Pinyin.toMarked("ni3 hao3 ma5?"))
    }

    @Test
    fun toneOfReadsTheNumber() {
        assertEquals(3, Pinyin.toneOf("ma3"))
        assertEquals(1, Pinyin.toneOf("ma1"))
        assertEquals(4, Pinyin.toneOf("lv4"))
        assertEquals(5, Pinyin.toneOf("ma5"))
        assertEquals(5, Pinyin.toneOf("ma"))
        assertEquals(5, Pinyin.toneOf(""))
    }

    @Test
    fun stripTonesRemovesMarksAndNumbers() {
        assertEquals("ni hao", Pinyin.stripTones("nǐ hǎo"))
        assertEquals("ni hao", Pinyin.stripTones("ni3 hao3"))
        assertEquals("Zhongguo", Pinyin.stripTones("Zhōngguó"))
        assertEquals("lü", Pinyin.stripTones("lǜ"))
    }

    @Test
    fun hasTonesDetectsMarksAndNumbers() {
        assertTrue(Pinyin.hasTones("ni3"))
        assertTrue(Pinyin.hasTones("nǐ"))
        assertTrue(Pinyin.hasTones("Zhōngguó"))
        assertFalse(Pinyin.hasTones("ni hao"))
        assertFalse(Pinyin.hasTones("ma5"))
        assertFalse(Pinyin.hasTones(""))
    }

    @Test
    fun tonelessKeyNormalises() {
        assertEquals("nver", Pinyin.tonelessKey("nǚ ér"))
        assertEquals("nver", Pinyin.tonelessKey("Nǚ ér"))
        assertEquals("nver", Pinyin.tonelessKey("nu:3 er2"))
        assertEquals("zhongguo", Pinyin.tonelessKey("Zhong1 guo2"))
    }

    @Test
    fun tonedKeyMatchesNumberedAndMarked() {
        assertEquals("zhōngguó", Pinyin.tonedKey("zhōngguó"))
        assertEquals(Pinyin.tonedKey("zhōngguó"), Pinyin.tonedKey("Zhong1 guo2"))
        assertEquals(Pinyin.tonedKey("nǚ"), Pinyin.tonedKey("nv3"))
    }

    @Test
    fun formatWordJoinsSyllables() {
        assertEquals("Xī'ān", Pinyin.formatWord("Xi1 an1"))
        assertEquals("Xi1an1", Pinyin.formatWord("Xi1 an1", marks = false))
        assertEquals("Zhōngguó", Pinyin.formatWord("Zhong1 guo2"))
        assertEquals("nǚ'ér", Pinyin.formatWord("nu:3 er2"))
        assertEquals("", Pinyin.formatWord(""))
    }
}

class DictionaryTest {

    private val entries = listOf(
        // The surname comes first so best() cannot win just by list order.
        DictEntry("王", "王", "Wang2", "/surname Wang/"),
        DictEntry("王", "王", "wang2", "/king/"),
        DictEntry("我", "我", "wo3", "/I; me; my/"),
        DictEntry("愛", "爱", "ai4", "/to love/"),
        DictEntry("中", "中", "zhong1", "/within; among; middle/"),
        DictEntry("國", "国", "guo2", "/country; nation/"),
        DictEntry("中國", "中国", "Zhong1 guo2", "/China/"),
        DictEntry("了", "了", "le5", "/(completed action marker)/"),
        DictEntry("了", "了", "liao3", "/to finish; to understand/"),
        DictEntry("好", "好", "hao3", "/good; well/"),
        DictEntry("好", "好", "hao4", "/to be fond of/"),
    )
    private val dict = Dictionary(entries)

    @Test
    fun sizeCountsEntries() {
        assertEquals(entries.size, dict.size)
    }

    @Test
    fun segmentUsesLongestMatch() {
        val segments = dict.segment("我爱中国")
        assertEquals(listOf("我", "爱", "中国"), segments.map { it.text })
        assertTrue(segments.all { it.entry != null })
        assertEquals("Zhong1 guo2", segments[2].entry?.pinyin)
    }

    @Test
    fun segmentKeepsUnknownText() {
        val segments = dict.segment("我abc")
        assertEquals(2, segments.size)
        assertEquals(Segment("abc", null), segments[1])
        assertTrue(dict.segment("").isEmpty())
    }

    @Test
    fun toPinyinWithMarks() {
        assertEquals("wǒ ài Zhōngguó.", dict.toPinyin("我爱中国。"))
    }

    @Test
    fun toPinyinWithoutMarks() {
        assertEquals("wo3 ai4 Zhong1guo2.", dict.toPinyin("我爱中国。", marks = false))
    }

    @Test
    fun toPinyinPassesLatinTextThrough() {
        assertEquals("wǒ love Zhōngguó", dict.toPinyin("我 love 中国"))
        assertEquals("hello world", dict.toPinyin("hello world"))
        assertEquals("nǐ? wǒ!", Dictionary(entries + DictEntry("你", "你", "ni3", "/you/")).toPinyin("你？我！"))
    }

    @Test
    fun searchByPinyinWithoutTones() {
        assertEquals(listOf("中国"), dict.searchByPinyin("zhongguo").map { it.simplified })
        assertEquals(listOf("中国"), dict.searchByPinyin(" zhong guo ").map { it.simplified })
        assertEquals(setOf("hao3", "hao4"), dict.searchByPinyin("hao").map { it.pinyin }.toSet())
    }

    @Test
    fun searchByPinyinWithTones() {
        assertEquals(listOf("中国"), dict.searchByPinyin("zhong1guo2").map { it.simplified })
        assertEquals(listOf("中国"), dict.searchByPinyin("zhōngguó").map { it.simplified })
        assertEquals(listOf("hao3"), dict.searchByPinyin("hao3").map { it.pinyin })
        assertTrue(dict.searchByPinyin("zhong2guo2").isEmpty())
    }

    @Test
    fun searchByPinyinMissingOrEmpty() {
        assertTrue(dict.searchByPinyin("nihao").isEmpty())
        assertTrue(dict.searchByPinyin("").isEmpty())
        assertTrue(dict.searchByPinyin("   ").isEmpty())
    }

    @Test
    fun searchByPinyinRanksCommonReadingFirst() {
        assertEquals("wang2", dict.searchByPinyin("wang").first().pinyin)
        assertEquals(1, dict.searchByPinyin("wang", limit = 1).size)
    }

    @Test
    fun bestPrefersLowercaseCommonReading() {
        assertEquals("wang2", dict.best("王")?.pinyin)
        assertEquals(2, dict.lookup("王").size)
        assertNull(dict.best("猫"))
    }

    @Test
    fun parseSkipsMalformedLines() {
        val lines = sequenceOf(
            "中國\t中国\tZhong1 guo2\t/China/",
            "",
            "broken line",
            "a\tb\tc",
            "我\t我\two3\t/I; me/",
        )
        val parsed = Dictionary.parse(lines)
        assertEquals(2, parsed.size)
        assertEquals("wǒ", parsed.toPinyin("我"))
        assertEquals(listOf("China"), parsed.best("中国")?.definitions)
    }

    @Test
    fun traditionalLookup() {
        assertEquals("国", dict.lookup("國").single().simplified)
        assertEquals("中国", dict.best("中國")?.simplified)
        assertEquals("wǒ ài Zhōngguó", dict.toPinyin("我愛中國"))
        assertTrue(dict.lookup("龍").isEmpty())
    }

    @Test
    fun entryDefinitionsAndMarkedPinyin() {
        val entry = dict.best("我")
        assertNotNull(entry)
        assertEquals(listOf("I; me; my"), entry!!.definitions)
        assertEquals("wǒ", entry.pinyinMarked)
        assertEquals("Zhōngguó", dict.best("中国")!!.pinyinMarked)
    }
}

class StrokeMatcherTest {

    /** A horizontal stroke across the box, left to right. */
    private val median = listOf(Pt(100f, 500f), Pt(500f, 500f), Pt(900f, 500f))

    /** A slightly wobbly hand-drawn line along [median]. */
    private fun wobbly(): List<Pt> = (0..20).map { i ->
        val x = 110f + i * 39f
        val y = 500f + if (i % 2 == 0) 15f else -15f
        Pt(x, y)
    }

    @Test
    fun wobblyStrokeAlongMedianMatches() {
        assertTrue(StrokeMatcher.matches(wobbly(), median))
    }

    @Test
    fun reversedStrokeFails() {
        assertFalse(StrokeMatcher.matches(wobbly().reversed(), median))
    }

    @Test
    fun shiftedStrokeFails() {
        val shifted = wobbly().map { Pt(it.x, it.y + 400f) }
        assertFalse(StrokeMatcher.matches(shifted, median))
    }

    @Test
    fun tooShortStrokeFails() {
        assertFalse(StrokeMatcher.matches(listOf(Pt(100f, 500f), Pt(180f, 500f)), median))
    }

    @Test
    fun singlePointFails() {
        assertFalse(StrokeMatcher.matches(listOf(Pt(500f, 500f)), median))
        assertFalse(StrokeMatcher.matches(emptyList(), median))
    }

    @Test
    fun resampleReturnsNPointsKeepingEnds() {
        val line = listOf(Pt(0f, 0f), Pt(30f, 0f), Pt(100f, 0f))
        val out = StrokeMatcher.resample(line, 11)
        assertEquals(11, out.size)
        assertEquals(0f, out.first().x, 0.01f)
        assertEquals(0f, out.first().y, 0.01f)
        assertEquals(100f, out.last().x, 0.5f)
        assertEquals(0f, out.last().y, 0.5f)
        for (i in 1 until out.size) {
            assertEquals("spacing at $i", 10f, out[i].x - out[i - 1].x, 0.5f)
        }
    }

    @Test
    fun resampleWobblyStrokeKeepsEnds() {
        val stroke = wobbly()
        val out = StrokeMatcher.resample(stroke, 16)
        assertEquals(16, out.size)
        assertEquals(stroke.first(), out.first())
        assertEquals(stroke.last().x, out.last().x, 1f)
        assertEquals(stroke.last().y, out.last().y, 1f)
    }

    @Test
    fun resampleDegenerateInput() {
        assertTrue(StrokeMatcher.resample(emptyList(), 5).isEmpty())
        assertEquals(List(5) { Pt(3f, 4f) }, StrokeMatcher.resample(listOf(Pt(3f, 4f)), 5))
    }

    @Test
    fun lengthOfPolyline() {
        assertEquals(800f, StrokeMatcher.length(median), 0.01f)
        assertEquals(0f, StrokeMatcher.length(listOf(Pt(1f, 1f))), 0.0f)
    }
}

class HanTextTest {

    @Test
    fun hasHanFindsAnyCharacter() {
        assertTrue("好".hasHan())
        assertTrue("variant of 好".hasHan())
        assertFalse("good".hasHan())
        assertFalse("nǐ hǎo".hasHan())
    }

    @Test
    fun isMostlyHanIgnoresWhitespace() {
        assertTrue("你 好".isMostlyHan())
        assertTrue("你好!".isMostlyHan())
        assertFalse("variant of 好".isMostlyHan())
        assertFalse("".isMostlyHan())
        assertFalse("   ".isMostlyHan())
    }

    @Test
    fun toneMarkedVowels() {
        assertTrue(Pinyin.isToneMarked('ǎ'))
        assertTrue(Pinyin.isToneMarked('Ǘ'))
        assertFalse(Pinyin.isToneMarked('a'))
        assertFalse(Pinyin.isToneMarked('ü'))
    }
}

class DictEntryTest {

    @Test
    fun firstDefinitionSkipsBlankParts() {
        assertEquals("good", DictEntry("好", "好", "hao3", "/good/well/").firstDefinition)
        assertEquals("good", DictEntry("好", "好", "hao3", "// /good/").firstDefinition)
        assertEquals("good", DictEntry("好", "好", "hao3", "good").firstDefinition)
        assertEquals("", DictEntry("好", "好", "hao3", "//").firstDefinition)
    }

    @Test
    fun firstDefinitionMatchesDefinitions() {
        val e = DictEntry("中國", "中国", "Zhong1 guo2", "/China/Middle Kingdom/")
        assertEquals(e.definitions.first(), e.firstDefinition)
    }

    @Test
    fun pinyinSearchKeepsEntryOrderForTies() {
        val dict = Dictionary(
            listOf(
                DictEntry("妈", "妈", "ma1", "/mother/"),
                DictEntry("吗", "吗", "ma5", "/question particle/"),
                DictEntry("马", "马", "ma3", "/horse/"),
            ),
        )
        assertEquals(listOf("妈", "吗", "马"), dict.searchByPinyin("ma").map { it.simplified })
        assertEquals(listOf("马"), dict.searchByPinyin("ma3").map { it.simplified })
    }
}

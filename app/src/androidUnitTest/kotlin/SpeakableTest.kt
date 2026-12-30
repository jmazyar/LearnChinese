package io.github.jmazyar.learnchinese

import io.github.jmazyar.learnchinese.Speakable.Hanzi
import io.github.jmazyar.learnchinese.Speakable.PinyinWord
import io.github.jmazyar.learnchinese.Speakable.Plain
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SpeakableTest {

    @Test
    fun charactersTakeTheirReadingFromBracketsOrAdjacentPinyin() {
        val text = "Most characters combine parts. 妈 (mā, mother) = 女 woman + 马 mǎ."
        assertEquals(
            listOf(
                Plain("Most characters combine parts. "),
                Hanzi("妈", listOf("ma1")),
                Plain(" ("),
                PinyinWord("mā", listOf("ma1"), isReading = true),
                Plain(", mother) = "),
                Hanzi("女"),
                Plain(" woman + "),
                Hanzi("马", listOf("ma3")),
                Plain(" "),
                PinyinWord("mǎ", listOf("ma3"), isReading = true),
                Plain("."),
            ),
            Speakable.parse(text),
        )
    }

    @Test
    fun toneMarkedPinyinIsSpeakableButEnglishIsNot() {
        assertEquals(
            listOf(PinyinWord("mā", listOf("ma1")), Plain(" and "), PinyinWord("mǎ", listOf("ma3")), Plain(" are different words")),
            Speakable.parse("mā and mǎ are different words"),
        )
        assertEquals(
            listOf(Hanzi("中国"), Plain(" is "), PinyinWord("Zhōngguó", listOf("zhong1", "guo2"))),
            Speakable.parse("中国 is Zhōngguó"),
        )
    }

    @Test
    fun aQuestionIsOnePieceWithItsMark() {
        assertEquals(
            listOf(Hanzi("你多大？"), Plain(" “How old are you?”")),
            Speakable.parse("你多大？ “How old are you?”"),
        )
    }

    @Test
    fun patternsSplitIntoTheirParts() {
        assertEquals(
            listOf(Hanzi("太"), Plain(" + adjective + "), Hanzi("了"), Plain(": "), Hanzi("太贵了！")),
            Speakable.parse("太 + adjective + 了: 太贵了！"),
        )
        assertEquals(
            listOf(Plain("the frame "), Hanzi("快"), Plain("…"), Hanzi("了")),
            Speakable.parse("the frame 快…了"),
        )
    }

    @Test
    fun textWithoutChineseOrTonesIsPlain() {
        val text = "Pinyin is not English spelling: x sounds close to “sh” and zh to “j”, b like p."
        assertEquals(listOf(Plain(text)), Speakable.parse(text))
        assertFalse(Speakable.hasSpeakable(text))
        assertEquals(emptyList<Speakable.Span>(), Speakable.parse(""))
    }

    @Test
    fun fullWidthPunctuation() {
        // A comma between characters joins a sentence; 。 ends it; 、 separates.
        assertEquals(
            listOf(Hanzi("你好，我叫小明。"), Hanzi("我是学生。")),
            Speakable.parse("你好，我叫小明。我是学生。"),
        )
        assertEquals(listOf(Hanzi("妈"), Plain("、"), Hanzi("马")), Speakable.parse("妈、马"))
        assertEquals(
            listOf(Hanzi("你好", listOf("ni3", "hao3")), Plain("（"), PinyinWord("nǐ hǎo", listOf("ni3", "hao3"), isReading = true), Plain("）")),
            Speakable.parse("你好（nǐ hǎo）"),
        )
        // A comma before Latin text is not part of the piece.
        assertEquals(listOf(Hanzi("好"), Plain("， ok")), Speakable.parse("好， ok"))
    }

    @Test
    fun readingNeedsAMatchingSyllableCount() {
        assertEquals(
            listOf(Hanzi("不客气", listOf("bu2", "ke4", "qi5")), Plain(" "), PinyinWord("bú kèqi", listOf("bu2", "ke4", "qi5"), isReading = true)),
            Speakable.parse("不客气 bú kèqi"),
        )
        assertEquals(
            listOf(Hanzi("你好"), Plain(" "), PinyinWord("hǎo", listOf("hao3"))),
            Speakable.parse("你好 hǎo"),
        )
    }

    @Test
    fun pinyinSyllables() {
        assertEquals(listOf("zhong1", "guo2"), Speakable.syllables("Zhōngguó"))
        assertEquals(listOf("xi1", "an1"), Speakable.syllables("Xī'ān"))
        assertEquals(listOf("dan4", "gao1"), Speakable.syllables("dàngāo"))
        assertEquals(listOf("ba4", "ba5"), Speakable.syllables("bàba"))
        assertEquals(listOf("nv3"), Speakable.syllables("nǚ"))
        assertEquals(listOf("zhe4"), Speakable.syllables("zhèr"))
        assertEquals(listOf("ni3", "hao3"), Speakable.syllables("ni3hao3"))
        assertEquals(listOf("lv4"), Speakable.syllables("lv4"))
        assertEquals(listOf("a1"), Speakable.syllables("ā"))
        assertNull(Speakable.syllables("ma")) // no tone
        assertNull(Speakable.syllables("café"))
        assertNull(Speakable.syllables("3rd"))
        assertNull(Speakable.syllables("mp3"))
    }

    @Test
    fun clipsPreferRecordingsThenTheReadingThenTheDictionary() {
        val dictionary = Dictionary.parse(sequenceOf("中國\t中国\tZhong1 guo2\t/China/", "好\t好\thao3\t/good/"))
        val recorded = setOf("你多大？")
        assertEquals(listOf(Clip.Word("你多大？")), Speakable.clips(Hanzi("你多大？"), dictionary) { it in recorded })
        assertEquals(
            listOf(Clip.Syllable("ni2"), Clip.Syllable("hao3")),
            Speakable.clips(Hanzi("你好", listOf("ni3", "hao3")), null) { false },
        )
        assertEquals(
            listOf(Clip.Syllable("Zhong1"), Clip.Syllable("guo2")), // CC-CEDICT capitals; file names are lowercased
            Speakable.clips(Hanzi("中国"), dictionary) { false },
        )
        assertEquals(emptyList<Clip>(), Speakable.clips(Hanzi("中国"), null) { false })
        assertEquals(listOf(Clip.Syllable("ma1")), Speakable.clips(PinyinWord("mā", listOf("ma1")), null) { false })
        assertEquals(emptyList<Clip>(), Speakable.clips(Plain("hi"), dictionary) { true })
        assertTrue(Speakable.hasSpeakable("mā"))
    }
}

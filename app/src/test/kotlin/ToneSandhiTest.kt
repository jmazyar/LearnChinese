package io.github.jmazyar.learnchinese

import org.junit.Assert.assertEquals
import org.junit.Test

class ToneSandhiTest {

    private fun sandhi(chars: String, pinyin: String): String =
        ToneSandhi.forWord(pinyin.split(' '), chars).joinToString(" ")

    @Test
    fun thirdToneBeforeThirdBecomesSecond() {
        assertEquals("ni2 hao3", sandhi("你好", "ni3 hao3"))
        assertEquals("hen2 hao3", sandhi("很好", "hen3 hao3"))
        // Flat rule for runs (teaching simplification): all but the last 3rd tone become 2nd.
        assertEquals("wo2 ye2 hen2 hao3", sandhi("我也很好", "wo3 ye3 hen3 hao3"))
        assertEquals("ni2 hao3", ToneSandhi.forWord(listOf("ni3", "hao3")).joinToString(" "))
    }

    @Test
    fun neutralToneBreaksThirdToneRunAndStays() {
        assertEquals("ni3 men5", sandhi("你们", "ni3 men5"))
        assertEquals("jie3 jie5", sandhi("姐姐", "jie3 jie5"))
    }

    @Test
    fun buBeforeFourthTone() {
        assertEquals("bu2 shi4", sandhi("不是", "bu4 shi4"))
        assertEquals("bu4 hao3", sandhi("不好", "bu4 hao3"))
        assertEquals("bu4 lai2", sandhi("不来", "bu4 lai2"))
        // 部分 is not 不: needs the character.
        assertEquals("bu4 fen4", sandhi("部分", "bu4 fen4"))
    }

    @Test
    fun yiChangesByFollowingTone() {
        assertEquals("yi2 ge4", sandhi("一个", "yi1 ge4"))
        assertEquals("yi4 tian1", sandhi("一天", "yi1 tian1"))
        assertEquals("yi4 qi3", sandhi("一起", "yi1 qi3"))
        assertEquals("yi4 nian2", sandhi("一年", "yi1 nian2"))
    }

    @Test
    fun yiStaysFirstToneAtEndOrdinalsAndNumbers() {
        assertEquals("yi1", sandhi("一", "yi1"))
        assertEquals("di4 yi1", sandhi("第一", "di4 yi1"))
        assertEquals("shi2 yi1", sandhi("十一", "shi2 yi1"))
        assertEquals("yi1 shi2", sandhi("一十", "yi1 shi2"))
        assertEquals("yi1 er4 san1", sandhi("一二三", "yi1 er4 san1"))
        assertEquals("di4 yi1 ci4", sandhi("第一次", "di4 yi1 ci4"))
    }

    @Test
    fun yiAtEndOfWordStaysAcrossWords() {
        val words = listOf(
            ToneSandhi.syllablesOf("统一", "tong3 yi1"),
            ToneSandhi.syllablesOf("中国", "Zhong1 guo2"),
        )
        assertEquals(listOf(listOf("tong3", "yi1"), listOf("Zhong1", "guo2")), ToneSandhi.forPhrase(words))
    }

    @Test
    fun rulesApplyAcrossWords() {
        val words = listOf(
            ToneSandhi.syllablesOf("我", "wo3"),
            ToneSandhi.syllablesOf("不", "bu4"),
            ToneSandhi.syllablesOf("是", "shi4"),
        )
        assertEquals(listOf(listOf("wo3"), listOf("bu2"), listOf("shi4")), ToneSandhi.forPhrase(words))
    }

    @Test
    fun syllablesOfDropsNonSyllablesAndAlignsCharacters() {
        assertEquals(
            listOf(SpokenSyllable("ni3", '你'), SpokenSyllable("hao3", '好')),
            ToneSandhi.syllablesOf("你好", "ni3 hao3"),
        )
        assertEquals(
            listOf(SpokenSyllable("Ma3", null), SpokenSyllable("ke4", null)),
            ToneSandhi.syllablesOf("马克思", "Ma3 ke4"),
        )
        assertEquals(
            listOf(SpokenSyllable("A1", 'A'), SpokenSyllable("bo1", '波')),
            ToneSandhi.syllablesOf("A·波", "A1 · bo1"),
        )
    }

    @Test
    fun planUsesWordRecordingsElseSandhiSyllablesAndSkipsUnknown() {
        val plan = pronunciationPlan(
            listOf("你好" to "ni3 hao3", "，" to null, "我" to "wo3", "很好" to "hen3 hao3", "OK" to null),
        ) { it == "很好" }
        assertEquals(
            listOf(Clip.Syllable("ni2"), Clip.Syllable("hao3"), Clip.Syllable("wo2"), Clip.Word("很好")),
            plan,
        )
    }

    @Test
    fun planIsEmptyWithoutKnownWords() {
        assertEquals(emptyList<Clip>(), pronunciationPlan(listOf("hello" to null)) { true })
    }
}

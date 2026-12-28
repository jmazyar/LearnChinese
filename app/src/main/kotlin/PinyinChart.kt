package io.github.jmazyar.learnchinese

import kotlin.random.Random

// Pinyin data (pure Kotlin, no Android): the syllable chart, the beginner guide's content and
// its listening quizzes. The guide's screens are in PinyinLearn.kt.

/**
 * The Mandarin syllable table (pure Kotlin, no Android): every valid initial + final pair,
 * written with the standard spelling rules (yi/wu/yu for the zero initial, ju/qu/xu without dots).
 */
data class PinyinSyllable(
    /** Initial, `""` for none (Ø). */
    val initial: String,
    /** Final in its table form, e.g. `üe`, `iu`, `-i`. */
    val final: String,
    /** How the toneless syllable is written, e.g. `yue`, `jue`, `nüe`. */
    val spelling: String,
) {
    /** Numbered form for audio file names, ü written as v: `nü` + 3 -> `nv3`. */
    fun numbered(tone: Int): String = PinyinChart.numbered(spelling, tone)

    /** Tone-marked form: `nü` + 3 -> `nǚ`. */
    fun marked(tone: Int): String = Pinyin.syllableToMarked(numbered(tone))
}

object PinyinChart {
    /** Ø first, then the initials grouped by place of articulation. */
    val INITIALS: List<String> = listOf(
        "", "b", "p", "m", "f", "d", "t", "n", "l", "g", "k", "h",
        "j", "q", "x", "zh", "ch", "sh", "r", "z", "c", "s",
    )

    /** Final -> the initials it combines with ("Ø" = zero initial). */
    private val TABLE: List<Pair<String, String>> = listOf(
        "a" to "Ø b p m f d t n l g k h zh ch sh z c s",
        "o" to "Ø b p m f",
        "e" to "Ø m d t n l g k h zh ch sh r z c s",
        "ai" to "Ø b p m d t n l g k h zh ch sh z c s",
        "ei" to "Ø b p m f d n l g k h zh sh z",
        "ao" to "Ø b p m d t n l g k h zh ch sh r z c s",
        "ou" to "Ø p m f d t n l g k h zh ch sh r z c s",
        "an" to "Ø b p m f d t n l g k h zh ch sh r z c s",
        "en" to "Ø b p m f d n g k h zh ch sh r z c s",
        "ang" to "Ø b p m f d t n l g k h zh ch sh r z c s",
        "eng" to "b p m f d t n l g k h zh ch sh r z c s",
        "ong" to "d t n l g k h zh ch r z c s",
        "-i" to "zh ch sh r z c s",
        "er" to "Ø",
        "i" to "Ø b p m d t n l j q x",
        "ia" to "Ø d l j q x",
        "ie" to "Ø b p m d t n l j q x",
        "iao" to "Ø b p m d t n l j q x",
        "iu" to "Ø m d n l j q x",
        "ian" to "Ø b p m d t n l j q x",
        "in" to "Ø b p m n l j q x",
        "iang" to "Ø n l j q x",
        "ing" to "Ø b p m d t n l j q x",
        "iong" to "Ø j q x",
        "u" to "Ø b p m f d t n l g k h zh ch sh r z c s",
        "ua" to "Ø g k h zh sh",
        "uo" to "Ø d t n l g k h zh ch sh r z c s",
        "uai" to "Ø g k h zh ch sh",
        "ui" to "Ø d t g k h zh ch sh r z c s",
        "uan" to "Ø d t n l g k h zh ch sh r z c s",
        "un" to "Ø d t l g k h zh ch sh r z c s",
        "uang" to "Ø g k h zh ch sh",
        "ueng" to "Ø",
        "ü" to "Ø n l j q x",
        "üe" to "Ø n l j q x",
        "üan" to "Ø j q x",
        "ün" to "Ø j q x",
    )

    /** Finals in table order. */
    val FINALS: List<String> = TABLE.map { it.first }

    /** Every valid syllable, ordered by initial, then by final. */
    val syllables: List<PinyinSyllable> = run {
        val valid = TABLE.flatMap { (final, initials) ->
            initials.split(' ').map { (if (it == "Ø") "" else it) to final }
        }.toSet()
        INITIALS.flatMap { initial ->
            FINALS.filter { (initial to it) in valid }.map { PinyinSyllable(initial, it, spell(initial, it)) }
        }
    }

    private val bySpelling: Map<String, PinyinSyllable> = syllables.associateBy { it.spelling }

    /** Syllables that start with [initial] (`""` for Ø). */
    fun withInitial(initial: String): List<PinyinSyllable> = syllables.filter { it.initial == initial }

    /** Looks up a toneless spelling such as `lüe`; `lve` and `lu:e` work too. */
    fun find(spelling: String): PinyinSyllable? =
        bySpelling[spelling.lowercase().replace("u:", "ü").replace('v', 'ü')]

    fun isValid(spelling: String): Boolean = find(spelling) != null

    /** Header label for an initial: `Ø` for none. */
    fun initialLabel(initial: String): String = initial.ifEmpty { "Ø" }

    /** `nü` + 3 -> `nv3`. */
    fun numbered(spelling: String, tone: Int): String = spelling.replace('ü', 'v') + tone

    /** Applies the spelling rules to a table cell. */
    fun spell(initial: String, final: String): String = when {
        final == "-i" -> initial + "i"
        initial.isEmpty() -> zeroInitial(final)
        initial in setOf("j", "q", "x") && final.startsWith('ü') -> initial + final.replace('ü', 'u')
        else -> initial + final
    }

    private fun zeroInitial(final: String): String = when (final) {
        "i", "in", "ing" -> "y$final"
        "iu" -> "you"
        "u" -> "wu"
        "ui" -> "wei"
        "un" -> "wen"
        "ueng" -> "weng"
        else -> when {
            final.startsWith('ü') -> "yu" + final.drop(1)
            final.startsWith('i') -> "y" + final.drop(1)
            final.startsWith('u') -> "w" + final.drop(1)
            else -> final
        }
    }

    /** One-line descriptions of tones 1-4. */
    val TONE_DESCRIPTIONS: List<String> = listOf(
        "1st tone: high and level",
        "2nd tone: rising, like a question",
        "3rd tone: low, dipping then rising",
        "4th tone: sharp and falling",
    )
}

// ---- Pinyin guide for beginners (Characters tab -> Pinyin) ----

/** An example syllable: `ma` + 1 = mā 妈 "mother". Tone 5 is the neutral tone. */
data class PinyinExample(val spelling: String, val tone: Int, val hanzi: String = "", val meaning: String = "") {
    /** Numbered form, which is also the audio file name: `lü` + 4 -> `lv4`. */
    val numbered: String get() = PinyinChart.numbered(spelling, tone)

    /** Tone-marked form: `lǜ`. */
    val marked: String get() = Pinyin.syllableToMarked(numbered)
}

/** A letter (initial or final) with an English sound approximation and an example. */
data class GuideSound(val letter: String, val sound: String, val example: PinyinExample, val note: String = "")

data class GuideGroup(val title: String, val description: String, val sounds: List<GuideSound>)

/** A tone with its pitch contour on the 1 (low) to 5 (high) scale, e.g. `[2, 1, 4]` for the 3rd tone. */
data class ToneInfo(val tone: Int, val name: String, val description: String, val contour: List<Int>, val example: PinyinExample)

data class GuideRule(val title: String, val text: String, val examples: List<PinyinExample> = emptyList())

private fun ex(spelling: String, tone: Int, hanzi: String, meaning: String) = PinyinExample(spelling, tone, hanzi, meaning)

private fun sound(letter: String, sound: String, example: PinyinExample, note: String = "") =
    GuideSound(letter, sound, example, note)

object PinyinGuide {
    val TONES: List<ToneInfo> = listOf(
        ToneInfo(1, "1st tone  ˉ", "High and level. Hold it steady, like singing one note.", listOf(5, 5), ex("ma", 1, "妈", "mother")),
        ToneInfo(2, "2nd tone  ˊ", "Rises from the middle to high, like asking \"huh?\"", listOf(3, 5), ex("ma", 2, "麻", "hemp")),
        ToneInfo(3, "3rd tone  ˇ", "Dips low, then rises. In fast speech it often just stays low.", listOf(2, 1, 4), ex("ma", 3, "马", "horse")),
        ToneInfo(4, "4th tone  ˋ", "Falls sharply from high to low, like a firm \"No!\"", listOf(5, 1), ex("ma", 4, "骂", "to scold")),
        ToneInfo(5, "Neutral tone", "Short and light, with no mark. Its pitch follows the syllable before it.", listOf(3), ex("ma", 5, "吗", "question word")),
    )

    val TONE_RULES: List<GuideRule> = listOf(
        GuideRule(
            "Where the mark goes",
            "On a or e if the syllable has one; in ou on the o; otherwise on the last vowel.",
            listOf(ex("hao", 3, "好", "good"), ex("xie", 4, "谢", "thank"), ex("duo", 1, "多", "many"), ex("liu", 4, "六", "six"), ex("gui", 4, "贵", "expensive")),
        ),
        GuideRule(
            "Two 3rd tones in a row",
            "The first one is said as a 2nd tone: nǐ hǎo sounds like ní hǎo, but is still written nǐ hǎo.",
            listOf(ex("ni", 3, "你", "you"), ex("hao", 3, "好", "good")),
        ),
        GuideRule(
            "不 and 一 change too",
            "不 bù is said bú before a 4th tone: bú shì. 一 yī is said yí before a 4th tone (yí gè) and yì before the others (yì tiān), " +
                "but stays yī alone, at the end of a word and in numbers. Dictionaries write the original tone.",
            listOf(ex("bu", 4, "不", "not"), ex("shi", 4, "是", "to be"), ex("yi", 1, "一", "one"), ex("ge", 4, "个", "(measure word)")),
        ),
        GuideRule(
            "Tones as numbers",
            "Without tone marks, the tone is written as a number after the syllable: ni3hao3 is nǐhǎo. " +
                "1 = ā high, 2 = á rising, 3 = ǎ dipping, 4 = à falling, 5, 0 or no number = neutral. " +
                "Type v for ü: lü4 is written lv4. Try it in the ni3 → nǐ tab; the Dictionary tab understands both forms.",
            listOf(ex("ni", 3, "你", "you"), ex("ma", 5, "吗", "question word"), ex("lü", 4, "绿", "green")),
        ),
    )

    /** The explanation under the tone-typing converter (Characters tab -> ni3 → nǐ). */
    val TONE_TYPING_RULES: List<GuideRule> = listOf(
        GuideRule(
            "Neutral tone: 5, 0 or nothing",
            "A light, short syllable has no mark. Write it with 5 (CC-CEDICT style), 0, or no number at all: ma5 = ma0 = ma → ma.",
            listOf(ex("ma", 5, "吗", "question word"), ex("ne", 5, "呢", "question word"), ex("de", 5, "的", "possessive")),
        ),
        GuideRule(
            "Type v (or u:) for ü",
            "Keyboards have no ü, so type v or u: instead: lv4 → lǜ, nv3 → nǚ, lu:e4 → lüè. " +
                "After j, q, x and y a u is always ü, so it is written without dots: ju4 → jù, qu4 → qù, xue2 → xué, yu2 → yú.",
            listOf(ex("lü", 4, "绿", "green"), ex("nü", 3, "女", "woman"), ex("ju", 4, "句", "sentence"), ex("xue", 2, "学", "to study"), ex("yu", 2, "鱼", "fish")),
        ),
        GuideRule(
            "Where the mark goes",
            "On a or e if there is one (hao3 → hǎo, xie4 → xiè); in ou on the o (dou1 → dōu); " +
                "otherwise on the last vowel (gui4 → guì, liu4 → liù). The converter does this for you.",
            listOf(ex("hao", 3, "好", "good"), ex("xie", 4, "谢", "thank"), ex("dou", 1, "都", "all"), ex("gui", 4, "贵", "expensive"), ex("liu", 4, "六", "six")),
        ),
        GuideRule(
            "The number ends the syllable",
            "Put the number after the whole syllable, not after the vowel: hao3, not ha3o. " +
                "Spaces between syllables are optional: ni3hao3 = ni3 hao3 → nǐhǎo. " +
                "Before a, o or e an apostrophe is added to keep syllables apart: xi1an1 → xī'ān (西安).",
            listOf(ex("xi", 1, "西", "west"), ex("an", 1, "安", "peace"), ex("xian", 1, "先", "first")),
        ),
        GuideRule(
            "Why numbers?",
            "Tone marks are hard to type, so numbers are used for typing, in dictionaries (CC-CEDICT writes ni3 hao3) and in chats. " +
                "The Dictionary tab accepts nǐhǎo, ni3hao3 and plain nihao.",
        ),
        GuideRule(
            "Written tone, spoken tone",
            "Numbers and marks always give a syllable's own tone, even when it changes in speech: ni3 hao3 is said ní hǎo, " +
                "bu4 shi4 is said bú shì, yi1 ge4 is said yí gè. See Pinyin → Tones for these rules.",
            listOf(ex("ni", 3, "你", "you"), ex("hao", 3, "好", "good"), ex("bu", 4, "不", "not"), ex("yi", 1, "一", "one")),
        ),
    )

    val INITIAL_GROUPS: List<GuideGroup> = listOf(
        GuideGroup(
            "Lips", "Each initial is practised with a vowel after it, the way Chinese children learn them: bo, po, mo, fo.",
            listOf(
                sound("b", "≈ 'p' in spy: no puff of air", ex("bo", 1, "波", "wave"), "b / p pair: b has no puff of air"),
                sound("p", "≈ 'p' in pie, with a strong puff of air", ex("po", 1, "坡", "slope"), "Aspirated: p is b plus a puff of air"),
                sound("m", "≈ 'm' in me", ex("mo", 1, "摸", "to touch")),
                sound("f", "≈ 'f' in fun", ex("fo", 2, "佛", "Buddha")),
            ),
        ),
        GuideGroup(
            "Tongue tip", "The tip of the tongue touches just behind the upper teeth.",
            listOf(
                sound("d", "≈ 't' in stop: no puff of air", ex("de", 2, "得", "to get"), "d / t pair: d has no puff of air"),
                sound("t", "≈ 't' in top, with a strong puff of air", ex("te", 4, "特", "special"), "Aspirated: t is d plus a puff of air"),
                sound("n", "≈ 'n' in no", ex("ne", 5, "呢", "question word")),
                sound("l", "≈ 'l' in let", ex("le", 4, "乐", "happy")),
            ),
        ),
        GuideGroup(
            "Back of the tongue", "The back of the tongue rises towards the soft palate.",
            listOf(
                sound("g", "≈ 'k' in skip: no puff of air", ex("ge", 1, "哥", "older brother"), "g / k pair: g has no puff of air"),
                sound("k", "≈ 'k' in kite, with a strong puff of air", ex("ke", 3, "渴", "thirsty"), "Aspirated: k is g plus a puff of air"),
                sound("h", "≈ a raspy 'h', close to 'ch' in Scottish loch", ex("he", 1, "喝", "to drink")),
            ),
        ),
        GuideGroup(
            "Tongue flat", "Only ever followed by i or ü. Tongue tip down behind the lower teeth, lips in a smile.",
            listOf(
                sound("j", "≈ 'j' in jeep, tongue flat, no puff of air", ex("ji", 1, "鸡", "chicken"), "j / q pair: j has no puff of air"),
                sound("q", "≈ 'ch' in cheese, tongue flat", ex("qi", 1, "七", "seven"), "Aspirated: q is j plus a puff of air"),
                sound("x", "≈ 'sh' in she, with a wide smile", ex("xi", 1, "西", "west")),
            ),
        ),
        GuideGroup(
            "Tongue curled", "Curl the tongue tip back towards the roof of the mouth.",
            listOf(
                sound("zh", "≈ 'j' in judge, tongue curled", ex("zhi", 1, "知", "to know"), "zh / ch pair: zh has no puff of air"),
                sound("ch", "≈ 'ch' in church, tongue curled", ex("chi", 1, "吃", "to eat"), "Aspirated: ch is zh plus a puff of air"),
                sound("sh", "≈ 'sh' in shirt, tongue curled", ex("shi", 1, "师", "teacher")),
                sound("r", "Between 'r' in run and 's' in measure", ex("ri", 4, "日", "sun, day")),
            ),
        ),
        GuideGroup(
            "Teeth", "The tongue tip rests behind the upper front teeth.",
            listOf(
                sound("z", "≈ 'ds' in kids", ex("zi", 4, "字", "character"), "z / c pair: z has no puff of air"),
                sound("c", "≈ 'ts' in cats, with a puff of air", ex("ci", 2, "词", "word"), "Aspirated: c is z plus a puff of air"),
                sound("s", "≈ 's' in sun", ex("si", 4, "四", "four")),
            ),
        ),
        GuideGroup(
            "y and w", "Not real initials: they are how i, u and ü are written at the start of a syllable.",
            listOf(
                sound("y", "≈ 'y' in yes", ex("yi", 1, "一", "one")),
                sound("w", "≈ 'w' in way", ex("wu", 3, "五", "five")),
            ),
        ),
    )

    val FINAL_GROUPS: List<GuideGroup> = listOf(
        GuideGroup(
            "Simple finals", "Single vowels. Keep each one pure, without sliding into another vowel.",
            listOf(
                sound("a", "≈ 'a' in father", ex("ba", 1, "八", "eight")),
                sound("o", "≈ 'aw' in law, lips rounded", ex("po", 2, "婆", "grandmother")),
                sound("e", "≈ 'uh' in duh, from the back of the throat, lips not rounded", ex("e", 4, "饿", "hungry")),
                sound("i", "≈ 'ee' in see", ex("mi", 3, "米", "rice")),
                sound("u", "≈ 'oo' in food, lips rounded", ex("shu", 1, "书", "book")),
                sound("ü", "Say 'ee', then round your lips as for 'oo' (like German ü)", ex("lü", 4, "绿", "green")),
                sound("er", "≈ 'ar' in American 'are', tongue curled", ex("er", 4, "二", "two")),
            ),
        ),
        GuideGroup(
            "Compound finals", "Two vowels that glide smoothly into each other.",
            listOf(
                sound("ai", "≈ 'eye'", ex("ai", 4, "爱", "love")),
                sound("ei", "≈ 'ay' in day", ex("hei", 1, "黑", "black")),
                sound("ao", "≈ 'ow' in cow", ex("hao", 3, "好", "good")),
                sound("ou", "≈ 'oh' in go", ex("dou", 1, "都", "all")),
            ),
        ),
        GuideGroup(
            "Nasal finals", "-n: the tongue tip touches behind the upper teeth. -ng: the back of the tongue rises, like the end of 'sing'.",
            listOf(
                sound("an", "≈ 'ahn'", ex("san", 1, "三", "three")),
                sound("en", "≈ 'un' in taken", ex("men", 2, "门", "door")),
                sound("ang", "≈ 'ahng', a as in father + ng", ex("mang", 2, "忙", "busy")),
                sound("eng", "≈ 'ung' in lung", ex("leng", 3, "冷", "cold")),
                sound("ong", "≈ 'oong', u as in put + ng", ex("dong", 1, "东", "east")),
            ),
        ),
        GuideGroup(
            "i- finals", "Start with a quick 'ee' glide. With no initial, i is written y: ya, ye, yao, you, yan.",
            listOf(
                sound("ia", "≈ 'ya' in yard", ex("jia", 1, "家", "home")),
                sound("ie", "≈ 'ye' in yes", ex("xie", 4, "谢", "thank")),
                sound("iao", "≈ 'yow' in yowl", ex("xiao", 3, "小", "small")),
                sound("iu", "≈ 'yo' in yoga; short for iou", ex("liu", 4, "六", "six")),
                sound("ian", "≈ 'yen': the a sounds like e here", ex("tian", 1, "天", "sky, day")),
                sound("in", "≈ 'een' in seen", ex("xin", 1, "心", "heart")),
                sound("iang", "≈ 'yahng'", ex("xiang", 3, "想", "to think, want")),
                sound("ing", "≈ 'ing' in sing", ex("ting", 1, "听", "to listen")),
                sound("iong", "≈ 'yoong'", ex("xiong", 2, "熊", "bear")),
            ),
        ),
        GuideGroup(
            "u- finals", "Start with a quick 'oo' glide. With no initial, u is written w: wa, wo, wai, wei, wan.",
            listOf(
                sound("ua", "≈ 'wa' in waffle", ex("hua", 1, "花", "flower")),
                sound("uo", "≈ 'wo' in won't", ex("duo", 1, "多", "many")),
                sound("uai", "≈ 'why'", ex("kuai", 4, "快", "fast")),
                sound("ui", "≈ 'way'; short for uei", ex("gui", 4, "贵", "expensive")),
                sound("uan", "≈ 'wahn'", ex("chuan", 2, "船", "boat")),
                sound("un", "≈ 'wun'; short for uen", ex("chun", 1, "春", "spring")),
                sound("uang", "≈ 'wahng'", ex("huang", 2, "黄", "yellow")),
                sound("ueng", "≈ 'wung'; only ever written weng", ex("weng", 1, "翁", "old man")),
            ),
        ),
        GuideGroup(
            "ü- finals", "Start with ü. After j, q, x and y the dots are dropped: jue, quan, xun, yue.",
            listOf(
                sound("üe", "≈ ü + 'eh'", ex("xue", 2, "学", "to study")),
                sound("üan", "≈ ü + 'en'", ex("yuan", 2, "元", "yuan (money)")),
                sound("ün", "≈ ü + 'n'", ex("yun", 2, "云", "cloud")),
            ),
        ),
    )

    val FINAL_RULES: List<GuideRule> = listOf(
        GuideRule(
            "zhi chi shi ri zi ci si: the i is not 'ee'",
            "After zh, ch, sh and r, the i is a buzzy, r-like sound: hold the initial and add your voice. " +
                "After z, c and s it is a buzz, like the end of 'kids'. Compare shī (teacher) with xī (west).",
            listOf(ex("shi", 1, "师", "teacher"), ex("xi", 1, "西", "west"), ex("si", 4, "四", "four"), ex("zi", 4, "字", "character")),
        ),
        GuideRule(
            "ü is written u after j, q, x and y",
            "j, q, x and y are never followed by a real u, so the dots are left off: ju, qu, xu and yu all have the ü sound. " +
                "After n and l the dots stay, because nu and lu exist too: nǚ (woman) and nǔ (effort).",
            listOf(ex("ju", 4, "句", "sentence"), ex("qu", 4, "去", "to go"), ex("nü", 3, "女", "woman"), ex("nu", 3, "努", "effort"), ex("lü", 4, "绿", "green"), ex("lu", 4, "路", "road")),
        ),
        GuideRule(
            "iu, ui and un are short forms",
            "After an initial, iou is written iu, uei is written ui and uen is written un. " +
                "You still hear a little o or e in the middle: liù ≈ 'lyoh', guì ≈ 'gway', chūn ≈ 'chwun'.",
            listOf(ex("liu", 4, "六", "six"), ex("gui", 4, "贵", "expensive"), ex("chun", 1, "春", "spring")),
        ),
    )

    val SPELLING_RULES: List<GuideRule> = listOf(
        GuideRule(
            "No initial: i becomes y",
            "A syllable can't start with i. Alone, or before n or ng, write yi: yi, yin, ying. Otherwise i turns into y: ya, ye, yao, you, yan.",
            listOf(ex("yi", 1, "一", "one"), ex("ya", 2, "牙", "tooth"), ex("you", 3, "有", "to have")),
        ),
        GuideRule(
            "No initial: u becomes w",
            "Alone, u is written wu. Otherwise u turns into w: wa, wo, wai, wei, wan, wen, wang, weng.",
            listOf(ex("wu", 3, "五", "five"), ex("wo", 3, "我", "I, me"), ex("wei", 4, "喂", "hello (phone)")),
        ),
        GuideRule(
            "No initial: ü becomes yu",
            "ü at the start is written yu, without dots: yu, yue, yuan, yun.",
            listOf(ex("yu", 2, "鱼", "fish"), ex("yue", 4, "月", "moon, month")),
        ),
        GuideRule(
            "The apostrophe",
            "When a syllable starting with a, o or e follows another syllable, an apostrophe marks the break: Xī'ān (西安, two syllables) is not xiān (先, one).",
            listOf(ex("xi", 1, "西", "west"), ex("an", 1, "安", "peace"), ex("xian", 1, "先", "first")),
        ),
    )

    /** Final -> how it is written with no initial, for every final that changes: `i` -> `yi`, `üan` -> `yuan`. */
    val zeroInitialSpellings: List<Pair<String, String>> =
        PinyinChart.withInitial("").map { it.final to it.spelling }.filter { (final, spelling) -> final != spelling }

    /** Syllables that are common in all four tones, for the tone quiz. */
    val TONE_QUIZ_SPELLINGS: List<String> = listOf("ma", "ba", "yi", "shi", "ji", "xi", "wu", "yu", "li", "da", "hu", "tang")

    /** Every example in the guide. */
    val allExamples: List<PinyinExample>
        get() = TONES.map { it.example } +
            (TONE_RULES + FINAL_RULES + SPELLING_RULES + TONE_TYPING_RULES).flatMap { it.examples } +
            (INITIAL_GROUPS + FINAL_GROUPS).flatMap { g -> g.sounds.map { it.example } }
}

/** A sample for the tone-typing converter: what you type, what you get and what it means. */
data class ToneTypingExample(val typed: String, val marked: String, val meaning: String)

/** Numbered pinyin -> tone marks for the converter (Characters tab -> ni3 → nǐ). */
object ToneTyping {
    val EXAMPLES: List<ToneTypingExample> = listOf(
        ToneTypingExample("ni3 hao3", "nǐ hǎo", "你好 hello"),
        ToneTypingExample("xie4xie5", "xièxie", "谢谢 thank you"),
        ToneTypingExample("lv4 cha2", "lǜ chá", "绿茶 green tea"),
        ToneTypingExample("nü3er2", "nǚ'ér", "女儿 daughter"),
        ToneTypingExample("zhong1guo2", "zhōngguó", "中国 China"),
        ToneTypingExample("ma1 ma2 ma3 ma4 ma5", "mā má mǎ mà ma", "the five tones"),
    )

    private val NUMBERED = Regex("[A-Za-zÜü:]+[0-5]")

    /** The numbered syllables in [input], tone 0 written 5: `ni3hao3` -> [ni3, hao3]. */
    private fun tokens(input: String): List<String> =
        NUMBERED.findAll(input).map { it.value.let { v -> if (v.last() == '0') v.dropLast(1) + "5" else v } }.toList()

    /**
     * Converts every numbered syllable in [input]: `ni3hao3` -> `nǐhǎo`, `ma0` -> `ma`, `lu:4` -> `lǜ`.
     * A syllable starting with a, o or e that directly follows another gets an apostrophe: `xi1an1` -> `xī'ān`.
     */
    fun convert(input: String): String {
        val out = StringBuilder()
        var last = 0
        for (m in NUMBERED.findAll(input)) {
            out.append(input, last, m.range.first)
            val raw = m.value
            val marked = Pinyin.syllableToMarked(if (raw.last() == '0') raw.dropLast(1) + "5" else raw)
            val startsWithVowel = Pinyin.stripTones(marked).firstOrNull()?.let { it.lowercaseChar() in "aoe" } == true
            if (startsWithVowel && last > 0 && m.range.first == last && input[last - 1].isDigit()) out.append('\'')
            out.append(marked)
            last = m.range.last + 1
        }
        out.append(input, last, input.length)
        return out.toString()
    }

    /**
     * The real Mandarin syllables of [input] in numbered form, for playing it: `Ni3hao3` -> `ni3 hao3`.
     * Anything that is not a valid syllable is left out.
     */
    fun syllables(input: String): List<String> = tokens(input)
        .map { it.lowercase().replace("u:", "v").replace('ü', 'v') }
        .filter { PinyinChart.isValid(it.dropLast(1)) }
}

/** A listening question: the learner hears [answer] and picks it from [options]. */
data class PinyinQuestion(val answer: PinyinExample, val options: List<PinyinExample>) {
    fun isCorrect(choice: PinyinExample): Boolean = choice.marked == answer.marked
}

object PinyinQuiz {
    const val OPTIONS = 4

    /**
     * Picks a random example from [groups]. The wrong options come from the answer's own group first
     * (zhi / chi / shi / ri sound alike), then from the other groups. All options are written differently.
     */
    fun question(groups: List<List<PinyinExample>>, random: Random = Random.Default): PinyinQuestion {
        val all = groups.flatten().distinctBy { it.marked }
        require(all.size >= 2) { "need at least two different examples" }
        val answer = all.random(random)
        val mates = groups.first { g -> g.any { it.marked == answer.marked } }
            .filter { it.marked != answer.marked }
            .shuffled(random)
        val others = all.filter { it.marked != answer.marked }.shuffled(random)
        val wrong = (mates + others).distinctBy { it.marked }.take(OPTIONS - 1)
        return PinyinQuestion(answer, (wrong + answer).shuffled(random))
    }

    /** One syllable from [spellings] in all four tones; the learner picks the tone they heard. */
    fun toneQuestion(spellings: List<String>, random: Random = Random.Default): PinyinQuestion {
        val spelling = spellings.random(random)
        val options = (1..4).map { PinyinExample(spelling, it) }
        return PinyinQuestion(options.random(random), options)
    }
}

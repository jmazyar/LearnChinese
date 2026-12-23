package io.github.jmazyar.learnchinese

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

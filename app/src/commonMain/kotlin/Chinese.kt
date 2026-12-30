package io.github.jmazyar.learnchinese

import kotlin.math.hypot

// Chinese text helpers (pure Kotlin, no Android): Han detection, pinyin conversion,
// the CC-CEDICT dictionary and stroke matching for the writing pad.

/** True for a Han (Chinese) character. */
fun Char.isHan(): Boolean = Character.UnicodeScript.of(code) == Character.UnicodeScript.HAN

/** True if the text contains at least one Han character. */
fun String.hasHan(): Boolean = any { it.isHan() }

/**
 * True if the text is mostly Han characters (ignoring whitespace). English meanings can contain
 * a character too (e.g. "variant of 好"), so this is stricter than [hasHan].
 */
fun String.isMostlyHan(): Boolean {
    var visible = 0
    var han = 0
    for (c in this) {
        if (c.isWhitespace()) continue
        visible++
        if (c.isHan()) han++
    }
    return han > 0 && han * 2 > visible
}

/**
 * Pinyin helpers: tone numbers <-> tone marks, and normalised keys for searching.
 *
 * Numbered pinyin is the CC-CEDICT style: `ni3 hao3`, `lu:4` (or `lv4`), `ma5` for the neutral tone.
 */
object Pinyin {
    private val MARKS: Map<Char, String> = mapOf(
        'a' to "āáǎà",
        'e' to "ēéěè",
        'i' to "īíǐì",
        'o' to "ōóǒò",
        'u' to "ūúǔù",
        'ü' to "ǖǘǚǜ",
    )

    /** Marked vowel -> (plain vowel, tone 1..4), for both cases. */
    private val UNMARK: Map<Char, Pair<Char, Int>> = buildMap {
        for ((base, marked) in MARKS) {
            marked.forEachIndexed { i, c ->
                put(c, base to i + 1)
                put(c.uppercaseChar(), base.uppercaseChar() to i + 1)
            }
        }
    }

    private val NUMBERED_SYLLABLE = Regex("[A-Za-zÜü:]+[1-5]")
    private val SINGLE_SYLLABLE = Regex("([A-Za-zÜü:]+)([1-5])")

    /** `hao3` -> `hǎo`, `lu:4` -> `lǜ`, `ma5` -> `ma`. Anything else is returned unchanged. */
    fun syllableToMarked(numbered: String): String {
        val match = SINGLE_SYLLABLE.matchEntire(numbered) ?: return numbered
        val body = normalizeU(match.groupValues[1])
        val tone = match.groupValues[2].toInt()
        if (tone == 5) return body
        val lower = body.lowercase()
        // Standard placement: a or e take the mark; in "ou" the o does; otherwise the last vowel.
        val index = when {
            'a' in lower -> lower.indexOf('a')
            'e' in lower -> lower.indexOf('e')
            "ou" in lower -> lower.indexOf('o')
            else -> lower.indexOfLast { it in "aeiouü" }
        }
        if (index < 0) return body
        val original = body[index]
        val marked = MARKS.getValue(original.lowercaseChar())[tone - 1]
        val replacement = if (original.isUpperCase()) marked.uppercaseChar() else marked
        return body.substring(0, index) + replacement + body.substring(index + 1)
    }

    /** Converts every numbered syllable in [text]: `ni3 hao3!` -> `nǐ hǎo!`. */
    fun toMarked(text: String): String = NUMBERED_SYLLABLE.replace(text) { syllableToMarked(it.value) }

    /** Tone (1..5) of a numbered syllable; 5 (neutral) when it has no number. */
    fun toneOf(numbered: String): Int =
        numbered.lastOrNull()?.digitToIntOrNull()?.takeIf { it in 1..5 } ?: 5

    /** Removes tone marks and tone numbers: `nǐ hǎo` / `ni3 hao3` -> `ni hao`. */
    fun stripTones(text: String): String = buildString {
        for (c in normalizeU(text)) {
            if (c in '1'..'5') continue
            append(UNMARK[c]?.first ?: c)
        }
    }

    /** True for a vowel with a tone mark, e.g. `ǎ` or `Ǘ`. */
    fun isToneMarked(c: Char): Boolean = c in UNMARK

    /** True if [text] carries tone information (marks or numbers 1-4). */
    fun hasTones(text: String): Boolean = text.any { it in '1'..'4' || it in UNMARK }

    /** Search key ignoring tones, spaces and case; ü is written v. `Nǚ ér` -> `nver`. */
    fun tonelessKey(text: String): String =
        stripTones(text.lowercase()).replace('ü', 'v').filter { it in 'a'..'z' }

    /** Search key keeping tones as marks: `zhong1 guo2` and `zhōngguó` -> `zhōngguó`. */
    fun tonedKey(text: String): String = toMarked(normalizeU(text.lowercase())).filter { it.isLetter() }

    /**
     * Formats the numbered pinyin of one word for display: `Xi1 an1` -> `Xī'ān` with marks,
     * `Xi1an1` without. Syllables are joined, with an apostrophe before a/e/o as in standard pinyin.
     */
    fun formatWord(numbered: String, marks: Boolean = true): String {
        val syllables = numbered.split(' ').filter { it.isNotEmpty() }
        if (!marks) return syllables.joinToString("")
        return buildString {
            syllables.forEachIndexed { i, s ->
                val marked = syllableToMarked(s)
                if (i > 0 && startsWithVowel(marked)) append('\'')
                append(marked)
            }
        }
    }

    /**
     * True if [query] (numbered or marked, possibly unfinished) agrees with the tones of the word
     * [numbered] as far as it goes: `ni3h`, `nǐh` and `nih` match `ni3 hao3`, `ni2h` does not.
     * A number must close a syllable; a marked vowel must sit in a syllable with that tone.
     * Only the tones are checked here, so first make sure the toneless letters are a prefix.
     */
    fun matchesTonedPrefix(query: String, numbered: String): Boolean {
        val syllables = numbered.split(' ').filter { it.isNotEmpty() }
        val letters = syllables.map(::tonelessKey)
        val tones = syllables.map(::toneOf)
        var s = 0
        var p = 0
        for (c in normalizeU(query.lowercase())) {
            if (c in '1'..'5') {
                if (s >= letters.size || p == 0 || p < letters[s].length || tones[s] != c - '0') return false
                continue
            }
            val unmarked = UNMARK[c]
            val base = unmarked?.first ?: c
            val tone = unmarked?.second ?: 0
            val letter = if (base == 'ü') 'v' else base
            if (letter !in 'a'..'z') continue
            while (s < letters.size && p >= letters[s].length) {
                s++
                p = 0
            }
            if (s >= letters.size || letters[s][p] != letter) return false
            if (tone != 0 && tones[s] != tone) return false
            p++
        }
        return true
    }

    private fun startsWithVowel(syllable: String): Boolean {
        val first = syllable.firstOrNull() ?: return false
        return (UNMARK[first]?.first ?: first).lowercaseChar() in "aeo"
    }

    private fun normalizeU(s: String): String =
        s.replace("u:", "ü").replace("U:", "Ü").replace('v', 'ü').replace('V', 'Ü')
}
/** One CC-CEDICT entry. [pinyin] is numbered (`Zhong1 guo2`), with ü already normalised. */
class DictEntry(
    val traditional: String,
    val simplified: String,
    val pinyin: String,
    private val rawDefinitions: String,
) {
    val definitions: List<String> get() = rawDefinitions.split('/').filter { it.isNotBlank() }

    /** The first definition, without splitting them all (used when ranking many entries). */
    val firstDefinition: String
        get() {
            var start = 0
            while (start < rawDefinitions.length) {
                val end = rawDefinitions.indexOf('/', start).let { if (it < 0) rawDefinitions.length else it }
                if (rawDefinitions.substring(start, end).isNotBlank()) return rawDefinitions.substring(start, end)
                start = end + 1
            }
            return ""
        }
    val pinyinMarked: String get() = Pinyin.formatWord(pinyin, marks = true)

    /** A short meaning for word cards and quizzes: the first one or two definitions, without classifier notes. */
    val shortEnglish: String
        get() {
            val text = definitions.filterNot { it.startsWith("CL:") }.take(2).joinToString("; ")
            return if (text.length > SHORT_ENGLISH_MAX) text.take(SHORT_ENGLISH_MAX - 1).trimEnd() + "…" else text
        }

    /** As a [Word] to save or review: simplified characters, marked pinyin and [shortEnglish]. */
    fun toWord(): Word = Word(simplified, pinyinMarked, shortEnglish.ifEmpty { null })

    private companion object {
        const val SHORT_ENGLISH_MAX = 60
    }
}

/** What a dictionary query is written in, guessed from its text by [QueryDetector]. */
enum class QueryKind { Empty, Han, Pinyin, English }

/** Guesses whether a query is Chinese characters, pinyin or English. */
object QueryDetector {
    private val NUMBERED = Regex("[A-Za-zÜü:]+[1-5]")
    private const val LONGEST_SYLLABLE = 6 // zhuang, chuang, shuang

    /**
     * Han text is [QueryKind.Han]. Latin text is [QueryKind.Pinyin] when it has tone marks or
     * numbers (`nǐhǎo`, `hao3`) or every word splits into pinyin syllables (`nihao`, `xi'an`);
     * otherwise [QueryKind.English]. Some English words are valid pinyin too (`long`, `fan`):
     * [Dictionary.search] searches both ways for any Latin text.
     */
    fun detect(query: String): QueryKind {
        val q = query.trim()
        if (q.isEmpty()) return QueryKind.Empty
        if (q.hasHan()) return QueryKind.Han
        if (q.any(Pinyin::isToneMarked)) return QueryKind.Pinyin
        if (NUMBERED.containsMatchIn(q) && q.none { it.isDigit() && it !in '1'..'5' }) return QueryKind.Pinyin
        val words = q.split(' ', '\'', '’').filter { it.isNotEmpty() }
        return if (words.isNotEmpty() && words.all(::isPinyinSpelling)) QueryKind.Pinyin else QueryKind.English
    }

    /** True if [word] (letters only, no tones) splits into valid pinyin syllables: `nihao`, `lve`. */
    fun isPinyinSpelling(word: String): Boolean {
        val w = word.lowercase().replace("u:", "ü").replace('v', 'ü')
        if (w.isEmpty() || w.any { it !in 'a'..'z' && it != 'ü' }) return false
        // ok[i]: the first i letters split into syllables.
        val ok = BooleanArray(w.length + 1)
        ok[0] = true
        for (i in 1..w.length) {
            for (l in 1..minOf(LONGEST_SYLLABLE, i)) {
                if (ok[i - l] && PinyinChart.isValid(w.substring(i - l, i))) {
                    ok[i] = true
                    break
                }
            }
        }
        return ok[w.length]
    }

    /** Every non-empty beginning of a valid syllable: `z`, `zh`, `zho`, `zhon`, `zhong`, ... */
    private val SYLLABLE_PREFIXES: Set<String> by lazy {
        PinyinChart.syllables.flatMap { syl -> (1..syl.spelling.length).map { syl.spelling.substring(0, it) } }.toSet()
    }

    /**
     * True if [word] could be pinyin still being typed: whole syllables, then perhaps the start of
     * one more. `nih`, `zho`, `zhongg` and `nihao` are; `apple` is not.
     */
    fun isPinyinPrefix(word: String): Boolean {
        val w = word.lowercase().replace("u:", "ü").replace('v', 'ü')
        if (w.isEmpty() || w.any { it !in 'a'..'z' && it != 'ü' }) return false
        val ok = BooleanArray(w.length + 1)
        ok[0] = true
        for (i in 1..w.length) {
            for (l in 1..minOf(LONGEST_SYLLABLE, i)) {
                if (ok[i - l] && PinyinChart.isValid(w.substring(i - l, i))) {
                    ok[i] = true
                    break
                }
            }
        }
        if (ok[w.length]) return true
        for (start in maxOf(0, w.length - LONGEST_SYLLABLE + 1) until w.length) {
            if (ok[start] && w.substring(start) in SYLLABLE_PREFIXES) return true
        }
        return false
    }

    /**
     * True if [query] may be pinyin, finished or not: [detect] says so, or every word is whole
     * syllables and the last may end with the start of one (`niha`, `ni h`, `zhongg`). Such input
     * can be English too (`eat` = e + a + t...), so both are searched.
     */
    fun couldBePinyin(query: String): Boolean {
        val q = query.trim()
        if (q.isEmpty() || q.hasHan()) return false
        if (detect(q) == QueryKind.Pinyin) return true
        val words = q.split(' ', '\'', '’').filter { it.isNotEmpty() }
        if (words.isEmpty()) return false
        val numbered = words.map { it.filter { c -> c !in '1'..'5' } }
        return numbered.dropLast(1).all(::isPinyinSpelling) && isPinyinPrefix(numbered.last())
    }
}

/**
 * Results of [Dictionary.search]. Han input fills [han] (exact entries first, see [hasExact]) and
 * [segments]; Latin input fills [pinyin] and [english], with [englishFirst] saying which is the
 * stronger match and goes first.
 */
class DictSearch(
    val query: String,
    val kind: QueryKind,
    val han: List<DictEntry> = emptyList(),
    val hasExact: Boolean = false,
    val segments: List<Segment> = emptyList(),
    /** The input is a phrase of several words (or not a word itself): show its word-by-word breakdown. */
    val showBreakdown: Boolean = false,
    val pinyin: List<DictEntry> = emptyList(),
    val english: List<DictEntry> = emptyList(),
    val englishFirst: Boolean = false,
) {
    val isEmpty: Boolean get() = han.isEmpty() && pinyin.isEmpty() && english.isEmpty() && !showBreakdown
}

/** A piece of segmented text: a dictionary word, or text the dictionary does not know. */
data class Segment(val text: String, val entry: DictEntry?)

/**
 * In-memory Chinese-English dictionary used by the pinyin tools.
 * Built from the `cedict.tsv` that CI generates: `traditional<TAB>simplified<TAB>pinyin<TAB>definitions`.
 */
class Dictionary(
    private val entries: List<DictEntry>,
    /** Everyday words (the HSK words with recordings), listed first in search results. */
    private val common: Set<String> = emptySet(),
) {
    // Most words have a single entry, so buckets start with room for one instead of ArrayList's 10.
    private val bySimplified = HashMap<String, MutableList<DictEntry>>(capacityFor(entries.size))
    private val byTraditional = HashMap<String, MutableList<DictEntry>>()
    private val maxWordLength: Int

    // The pinyin indexes are only needed by the pinyin search, so they are built on first use
    // (call that off the main thread). Each needs a pass over every entry.
    private val byToneless by lazy { index(Pinyin::tonelessKey) }
    private val byToned by lazy { index(Pinyin::tonedKey) }

    // The distinct toneless keys, sorted, for prefix search by binary search.
    private val tonelessKeys: Array<String> by lazy { byToneless.keys.toTypedArray().also { it.sort() } }

    // English word -> entries with that word in a meaning. Built on first English search
    // (call off the main thread; see [prepareEnglish]).
    private val byEnglish: Map<String, List<DictEntry>> by lazy {
        val map = HashMap<String, MutableList<DictEntry>>(capacityFor(size))
        val words = HashSet<String>()
        for (e in entries) {
            words.clear()
            for (g in glossesOf(e)) words.addAll(g.text.split(' '))
            for (w in words) map.addTo(w, e)
        }
        map
    }

    // The English index words, sorted, for matching the start of a word being typed.
    private val englishKeys: Array<String> by lazy { byEnglish.keys.toTypedArray().also { it.sort() } }

    val size: Int = entries.size

    init {
        var max = 1
        for (e in entries) {
            bySimplified.addTo(e.simplified, e)
            if (e.traditional != e.simplified) byTraditional.addTo(e.traditional, e)
            max = maxOf(max, e.simplified.length, e.traditional.length)
        }
        maxWordLength = max.coerceAtMost(MAX_SEGMENT_LENGTH)
    }

    private fun index(key: (String) -> String): Map<String, List<DictEntry>> {
        val map = HashMap<String, MutableList<DictEntry>>(capacityFor(size / 2))
        for (e in entries) map.addTo(key(e.pinyin), e)
        return map
    }

    /** All entries for a word written in simplified or traditional characters. */
    fun lookup(word: String): List<DictEntry> = bySimplified[word] ?: byTraditional[word] ?: emptyList()

    /**
     * The entry for [word] with the reading [pinyin] (numbered or marked, spaces ignored), or the
     * [best] reading when [pinyin] is null or none matches.
     */
    fun find(word: String, pinyin: String?): DictEntry? {
        val key = pinyin?.let(Pinyin::tonedKey)?.takeIf { it.isNotEmpty() }
        val all = lookup(word)
        return key?.let { k -> all.firstOrNull { Pinyin.tonedKey(it.pinyin) == k } } ?: best(word)
    }

    /** True for everyday words (see [common]). */
    fun isCommon(e: DictEntry): Boolean = e.simplified in common || e.traditional in common

    /** The most likely everyday reading of [word]: common words before surnames, variants and names. */
    fun best(word: String): DictEntry? = lookup(word).maxByOrNull(::score)

    /** Splits [text] into dictionary words, longest match first. */
    fun segment(text: String): List<Segment> {
        val out = mutableListOf<Segment>()
        val unknown = StringBuilder()
        var i = 0
        while (i < text.length) {
            var found: DictEntry? = null
            var length = 0
            for (l in minOf(maxWordLength, text.length - i) downTo 1) {
                val entry = best(text.substring(i, i + l))
                if (entry != null) {
                    found = entry
                    length = l
                    break
                }
            }
            if (found != null) {
                if (unknown.isNotEmpty()) {
                    out += Segment(unknown.toString(), null)
                    unknown.clear()
                }
                out += Segment(text.substring(i, i + length), found)
                i += length
            } else {
                unknown.append(text[i])
                i++
            }
        }
        if (unknown.isNotEmpty()) out += Segment(unknown.toString(), null)
        return out
    }

    /** `我爱中国。` -> `wǒ ài Zhōngguó.` (or `wo3 ai4 Zhong1guo2.` with [marks] off). */
    fun toPinyin(text: String, marks: Boolean = true): String {
        val parts = segment(text).map { seg ->
            seg.entry?.let { Pinyin.formatWord(it.pinyin, marks) }
                ?: seg.text.map { PUNCTUATION[it] ?: it.toString() }.joinToString("")
        }
        return parts.joinToString(" ")
            .replace(SPACE_BEFORE_PUNCTUATION, "$1")
            .replace(WHITESPACE, " ")
            .trim()
    }

    /**
     * Finds words by pinyin. With tones (`ni3hao3`, `nǐhǎo`) only that reading matches;
     * without (`nihao`) every tone does. Spaces are ignored; ü may be typed as v.
     */
    fun searchByPinyin(query: String, limit: Int = 50): List<DictEntry> {
        val q = query.trim()
        if (q.isEmpty()) return emptyList()
        val matches = if (Pinyin.hasTones(q)) byToned[Pinyin.tonedKey(q)] else byToneless[Pinyin.tonelessKey(q)]
        return matches.orEmpty()
            .sortedWith(compareByDescending<DictEntry> { score(it) }.thenByDescending { isCommon(it) }.thenBy { it.simplified.length })
            .take(limit)
    }

    /** Builds the pinyin indexes ahead of the first search; call off the main thread. */
    fun preparePinyin() {
        tonelessKeys
    }

    private class PinyinHit(
        val entry: DictEntry,
        val key: String,
        val exact: Boolean,
        val common: Boolean,
        val score: Int,
        val syllables: Int,
    )

    /**
     * Finds words whose pinyin starts with [query], for search as you type: `niha` finds 你好.
     * Tones, spaces and apostrophes are ignored for the prefix; tones typed so far (`ni3ha`,
     * `nǐh`) must agree. Exact matches first, then common words, then shorter keys and fewer
     * syllables. The first call builds an index, so call it off the main thread.
     */
    fun searchByPinyinPrefix(query: String, limit: Int = 50): List<DictEntry> {
        val key = Pinyin.tonelessKey(query)
        if (key.isEmpty()) return emptyList()
        val toned = Pinyin.hasTones(query)
        val keys = tonelessKeys
        val hits = ArrayList<PinyinHit>()
        for (i in keys.prefixRange(key)) {
            val k = keys[i]
            for (e in byToneless[k].orEmpty()) {
                if (toned && !Pinyin.matchesTonedPrefix(query, e.pinyin)) continue
                hits += PinyinHit(e, k, k.length == key.length, isCommon(e), score(e), e.pinyin.count { it == ' ' } + 1)
            }
        }
        hits.sortWith(
            compareByDescending<PinyinHit> { it.exact }
                .thenByDescending { it.common }
                .thenByDescending { it.score }
                .thenBy { it.key.length }
                .thenBy { it.syllables }
                .thenBy { it.key },
        )
        return hits.take(limit).map { it.entry }
    }

    /**
     * Words written with [query]: its own entries, then words starting with it, then words
     * containing it; common and shorter words first within each group. Scans every entry, so
     * call it off the main thread.
     */
    fun searchByHan(query: String, limit: Int = 50): List<DictEntry> {
        val q = query.filterNot { it.isWhitespace() }
        if (q.isEmpty()) return emptyList()
        val exact = lookup(q).sortedByDescending(::score)
        val starts = ArrayList<DictEntry>()
        val contains = ArrayList<DictEntry>()
        for (e in entries) {
            val s = e.simplified
            val t = e.traditional
            when {
                s == q || t == q -> {}
                s.startsWith(q) || t.startsWith(q) -> starts += e
                s.contains(q) || t.contains(q) -> contains += e
            }
        }
        val order = compareByDescending<DictEntry> { isCommon(it) }.thenBy { it.simplified.length }.thenByDescending { score(it) }
        return (exact + starts.sortedWith(order) + contains.sortedWith(order)).take(limit)
    }

    /** Builds the English index ahead of the first search; call off the main thread. */
    fun prepareEnglish() {
        englishKeys
    }

    /**
     * Finds words by English meaning. A meaning equal to the query ranks first ("eat" finds
     * 吃 "to eat"), then meanings starting with it, then meanings containing its words. The last
     * word may be unfinished: "appl" finds "apple" (ranked after whole-word matches).
     * Variants, surnames and cross-references go last in each group; common words, the meaning's
     * position, shorter words and fewer definitions break ties. Call off the main thread.
     */
    fun searchByEnglish(query: String, limit: Int = 50): List<DictEntry> = rankEnglish(query).take(limit).map { it.entry }

    private class EnglishHit(
        val entry: DictEntry,
        val level: Int,
        val lowValue: Boolean,
        val definition: Int,
        val common: Boolean,
        val definitionCount: Int,
    )

    private fun rankEnglish(query: String): List<EnglishHit> {
        val q = normalizeEnglish(query)
        if (q.isEmpty()) return emptyList()
        val words = q.split(' ').distinct()
        val last = words.last()
        val whole: List<Collection<DictEntry>> = words.dropLast(1).map { byEnglish[it] ?: return emptyList() }
        val lastExact = byEnglish[last]
        // Also match words that start with the last one, unless it is short and a word already.
        val expand = lastExact == null || (last.length >= 3 && lastExact.size < EXPAND_BELOW)
        val lastList: Collection<DictEntry> = if (!expand && lastExact != null) lastExact else englishStartingWith(last)
        if (lastList.isEmpty()) return emptyList()
        val wordsOk: (String) -> Boolean = { text -> words.all { containsWord(text, it) } }
        val partialOk: (String) -> Boolean = { text ->
            expand && words.all { if (it == last) containsWordStart(text, it) else containsWord(text, it) }
        }
        val hits = ArrayList<EnglishHit>()
        for (e in (whole + listOf(lastList)).minBy { it.size }) {
            val glosses = glossesOf(e)
            var level = -1
            var low = true
            var definition = Int.MAX_VALUE
            for (g in glosses) {
                val l = when {
                    g.text == q -> MATCH_EXACT
                    g.text.startsWith("$q ") -> MATCH_PREFIX
                    wordsOk(g.text) -> MATCH_WORDS
                    expand && g.text.startsWith(q) -> MATCH_PARTIAL_START
                    partialOk(g.text) -> MATCH_PARTIAL_WORDS
                    else -> -1
                }
                if (l < 0) continue
                val better = l > level ||
                    (l == level && low && !g.lowValue) ||
                    (l == level && low == g.lowValue && g.definition < definition)
                if (better) {
                    level = l
                    low = g.lowValue
                    definition = g.definition
                }
            }
            if (level < 0) {
                // The words are spread over several meanings.
                val spread = words.all { w ->
                    glosses.any { if (expand && w == last) containsWordStart(it.text, w) else containsWord(it.text, w) }
                }
                if (!spread) continue
                level = MATCH_SPREAD
                low = glosses.all { it.lowValue }
                definition = glosses.firstOrNull()?.definition ?: 0
            }
            hits += EnglishHit(e, level, low, definition, isCommon(e), e.definitions.size)
        }
        hits.sortWith(
            compareByDescending<EnglishHit> { it.level }
                .thenBy { it.lowValue }
                .thenByDescending { it.common }
                .thenBy { it.definition }
                .thenBy { it.entry.simplified.length }
                .thenBy { it.definitionCount },
        )
        return hits
    }

    /** Entries with an English word starting with [prefix], in index order, without repeats. */
    private fun englishStartingWith(prefix: String): Collection<DictEntry> {
        val keys = englishKeys
        val out = LinkedHashSet<DictEntry>()
        for (i in keys.prefixRange(prefix)) out.addAll(byEnglish[keys[i]].orEmpty())
        return out
    }

    /**
     * Searches with [QueryDetector]'s guess: Han text by characters (with a word-by-word
     * breakdown for phrases), Latin text both as pinyin (by prefix, so unfinished input
     * already finds words) and as English.
     */
    fun search(query: String, limit: Int = 50): DictSearch {
        val q = query.trim()
        return when (val kind = QueryDetector.detect(q)) {
            QueryKind.Empty -> DictSearch(q, kind)
            QueryKind.Han -> {
                val han = searchByHan(q, limit)
                val segments = segment(q)
                val words = segments.count { it.entry != null }
                val hasExact = lookup(q.filterNot { it.isWhitespace() }).isNotEmpty()
                DictSearch(
                    q, kind,
                    han = han,
                    hasExact = hasExact,
                    segments = segments,
                    showBreakdown = words > 1 || (words == 1 && !hasExact),
                )
            }
            QueryKind.Pinyin, QueryKind.English -> {
                val pinyin = searchByPinyinPrefix(q, limit)
                val ranked = rankEnglish(q)
                val english = ranked.take(limit).map { it.entry }
                val englishFirst = when {
                    english.isEmpty() -> false
                    pinyin.isEmpty() -> true
                    // Unfinished pinyin ("nih", "zhongg") goes first unless it is a whole English word ("eat").
                    kind == QueryKind.English -> !QueryDetector.couldBePinyin(q) || ranked.first().level >= MATCH_WORDS
                    // Valid pinyin that is also an English word with an exact meaning: "long", "fan".
                    else -> ranked.first().level == MATCH_EXACT && !Pinyin.hasTones(q) && q.length >= 3
                }
                DictSearch(q, kind, pinyin = pinyin, english = english, englishFirst = englishFirst)
            }
        }
    }

    private fun score(e: DictEntry): Int {
        var s = 0
        if (e.pinyin.firstOrNull()?.isLowerCase() == true) s += 2 // capitalised = proper noun
        val first = e.firstDefinition.lowercase()
        if (LESS_USEFUL.none { first.startsWith(it) }) s += 1
        return s
    }

    companion object {
        private const val MAX_SEGMENT_LENGTH = 12

        /** A HashMap capacity that holds [n] keys without resizing. */
        private fun capacityFor(n: Int): Int = (n / 0.75f).toInt() + 1

        private fun HashMap<String, MutableList<DictEntry>>.addTo(key: String, e: DictEntry) {
            getOrPut(key) { ArrayList(1) }.add(e)
        }
        private val LESS_USEFUL = listOf("variant of", "old variant of", "surname ", "see ", "used in ")

        private const val MATCH_EXACT = 5
        private const val MATCH_PREFIX = 4
        private const val MATCH_WORDS = 3
        private const val MATCH_PARTIAL_START = 2
        private const val MATCH_PARTIAL_WORDS = 1
        private const val MATCH_SPREAD = 0

        /** A complete English word with fewer entries than this also matches longer words starting with it. */
        private const val EXPAND_BELOW = 50

        /** The indexes in this sorted array of the strings starting with [prefix]. */
        private fun Array<String>.prefixRange(prefix: String): IntRange {
            var lo = 0
            var hi = size
            while (lo < hi) {
                val mid = (lo + hi) ushr 1
                if (this[mid] < prefix) lo = mid + 1 else hi = mid
            }
            var end = lo
            while (end < size && this[end].startsWith(prefix)) end++
            return lo until end
        }

        private val BRACKETS = Regex("\\([^)]*\\)|\\[[^\\]]*\\]")
        private val LEADING_WORDS = setOf("to", "a", "an", "the")

        /** One English meaning of an entry, normalised; [definition] is its index in the entry. */
        class Gloss(val text: String, val definition: Int, val lowValue: Boolean)

        /**
         * Normalises English for matching: lowercase, without parenthesised notes, punctuation
         * or Chinese, and without a leading "to" or article. `To eat (sth)` -> `eat`.
         */
        fun normalizeEnglish(text: String): String {
            val cleaned = buildString {
                for (c in withoutBrackets(text.lowercase())) {
                    append(if ((c.isLetterOrDigit() && !c.isHan()) || c == '\'') c else ' ')
                }
            }
            var words = cleaned.split(' ').map { it.trim('\'') }.filter { it.isNotEmpty() }
            if (words.size > 1 && words[0] in LEADING_WORDS) words = words.drop(1)
            return words.joinToString(" ")
        }

        /** Drops `(notes)` and `[pinyin]`; most definitions have none, so the regex is skipped for them. */
        private fun withoutBrackets(text: String): String =
            if ('(' in text || '[' in text) BRACKETS.replace(text, " ") else text

        private fun isLessUseful(definition: String): Boolean {
            val lower = definition.trim().lowercase()
            return LESS_USEFUL.any { lower.startsWith(it) }
        }

        /**
         * The English meanings of [e]: definitions split at `;`, without classifier (CL:) notes.
         * All meanings of an entry that starts as a variant, surname or cross-reference are low value.
         */
        private fun glossesOf(e: DictEntry): List<Gloss> {
            val out = ArrayList<Gloss>(4)
            val lowEntry = isLessUseful(e.firstDefinition)
            e.definitions.forEachIndexed { i, raw ->
                val definition = raw.trim()
                if (definition.startsWith("CL:") || definition.isMostlyHan()) return@forEachIndexed
                val low = lowEntry || isLessUseful(definition)
                for (part in withoutBrackets(definition).split(';')) {
                    val g = normalizeEnglish(part)
                    if (g.isNotEmpty()) out += Gloss(g, i, low)
                }
            }
            return out
        }

        private fun containsWord(text: String, word: String): Boolean =
            text == word || text.startsWith("$word ") || text.endsWith(" $word") || text.contains(" $word ")

        /** True if a word in [text] starts with [start]. */
        private fun containsWordStart(text: String, start: String): Boolean =
            text.startsWith(start) || text.contains(" $start")

        private val SPACE_BEFORE_PUNCTUATION = Regex(" +([,.!?;:)\"])")
        private val WHITESPACE = Regex("\\s+")
        private val PUNCTUATION = mapOf(
            '，' to ",", '。' to ".", '！' to "!", '？' to "?", '；' to ";", '：' to ":",
            '、' to ",", '（' to "(", '）' to ")", '“' to "\"", '”' to "\"",
        )

        /** Parses `traditional<TAB>simplified<TAB>pinyin<TAB>definitions` lines; bad lines are skipped. */
        fun parse(lines: Sequence<String>, common: Set<String> = emptySet()): Dictionary {
            val entries = lines.mapNotNull { line ->
                val parts = line.split('\t')
                if (parts.size < 4) null else DictEntry(parts[0], parts[1], parts[2], parts[3])
            }.toList()
            return Dictionary(entries, common)
        }
    }
}

/** A point in the 1024x1024 character box, y pointing down. */
data class Pt(val x: Float, val y: Float)

/**
 * Checks a stroke drawn by the learner against the expected stroke's median line
 * (from Make Me a Hanzi). Both are resampled to the same number of points and compared
 * point by point, so a stroke drawn in the wrong direction or place does not match.
 */
object StrokeMatcher {
    private const val SAMPLES = 16

    /** Average distance allowed, in the 1024-unit box. */
    const val DEFAULT_TOLERANCE = 150f

    fun matches(user: List<Pt>, median: List<Pt>, tolerance: Float = DEFAULT_TOLERANCE): Boolean {
        if (user.size < 2 || median.size < 2) return false
        val lengthUser = length(user)
        val lengthMedian = length(median)
        if (lengthUser < lengthMedian * 0.3f || lengthUser > lengthMedian * 2.5f + 100f) return false
        val u = resample(user, SAMPLES)
        val m = resample(median, SAMPLES)
        val average = u.indices.sumOf { dist(u[it], m[it]).toDouble() } / SAMPLES
        return average < tolerance
    }

    /** Resamples a polyline to [n] evenly spaced points. */
    fun resample(points: List<Pt>, n: Int): List<Pt> {
        if (points.isEmpty()) return emptyList()
        val total = length(points)
        if (points.size == 1 || total == 0f) return List(n) { points[0] }
        val step = total / (n - 1)
        val pts = points.toMutableList()
        val out = mutableListOf(pts[0])
        var travelled = 0f
        var i = 1
        while (i < pts.size && out.size < n) {
            val d = dist(pts[i - 1], pts[i])
            if (d > 0f && travelled + d >= step) {
                val t = (step - travelled) / d
                val q = Pt(pts[i - 1].x + t * (pts[i].x - pts[i - 1].x), pts[i - 1].y + t * (pts[i].y - pts[i - 1].y))
                out.add(q)
                pts.add(i, q)
                travelled = 0f
            } else {
                travelled += d
            }
            i++
        }
        while (out.size < n) out.add(points.last())
        return out
    }

    fun length(points: List<Pt>): Float =
        (1 until points.size).fold(0f) { acc, i -> acc + dist(points[i - 1], points[i]) }

    private fun dist(a: Pt, b: Pt): Float = hypot(a.x - b.x, a.y - b.y)
}

/** One syllable to pronounce: numbered pinyin (`hao3`) and, where known, its character. */
data class SpokenSyllable(val pinyin: String, val char: Char? = null)

/**
 * Mandarin tone sandhi for chaining syllable recordings, applied to a phrase (one or more words):
 *
 * - 3rd + 3rd -> 2nd + 3rd. In a run of 3rd tones every syllable but the last becomes 2nd, so
 *   我也很好 is read wo2 ye2 hen2 hao3. Real speech groups long runs by rhythm; this flat rule is the
 *   common teaching simplification and sounds natural enough for short phrases.
 * - 不 (bu4) before a 4th tone -> bu2.
 * - 一 (yi1) before a 4th (or neutral) tone -> yi2, before tones 1-3 -> yi4. It stays yi1 at the end
 *   of the phrase or of a longer word (统一), in ordinals (第一) and next to numerals (十一, 一十, 一二三).
 * - Neutral tone (5) is left as is.
 *
 * The 一 and 不 rules need the characters; without them only the 3rd-tone rule applies.
 */
object ToneSandhi {
    private val SYLLABLE = Regex("[A-Za-zÜü:]+[1-5]")
    /** Characters before 一 that make it part of a number. */
    private const val NUMERALS_BEFORE = "零〇一二三四五六七八九十百千万亿两"
    /** Characters after 一 that make it counting or a number (一十, 一二三). 一百 is yi4 bai3, so 百 is not here. */
    private const val NUMERALS_AFTER = "零〇一二三四五六七八九十"

    /** One word: `forWord(listOf("ni3", "hao3"), "你好")` -> `[ni2, hao3]`. */
    fun forWord(syllables: List<String>, characters: String? = null): List<String> {
        val chars = characters?.takeIf { it.length == syllables.size }
        return forPhrase(listOf(syllables.mapIndexed { i, s -> SpokenSyllable(s, chars?.get(i)) })).single()
    }

    /** A phrase of several words, returned word by word. Rules apply across word boundaries. */
    fun forPhrase(words: List<List<SpokenSyllable>>): List<List<String>> {
        val flat = words.flatten()
        val wordEnd = BooleanArray(flat.size) // last syllable of a word of two or more syllables
        var offset = 0
        for (w in words) {
            if (w.size > 1) wordEnd[offset + w.size - 1] = true
            offset += w.size
        }
        val tones = flat.map { Pinyin.toneOf(it.pinyin) }
        val out = flat.mapIndexed { i, s ->
            val base = s.pinyin.dropLast(1).lowercase()
            val next = tones.getOrNull(i + 1)
            val newTone = when {
                tones[i] == 3 && next == 3 -> 2
                s.char == '不' && base == "bu" && tones[i] == 4 && next == 4 -> 2
                s.char == '一' && base == "yi" && tones[i] == 1 -> yiTone(
                    next = next,
                    wordEnd = wordEnd[i],
                    before = flat.getOrNull(i - 1)?.char,
                    after = flat.getOrNull(i + 1)?.char,
                )
                else -> tones[i]
            }
            if (newTone == tones[i]) s.pinyin else s.pinyin.dropLast(1) + newTone
        }
        offset = 0
        return words.map { w -> out.subList(offset, offset + w.size).toList().also { offset += w.size } }
    }

    private fun yiTone(next: Int?, wordEnd: Boolean, before: Char?, after: Char?): Int = when {
        next == null || wordEnd -> 1
        before == '第' || (before != null && before in NUMERALS_BEFORE) -> 1
        after != null && after in NUMERALS_AFTER -> 1
        next == 4 || next == 5 -> 2
        else -> 4
    }

    /**
     * Pairs the numbered pinyin of a word with its characters: (`你好`, `ni3 hao3`) ->
     * [ni3/你, hao3/好]. Tokens that are not syllables (`·`, `,`) are dropped; if the counts differ
     * the characters are left out.
     */
    fun syllablesOf(text: String, numbered: String): List<SpokenSyllable> {
        val tokens = numbered.split(' ').filter { it.isNotEmpty() }
        val chars = text.takeIf { it.length == tokens.size }
        return tokens.mapIndexedNotNull { i, t -> if (SYLLABLE.matches(t)) SpokenSyllable(t, chars?.get(i)) else null }
    }
}

/** One recording to play when pronouncing text: a whole-word recording or a single syllable. */
sealed interface Clip {
    data class Word(val text: String) : Clip
    data class Syllable(val numbered: String) : Clip
}

/**
 * Plans how to pronounce [words] (text with its numbered pinyin; null pinyin for text the dictionary
 * does not know): each word uses its own recording when [hasWord] says one exists, otherwise its
 * syllables after [ToneSandhi]. Unknown text is skipped and breaks the phrase, so sandhi does not
 * cross punctuation.
 */
fun pronunciationPlan(words: List<Pair<String, String?>>, hasWord: (String) -> Boolean): List<Clip> {
    val out = mutableListOf<Clip>()
    val phrase = mutableListOf<Pair<String, String>>()
    fun flush() {
        if (phrase.isEmpty()) return
        val sandhi = ToneSandhi.forPhrase(phrase.map { (text, pinyin) -> ToneSandhi.syllablesOf(text, pinyin) })
        phrase.forEachIndexed { i, (text, _) ->
            if (hasWord(text)) out += Clip.Word(text) else sandhi[i].mapTo(out) { Clip.Syllable(it) }
        }
        phrase.clear()
    }
    for ((text, pinyin) in words) {
        if (pinyin.isNullOrBlank()) flush() else phrase += text to pinyin
    }
    flush()
    return out
}

/**
 * Finds the parts of an explanation text that can be played: Chinese and tone-marked pinyin.
 * `妈 (mā, mother) = 女 woman + 马 mǎ.` -> 妈 (read mā), 女, 马 (read mǎ), and the pinyin mā and mǎ.
 *
 * - Chinese: a run of characters. A full-width comma between two characters joins them into one
 *   sentence, and ？！。 end a piece and belong to it: `你多大？` is one piece. Anything else
 *   separates pieces: `太 + adjective + 了: 太贵了！` -> 太, 了, 太贵了！; `快…了` -> 快, 了.
 *   A piece takes its reading from pinyin right after it, in brackets (`妈 (mā, mother)`,
 *   `你好（nǐ hǎo）`) or directly (`马 mǎ`), when the syllable count matches its characters.
 * - Pinyin: words with a tone mark (`mā`, `Zhōngguó`) or numbered (`ma3`) that split into valid
 *   syllables; words separated by single spaces form one piece (`nǐ hǎo`). English never has
 *   tone marks, so it stays plain, as do bare letters such as `zh` or `b`.
 *
 * tools/build_content.py splits the Chinese the same way (han_pieces) to give tip cards recordings.
 */
object Speakable {
    sealed interface Span {
        val text: String
    }

    /** Text with nothing to play. */
    data class Plain(override val text: String) : Span

    /** Chinese text; [pinyin] is its reading from the text, numbered (`ma1`), or null when none is given. */
    data class Hanzi(override val text: String, val pinyin: List<String>? = null) : Span

    /** Pinyin, played syllable by syllable; [syllables] are numbered (`zhong1`, `nv3`). [isReading] when it is the reading of the Chinese before it. */
    data class PinyinWord(override val text: String, val syllables: List<String>, val isReading: Boolean = false) : Span

    private const val SENTENCE_ENDS = "？！。"
    private const val MARKED = "āáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜ"
    private const val UNMARKED = "aaaaeeeeiiiioooouuuuüüüü"
    private const val LONGEST_SYLLABLE = 6
    private val NUMBERED_WORD = Regex("(?:[a-zü]+[1-5])+")
    private val NUMBERED_SYLLABLE = Regex("([a-zü]+)([1-5])")

    fun parse(text: String): List<Span> {
        val out = mutableListOf<Span>()
        val plain = StringBuilder()
        fun flush() {
            if (plain.isNotEmpty()) {
                out += Plain(plain.toString())
                plain.clear()
            }
        }
        var readingAt = -1 // where the reading of the last Chinese piece starts
        var i = 0
        while (i < text.length) {
            val c = text[i]
            if (c.isHan()) {
                val end = hanEnd(text, i)
                val piece = text.substring(i, end)
                val reading = readingAfter(text, end, piece.count { it.isHan() })
                readingAt = reading?.first ?: -1
                flush()
                out += Hanzi(piece, reading?.second)
                i = end
                continue
            }
            if (isWordChar(c)) {
                var end = wordEnd(text, i)
                val first = syllables(text.substring(i, end))
                if (first == null) {
                    plain.append(text, i, end)
                    i = end
                    continue
                }
                val all = first.toMutableList()
                while (end + 1 < text.length && text[end] == ' ' && isWordChar(text[end + 1])) {
                    val next = wordEnd(text, end + 1)
                    val more = syllables(text.substring(end + 1, next)) ?: break
                    all += more
                    end = next
                }
                flush()
                out += PinyinWord(text.substring(i, end), all, isReading = i == readingAt)
                i = end
                continue
            }
            plain.append(c)
            i++
        }
        flush()
        return out
    }

    /** True if [text] has anything to play. */
    fun hasSpeakable(text: String): Boolean = parse(text).any { it !is Plain }

    /**
     * The numbered syllables of one pinyin word (`Zhōngguó` -> zhong1 guo2, `ni3hao3`, `Xī'ān`), or
     * null if it is not pinyin: it needs a tone mark or numbers, and must split into valid
     * syllables. A syllable after the first never starts with a, o or e (that needs an apostrophe),
     * a syllable has at most one mark, and a final r (erhua, `nǎr`) is dropped.
     */
    fun syllables(word: String): List<String>? {
        if (word.isEmpty()) return null
        val parts = word.split('\'', '’')
        val out = mutableListOf<String>()
        if (word.any { it.isDigit() }) {
            for (part in parts) {
                val p = part.lowercase().replace("u:", "ü").replace('v', 'ü')
                if (!NUMBERED_WORD.matches(p)) return null
                for (m in NUMBERED_SYLLABLE.findAll(p)) {
                    val spelling = m.groupValues[1]
                    if (!PinyinChart.isValid(spelling)) return null
                    out += spelling.replace('ü', 'v') + m.groupValues[2]
                }
            }
            return out
        }
        if (word.none { MARKED.indexOf(it.lowercaseChar()) >= 0 }) return null
        for (part in parts) {
            val lower = part.lowercase()
            val letters = buildString { for (ch in lower) MARKED.indexOf(ch).let { append(if (it >= 0) UNMARKED[it] else ch) } }
            val tones = lower.map { ch -> MARKED.indexOf(ch).let { if (it >= 0) it % 4 + 1 else 0 } }
            out += splitSyllables(letters, tones, 0) ?: return null
        }
        return out
    }

    private fun splitSyllables(letters: String, tones: List<Int>, start: Int): List<String>? {
        if (start == letters.length) return emptyList()
        if (start > 0 && start == letters.length - 1 && letters[start] == 'r') return emptyList()
        for (length in minOf(LONGEST_SYLLABLE, letters.length - start) downTo 1) {
            val spelling = letters.substring(start, start + length)
            if (start > 0 && spelling[0] in "aoe") continue
            if (!PinyinChart.isValid(spelling)) continue
            val marks = tones.subList(start, start + length).filter { it != 0 }
            if (marks.size > 1) continue
            val rest = splitSyllables(letters, tones, start + length) ?: continue
            return listOf(spelling.replace('ü', 'v') + (marks.firstOrNull() ?: 5)) + rest
        }
        return null
    }

    /** The clips that play [span]: its recording, else its syllables (reading from the text, else from [dictionary]). */
    fun clips(span: Span, dictionary: Dictionary?, hasWord: (String) -> Boolean): List<Clip> = when (span) {
        is Plain -> emptyList()
        is PinyinWord -> span.syllables.map { Clip.Syllable(it) }
        is Hanzi -> {
            val han = span.text.filter { it.isHan() }
            val reading = span.pinyin
            when {
                hasWord(span.text) -> listOf(Clip.Word(span.text))
                hasWord(han) -> listOf(Clip.Word(han))
                reading != null -> pronunciationPlan(listOf(han to reading.joinToString(" "))) { false }
                dictionary != null -> pronunciationPlan(dictionary.segment(span.text).map { it.text to it.entry?.pinyin }, hasWord)
                else -> emptyList()
            }
        }
    }

    private fun hanEnd(text: String, start: Int): Int {
        var j = start + 1
        while (j < text.length) {
            val c = text[j]
            when {
                c.isHan() -> j++
                c == '，' && j + 1 < text.length && text[j + 1].isHan() -> j++
                c in SENTENCE_ENDS -> {
                    while (j < text.length && text[j] in SENTENCE_ENDS) j++
                    return j
                }
                else -> return j
            }
        }
        return j
    }

    /**
     * The reading right after a Chinese piece ending at [end]: where it starts and its syllables,
     * when they are [count] syllables. In brackets only the first part counts (`(mā, mother)`).
     */
    private fun readingAfter(text: String, end: Int, count: Int): Pair<Int, List<String>>? {
        var i = end
        while (i < text.length && text[i] == ' ') i++
        if (i >= text.length) return null
        if (text[i] == '(' || text[i] == '（') {
            val close = text.indexOfAny(charArrayOf(')', '）'), i + 1).takeIf { it > 0 } ?: return null
            val inside = text.substring(i + 1, close)
            val head = inside.split(',', ';', '，', '；').first()
            val words = head.trim().split(' ').filter { it.isNotEmpty() }
            if (words.isEmpty()) return null
            val reading = words.flatMap { syllables(it) ?: return null }
            val start = i + 1 + inside.indexOf(words.first())
            return if (reading.size == count) start to reading else null
        }
        val start = i
        val reading = mutableListOf<String>()
        while (reading.size < count && i < text.length && isWordChar(text[i])) {
            val next = wordEnd(text, i)
            reading += syllables(text.substring(i, next)) ?: return null
            i = next
            if (reading.size < count && i + 1 < text.length && text[i] == ' ') i++ else break
        }
        return if (reading.size == count) start to reading else null
    }

    private fun isWordChar(c: Char): Boolean =
        c in 'a'..'z' || c in 'A'..'Z' || c in '0'..'9' || c == 'ü' || c == 'Ü' || MARKED.indexOf(c.lowercaseChar()) >= 0

    /** The end of the word starting at [start]; an apostrophe between letters belongs to it (`Xī'ān`). */
    private fun wordEnd(text: String, start: Int): Int {
        var j = start
        while (j < text.length) {
            val c = text[j]
            val apostrophe = (c == '\'' || c == '’') && j > start && j + 1 < text.length && isWordChar(text[j + 1])
            if (!isWordChar(c) && !apostrophe) break
            j++
        }
        return j
    }
}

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
        byEnglish
    }

    /**
     * Finds words by English meaning. A meaning equal to the query ranks first ("eat" finds
     * 吃 "to eat"), then meanings starting with it, then meanings containing its words.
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
        val lists = words.map { byEnglish[it] ?: return emptyList() }
        val hits = ArrayList<EnglishHit>()
        for (e in lists.minBy { it.size }) {
            val glosses = glossesOf(e)
            var level = -1
            var low = true
            var definition = Int.MAX_VALUE
            for (g in glosses) {
                val l = when {
                    g.text == q -> MATCH_EXACT
                    g.text.startsWith("$q ") -> MATCH_PREFIX
                    words.all { containsWord(g.text, it) } -> MATCH_WORDS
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
                if (!words.all { w -> glosses.any { containsWord(it.text, w) } }) continue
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

    /**
     * Searches with [QueryDetector]'s guess: Han text by characters (with a word-by-word
     * breakdown for phrases), Latin text both as pinyin and as English.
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
                val pinyin = searchByPinyin(q, limit)
                val ranked = rankEnglish(q)
                val english = ranked.take(limit).map { it.entry }
                val englishFirst = when {
                    english.isEmpty() -> false
                    pinyin.isEmpty() || kind == QueryKind.English -> true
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

        private const val MATCH_EXACT = 3
        private const val MATCH_PREFIX = 2
        private const val MATCH_WORDS = 1
        private const val MATCH_SPREAD = 0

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

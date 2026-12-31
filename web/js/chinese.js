// Chinese text helpers (pure JS, no DOM): pinyin conversion, the CC-CEDICT dictionary,
// stroke matching for the writing pad, tone sandhi and finding playable text in explanations.
//
// Strings are walked by UTF-16 unit, like Kotlin's Char, so indexes and lengths match the
// Kotlin version (a character outside the BMP counts as two and is never Han, as on Android).

import { PinyinChart, syllableToMarked } from "./pinyin.js";

// ---- Character classes ----

const HAN_RE = /\p{Script=Han}/u;
const LETTER_OR_DIGIT_RE = /[\p{L}\p{Nd}]/u;
const LETTER_RE = /\p{L}/u;
const LOWER_RE = /\p{Ll}/u;
const DIGIT_RE = /\p{Nd}/u;
const WHITESPACE_RE = /\s/;

/** Han flags for the BMP from U+2E80 up, built on first use (a regex per character is slow). */
let hanTable = null;

/** True if the UTF-16 unit `c` (a one-unit string) is a Han character. */
function isHanChar(c) {
  const code = c.charCodeAt(0);
  if (code < 0x2e80) return false;
  if (hanTable === null) {
    hanTable = new Uint8Array(0x10000);
    for (let cp = 0x2e80; cp < 0xd800; cp++) if (HAN_RE.test(String.fromCharCode(cp))) hanTable[cp] = 1;
    for (let cp = 0xe000; cp < 0x10000; cp++) if (HAN_RE.test(String.fromCharCode(cp))) hanTable[cp] = 1;
  }
  return hanTable[code] === 1;
}

function isLetterOrDigit(c) {
  const code = c.charCodeAt(0);
  if (code < 0x80) return (code >= 48 && code <= 57) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
  return LETTER_OR_DIGIT_RE.test(c);
}

function isLetter(c) {
  const code = c.charCodeAt(0);
  if (code < 0x80) return (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
  return LETTER_RE.test(c);
}

function isWhitespace(c) {
  const code = c.charCodeAt(0);
  if (code < 0x80) return code === 32 || (code >= 9 && code <= 13);
  return WHITESPACE_RE.test(c);
}
const isBlank = (s) => s.trim().length === 0;
const isDigitChar = (c) => DIGIT_RE.test(c);
const isTone15 = (c) => c >= "1" && c <= "5";
const isAz = (c) => c >= "a" && c <= "z";

/** True if the text contains at least one Han character. */
export function hasHan(text) {
  for (let i = 0; i < text.length; i++) if (isHanChar(text[i])) return true;
  return false;
}

/**
 * True if the text is mostly Han characters (ignoring whitespace). English meanings can contain
 * a character too (e.g. "variant of 好"), so this is stricter than hasHan.
 */
export function isMostlyHan(text) {
  let visible = 0;
  let han = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (isWhitespace(c)) continue;
    visible++;
    if (isHanChar(c)) han++;
  }
  return han > 0 && han * 2 > visible;
}

// ---- The pinyin syllable table (PinyinChart, in pinyin.js) ----

/** Every valid toneless spelling (`zhong`, `nü`, `jue`). */
const SPELLINGS = PinyinChart.syllables.map((s) => s.spelling);

const isValidSyllable = (spelling) => PinyinChart.isValid(spelling);

// ---- Pinyin ----

const MARKS = { a: "āáǎà", e: "ēéěè", i: "īíǐì", o: "ōóǒò", u: "ūúǔù", ü: "ǖǘǚǜ" };

/** Marked vowel -> [plain vowel, tone 1..4], for both cases. */
const UNMARK = new Map();
for (const [base, marked] of Object.entries(MARKS)) {
  [...marked].forEach((c, i) => {
    UNMARK.set(c, [base, i + 1]);
    UNMARK.set(c.toUpperCase(), [base.toUpperCase(), i + 1]);
  });
}

const NUMBERED_SYLLABLE = /[A-Za-zÜü:]+[1-5]/g;

function normalizeU(s) {
  return s.replaceAll("u:", "ü").replaceAll("U:", "Ü").replaceAll("v", "ü").replaceAll("V", "Ü");
}

function startsWithVowel(syllable) {
  if (syllable.length === 0) return false;
  const first = syllable[0];
  return "aeo".includes((UNMARK.get(first)?.[0] ?? first).toLowerCase());
}

/**
 * Pinyin helpers: tone numbers <-> tone marks, and normalised keys for searching.
 * Numbered pinyin is the CC-CEDICT style: `ni3 hao3`, `lu:4` (or `lv4`), `ma5` for the neutral tone.
 */
export const Pinyin = Object.freeze({
  /** `hao3` -> `hǎo`, `lu:4` -> `lǜ`, `ma5` -> `ma`. Anything else is returned unchanged. */
  syllableToMarked,

  /** Converts every numbered syllable in `text`: `ni3 hao3!` -> `nǐ hǎo!`. */
  toMarked(text) {
    return text.replace(NUMBERED_SYLLABLE, (s) => Pinyin.syllableToMarked(s));
  },

  /** Tone (1..5) of a numbered syllable; 5 (neutral) when it has no number. */
  toneOf(numbered) {
    const last = numbered[numbered.length - 1];
    return last !== undefined && isTone15(last) ? Number(last) : 5;
  },

  /** Removes tone marks and tone numbers: `nǐ hǎo` / `ni3 hao3` -> `ni hao`. */
  stripTones(text) {
    let out = "";
    for (const c of normalizeU(text)) {
      if (isTone15(c)) continue;
      out += UNMARK.get(c)?.[0] ?? c;
    }
    return out;
  },

  /** True for a vowel with a tone mark, e.g. `ǎ` or `Ǘ`. */
  isToneMarked(c) {
    return UNMARK.has(c);
  },

  /** True if `text` carries tone information (marks or numbers 1-4). */
  hasTones(text) {
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if ((c >= "1" && c <= "4") || UNMARK.has(c)) return true;
    }
    return false;
  },

  /** Search key ignoring tones, spaces and case; ü is written v. `Nǚ ér` -> `nver`. */
  tonelessKey(text) {
    // One pass doing what lowercase -> u:/v to ü -> strip tones -> ü to v -> keep a-z does.
    const lower = text.toLowerCase();
    let out = "";
    for (let i = 0; i < lower.length; i++) {
      let c = lower[i];
      if (c === "u" && lower[i + 1] === ":") {
        out += "v";
        i++;
        continue;
      }
      const unmarked = UNMARK.get(c);
      if (unmarked) c = unmarked[0];
      if (c === "ü") c = "v";
      if (isAz(c)) out += c;
    }
    return out;
  },

  /** Search key keeping tones as marks: `zhong1 guo2` and `zhōngguó` -> `zhōngguó`. */
  tonedKey(text) {
    const marked = Pinyin.toMarked(normalizeU(text.toLowerCase()));
    let out = "";
    for (let i = 0; i < marked.length; i++) if (isLetter(marked[i])) out += marked[i];
    return out;
  },

  /**
   * Formats the numbered pinyin of one word for display: `Xi1 an1` -> `Xī'ān` with marks,
   * `Xi1an1` without. Syllables are joined, with an apostrophe before a/e/o as in standard pinyin.
   */
  formatWord(numbered, marks = true) {
    const syllables = numbered.split(" ").filter((s) => s.length > 0);
    if (!marks) return syllables.join("");
    let out = "";
    syllables.forEach((s, i) => {
      const marked = Pinyin.syllableToMarked(s);
      if (i > 0 && startsWithVowel(marked)) out += "'";
      out += marked;
    });
    return out;
  },

  /**
   * True if `query` (numbered or marked, possibly unfinished) agrees with the tones of the word
   * `numbered` as far as it goes: `ni3h`, `nǐh` and `nih` match `ni3 hao3`, `ni2h` does not.
   * A number must close a syllable; a marked vowel must sit in a syllable with that tone.
   * Only the tones are checked here, so first make sure the toneless letters are a prefix.
   */
  matchesTonedPrefix(query, numbered) {
    const syllables = numbered.split(" ").filter((s) => s.length > 0);
    const letters = syllables.map((s) => Pinyin.tonelessKey(s));
    const tones = syllables.map((s) => Pinyin.toneOf(s));
    let s = 0;
    let p = 0;
    for (const c of normalizeU(query.toLowerCase())) {
      if (isTone15(c)) {
        if (s >= letters.length || p === 0 || p < letters[s].length || tones[s] !== Number(c)) return false;
        continue;
      }
      const unmarked = UNMARK.get(c);
      const base = unmarked?.[0] ?? c;
      const tone = unmarked?.[1] ?? 0;
      const letter = base === "ü" ? "v" : base;
      if (!isAz(letter)) continue;
      while (s < letters.length && p >= letters[s].length) {
        s++;
        p = 0;
      }
      if (s >= letters.length || letters[s][p] !== letter) return false;
      if (tone !== 0 && tones[s] !== tone) return false;
      p++;
    }
    return true;
  },
});

// ---- Dictionary entries and queries ----

const SHORT_ENGLISH_MAX = 60;

/** One CC-CEDICT entry. `pinyin` is numbered (`Zhong1 guo2`). */
export class DictEntry {
  #raw;

  constructor(traditional, simplified, pinyin, rawDefinitions) {
    this.traditional = traditional;
    this.simplified = simplified;
    this.pinyin = pinyin;
    this.#raw = rawDefinitions;
  }

  /** The `/`-separated definitions as stored in cedict.tsv. */
  get rawDefinitions() {
    return this.#raw;
  }

  get definitions() {
    return this.#raw.split("/").filter((d) => !isBlank(d));
  }

  /** The first definition, without splitting them all (used when ranking many entries). */
  get firstDefinition() {
    const raw = this.#raw;
    let start = 0;
    while (start < raw.length) {
      let end = raw.indexOf("/", start);
      if (end < 0) end = raw.length;
      const part = raw.substring(start, end);
      if (!isBlank(part)) return part;
      start = end + 1;
    }
    return "";
  }

  get pinyinMarked() {
    return Pinyin.formatWord(this.pinyin, true);
  }

  /** A short meaning for word cards and quizzes: the first one or two definitions, without classifier notes. */
  get shortEnglish() {
    const text = this.definitions.filter((d) => !d.startsWith("CL:")).slice(0, 2).join("; ");
    return text.length > SHORT_ENGLISH_MAX ? text.slice(0, SHORT_ENGLISH_MAX - 1).trimEnd() + "…" : text;
  }

  /** As a Word (see review.js) to save or review: simplified characters, marked pinyin and shortEnglish. */
  toWord() {
    return { hanzi: this.simplified, pinyin: this.pinyinMarked, english: this.shortEnglish || null, image: null };
  }
}

/** What a dictionary query is written in, guessed from its text by QueryDetector. */
export const QueryKind = Object.freeze({ Empty: "Empty", Han: "Han", Pinyin: "Pinyin", English: "English" });

const QUERY_NUMBERED = /[A-Za-zÜü:]+[1-5]/;
const LONGEST_SYLLABLE = 6; // zhuang, chuang, shuang
const WORD_SEPARATORS = /[ '’]/;

/** Every non-empty beginning of a valid syllable: `z`, `zh`, `zho`, `zhon`, `zhong`, ... */
let syllablePrefixes = null;

function pinyinWordOk(word) {
  const w = word.toLowerCase().replaceAll("u:", "ü").replaceAll("v", "ü");
  if (w.length === 0) return null;
  for (const c of w) if (!isAz(c) && c !== "ü") return null;
  // ok[i]: the first i letters split into syllables.
  const ok = new Array(w.length + 1).fill(false);
  ok[0] = true;
  for (let i = 1; i <= w.length; i++) {
    for (let l = 1; l <= Math.min(LONGEST_SYLLABLE, i); l++) {
      if (ok[i - l] && isValidSyllable(w.substring(i - l, i))) {
        ok[i] = true;
        break;
      }
    }
  }
  return { w, ok };
}

/** Guesses whether a query is Chinese characters, pinyin or English. */
export const QueryDetector = Object.freeze({
  /**
   * Han text is Han. Latin text is Pinyin when it has tone marks or numbers (`nǐhǎo`, `hao3`)
   * or every word splits into pinyin syllables (`nihao`, `xi'an`); otherwise English. Some
   * English words are valid pinyin too (`long`, `fan`): Dictionary.search searches both ways.
   */
  detect(query) {
    const q = query.trim();
    if (q.length === 0) return QueryKind.Empty;
    if (hasHan(q)) return QueryKind.Han;
    for (const c of q) if (Pinyin.isToneMarked(c)) return QueryKind.Pinyin;
    if (QUERY_NUMBERED.test(q) && ![...q].some((c) => isDigitChar(c) && !isTone15(c))) return QueryKind.Pinyin;
    const words = q.split(WORD_SEPARATORS).filter((w) => w.length > 0);
    return words.length > 0 && words.every((w) => QueryDetector.isPinyinSpelling(w)) ? QueryKind.Pinyin : QueryKind.English;
  },

  /** True if `word` (letters only, no tones) splits into valid pinyin syllables: `nihao`, `lve`. */
  isPinyinSpelling(word) {
    const r = pinyinWordOk(word);
    return r !== null && r.ok[r.w.length];
  },

  /**
   * True if `word` could be pinyin still being typed: whole syllables, then perhaps the start of
   * one more. `nih`, `zho`, `zhongg` and `nihao` are; `apple` is not.
   */
  isPinyinPrefix(word) {
    const r = pinyinWordOk(word);
    if (r === null) return false;
    const { w, ok } = r;
    if (ok[w.length]) return true;
    if (syllablePrefixes === null) {
      syllablePrefixes = new Set();
      for (const s of SPELLINGS) for (let i = 1; i <= s.length; i++) syllablePrefixes.add(s.slice(0, i));
    }
    for (let start = Math.max(0, w.length - LONGEST_SYLLABLE + 1); start < w.length; start++) {
      if (ok[start] && syllablePrefixes.has(w.substring(start))) return true;
    }
    return false;
  },

  /**
   * True if `query` may be pinyin, finished or not: detect says so, or every word is whole
   * syllables and the last may end with the start of one (`niha`, `ni h`, `zhongg`). Such input
   * can be English too (`eat` = e + a + t...), so both are searched.
   */
  couldBePinyin(query) {
    const q = query.trim();
    if (q.length === 0 || hasHan(q)) return false;
    if (QueryDetector.detect(q) === QueryKind.Pinyin) return true;
    const words = q.split(WORD_SEPARATORS).filter((w) => w.length > 0);
    if (words.length === 0) return false;
    const numbered = words.map((w) => w.replace(/[1-5]/g, ""));
    return numbered.slice(0, -1).every((w) => QueryDetector.isPinyinSpelling(w)) &&
      QueryDetector.isPinyinPrefix(numbered[numbered.length - 1]);
  },
});

/**
 * Results of Dictionary.search. Han input fills `han` (exact entries first, see `hasExact`) and
 * `segments`; Latin input fills `pinyin` and `english`, with `englishFirst` saying which is the
 * stronger match and goes first. `showBreakdown`: the input is a phrase of several words (or not
 * a word itself), so show its word-by-word breakdown.
 */
export class DictSearch {
  constructor(query, kind, {
    han = [], hasExact = false, segments = [], showBreakdown = false, pinyin = [], english = [], englishFirst = false,
  } = {}) {
    this.query = query;
    this.kind = kind;
    this.han = han;
    this.hasExact = hasExact;
    this.segments = segments;
    this.showBreakdown = showBreakdown;
    this.pinyin = pinyin;
    this.english = english;
    this.englishFirst = englishFirst;
  }

  get isEmpty() {
    return this.han.length === 0 && this.pinyin.length === 0 && this.english.length === 0 && !this.showBreakdown;
  }
}

/** A piece of segmented text: a dictionary word, or text the dictionary does not know (entry null). */
export function Segment(text, entry = null) {
  return { text, entry };
}

// ---- Dictionary ----

const MAX_SEGMENT_LENGTH = 12;
const LESS_USEFUL = ["variant of", "old variant of", "surname ", "see ", "used in "];
const MATCH_EXACT = 5;
const MATCH_PREFIX = 4;
const MATCH_WORDS = 3;
const MATCH_PARTIAL_START = 2;
const MATCH_PARTIAL_WORDS = 1;
const MATCH_SPREAD = 0;
/** A complete English word with fewer entries than this also matches longer words starting with it. */
const EXPAND_BELOW = 50;
const BRACKETS = /\([^)]*\)|\[[^\]]*\]/g;
const LEADING_WORDS = new Set(["to", "a", "an", "the"]);
const SPACE_BEFORE_PUNCTUATION = / +([,.!?;:)"])/g;
const WHITESPACE_RUN = /\s+/g;
const PUNCTUATION = {
  "，": ",", "。": ".", "！": "!", "？": "?", "；": ";", "：": ":",
  "、": ",", "（": "(", "）": ")", "“": "\"", "”": "\"",
};

function addTo(map, key, e) {
  const list = map.get(key);
  if (list === undefined) map.set(key, [e]);
  else list.push(e);
}

/** The range [start, end) of the strings in the sorted array `keys` that start with `prefix`. */
function prefixRange(keys, prefix) {
  let lo = 0;
  let hi = keys.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (keys[mid] < prefix) lo = mid + 1;
    else hi = mid;
  }
  let end = lo;
  while (end < keys.length && keys[end].startsWith(prefix)) end++;
  return [lo, end];
}

/** Drops `(notes)` and `[pinyin]`; most definitions have none, so the regex is skipped for them. */
function withoutBrackets(text) {
  return text.includes("(") || text.includes("[") ? text.replace(BRACKETS, " ") : text;
}

function isLessUseful(definition) {
  const lower = definition.trim().toLowerCase();
  return LESS_USEFUL.some((p) => lower.startsWith(p));
}

/**
 * The English meanings of `e` ({text, definition, lowValue}): definitions split at `;`, without
 * classifier (CL:) notes. All meanings of an entry that starts as a variant, surname or
 * cross-reference are low value.
 */
function glossesOf(e) {
  const out = [];
  const lowEntry = isLessUseful(e.firstDefinition);
  e.definitions.forEach((raw, i) => {
    const definition = raw.trim();
    if (definition.startsWith("CL:") || isMostlyHan(definition)) return;
    const low = lowEntry || isLessUseful(definition);
    for (const part of withoutBrackets(definition).split(";")) {
      const g = normalizeEnglish(part);
      if (g.length > 0) out.push({ text: g, definition: i, lowValue: low });
    }
  });
  return out;
}

const containsWord = (text, word) =>
  text === word || text.startsWith(word + " ") || text.endsWith(" " + word) || text.includes(" " + word + " ");

/** True if a word in `text` starts with `start`. */
const containsWordStart = (text, start) => text.startsWith(start) || text.includes(" " + start);

const NOT_PLAIN_ENGLISH = /[^a-z0-9' ]/g;

/**
 * Normalises English for matching: lowercase, without parenthesised notes, punctuation
 * or Chinese, and without a leading "to" or article. `To eat (sth)` -> `eat`.
 */
function normalizeEnglish(text) {
  const cleaned = withoutBrackets(text.toLowerCase())
    .replace(NOT_PLAIN_ENGLISH, (c) => (isLetterOrDigit(c) && !isHanChar(c) ? c : " "));
  let words = [];
  for (const w of cleaned.split(" ")) {
    if (w.length === 0) continue;
    const t = w.includes("'") ? w.replace(/^'+|'+$/g, "") : w;
    if (t.length > 0) words.push(t);
  }
  if (words.length > 1 && LEADING_WORDS.has(words[0])) words = words.slice(1);
  return words.join(" ");
}

/** Ranking score: lowercase pinyin (not a proper noun) +2, a useful first meaning +1. */
function score(e) {
  let s = 0;
  const first = e.pinyin[0];
  if (first !== undefined && LOWER_RE.test(first)) s += 2; // capitalised = proper noun
  const def = e.firstDefinition.toLowerCase();
  if (!LESS_USEFUL.some((p) => def.startsWith(p))) s += 1;
  return s;
}

/**
 * A Map of key -> entries filled by `add(map, entry)` over `entries` in order, all at once or a
 * slice at a time (`run(deadline)`), with the same result either way.
 */
class IndexBuilder {
  constructor(entries, add) {
    this.entries = entries;
    this.add = add;
    this.map = new Map();
    this.next = 0;
  }

  /** Adds entries until `deadline` (a performance.now() time) or the end; true when all are in. */
  run(deadline = Infinity) {
    const { entries, add, map } = this;
    let i = this.next;
    while (i < entries.length) {
      const stop = Math.min(entries.length, i + INDEX_SLICE);
      for (; i < stop; i++) add(map, entries[i]);
      if (deadline !== Infinity && performance.now() >= deadline) break;
    }
    this.next = i;
    return i >= entries.length;
  }
}

/** Entries added between two looks at the clock while an index is built in slices. */
const INDEX_SLICE = 1000;

/** Toneless pinyin key (`nihao`) -> entries. */
const tonelessIndex = (entries) => new IndexBuilder(entries, (map, e) => addTo(map, Pinyin.tonelessKey(e.pinyin), e));

/** English word -> entries with that word in a meaning. */
function englishIndex(entries) {
  const words = new Set();
  return new IndexBuilder(entries, (map, e) => {
    words.clear();
    for (const g of glossesOf(e)) for (const w of g.text.split(" ")) words.add(w);
    for (const w of words) addTo(map, w, e);
  });
}

/** Sorts `items` by `compare` over keys computed once per item (decorate-sort-undecorate, stable). */
function sortByKeys(items, keyOf, compare) {
  return items.map((item) => ({ item, key: keyOf(item) })).sort((a, b) => compare(a.key, b.key)).map((x) => x.item);
}

/**
 * In-memory Chinese-English dictionary used by the pinyin tools and the dictionary tab.
 * Built from the `cedict.tsv` that CI generates: `traditional<TAB>simplified<TAB>pinyin<TAB>definitions`.
 * The pinyin and English indexes are built on first use, or ahead of it with prepare (in idle-time slices).
 */
export class Dictionary {
  #entries;
  #common;
  #bySimplified = new Map();
  #byTraditional = new Map();
  #maxWordLength;
  #byToneless = null;
  #byToned = null;
  #tonelessKeys = null;
  #byEnglish = null;
  #englishKeys = null;
  /** Indexes being built a slice at a time by prepare(): IndexBuilders, finished on first use. */
  #tonelessBuilder = null;
  #englishBuilder = null;

  /** `common`: everyday words (the HSK words with recordings), listed first in search results. */
  constructor(entries, common = new Set()) {
    this.#entries = entries;
    this.#common = common instanceof Set ? common : new Set(common);
    let max = 1;
    for (const e of entries) {
      addTo(this.#bySimplified, e.simplified, e);
      if (e.traditional !== e.simplified) addTo(this.#byTraditional, e.traditional, e);
      if (e.simplified.length > max) max = e.simplified.length;
      if (e.traditional.length > max) max = e.traditional.length;
    }
    this.#maxWordLength = Math.min(max, MAX_SEGMENT_LENGTH);
    this.size = entries.length;
  }

  /** Parses `traditional<TAB>simplified<TAB>pinyin<TAB>definitions` lines (any iterable); bad lines are skipped. */
  static parse(lines, common = new Set()) {
    const entries = [];
    for (const line of lines) {
      const e = parseLine(line, 0, line.length);
      if (e !== null) entries.push(e);
    }
    return new Dictionary(entries, common);
  }

  /** Like parse, from the whole text of cedict.tsv (faster: no array of lines). */
  static fromText(text, common = new Set()) {
    const entries = [];
    let start = 0;
    const n = text.length;
    while (start < n) {
      let end = text.indexOf("\n", start);
      if (end < 0) end = n;
      const lineEnd = end > start && text.charCodeAt(end - 1) === 13 ? end - 1 : end;
      const e = parseLine(text, start, lineEnd);
      if (e !== null) entries.push(e);
      start = end + 1;
    }
    return new Dictionary(entries, common);
  }

  /** Normalises English for matching: `To eat (sth)` -> `eat`. */
  static normalizeEnglish(text) {
    return normalizeEnglish(text);
  }

  get #toneless() {
    if (this.#byToneless === null) {
      const builder = (this.#tonelessBuilder ??= tonelessIndex(this.#entries));
      builder.run();
      this.#byToneless = builder.map;
      this.#tonelessBuilder = null;
    }
    return this.#byToneless;
  }

  get #toned() {
    if (this.#byToned === null) {
      const builder = new IndexBuilder(this.#entries, (map, e) => addTo(map, Pinyin.tonedKey(e.pinyin), e));
      builder.run();
      this.#byToned = builder.map;
    }
    return this.#byToned;
  }

  /** The distinct toneless keys, sorted, for prefix search by binary search. */
  get #tonelessSorted() {
    return (this.#tonelessKeys ??= [...this.#toneless.keys()].sort());
  }

  /** English word -> entries with that word in a meaning. */
  get #english() {
    if (this.#byEnglish === null) {
      const builder = (this.#englishBuilder ??= englishIndex(this.#entries));
      builder.run();
      this.#byEnglish = builder.map;
      this.#englishBuilder = null;
    }
    return this.#byEnglish;
  }

  /** The English index words, sorted, for matching the start of a word being typed. */
  get #englishSorted() {
    return (this.#englishKeys ??= [...this.#english.keys()].sort());
  }

  /** All entries for a word written in simplified or traditional characters (do not modify the array). */
  lookup(word) {
    return this.#bySimplified.get(word) ?? this.#byTraditional.get(word) ?? [];
  }

  /**
   * The entry for `word` with the reading `pinyin` (numbered or marked, spaces ignored), or the
   * best reading when `pinyin` is null or none matches.
   */
  find(word, pinyin = null) {
    const key = pinyin == null ? "" : Pinyin.tonedKey(pinyin);
    if (key.length > 0) {
      // Several entries can share a reading (国 guó "country" and 国 Guó the surname): the everyday one.
      const hit = bestOf(this.lookup(word).filter((e) => Pinyin.tonedKey(e.pinyin) === key));
      if (hit) return hit;
    }
    return this.best(word);
  }

  /** True for everyday words (see `common`). */
  isCommon(e) {
    return this.#common.has(e.simplified) || this.#common.has(e.traditional);
  }

  /** The most likely everyday reading of `word`: common words before surnames, variants and names. */
  best(word) {
    return bestOf(this.lookup(word));
  }

  /** Splits `text` into dictionary words, longest match first. */
  segment(text) {
    const out = [];
    let unknown = "";
    let i = 0;
    while (i < text.length) {
      let found = null;
      let length = 0;
      for (let l = Math.min(this.#maxWordLength, text.length - i); l >= 1; l--) {
        const entry = this.best(text.substring(i, i + l));
        if (entry !== null) {
          found = entry;
          length = l;
          break;
        }
      }
      if (found !== null) {
        if (unknown.length > 0) {
          out.push(Segment(unknown, null));
          unknown = "";
        }
        out.push(Segment(text.substring(i, i + length), found));
        i += length;
      } else {
        unknown += text[i];
        i++;
      }
    }
    if (unknown.length > 0) out.push(Segment(unknown, null));
    return out;
  }

  /** `我爱中国。` -> `wǒ ài Zhōngguó.` (or `wo3 ai4 Zhong1guo2.` with `marks` off). */
  toPinyin(text, marks = true) {
    const parts = this.segment(text).map((seg) =>
      seg.entry !== null
        ? Pinyin.formatWord(seg.entry.pinyin, marks)
        : Array.from({ length: seg.text.length }, (_, i) => PUNCTUATION[seg.text[i]] ?? seg.text[i]).join(""),
    );
    return parts.join(" ").replace(SPACE_BEFORE_PUNCTUATION, "$1").replace(WHITESPACE_RUN, " ").trim();
  }

  /**
   * Finds words by pinyin. With tones (`ni3hao3`, `nǐhǎo`) only that reading matches;
   * without (`nihao`) every tone does. Spaces are ignored; ü may be typed as v.
   */
  searchByPinyin(query, limit = 50) {
    const q = query.trim();
    if (q.length === 0) return [];
    const matches = Pinyin.hasTones(q) ? this.#toned.get(Pinyin.tonedKey(q)) : this.#toneless.get(Pinyin.tonelessKey(q));
    if (!matches) return [];
    return sortByKeys(
      matches,
      (e) => [score(e), this.isCommon(e), e.simplified.length],
      (a, b) => b[0] - a[0] || b[1] - a[1] || a[2] - b[2],
    ).slice(0, limit);
  }

  /** Builds the pinyin indexes ahead of the first search. */
  preparePinyin() {
    this.#tonelessSorted;
  }

  /**
   * Builds the search indexes (pinyin, then English) a slice at a time, for idle moments: works
   * until `deadline` (a performance.now() time) and returns true once every index is ready.
   * Search results do not depend on it: an index still unfinished is completed on first use.
   */
  prepare(deadline = Infinity) {
    const more = deadline !== Infinity;
    if (this.#byToneless === null) {
      if (!(this.#tonelessBuilder ??= tonelessIndex(this.#entries)).run(deadline)) return false;
      this.#toneless;
      if (more) return false; // each sort below (20-30 ms on a desktop) gets a slice of its own
    }
    if (this.#tonelessKeys === null) {
      this.#tonelessSorted;
      if (more) return false;
    }
    if (this.#byEnglish === null) {
      if (!(this.#englishBuilder ??= englishIndex(this.#entries)).run(deadline)) return false;
      this.#english;
      if (more) return false;
    }
    this.#englishSorted;
    return true;
  }

  /**
   * Finds words whose pinyin starts with `query`, for search as you type: `niha` finds 你好.
   * Tones, spaces and apostrophes are ignored for the prefix; tones typed so far (`ni3ha`,
   * `nǐh`) must agree. Exact matches first, then common words, then shorter keys and fewer
   * syllables. The first call builds an index.
   */
  searchByPinyinPrefix(query, limit = 50) {
    const key = Pinyin.tonelessKey(query);
    if (key.length === 0) return [];
    const toned = Pinyin.hasTones(query);
    const keys = this.#tonelessSorted;
    const index = this.#toneless;
    const hits = [];
    const [from, to] = prefixRange(keys, key);
    for (let i = from; i < to; i++) {
      const k = keys[i];
      for (const e of index.get(k)) {
        if (toned && !Pinyin.matchesTonedPrefix(query, e.pinyin)) continue;
        let syllables = 1;
        for (let j = 0; j < e.pinyin.length; j++) if (e.pinyin.charCodeAt(j) === 32) syllables++;
        hits.push({ entry: e, key: k, exact: k.length === key.length, common: this.isCommon(e), score: score(e), syllables });
      }
    }
    hits.sort((a, b) =>
      b.exact - a.exact ||
      b.common - a.common ||
      b.score - a.score ||
      a.key.length - b.key.length ||
      a.syllables - b.syllables ||
      (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    return hits.slice(0, limit).map((h) => h.entry);
  }

  /**
   * Words written with `query`: its own entries, then words starting with it, then words
   * containing it; common and shorter words first within each group. Scans every entry.
   */
  searchByHan(query, limit = 50) {
    const q = query.replace(/\s/g, "");
    if (q.length === 0) return [];
    const exact = sortByKeys(this.lookup(q), score, (a, b) => b - a);
    const starts = [];
    const contains = [];
    for (const e of this.#entries) {
      const s = e.simplified;
      const t = e.traditional;
      if (s === q || t === q) continue;
      if (s.startsWith(q) || t.startsWith(q)) starts.push(e);
      else if (s.includes(q) || t.includes(q)) contains.push(e);
    }
    const keyOf = (e) => [this.isCommon(e), e.simplified.length, score(e)];
    const order = (a, b) => b[0] - a[0] || a[1] - b[1] || b[2] - a[2];
    return [...exact, ...sortByKeys(starts, keyOf, order), ...sortByKeys(contains, keyOf, order)].slice(0, limit);
  }

  /** Builds the English index ahead of the first search. */
  prepareEnglish() {
    this.#englishSorted;
  }

  /**
   * Finds words by English meaning. A meaning equal to the query ranks first ("eat" finds
   * 吃 "to eat"), then meanings starting with it, then meanings containing its words. The last
   * word may be unfinished: "appl" finds "apple" (ranked after whole-word matches).
   * Variants, surnames and cross-references go last in each group; common words, the meaning's
   * position, shorter words and fewer definitions break ties.
   */
  searchByEnglish(query, limit = 50) {
    return this.#rankEnglish(query).slice(0, limit).map((h) => h.entry);
  }

  #rankEnglish(query) {
    const q = normalizeEnglish(query);
    if (q.length === 0) return [];
    const words = [...new Set(q.split(" "))];
    const last = words[words.length - 1];
    const index = this.#english;
    const whole = [];
    for (const w of words.slice(0, -1)) {
      const list = index.get(w);
      if (list === undefined) return [];
      whole.push(list);
    }
    const lastExact = index.get(last);
    // Also match words that start with the last one, unless it is short and a word already.
    const expand = lastExact === undefined || (last.length >= 3 && lastExact.length < EXPAND_BELOW);
    const lastList = !expand && lastExact !== undefined ? lastExact : this.#englishStartingWith(last);
    if (lastList.length === 0) return [];
    const wordsOk = (text) => words.every((w) => containsWord(text, w));
    const partialOk = (text) => expand && words.every((w) => (w === last ? containsWordStart(text, w) : containsWord(text, w)));
    // Scan the shortest list (the first of equals, like Kotlin's minBy); lastList comes last.
    const smallest = [...whole, lastList].reduce((a, b) => (b.length < a.length ? b : a));
    const hits = [];
    for (const e of smallest) {
      const glosses = glossesOf(e);
      let level = -1;
      let low = true;
      let definition = Number.MAX_SAFE_INTEGER;
      for (const g of glosses) {
        let l;
        if (g.text === q) l = MATCH_EXACT;
        else if (g.text.startsWith(q + " ")) l = MATCH_PREFIX;
        else if (wordsOk(g.text)) l = MATCH_WORDS;
        else if (expand && g.text.startsWith(q)) l = MATCH_PARTIAL_START;
        else if (partialOk(g.text)) l = MATCH_PARTIAL_WORDS;
        else continue;
        const better = l > level ||
          (l === level && low && !g.lowValue) ||
          (l === level && low === g.lowValue && g.definition < definition);
        if (better) {
          level = l;
          low = g.lowValue;
          definition = g.definition;
        }
      }
      if (level < 0) {
        // The words are spread over several meanings.
        const spread = words.every((w) =>
          glosses.some((g) => (expand && w === last ? containsWordStart(g.text, w) : containsWord(g.text, w))));
        if (!spread) continue;
        level = MATCH_SPREAD;
        low = glosses.every((g) => g.lowValue);
        definition = glosses.length > 0 ? glosses[0].definition : 0;
      }
      hits.push({ entry: e, level, lowValue: low, definition, common: this.isCommon(e), definitionCount: e.definitions.length });
    }
    hits.sort((a, b) =>
      b.level - a.level ||
      a.lowValue - b.lowValue ||
      b.common - a.common ||
      a.definition - b.definition ||
      a.entry.simplified.length - b.entry.simplified.length ||
      a.definitionCount - b.definitionCount);
    return hits;
  }

  /** Entries with an English word starting with `prefix`, in index order, without repeats. */
  #englishStartingWith(prefix) {
    const keys = this.#englishSorted;
    const index = this.#english;
    const out = new Set();
    const [from, to] = prefixRange(keys, prefix);
    for (let i = from; i < to; i++) for (const e of index.get(keys[i])) out.add(e);
    return [...out];
  }

  /**
   * Searches with QueryDetector's guess: Han text by characters (with a word-by-word
   * breakdown for phrases), Latin text both as pinyin (by prefix, so unfinished input
   * already finds words) and as English.
   */
  search(query, limit = 50) {
    const q = query.trim();
    const kind = QueryDetector.detect(q);
    if (kind === QueryKind.Empty) return new DictSearch(q, kind);
    if (kind === QueryKind.Han) {
      const han = this.searchByHan(q, limit);
      const segments = this.segment(q);
      const words = segments.filter((s) => s.entry !== null).length;
      const hasExact = this.lookup(q.replace(/\s/g, "")).length > 0;
      return new DictSearch(q, kind, { han, hasExact, segments, showBreakdown: words > 1 || (words === 1 && !hasExact) });
    }
    const pinyin = this.searchByPinyinPrefix(q, limit);
    const ranked = this.#rankEnglish(q);
    const english = ranked.slice(0, limit).map((h) => h.entry);
    let englishFirst;
    if (english.length === 0) englishFirst = false;
    else if (pinyin.length === 0) englishFirst = true;
    // Unfinished pinyin ("nih", "zhongg") goes first unless it is a whole English word ("eat").
    else if (kind === QueryKind.English) englishFirst = !QueryDetector.couldBePinyin(q) || ranked[0].level >= MATCH_WORDS;
    // Valid pinyin that is also an English word with an exact meaning: "long", "fan".
    else englishFirst = ranked[0].level === MATCH_EXACT && !Pinyin.hasTones(q) && q.length >= 3;
    return new DictSearch(q, kind, { pinyin, english, englishFirst });
  }
}

/** Everyday readings of common characters that the general rule below gets wrong. */
const PREFERRED_READING = new Map(Object.entries({
  没: "mei2", 那: "na4", 长: "chang2", 了: "le5", 着: "zhe5", 什: "shen2", 雨: "yu3", 吗: "ma5", 么: "me5", 吧: "ba5", 得: "de5", 啊: "a5",
}));

/** The preferred reading, else the first entry with the highest score and then most meanings, or null. */
function bestOf(list) {
  const preferred = list.length > 1 ? PREFERRED_READING.get(list[0].simplified) : undefined;
  if (preferred) {
    const hit = list.find((e) => e.pinyin.toLowerCase() === preferred);
    if (hit) return hit;
  }
  let best = null;
  let bestScore = -1;
  let bestSize = -1;
  for (const e of list) {
    const s = score(e);
    // Between equally useful readings the main one has the most meanings (看 kàn, not kān).
    const size = e.definitions.length;
    if (s > bestScore || (s === bestScore && size > bestSize)) {
      best = e;
      bestScore = s;
      bestSize = size;
    }
  }
  return best;
}

/** One line of cedict.tsv (text[start, end)) as an entry; null unless it has at least four fields. */
function parseLine(text, start, end) {
  const t1 = text.indexOf("\t", start);
  if (t1 < 0 || t1 >= end) return null;
  const t2 = text.indexOf("\t", t1 + 1);
  if (t2 < 0 || t2 >= end) return null;
  const t3 = text.indexOf("\t", t2 + 1);
  if (t3 < 0 || t3 >= end) return null;
  let t4 = text.indexOf("\t", t3 + 1);
  if (t4 < 0 || t4 > end) t4 = end;
  return new DictEntry(text.substring(start, t1), text.substring(t1 + 1, t2), text.substring(t2 + 1, t3), text.substring(t3 + 1, t4));
}

// ---- Stroke matching ----

/** A point in the 1024x1024 character box, y pointing down. */
export function Pt(x, y) {
  return { x, y };
}

const STROKE_SAMPLES = 16;
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

/**
 * Checks a stroke drawn by the learner against the expected stroke's median line
 * (from Make Me a Hanzi). Both are resampled to the same number of points and compared
 * point by point, so a stroke drawn in the wrong direction or place does not match.
 */
export const StrokeMatcher = Object.freeze({
  /** Average distance allowed, in the 1024-unit box. */
  DEFAULT_TOLERANCE: 150,

  matches(user, median, tolerance = StrokeMatcher.DEFAULT_TOLERANCE) {
    if (user.length < 2 || median.length < 2) return false;
    const lengthUser = StrokeMatcher.length(user);
    const lengthMedian = StrokeMatcher.length(median);
    if (lengthUser < lengthMedian * 0.3 || lengthUser > lengthMedian * 2.5 + 100) return false;
    const u = StrokeMatcher.resample(user, STROKE_SAMPLES);
    const m = StrokeMatcher.resample(median, STROKE_SAMPLES);
    let sum = 0;
    for (let i = 0; i < u.length; i++) sum += dist(u[i], m[i]);
    return sum / STROKE_SAMPLES < tolerance;
  },

  /** Resamples a polyline to `n` evenly spaced points. */
  resample(points, n) {
    if (points.length === 0) return [];
    const total = StrokeMatcher.length(points);
    if (points.length === 1 || total === 0) return Array.from({ length: n }, () => points[0]);
    const step = total / (n - 1);
    const pts = [...points];
    const out = [pts[0]];
    let travelled = 0;
    let i = 1;
    while (i < pts.length && out.length < n) {
      const d = dist(pts[i - 1], pts[i]);
      if (d > 0 && travelled + d >= step) {
        const t = (step - travelled) / d;
        const q = Pt(pts[i - 1].x + t * (pts[i].x - pts[i - 1].x), pts[i - 1].y + t * (pts[i].y - pts[i - 1].y));
        out.push(q);
        pts.splice(i, 0, q);
        travelled = 0;
      } else {
        travelled += d;
      }
      i++;
    }
    while (out.length < n) out.push(points[points.length - 1]);
    return out;
  },

  length(points) {
    let total = 0;
    for (let i = 1; i < points.length; i++) total += dist(points[i - 1], points[i]);
    return total;
  },
});

// ---- Tone sandhi and pronunciation ----

/** One syllable to pronounce: numbered pinyin (`hao3`) and, where known, its character. */
export function SpokenSyllable(pinyin, char = null) {
  return { pinyin, char };
}

const SANDHI_SYLLABLE = /^[A-Za-zÜü:]+[1-5]$/;
/** Characters before 一 that make it part of a number. */
const NUMERALS_BEFORE = "零〇一二三四五六七八九十百千万亿两";
/** Characters after 一 that make it counting or a number (一十, 一二三). 一百 is yi4 bai3, so 百 is not here. */
const NUMERALS_AFTER = "零〇一二三四五六七八九十";

function yiTone(next, wordEnd, before, after) {
  if (next === undefined || wordEnd) return 1;
  if (before === "第" || (before != null && NUMERALS_BEFORE.includes(before))) return 1;
  if (after != null && NUMERALS_AFTER.includes(after)) return 1;
  if (next === 4 || next === 5) return 2;
  return 4;
}

/**
 * Mandarin tone sandhi for chaining syllable recordings, applied to a phrase (one or more words):
 *
 * - 3rd + 3rd -> 2nd + 3rd. In a run of 3rd tones every syllable but the last becomes 2nd, so
 *   我也很好 is read wo2 ye2 hen2 hao3 (the common teaching simplification).
 * - 不 (bu4) before a 4th tone -> bu2.
 * - 一 (yi1) before a 4th (or neutral) tone -> yi2, before tones 1-3 -> yi4. It stays yi1 at the end
 *   of the phrase or of a longer word (统一), in ordinals (第一) and next to numerals (十一, 一十, 一二三).
 * - Neutral tone (5) is left as is.
 *
 * The 一 and 不 rules need the characters; without them only the 3rd-tone rule applies.
 */
export const ToneSandhi = Object.freeze({
  /** One word: `forWord(["ni3", "hao3"], "你好")` -> `["ni2", "hao3"]`. */
  forWord(syllables, characters = null) {
    const chars = characters != null && characters.length === syllables.length ? characters : null;
    return ToneSandhi.forPhrase([syllables.map((s, i) => SpokenSyllable(s, chars ? chars[i] : null))])[0];
  },

  /** A phrase of several words (arrays of SpokenSyllable), returned word by word. Rules apply across word boundaries. */
  forPhrase(words) {
    const flat = words.flat();
    const wordEnd = new Array(flat.length).fill(false); // last syllable of a word of two or more syllables
    let offset = 0;
    for (const w of words) {
      if (w.length > 1) wordEnd[offset + w.length - 1] = true;
      offset += w.length;
    }
    const tones = flat.map((s) => Pinyin.toneOf(s.pinyin));
    const out = flat.map((s, i) => {
      const base = s.pinyin.slice(0, -1).toLowerCase();
      const next = tones[i + 1];
      let newTone;
      if (tones[i] === 3 && next === 3) newTone = 2;
      else if (s.char === "不" && base === "bu" && tones[i] === 4 && next === 4) newTone = 2;
      else if (s.char === "一" && base === "yi" && tones[i] === 1) {
        newTone = yiTone(next, wordEnd[i], flat[i - 1]?.char, flat[i + 1]?.char);
      } else newTone = tones[i];
      return newTone === tones[i] ? s.pinyin : s.pinyin.slice(0, -1) + newTone;
    });
    offset = 0;
    return words.map((w) => {
      const part = out.slice(offset, offset + w.length);
      offset += w.length;
      return part;
    });
  },

  /**
   * Pairs the numbered pinyin of a word with its characters: (`你好`, `ni3 hao3`) ->
   * [ni3/你, hao3/好]. Tokens that are not syllables (`·`, `,`) are dropped; if the counts differ
   * the characters are left out.
   */
  syllablesOf(text, numbered) {
    const tokens = numbered.split(" ").filter((t) => t.length > 0);
    const chars = text.length === tokens.length ? text : null;
    const out = [];
    tokens.forEach((t, i) => {
      if (SANDHI_SYLLABLE.test(t)) out.push(SpokenSyllable(t, chars ? chars[i] : null));
    });
    return out;
  },
});

/** One recording to play when pronouncing text: a whole-word recording or a single syllable. */
export const Clip = Object.freeze({
  Word: (text) => ({ kind: "word", text }),
  Syllable: (numbered) => ({ kind: "syllable", numbered }),
});

/**
 * Plans how to pronounce `words` ([text, numbered pinyin] pairs; null pinyin for text the
 * dictionary does not know): each word uses its own recording when `hasWord` says one exists,
 * otherwise its syllables after ToneSandhi. Unknown text is skipped and breaks the phrase, so
 * sandhi does not cross punctuation.
 */
export function pronunciationPlan(words, hasWord) {
  const out = [];
  let phrase = [];
  const flush = () => {
    if (phrase.length === 0) return;
    const sandhi = ToneSandhi.forPhrase(phrase.map(([text, pinyin]) => ToneSandhi.syllablesOf(text, pinyin)));
    phrase.forEach(([text], i) => {
      if (hasWord(text)) out.push(Clip.Word(text));
      else for (const s of sandhi[i]) out.push(Clip.Syllable(s));
    });
    phrase = [];
  };
  for (const [text, pinyin] of words) {
    if (pinyin == null || isBlank(pinyin)) flush();
    else phrase.push([text, pinyin]);
  }
  flush();
  return out;
}

// ---- Speakable ----

const SENTENCE_ENDS = "？！。";
const MARKED_VOWELS = "āáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜ";
const UNMARKED_VOWELS = "aaaaeeeeiiiioooouuuuüüüü";
const NUMBERED_WORD = /^(?:[a-zü]+[1-5])+$/;
const NUMBERED_SYLLABLE_G = /([a-zü]+)([1-5])/g;

function isWordChar(c) {
  return (c >= "a" && c <= "z") || (c >= "A" && c <= "Z") || (c >= "0" && c <= "9") || c === "ü" || c === "Ü" ||
    MARKED_VOWELS.includes(c.toLowerCase());
}

/** The end of the word starting at `start`; an apostrophe between letters belongs to it (`Xī'ān`). */
function wordEnd(text, start) {
  let j = start;
  while (j < text.length) {
    const c = text[j];
    const apostrophe = (c === "'" || c === "’") && j > start && j + 1 < text.length && isWordChar(text[j + 1]);
    if (!isWordChar(c) && !apostrophe) break;
    j++;
  }
  return j;
}

function hanEnd(text, start) {
  let j = start + 1;
  while (j < text.length) {
    const c = text[j];
    if (isHanChar(c)) j++;
    else if (c === "，" && j + 1 < text.length && isHanChar(text[j + 1])) j++;
    else if (SENTENCE_ENDS.includes(c)) {
      while (j < text.length && SENTENCE_ENDS.includes(text[j])) j++;
      return j;
    } else return j;
  }
  return j;
}

function splitSyllables(letters, tones, start) {
  if (start === letters.length) return [];
  if (start > 0 && start === letters.length - 1 && letters[start] === "r") return [];
  for (let length = Math.min(LONGEST_SYLLABLE, letters.length - start); length >= 1; length--) {
    const spelling = letters.substring(start, start + length);
    if (start > 0 && "aoe".includes(spelling[0])) continue;
    if (!isValidSyllable(spelling)) continue;
    const marks = tones.slice(start, start + length).filter((t) => t !== 0);
    if (marks.length > 1) continue;
    const rest = splitSyllables(letters, tones, start + length);
    if (rest === null) continue;
    return [spelling.replaceAll("ü", "v") + (marks[0] ?? 5), ...rest];
  }
  return null;
}

/**
 * The reading right after a Chinese piece ending at `end`: [where it starts, its syllables],
 * when they are `count` syllables. In brackets only the first part counts (`(mā, mother)`).
 */
function readingAfter(text, end, count) {
  let i = end;
  while (i < text.length && text[i] === " ") i++;
  if (i >= text.length) return null;
  if (text[i] === "(" || text[i] === "（") {
    const a = text.indexOf(")", i + 1);
    const b = text.indexOf("）", i + 1);
    const close = a < 0 ? b : b < 0 ? a : Math.min(a, b);
    if (close <= 0) return null;
    const inside = text.substring(i + 1, close);
    const head = inside.split(/[,;，；]/)[0];
    const words = head.trim().split(" ").filter((w) => w.length > 0);
    if (words.length === 0) return null;
    const reading = [];
    for (const w of words) {
      const s = Speakable.syllables(w);
      if (s === null) return null;
      reading.push(...s);
    }
    const start = i + 1 + inside.indexOf(words[0]);
    return reading.length === count ? [start, reading] : null;
  }
  const start = i;
  const reading = [];
  while (reading.length < count && i < text.length && isWordChar(text[i])) {
    const next = wordEnd(text, i);
    const s = Speakable.syllables(text.substring(i, next));
    if (s === null) return null;
    reading.push(...s);
    i = next;
    if (reading.length < count && i + 1 < text.length && text[i] === " ") i++;
    else break;
  }
  return reading.length === count ? [start, reading] : null;
}

function hanOnly(text) {
  let out = "";
  for (let i = 0; i < text.length; i++) if (isHanChar(text[i])) out += text[i];
  return out;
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
 * Spans are plain objects: {kind: "plain", text}, {kind: "hanzi", text, pinyin: numbered[]|null},
 * {kind: "pinyin", text, syllables: numbered[], isReading}. tools/build_content.py splits the
 * Chinese the same way (han_pieces) to give tip cards recordings.
 */
export const Speakable = Object.freeze({
  /** Text with nothing to play. */
  Plain: (text) => ({ kind: "plain", text }),
  /** Chinese text; `pinyin` is its reading from the text, numbered (`ma1`), or null when none is given. */
  Hanzi: (text, pinyin = null) => ({ kind: "hanzi", text, pinyin }),
  /** Pinyin, played syllable by syllable (numbered: `zhong1`, `nv3`); `isReading` when it is the reading of the Chinese before it. */
  PinyinWord: (text, syllables, isReading = false) => ({ kind: "pinyin", text, syllables, isReading }),

  parse(text) {
    const out = [];
    let plain = "";
    const flush = () => {
      if (plain.length > 0) {
        out.push(Speakable.Plain(plain));
        plain = "";
      }
    };
    let readingAt = -1; // where the reading of the last Chinese piece starts
    let i = 0;
    while (i < text.length) {
      const c = text[i];
      if (isHanChar(c)) {
        const end = hanEnd(text, i);
        const piece = text.substring(i, end);
        const reading = readingAfter(text, end, hanOnly(piece).length);
        readingAt = reading ? reading[0] : -1;
        flush();
        out.push(Speakable.Hanzi(piece, reading ? reading[1] : null));
        i = end;
        continue;
      }
      if (isWordChar(c)) {
        let end = wordEnd(text, i);
        const first = Speakable.syllables(text.substring(i, end));
        if (first === null) {
          plain += text.substring(i, end);
          i = end;
          continue;
        }
        const all = [...first];
        while (end + 1 < text.length && text[end] === " " && isWordChar(text[end + 1])) {
          const next = wordEnd(text, end + 1);
          const more = Speakable.syllables(text.substring(end + 1, next));
          if (more === null) break;
          all.push(...more);
          end = next;
        }
        flush();
        out.push(Speakable.PinyinWord(text.substring(i, end), all, i === readingAt));
        i = end;
        continue;
      }
      plain += c;
      i++;
    }
    flush();
    return out;
  },

  /** True if `text` has anything to play. */
  hasSpeakable(text) {
    return Speakable.parse(text).some((s) => s.kind !== "plain");
  },

  /**
   * The numbered syllables of one pinyin word (`Zhōngguó` -> zhong1 guo2, `ni3hao3`, `Xī'ān`), or
   * null if it is not pinyin: it needs a tone mark or numbers, and must split into valid
   * syllables. A syllable after the first never starts with a, o or e (that needs an apostrophe),
   * a syllable has at most one mark, and a final r (erhua, `nǎr`) is dropped.
   */
  syllables(word) {
    if (word.length === 0) return null;
    const parts = word.split(/['’]/);
    const out = [];
    if ([...word].some(isDigitChar)) {
      for (const part of parts) {
        const p = part.toLowerCase().replaceAll("u:", "ü").replaceAll("v", "ü");
        if (!NUMBERED_WORD.test(p)) return null;
        for (const m of p.matchAll(NUMBERED_SYLLABLE_G)) {
          if (!isValidSyllable(m[1])) return null;
          out.push(m[1].replaceAll("ü", "v") + m[2]);
        }
      }
      return out;
    }
    if (![...word].some((c) => MARKED_VOWELS.includes(c.toLowerCase()))) return null;
    for (const part of parts) {
      const lower = part.toLowerCase();
      let letters = "";
      const tones = [];
      for (let j = 0; j < lower.length; j++) {
        const ch = lower[j];
        const k = MARKED_VOWELS.indexOf(ch);
        letters += k >= 0 ? UNMARKED_VOWELS[k] : ch;
        tones.push(k >= 0 ? (k % 4) + 1 : 0);
      }
      const split = splitSyllables(letters, tones, 0);
      if (split === null) return null;
      out.push(...split);
    }
    return out;
  },

  /** The clips that play `span`: its recording, else its syllables (reading from the text, else from `dictionary`). */
  clips(span, dictionary, hasWord) {
    switch (span.kind) {
      case "plain":
        return [];
      case "pinyin":
        return span.syllables.map((s) => Clip.Syllable(s));
      default: {
        const han = hanOnly(span.text);
        if (hasWord(span.text)) return [Clip.Word(span.text)];
        if (hasWord(han)) return [Clip.Word(han)];
        if (span.pinyin != null) return pronunciationPlan([[han, span.pinyin.join(" ")]], () => false);
        if (dictionary != null) {
          return pronunciationPlan(dictionary.segment(span.text).map((s) => [s.text, s.entry?.pinyin ?? null]), hasWord);
        }
        return [];
      }
    }
  },
});

// ---- Definitions ----

const HAN_RUN = "\\p{Script=Han}[\\p{Script=Han}·・]*";
const REFERENCE = new RegExp(`(${HAN_RUN})(?:\\|(${HAN_RUN}))?(?:\\[([^\\]]*)\\])?`, "gu");
const BRACKET_PINYIN = /\[((?:[A-Za-z:üÜ]+[1-5]\s*)+)\]/g;

/**
 * A CC-CEDICT definition made readable: references `個|个[ge4]` -> `个 gè`, bracketed numbered
 * pinyin `[ke4]` -> `[kè]`, and `CL:` classifier lists -> `Measure word: 个 gè`.
 */
export function formatDefinition(definition) {
  let d = String(definition ?? "");
  let prefix = "";
  if (d.startsWith("CL:")) {
    d = d.slice(3);
    prefix = d.includes(",") ? "Measure words: " : "Measure word: ";
    d = d.split(",").map((s) => s.trim()).join(", ");
  }
  d = d.replace(REFERENCE, (match, first, second, pinyin) => {
    if (second === undefined && pinyin === undefined) return match;
    const word = second ?? first;
    const reading = pinyin && pinyin.trim() ? Pinyin.formatWord(pinyin.trim().replace(/u:/gi, (u) => (u[0] === "U" ? "Ü" : "ü"))) : "";
    return reading ? `${word} ${reading}` : word;
  });
  d = d.replace(BRACKET_PINYIN, (_, pinyin) => "[" + Pinyin.formatWord(pinyin.trim()) + "]");
  return prefix + d;
}

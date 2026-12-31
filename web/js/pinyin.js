// Pinyin data (no DOM): the syllable chart, the beginner guide's content and its listening
// quizzes, the tone-typing converter (ni3 → nǐ) and the static texts of their screens.
// Port of PinyinChart.kt plus the texts of PinyinLearn.kt and ToolsScreen.kt (PinyinChartView, ToneSheet).
//
// Kept independent of chinese.js (which imports this module): tone-mark placement lives here and
// Pinyin.syllableToMarked in chinese.js uses it.

import { distinctBy, seededRandom, shuffled } from "./util.js";

// ---- Tone marks ----

const MARKS = Object.freeze({ a: "āáǎà", e: "ēéěè", i: "īíǐì", o: "ōóǒò", u: "ūúǔù", "ü": "ǖǘǚǜ" });

/** Marked vowel -> plain vowel, both cases. */
const UNMARK = (() => {
  const map = new Map();
  for (const [base, marked] of Object.entries(MARKS)) {
    for (const c of marked) {
      map.set(c, base);
      map.set(c.toUpperCase(), base.toUpperCase());
    }
  }
  return map;
})();

const normalizeU = (s) => s.replaceAll("u:", "ü").replaceAll("U:", "Ü").replaceAll("v", "ü").replaceAll("V", "Ü");

const NUMBERED_SYLLABLE = /^([A-Za-zÜü:]+)([1-5])$/;

/** `hao3` -> `hǎo`, `lu:4` -> `lǜ`, `ma5` -> `ma`; anything else is returned unchanged (also Pinyin.syllableToMarked). */
export function syllableToMarked(numbered) {
  const match = NUMBERED_SYLLABLE.exec(numbered);
  if (!match) return numbered;
  const body = normalizeU(match[1]);
  const tone = Number(match[2]);
  if (tone === 5) return body;
  const lower = body.toLowerCase();
  // Standard placement: a or e take the mark; in "ou" the o does; otherwise the last vowel.
  let index;
  if (lower.includes("a")) index = lower.indexOf("a");
  else if (lower.includes("e")) index = lower.indexOf("e");
  else if (lower.includes("ou")) index = lower.indexOf("o");
  else index = Math.max(...["a", "e", "i", "o", "u", "ü"].map((v) => lower.lastIndexOf(v)));
  if (index < 0) return body;
  const original = body[index];
  const marked = MARKS[original.toLowerCase()][tone - 1];
  const replacement = original !== original.toLowerCase() ? marked.toUpperCase() : marked;
  return body.slice(0, index) + replacement + body.slice(index + 1);
}

/** The first letter of a syllable without its tone mark, or "" for empty text. */
const firstPlainLetter = (syllable) => {
  const first = normalizeU(syllable).replace(/[1-5]/g, "")[0] ?? "";
  return UNMARK.get(first) ?? first;
};

// ---- The syllable chart ----

/**
 * One cell of the Mandarin syllable table: `initial` (`""` for none, Ø), `final` in its table form
 * (`üe`, `iu`, `-i`) and `spelling`, how the toneless syllable is written (`yue`, `jue`, `nüe`).
 * `numbered(tone)` gives the audio file name form (`nü` + 3 -> `nv3`), `marked(tone)` the tone-marked one (`nǚ`).
 */
export function PinyinSyllable(initial, final, spelling) {
  return Object.freeze({
    initial,
    final,
    spelling,
    numbered: (tone) => PinyinChart.numbered(spelling, tone),
    marked: (tone) => syllableToMarked(PinyinChart.numbered(spelling, tone)),
  });
}

/** Final -> the initials it combines with ("Ø" = zero initial). */
const TABLE = [
  ["a", "Ø b p m f d t n l g k h zh ch sh z c s"],
  ["o", "Ø b p m f"],
  ["e", "Ø m d t n l g k h zh ch sh r z c s"],
  ["ai", "Ø b p m d t n l g k h zh ch sh z c s"],
  ["ei", "Ø b p m f d n l g k h zh sh z"],
  ["ao", "Ø b p m d t n l g k h zh ch sh r z c s"],
  ["ou", "Ø p m f d t n l g k h zh ch sh r z c s"],
  ["an", "Ø b p m f d t n l g k h zh ch sh r z c s"],
  ["en", "Ø b p m f d n g k h zh ch sh r z c s"],
  ["ang", "Ø b p m f d t n l g k h zh ch sh r z c s"],
  ["eng", "b p m f d t n l g k h zh ch sh r z c s"],
  ["ong", "d t n l g k h zh ch r z c s"],
  ["-i", "zh ch sh r z c s"],
  ["er", "Ø"],
  ["i", "Ø b p m d t n l j q x"],
  ["ia", "Ø d l j q x"],
  ["ie", "Ø b p m d t n l j q x"],
  ["iao", "Ø b p m d t n l j q x"],
  ["iu", "Ø m d n l j q x"],
  ["ian", "Ø b p m d t n l j q x"],
  ["in", "Ø b p m n l j q x"],
  ["iang", "Ø n l j q x"],
  ["ing", "Ø b p m d t n l j q x"],
  ["iong", "Ø j q x"],
  ["u", "Ø b p m f d t n l g k h zh ch sh r z c s"],
  ["ua", "Ø g k h zh sh"],
  ["uo", "Ø d t n l g k h zh ch sh r z c s"],
  ["uai", "Ø g k h zh ch sh"],
  ["ui", "Ø d t g k h zh ch sh r z c s"],
  ["uan", "Ø d t n l g k h zh ch sh r z c s"],
  ["un", "Ø d t l g k h zh ch sh r z c s"],
  ["uang", "Ø g k h zh ch sh"],
  ["ueng", "Ø"],
  ["ü", "Ø n l j q x"],
  ["üe", "Ø n l j q x"],
  ["üan", "Ø j q x"],
  ["ün", "Ø j q x"],
];

function zeroInitial(final) {
  switch (final) {
    case "i": case "in": case "ing": return "y" + final;
    case "iu": return "you";
    case "u": return "wu";
    case "ui": return "wei";
    case "un": return "wen";
    case "ueng": return "weng";
  }
  if (final.startsWith("ü")) return "yu" + final.slice(1);
  if (final.startsWith("i")) return "y" + final.slice(1);
  if (final.startsWith("u")) return "w" + final.slice(1);
  return final;
}

function spell(initial, final) {
  if (final === "-i") return initial + "i";
  if (initial === "") return zeroInitial(final);
  if (["j", "q", "x"].includes(initial) && final.startsWith("ü")) return initial + final.replaceAll("ü", "u");
  return initial + final;
}

/** Ø first, then the initials grouped by place of articulation. */
const INITIALS = Object.freeze([
  "", "b", "p", "m", "f", "d", "t", "n", "l", "g", "k", "h",
  "j", "q", "x", "zh", "ch", "sh", "r", "z", "c", "s",
]);

/** Finals in table order. */
const FINALS = Object.freeze(TABLE.map(([final]) => final));

/** Every valid syllable, ordered by initial, then by final. */
const SYLLABLES = (() => {
  const valid = new Set(TABLE.flatMap(([final, initials]) =>
    initials.split(" ").map((i) => `${i === "Ø" ? "" : i}|${final}`)));
  return Object.freeze(INITIALS.flatMap((initial) =>
    FINALS.filter((final) => valid.has(`${initial}|${final}`)).map((final) => PinyinSyllable(initial, final, spell(initial, final)))));
})();

const BY_SPELLING = new Map(SYLLABLES.map((s) => [s.spelling, s]));

/** The Mandarin syllable table, written with the standard spelling rules (yi/wu/yu for the zero initial, ju/qu/xu without dots). */
export const PinyinChart = Object.freeze({
  INITIALS,
  FINALS,
  syllables: SYLLABLES,

  /** Syllables that start with `initial` (`""` for Ø). */
  withInitial(initial) {
    return SYLLABLES.filter((s) => s.initial === initial);
  },

  /** Looks up a toneless spelling such as `lüe`; `lve` and `lu:e` work too. Null if not a syllable. */
  find(spelling) {
    return BY_SPELLING.get(String(spelling).toLowerCase().replaceAll("u:", "ü").replaceAll("v", "ü")) ?? null;
  },

  isValid(spelling) {
    return PinyinChart.find(spelling) !== null;
  },

  /** Header label for an initial: `Ø` for none. */
  initialLabel(initial) {
    return initial || "Ø";
  },

  /** `nü` + 3 -> `nv3`. */
  numbered(spelling, tone) {
    return spelling.replaceAll("ü", "v") + tone;
  },

  /** Applies the spelling rules to a table cell: (``, `üan`) -> `yuan`, (`j`, `ü`) -> `ju`. */
  spell,

  /** One-line descriptions of tones 1-4. */
  TONE_DESCRIPTIONS: Object.freeze([
    "1st tone: high and level",
    "2nd tone: rising, like a question",
    "3rd tone: low, dipping then rising",
    "4th tone: sharp and falling",
  ]),
});

// ---- Pinyin guide for beginners (Characters tab -> Pinyin) ----

/**
 * An example syllable: `ma` + 1 = mā 妈 "mother". Tone 5 is the neutral tone. The Kotlin computed
 * properties are fields set here: `numbered` (also the audio file name, `lü` + 4 -> `lv4`) and `marked` (`lǜ`).
 */
export function PinyinExample(spelling, tone, hanzi = "", meaning = "") {
  const numbered = PinyinChart.numbered(spelling, tone);
  return Object.freeze({ spelling, tone, hanzi, meaning, numbered, marked: syllableToMarked(numbered) });
}

/** True if two examples are equal like Kotlin data classes (same fields). */
export const sameExample = (a, b) =>
  a.spelling === b.spelling && a.tone === b.tone && a.hanzi === b.hanzi && a.meaning === b.meaning;

/** A letter (initial or final) with an English sound approximation and an example. */
export const GuideSound = (letter, sound, example, note = "") => Object.freeze({ letter, sound, example, note });

export const GuideGroup = (title, description, sounds) => Object.freeze({ title, description, sounds: Object.freeze(sounds) });

/** A tone with its pitch contour on the 1 (low) to 5 (high) scale, e.g. `[2, 1, 4]` for the 3rd tone. */
export const ToneInfo = (tone, name, description, contour, example) =>
  Object.freeze({ tone, name, description, contour: Object.freeze(contour), example });

export const GuideRule = (title, text, examples = []) => Object.freeze({ title, text, examples: Object.freeze(examples) });

const ex = PinyinExample;
const sound = GuideSound;

const TONES = Object.freeze([
  ToneInfo(1, "1st tone  ˉ", "High and level. Hold it steady, like singing one note.", [5, 5], ex("ma", 1, "妈", "mother")),
  ToneInfo(2, "2nd tone  ˊ", "Rises from the middle to high, like asking \"huh?\"", [3, 5], ex("ma", 2, "麻", "hemp")),
  ToneInfo(3, "3rd tone  ˇ", "Dips low, then rises. In fast speech it often just stays low.", [2, 1, 4], ex("ma", 3, "马", "horse")),
  ToneInfo(4, "4th tone  ˋ", "Falls sharply from high to low, like a firm \"No!\"", [5, 1], ex("ma", 4, "骂", "to scold")),
  ToneInfo(5, "Neutral tone", "Short and light, with no mark. Its pitch follows the syllable before it.", [3], ex("ma", 5, "吗", "question word")),
]);

const TONE_RULES = Object.freeze([
  GuideRule(
    "Where the mark goes",
    "On a or e if the syllable has one; in ou on the o; otherwise on the last vowel.",
    [ex("hao", 3, "好", "good"), ex("xie", 4, "谢", "thank"), ex("duo", 1, "多", "many"), ex("liu", 4, "六", "six"), ex("gui", 4, "贵", "expensive")],
  ),
  GuideRule(
    "Two 3rd tones in a row",
    "The first one is said as a 2nd tone: nǐ hǎo sounds like ní hǎo, but is still written nǐ hǎo.",
    [ex("ni", 3, "你", "you"), ex("hao", 3, "好", "good")],
  ),
  GuideRule(
    "不 and 一 change too",
    "不 bù is said bú before a 4th tone: bú shì. 一 yī is said yí before a 4th tone (yí gè) and yì before the others (yì tiān), " +
      "but stays yī alone, at the end of a word and in numbers. Dictionaries write the original tone.",
    [ex("bu", 4, "不", "not"), ex("shi", 4, "是", "to be"), ex("yi", 1, "一", "one"), ex("ge", 4, "个", "(measure word)")],
  ),
  GuideRule(
    "Tones as numbers",
    "Without tone marks, the tone is written as a number after the syllable: ni3hao3 is nǐhǎo. " +
      "1 = ā high, 2 = á rising, 3 = ǎ dipping, 4 = à falling, 5, 0 or no number = neutral. " +
      "Type v for ü: lü4 is written lv4. Try it in the ni3 → nǐ tab; the Dictionary tab understands both forms.",
    [ex("ni", 3, "你", "you"), ex("ma", 5, "吗", "question word"), ex("lü", 4, "绿", "green")],
  ),
]);

const TONE_TYPING_RULES = Object.freeze([
  GuideRule(
    "Neutral tone: 5, 0 or nothing",
    "A light, short syllable has no mark. Write it with 5 (CC-CEDICT style), 0, or no number at all: ma5 = ma0 = ma → ma.",
    [ex("ma", 5, "吗", "question word"), ex("ne", 5, "呢", "question word"), ex("de", 5, "的", "possessive")],
  ),
  GuideRule(
    "Type v (or u:) for ü",
    "Keyboards have no ü, so type v or u: instead: lv4 → lǜ, nv3 → nǚ, lu:e4 → lüè. " +
      "After j, q, x and y a u is always ü, so it is written without dots: ju4 → jù, qu4 → qù, xue2 → xué, yu2 → yú.",
    [ex("lü", 4, "绿", "green"), ex("nü", 3, "女", "woman"), ex("ju", 4, "句", "sentence"), ex("xue", 2, "学", "to study"), ex("yu", 2, "鱼", "fish")],
  ),
  GuideRule(
    "Where the mark goes",
    "On a or e if there is one (hao3 → hǎo, xie4 → xiè); in ou on the o (dou1 → dōu); " +
      "otherwise on the last vowel (gui4 → guì, liu4 → liù). The converter does this for you.",
    [ex("hao", 3, "好", "good"), ex("xie", 4, "谢", "thank"), ex("dou", 1, "都", "all"), ex("gui", 4, "贵", "expensive"), ex("liu", 4, "六", "six")],
  ),
  GuideRule(
    "The number ends the syllable",
    "Put the number after the whole syllable, not after the vowel: hao3, not ha3o. " +
      "Spaces between syllables are optional: ni3hao3 = ni3 hao3 → nǐhǎo. " +
      "Before a, o or e an apostrophe is added to keep syllables apart: xi1an1 → xī'ān (西安).",
    [ex("xi", 1, "西", "west"), ex("an", 1, "安", "peace"), ex("xian", 1, "先", "first")],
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
    [ex("ni", 3, "你", "you"), ex("hao", 3, "好", "good"), ex("bu", 4, "不", "not"), ex("yi", 1, "一", "one")],
  ),
]);

const INITIAL_GROUPS = Object.freeze([
  GuideGroup("Lips", "Each initial is practised with a vowel after it, the way Chinese children learn them: bo, po, mo, fo.", [
    sound("b", "≈ 'p' in spy: no puff of air", ex("bo", 1, "波", "wave"), "b / p pair: b has no puff of air"),
    sound("p", "≈ 'p' in pie, with a strong puff of air", ex("po", 1, "坡", "slope"), "Aspirated: p is b plus a puff of air"),
    sound("m", "≈ 'm' in me", ex("mo", 1, "摸", "to touch")),
    sound("f", "≈ 'f' in fun", ex("fo", 2, "佛", "Buddha")),
  ]),
  GuideGroup("Tongue tip", "The tip of the tongue touches just behind the upper teeth.", [
    sound("d", "≈ 't' in stop: no puff of air", ex("de", 2, "得", "to get"), "d / t pair: d has no puff of air"),
    sound("t", "≈ 't' in top, with a strong puff of air", ex("te", 4, "特", "special"), "Aspirated: t is d plus a puff of air"),
    sound("n", "≈ 'n' in no", ex("ne", 5, "呢", "question word")),
    sound("l", "≈ 'l' in let", ex("le", 4, "乐", "happy")),
  ]),
  GuideGroup("Back of the tongue", "The back of the tongue rises towards the soft palate.", [
    sound("g", "≈ 'k' in skip: no puff of air", ex("ge", 1, "哥", "older brother"), "g / k pair: g has no puff of air"),
    sound("k", "≈ 'k' in kite, with a strong puff of air", ex("ke", 3, "渴", "thirsty"), "Aspirated: k is g plus a puff of air"),
    sound("h", "≈ a raspy 'h', close to 'ch' in Scottish loch", ex("he", 1, "喝", "to drink")),
  ]),
  GuideGroup("Tongue flat", "Only ever followed by i or ü. Tongue tip down behind the lower teeth, lips in a smile.", [
    sound("j", "≈ 'j' in jeep, tongue flat, no puff of air", ex("ji", 1, "鸡", "chicken"), "j / q pair: j has no puff of air"),
    sound("q", "≈ 'ch' in cheese, tongue flat", ex("qi", 1, "七", "seven"), "Aspirated: q is j plus a puff of air"),
    sound("x", "≈ 'sh' in she, with a wide smile", ex("xi", 1, "西", "west")),
  ]),
  GuideGroup("Tongue curled", "Curl the tongue tip back towards the roof of the mouth.", [
    sound("zh", "≈ 'j' in judge, tongue curled", ex("zhi", 1, "知", "to know"), "zh / ch pair: zh has no puff of air"),
    sound("ch", "≈ 'ch' in church, tongue curled", ex("chi", 1, "吃", "to eat"), "Aspirated: ch is zh plus a puff of air"),
    sound("sh", "≈ 'sh' in shirt, tongue curled", ex("shi", 1, "师", "teacher")),
    sound("r", "Between 'r' in run and 's' in measure", ex("ri", 4, "日", "sun, day")),
  ]),
  GuideGroup("Teeth", "The tongue tip rests behind the upper front teeth.", [
    sound("z", "≈ 'ds' in kids", ex("zi", 4, "字", "character"), "z / c pair: z has no puff of air"),
    sound("c", "≈ 'ts' in cats, with a puff of air", ex("ci", 2, "词", "word"), "Aspirated: c is z plus a puff of air"),
    sound("s", "≈ 's' in sun", ex("si", 4, "四", "four")),
  ]),
  GuideGroup("y and w", "Not real initials: they are how i, u and ü are written at the start of a syllable.", [
    sound("y", "≈ 'y' in yes", ex("yi", 1, "一", "one")),
    sound("w", "≈ 'w' in way", ex("wu", 3, "五", "five")),
  ]),
]);

const FINAL_GROUPS = Object.freeze([
  GuideGroup("Simple finals", "Single vowels. Keep each one pure, without sliding into another vowel.", [
    sound("a", "≈ 'a' in father", ex("ba", 1, "八", "eight")),
    sound("o", "≈ 'aw' in law, lips rounded", ex("po", 2, "婆", "grandmother")),
    sound("e", "≈ 'uh' in duh, from the back of the throat, lips not rounded", ex("e", 4, "饿", "hungry")),
    sound("i", "≈ 'ee' in see", ex("mi", 3, "米", "rice")),
    sound("u", "≈ 'oo' in food, lips rounded", ex("shu", 1, "书", "book")),
    sound("ü", "Say 'ee', then round your lips as for 'oo' (like German ü)", ex("lü", 4, "绿", "green")),
    sound("er", "≈ 'ar' in American 'are', tongue curled", ex("er", 4, "二", "two")),
  ]),
  GuideGroup("Compound finals", "Two vowels that glide smoothly into each other.", [
    sound("ai", "≈ 'eye'", ex("ai", 4, "爱", "love")),
    sound("ei", "≈ 'ay' in day", ex("hei", 1, "黑", "black")),
    sound("ao", "≈ 'ow' in cow", ex("hao", 3, "好", "good")),
    sound("ou", "≈ 'oh' in go", ex("dou", 1, "都", "all")),
  ]),
  GuideGroup("Nasal finals", "-n: the tongue tip touches behind the upper teeth. -ng: the back of the tongue rises, like the end of 'sing'.", [
    sound("an", "≈ 'ahn'", ex("san", 1, "三", "three")),
    sound("en", "≈ 'un' in taken", ex("men", 2, "门", "door")),
    sound("ang", "≈ 'ahng', a as in father + ng", ex("mang", 2, "忙", "busy")),
    sound("eng", "≈ 'ung' in lung", ex("leng", 3, "冷", "cold")),
    sound("ong", "≈ 'oong', u as in put + ng", ex("dong", 1, "东", "east")),
  ]),
  GuideGroup("i- finals", "Start with a quick 'ee' glide. With no initial, i is written y: ya, ye, yao, you, yan.", [
    sound("ia", "≈ 'ya' in yard", ex("jia", 1, "家", "home")),
    sound("ie", "≈ 'ye' in yes", ex("xie", 4, "谢", "thank")),
    sound("iao", "≈ 'yow' in yowl", ex("xiao", 3, "小", "small")),
    sound("iu", "≈ 'yo' in yoga; short for iou", ex("liu", 4, "六", "six")),
    sound("ian", "≈ 'yen': the a sounds like e here", ex("tian", 1, "天", "sky, day")),
    sound("in", "≈ 'een' in seen", ex("xin", 1, "心", "heart")),
    sound("iang", "≈ 'yahng'", ex("xiang", 3, "想", "to think, want")),
    sound("ing", "≈ 'ing' in sing", ex("ting", 1, "听", "to listen")),
    sound("iong", "≈ 'yoong'", ex("xiong", 2, "熊", "bear")),
  ]),
  GuideGroup("u- finals", "Start with a quick 'oo' glide. With no initial, u is written w: wa, wo, wai, wei, wan.", [
    sound("ua", "≈ 'wa' in waffle", ex("hua", 1, "花", "flower")),
    sound("uo", "≈ 'wo' in won't", ex("duo", 1, "多", "many")),
    sound("uai", "≈ 'why'", ex("kuai", 4, "快", "fast")),
    sound("ui", "≈ 'way'; short for uei", ex("gui", 4, "贵", "expensive")),
    sound("uan", "≈ 'wahn'", ex("chuan", 2, "船", "boat")),
    sound("un", "≈ 'wun'; short for uen", ex("chun", 1, "春", "spring")),
    sound("uang", "≈ 'wahng'", ex("huang", 2, "黄", "yellow")),
    sound("ueng", "≈ 'wung'; only ever written weng", ex("weng", 1, "翁", "old man")),
  ]),
  GuideGroup("ü- finals", "Start with ü. After j, q, x and y the dots are dropped: jue, quan, xun, yue.", [
    sound("üe", "≈ ü + 'eh'", ex("xue", 2, "学", "to study")),
    sound("üan", "≈ ü + 'en'", ex("yuan", 2, "元", "yuan (money)")),
    sound("ün", "≈ ü + 'n'", ex("yun", 2, "云", "cloud")),
  ]),
]);

const FINAL_RULES = Object.freeze([
  GuideRule(
    "zhi chi shi ri zi ci si: the i is not 'ee'",
    "After zh, ch, sh and r, the i is a buzzy, r-like sound: hold the initial and add your voice. " +
      "After z, c and s it is a buzz, like the end of 'kids'. Compare shī (teacher) with xī (west).",
    [ex("shi", 1, "师", "teacher"), ex("xi", 1, "西", "west"), ex("si", 4, "四", "four"), ex("zi", 4, "字", "character")],
  ),
  GuideRule(
    "ü is written u after j, q, x and y",
    "j, q, x and y are never followed by a real u, so the dots are left off: ju, qu, xu and yu all have the ü sound. " +
      "After n and l the dots stay, because nu and lu exist too: nǚ (woman) and nǔ (effort).",
    [ex("ju", 4, "句", "sentence"), ex("qu", 4, "去", "to go"), ex("nü", 3, "女", "woman"), ex("nu", 3, "努", "effort"), ex("lü", 4, "绿", "green"), ex("lu", 4, "路", "road")],
  ),
  GuideRule(
    "iu, ui and un are short forms",
    "After an initial, iou is written iu, uei is written ui and uen is written un. " +
      "You still hear a little o or e in the middle: liù ≈ 'lyoh', guì ≈ 'gway', chūn ≈ 'chwun'.",
    [ex("liu", 4, "六", "six"), ex("gui", 4, "贵", "expensive"), ex("chun", 1, "春", "spring")],
  ),
]);

const SPELLING_RULES = Object.freeze([
  GuideRule(
    "No initial: i becomes y",
    "A syllable can't start with i. Alone, or before n or ng, write yi: yi, yin, ying. Otherwise i turns into y: ya, ye, yao, you, yan.",
    [ex("yi", 1, "一", "one"), ex("ya", 2, "牙", "tooth"), ex("you", 3, "有", "to have")],
  ),
  GuideRule(
    "No initial: u becomes w",
    "Alone, u is written wu. Otherwise u turns into w: wa, wo, wai, wei, wan, wen, wang, weng.",
    [ex("wu", 3, "五", "five"), ex("wo", 3, "我", "I, me"), ex("wei", 4, "喂", "hello (phone)")],
  ),
  GuideRule(
    "No initial: ü becomes yu",
    "ü at the start is written yu, without dots: yu, yue, yuan, yun.",
    [ex("yu", 2, "鱼", "fish"), ex("yue", 4, "月", "moon, month")],
  ),
  GuideRule(
    "The apostrophe",
    "When a syllable starting with a, o or e follows another syllable, an apostrophe marks the break: Xī'ān (西安, two syllables) is not xiān (先, one).",
    [ex("xi", 1, "西", "west"), ex("an", 1, "安", "peace"), ex("xian", 1, "先", "first")],
  ),
]);

/** The content of the beginner pinyin guide: tones, initials, finals, rules and the quiz syllables. */
export const PinyinGuide = Object.freeze({
  TONES,
  TONE_RULES,
  /** The explanation under the tone-typing converter (Characters tab -> ni3 → nǐ). */
  TONE_TYPING_RULES,
  INITIAL_GROUPS,
  FINAL_GROUPS,
  FINAL_RULES,
  SPELLING_RULES,

  /** [final, spelling] for every final whose spelling changes with no initial: [`i`, `yi`], [`üan`, `yuan`]. */
  zeroInitialSpellings: Object.freeze(PinyinChart.withInitial("")
    .map((s) => [s.final, s.spelling])
    .filter(([final, spelling]) => final !== spelling)),

  /** Syllables that are common in all four tones, for the tone quiz. */
  TONE_QUIZ_SPELLINGS: Object.freeze(["ma", "ba", "yi", "shi", "ji", "xi", "wu", "yu", "li", "da", "hu", "tang"]),

  /** Every example in the guide. */
  get allExamples() {
    return [
      ...TONES.map((t) => t.example),
      ...[...TONE_RULES, ...FINAL_RULES, ...SPELLING_RULES, ...TONE_TYPING_RULES].flatMap((r) => r.examples),
      ...[...INITIAL_GROUPS, ...FINAL_GROUPS].flatMap((g) => g.sounds.map((s) => s.example)),
    ];
  },
});

// ---- Tone typing: numbered pinyin -> tone marks (Characters tab -> ni3 → nǐ) ----

/** A sample for the tone-typing converter: what you type, what you get and what it means. */
export const ToneTypingExample = (typed, marked, meaning) => Object.freeze({ typed, marked, meaning });

const NUMBERED = /[A-Za-zÜü:]+[0-5]/g;

/** Tone 0 is written 5: `ma0` -> `ma5`. */
const zeroToFive = (v) => (v.endsWith("0") ? v.slice(0, -1) + "5" : v);

/** Numbered pinyin -> tone marks for the converter. */
export const ToneTyping = Object.freeze({
  EXAMPLES: Object.freeze([
    ToneTypingExample("ni3 hao3", "nǐ hǎo", "你好 hello"),
    ToneTypingExample("xie4xie5", "xièxie", "谢谢 thank you"),
    ToneTypingExample("lv4 cha2", "lǜ chá", "绿茶 green tea"),
    ToneTypingExample("nü3er2", "nǚ'ér", "女儿 daughter"),
    ToneTypingExample("zhong1guo2", "zhōngguó", "中国 China"),
    ToneTypingExample("ma1 ma2 ma3 ma4 ma5", "mā má mǎ mà ma", "the five tones"),
  ]),

  /**
   * Converts every numbered syllable in `input`: `ni3hao3` -> `nǐhǎo`, `ma0` -> `ma`, `lu:4` -> `lǜ`.
   * A syllable starting with a, o or e that directly follows another gets an apostrophe: `xi1an1` -> `xī'ān`.
   */
  convert(input) {
    let out = "";
    let last = 0;
    for (const m of input.matchAll(NUMBERED)) {
      out += input.slice(last, m.index);
      const marked = syllableToMarked(zeroToFive(m[0]));
      const startsWithVowel = "aoe".includes(firstPlainLetter(marked).toLowerCase() || "-");
      if (startsWithVowel && last > 0 && m.index === last && /\p{Nd}/u.test(input[last - 1])) out += "'";
      out += marked;
      last = m.index + m[0].length;
    }
    return out + input.slice(last);
  },

  /**
   * The real Mandarin syllables of `input` in numbered form, for playing it: `Ni3hao3` -> [`ni3`, `hao3`].
   * Anything that is not a valid syllable is left out.
   */
  syllables(input) {
    return Array.from(input.matchAll(NUMBERED), (m) => zeroToFive(m[0]))
      .map((t) => t.toLowerCase().replaceAll("u:", "v").replaceAll("ü", "v"))
      .filter((t) => PinyinChart.isValid(t.slice(0, -1)));
  },
});

// ---- Listening quizzes ----

/** A listening question: the learner hears `answer` and picks it from `options`. */
export function PinyinQuestion(answer, options) {
  return Object.freeze({
    answer,
    options: Object.freeze(options),
    /** Compared by the written form, so an option without hanzi still matches. */
    isCorrect: (choice) => choice.marked === answer.marked,
  });
}

const pick = (list, random) => list[random.nextInt(list.length)];

export const PinyinQuiz = Object.freeze({
  OPTIONS: 4,

  /**
   * Picks a random example from `groups` (a list of lists of examples). The wrong options come from
   * the answer's own group first (zhi / chi / shi / ri sound alike), then from the other groups.
   * All options are written differently. Throws with fewer than two different examples.
   */
  question(groups, random = seededRandom()) {
    const all = distinctBy(groups.flat(), (e) => e.marked);
    if (all.length < 2) throw new Error("need at least two different examples");
    const answer = pick(all, random);
    const mates = shuffled(groups.find((g) => g.some((e) => e.marked === answer.marked))
      .filter((e) => e.marked !== answer.marked), random);
    const others = shuffled(all.filter((e) => e.marked !== answer.marked), random);
    const wrong = distinctBy([...mates, ...others], (e) => e.marked).slice(0, PinyinQuiz.OPTIONS - 1);
    return PinyinQuestion(answer, shuffled([...wrong, answer], random));
  },

  /** One syllable from `spellings` in all four tones (in order 1-4); the learner picks the tone they heard. */
  toneQuestion(spellings, random = seededRandom()) {
    const spelling = pick(spellings, random);
    const options = [1, 2, 3, 4].map((tone) => PinyinExample(spelling, tone));
    return PinyinQuestion(pick(options, random), options);
  },
});

// ---- Static texts of the pinyin screens (PinyinLearn.kt, ToolsScreen.kt PinyinChartView / ToneSheet) ----

/** A numbered section header of the guide: number, title and subtitle. */
const section = (number, title, subtitle) => Object.freeze({ number, title, subtitle });

/** Texts of the pinyin guide, the chart and the tone-typing screen, in the order they appear. */
export const PinyinTexts = Object.freeze({
  guide: Object.freeze({
    intro: Object.freeze({
      title: "What is pinyin?",
      text: "Pinyin writes the sounds of Mandarin with Latin letters. Learn it first: it tells you how to say every character. " +
        "Each syllable has an initial, a final and a tone.",
      /** The "m + a + ˉ = mā" boxes; the last one is highlighted. Joined by "+", the last by "=". */
      parts: Object.freeze([
        Object.freeze({ text: "m", label: "initial" }),
        Object.freeze({ text: "a", label: "final" }),
        Object.freeze({ text: "ˉ", label: "tone" }),
        Object.freeze({ text: "mā", label: "mother", highlight: true }),
      ]),
    }),
    jumpToChart: "Jump to the pinyin chart (all syllables)",
    /** Guide sections; after each the UI shows the matching PinyinGuide content (see `quizzes`). */
    sections: Object.freeze({
      tones: section(1, "Tones", "The same syllable with a different tone is a different word. Tap a card to hear it."),
      initials: section(2, "Initials", "The consonant at the start of a syllable. Several look like English letters but sound different."),
      finals: section(3, "Finals", "Everything after the initial: a vowel, maybe with a glide before it or n / ng after it."),
      spelling: section(4, "Spelling rules", "How i, u and ü are written when a syllable has no initial."),
      chart: section(5, "Full chart", "Every syllable of Mandarin in one table."),
    }),
    /** Title above PinyinGuide.FINAL_RULES. */
    specialRules: "Special rules",
    /** Header of the zero-initial table (PinyinGuide.zeroInitialSpellings, 3 per row, "final → spelling"). */
    zeroInitialHeader: "Final  →  written alone",
    chartLink: Object.freeze({
      title: "Open the pinyin chart",
      text: (count = PinyinChart.syllables.length) => `All ${count} syllables. Tap one to hear its four tones.`,
    }),
    chartTitle: "Pinyin chart",
    backToGuide: "Back to the guide",
    /** Prompts of the three quizzes: tones (toneQuestion), initials and finals (question over the groups). */
    quizzes: Object.freeze({
      tones: "Which tone did you hear?",
      initials: "Which syllable did you hear?",
      finals: "Which syllable did you hear?",
    }),
    quiz: Object.freeze({
      title: "Test your ears",
      text: "Listen to a syllable and pick what you heard.",
      start: "Quiz me",
      next: "Next",
      correct: "Correct!",
      score: (right, asked) => `Score ${right} / ${asked}`,
      wrong: (answerMarked) => `It was ${answerMarked}. Tap any option to compare.`,
    }),
  }),

  chart: Object.freeze({
    hint: "Tap a syllable to hear its four tones. Rows show the initial; the small label is the final.",
    initialHeader: (initial) => `Initial ${PinyinChart.initialLabel(initial)}`,
    /** Shown next to the Ø header. */
    zeroInitialNote: "no initial: written with y / w",
    /** Subtitle of the tone sheet of one syllable; the sheet shows marked(1..4) with TONE_DESCRIPTIONS. */
    sheetSubtitle: (syllable) => `Initial ${PinyinChart.initialLabel(syllable.initial)} · final ${syllable.final}`,
  }),

  toneTyping: Object.freeze({
    intro: "Type pinyin with a tone number after each syllable and see it with tone marks.",
    inputLabel: "Numbered pinyin, e.g. ni3 hao3 or lv4",
    initialInput: "ni3 hao3",
    inputHelp: "1 ā   2 á   3 ǎ   4 à   5, 0 or none = neutral   v = ü",
    clear: "Clear",
    empty: "Type above, or tap an example below.",
    sections: Object.freeze({
      numbers: section(1, "What the numbers mean", "The number after a syllable is its tone. Tap ▶ to hear each one."),
      rules: section(2, "Typing rules", "How to write ü, where the mark goes, and why numbers are used."),
    }),
    /** The badge of a tone row: `5 / 0` for the neutral tone. */
    toneBadge: (tone) => (tone.tone === 5 ? "5 / 0" : String(tone.tone)),
    /** The description of a tone row: `Pitch 214 · …` except for the neutral tone. */
    toneDetail: (tone) => (tone.tone === 5 ? tone.description : `Pitch ${tone.contour.join("")} · ${tone.description}`),
  }),
});

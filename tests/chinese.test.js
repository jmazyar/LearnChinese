import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DictEntry, Dictionary, Pinyin, Pt, QueryDetector, QueryKind, Segment, StrokeMatcher, hasHan, isMostlyHan,
} from "../web/js/chinese.js";
import { Word } from "../web/js/review.js";

const words = (list) => list.map((e) => e.simplified);

// ---- Pinyin ----

test("syllableToMarked places tone marks", () => {
  const cases = {
    ni3: "nǐ", hao3: "hǎo", lv4: "lǜ", "lu:4": "lǜ", nv3: "nǚ", Zhong1: "Zhōng",
    liu2: "liú", gui4: "guì", dou1: "dōu", er2: "ér", xue2: "xué", ma5: "ma",
  };
  for (const [numbered, marked] of Object.entries(cases)) {
    assert.equal(Pinyin.syllableToMarked(numbered), marked, `syllableToMarked(${numbered})`);
  }
});

test("syllableToMarked leaves invalid input unchanged", () => {
  assert.equal(Pinyin.syllableToMarked("hello"), "hello");
  assert.equal(Pinyin.syllableToMarked("ni"), "ni");
  assert.equal(Pinyin.syllableToMarked("ni6"), "ni6");
  assert.equal(Pinyin.syllableToMarked(""), "");
  assert.equal(Pinyin.syllableToMarked("ni3 hao3"), "ni3 hao3");
});

test("toMarked converts a sentence and keeps punctuation", () => {
  assert.equal(Pinyin.toMarked("Ni3 hao3, wo3 shi4 lao3shi1!"), "Nǐ hǎo, wǒ shì lǎoshī!");
  assert.equal(Pinyin.toMarked("ni3 hao3 ma5?"), "nǐ hǎo ma?");
});

test("toneOf reads the number", () => {
  assert.equal(Pinyin.toneOf("ma3"), 3);
  assert.equal(Pinyin.toneOf("ma1"), 1);
  assert.equal(Pinyin.toneOf("lv4"), 4);
  assert.equal(Pinyin.toneOf("ma5"), 5);
  assert.equal(Pinyin.toneOf("ma"), 5);
  assert.equal(Pinyin.toneOf(""), 5);
});

test("stripTones removes marks and numbers", () => {
  assert.equal(Pinyin.stripTones("nǐ hǎo"), "ni hao");
  assert.equal(Pinyin.stripTones("ni3 hao3"), "ni hao");
  assert.equal(Pinyin.stripTones("Zhōngguó"), "Zhongguo");
  assert.equal(Pinyin.stripTones("lǜ"), "lü");
});

test("hasTones detects marks and numbers", () => {
  assert.ok(Pinyin.hasTones("ni3"));
  assert.ok(Pinyin.hasTones("nǐ"));
  assert.ok(Pinyin.hasTones("Zhōngguó"));
  assert.ok(!Pinyin.hasTones("ni hao"));
  assert.ok(!Pinyin.hasTones("ma5"));
  assert.ok(!Pinyin.hasTones(""));
});

test("tonelessKey normalises", () => {
  assert.equal(Pinyin.tonelessKey("nǚ ér"), "nver");
  assert.equal(Pinyin.tonelessKey("Nǚ ér"), "nver");
  assert.equal(Pinyin.tonelessKey("nu:3 er2"), "nver");
  assert.equal(Pinyin.tonelessKey("Zhong1 guo2"), "zhongguo");
  // The one-pass version agrees with the Kotlin pipeline on u: and v.
  assert.equal(Pinyin.tonelessKey("LU:4 Lv4 lü"), "lvlvlv");
  assert.equal(Pinyin.tonelessKey("Xi1 an1 · ABC"), "xianabc");
});

test("tonedKey matches numbered and marked", () => {
  assert.equal(Pinyin.tonedKey("zhōngguó"), "zhōngguó");
  assert.equal(Pinyin.tonedKey("Zhong1 guo2"), Pinyin.tonedKey("zhōngguó"));
  assert.equal(Pinyin.tonedKey("nv3"), Pinyin.tonedKey("nǚ"));
});

test("formatWord joins syllables", () => {
  assert.equal(Pinyin.formatWord("Xi1 an1"), "Xī'ān");
  assert.equal(Pinyin.formatWord("Xi1 an1", false), "Xi1an1");
  assert.equal(Pinyin.formatWord("Zhong1 guo2"), "Zhōngguó");
  assert.equal(Pinyin.formatWord("nu:3 er2"), "nǚ'ér");
  assert.equal(Pinyin.formatWord(""), "");
});

// ---- Dictionary ----

const dictEntries = () => [
  // The surname comes first so best() cannot win just by list order.
  new DictEntry("王", "王", "Wang2", "/surname Wang/"),
  new DictEntry("王", "王", "wang2", "/king/"),
  new DictEntry("我", "我", "wo3", "/I; me; my/"),
  new DictEntry("愛", "爱", "ai4", "/to love/"),
  new DictEntry("中", "中", "zhong1", "/within; among; middle/"),
  new DictEntry("國", "国", "guo2", "/country; nation/"),
  new DictEntry("中國", "中国", "Zhong1 guo2", "/China/"),
  new DictEntry("了", "了", "le5", "/(completed action marker)/"),
  new DictEntry("了", "了", "liao3", "/to finish; to understand/"),
  new DictEntry("好", "好", "hao3", "/good; well/"),
  new DictEntry("好", "好", "hao4", "/to be fond of/"),
];
const entries = dictEntries();
const dict = new Dictionary(entries);

test("size counts entries", () => {
  assert.equal(dict.size, entries.length);
});

test("segment uses the longest match", () => {
  const segments = dict.segment("我爱中国");
  assert.deepEqual(segments.map((s) => s.text), ["我", "爱", "中国"]);
  assert.ok(segments.every((s) => s.entry !== null));
  assert.equal(segments[2].entry?.pinyin, "Zhong1 guo2");
});

test("segment keeps unknown text", () => {
  const segments = dict.segment("我abc");
  assert.equal(segments.length, 2);
  assert.deepEqual(segments[1], Segment("abc", null));
  assert.deepEqual(dict.segment(""), []);
});

test("toPinyin with marks", () => {
  assert.equal(dict.toPinyin("我爱中国。"), "wǒ ài Zhōngguó.");
});

test("toPinyin without marks", () => {
  assert.equal(dict.toPinyin("我爱中国。", false), "wo3 ai4 Zhong1guo2.");
});

test("toPinyin passes Latin text through", () => {
  assert.equal(dict.toPinyin("我 love 中国"), "wǒ love Zhōngguó");
  assert.equal(dict.toPinyin("hello world"), "hello world");
  assert.equal(new Dictionary([...entries, new DictEntry("你", "你", "ni3", "/you/")]).toPinyin("你？我！"), "nǐ? wǒ!");
});

test("searchByPinyin without tones", () => {
  assert.deepEqual(words(dict.searchByPinyin("zhongguo")), ["中国"]);
  assert.deepEqual(words(dict.searchByPinyin(" zhong guo ")), ["中国"]);
  assert.deepEqual(new Set(dict.searchByPinyin("hao").map((e) => e.pinyin)), new Set(["hao3", "hao4"]));
});

test("searchByPinyin with tones", () => {
  assert.deepEqual(words(dict.searchByPinyin("zhong1guo2")), ["中国"]);
  assert.deepEqual(words(dict.searchByPinyin("zhōngguó")), ["中国"]);
  assert.deepEqual(dict.searchByPinyin("hao3").map((e) => e.pinyin), ["hao3"]);
  assert.deepEqual(dict.searchByPinyin("zhong2guo2"), []);
});

test("searchByPinyin missing or empty", () => {
  assert.deepEqual(dict.searchByPinyin("nihao"), []);
  assert.deepEqual(dict.searchByPinyin(""), []);
  assert.deepEqual(dict.searchByPinyin("   "), []);
});

test("searchByPinyin ranks the common reading first", () => {
  assert.equal(dict.searchByPinyin("wang")[0].pinyin, "wang2");
  assert.equal(dict.searchByPinyin("wang", 1).length, 1);
});

test("best prefers the lowercase common reading", () => {
  assert.equal(dict.best("王")?.pinyin, "wang2");
  assert.equal(dict.lookup("王").length, 2);
  assert.equal(dict.best("猫"), null);
});

test("parse skips malformed lines", () => {
  const lines = ["中國\t中国\tZhong1 guo2\t/China/", "", "broken line", "a\tb\tc", "我\t我\two3\t/I; me/"];
  for (const parsed of [Dictionary.parse(lines), Dictionary.parse(lines.values()), Dictionary.fromText(lines.join("\r\n"))]) {
    assert.equal(parsed.size, 2);
    assert.equal(parsed.toPinyin("我"), "wǒ");
    assert.deepEqual(parsed.best("中国")?.definitions, ["China"]);
  }
});

test("fromText handles a final newline and extra fields", () => {
  const parsed = Dictionary.fromText("好\t好\thao3\t/good/\textra\n\n");
  assert.equal(parsed.size, 1);
  assert.deepEqual(parsed.best("好").definitions, ["good"]);
});

test("traditional lookup", () => {
  assert.equal(dict.lookup("國").length, 1);
  assert.equal(dict.lookup("國")[0].simplified, "国");
  assert.equal(dict.best("中國")?.simplified, "中国");
  assert.equal(dict.toPinyin("我愛中國"), "wǒ ài Zhōngguó");
  assert.deepEqual(dict.lookup("龍"), []);
});

test("entry definitions and marked pinyin", () => {
  const entry = dict.best("我");
  assert.notEqual(entry, null);
  assert.deepEqual(entry.definitions, ["I; me; my"]);
  assert.equal(entry.pinyinMarked, "wǒ");
  assert.equal(dict.best("中国").pinyinMarked, "Zhōngguó");
});

// ---- Stroke matching ----

/** A horizontal stroke across the box, left to right. */
const median = [Pt(100, 500), Pt(500, 500), Pt(900, 500)];

/** A slightly wobbly hand-drawn line along the median. */
const wobbly = () => Array.from({ length: 21 }, (_, i) => Pt(110 + i * 39, 500 + (i % 2 === 0 ? 15 : -15)));

const near = (actual, expected, delta, message) =>
  assert.ok(Math.abs(actual - expected) <= delta, `${message ?? ""} expected ${expected} ± ${delta}, got ${actual}`);

test("a wobbly stroke along the median matches", () => {
  assert.ok(StrokeMatcher.matches(wobbly(), median));
});

test("a reversed stroke fails", () => {
  assert.ok(!StrokeMatcher.matches(wobbly().reverse(), median));
});

test("a shifted stroke fails", () => {
  assert.ok(!StrokeMatcher.matches(wobbly().map((p) => Pt(p.x, p.y + 400)), median));
});

test("a too short stroke fails", () => {
  assert.ok(!StrokeMatcher.matches([Pt(100, 500), Pt(180, 500)], median));
});

test("a single point fails", () => {
  assert.ok(!StrokeMatcher.matches([Pt(500, 500)], median));
  assert.ok(!StrokeMatcher.matches([], median));
});

test("resample returns n points keeping the ends", () => {
  const out = StrokeMatcher.resample([Pt(0, 0), Pt(30, 0), Pt(100, 0)], 11);
  assert.equal(out.length, 11);
  near(out[0].x, 0, 0.01);
  near(out[0].y, 0, 0.01);
  near(out[10].x, 100, 0.5);
  near(out[10].y, 0, 0.5);
  for (let i = 1; i < out.length; i++) near(out[i].x - out[i - 1].x, 10, 0.5, `spacing at ${i}`);
});

test("resample of a wobbly stroke keeps the ends", () => {
  const stroke = wobbly();
  const out = StrokeMatcher.resample(stroke, 16);
  assert.equal(out.length, 16);
  assert.deepEqual(out[0], stroke[0]);
  near(out[15].x, stroke[20].x, 1);
  near(out[15].y, stroke[20].y, 1);
});

test("resample of degenerate input", () => {
  assert.deepEqual(StrokeMatcher.resample([], 5), []);
  assert.deepEqual(StrokeMatcher.resample([Pt(3, 4)], 5), Array.from({ length: 5 }, () => Pt(3, 4)));
});

test("length of a polyline", () => {
  near(StrokeMatcher.length(median), 800, 0.01);
  assert.equal(StrokeMatcher.length([Pt(1, 1)]), 0);
});

// ---- Han text ----

test("hasHan finds any character", () => {
  assert.ok(hasHan("好"));
  assert.ok(hasHan("variant of 好"));
  assert.ok(!hasHan("good"));
  assert.ok(!hasHan("nǐ hǎo"));
});

test("isMostlyHan ignores whitespace", () => {
  assert.ok(isMostlyHan("你 好"));
  assert.ok(isMostlyHan("你好!"));
  assert.ok(!isMostlyHan("variant of 好"));
  assert.ok(!isMostlyHan(""));
  assert.ok(!isMostlyHan("   "));
});

test("tone-marked vowels", () => {
  assert.ok(Pinyin.isToneMarked("ǎ"));
  assert.ok(Pinyin.isToneMarked("Ǘ"));
  assert.ok(!Pinyin.isToneMarked("a"));
  assert.ok(!Pinyin.isToneMarked("ü"));
});

// ---- DictEntry ----

test("firstDefinition skips blank parts", () => {
  assert.equal(new DictEntry("好", "好", "hao3", "/good/well/").firstDefinition, "good");
  assert.equal(new DictEntry("好", "好", "hao3", "// /good/").firstDefinition, "good");
  assert.equal(new DictEntry("好", "好", "hao3", "good").firstDefinition, "good");
  assert.equal(new DictEntry("好", "好", "hao3", "//").firstDefinition, "");
});

test("firstDefinition matches definitions", () => {
  const e = new DictEntry("中國", "中国", "Zhong1 guo2", "/China/Middle Kingdom/");
  assert.equal(e.firstDefinition, e.definitions[0]);
});

test("pinyin search keeps entry order for ties", () => {
  const d = new Dictionary([
    new DictEntry("妈", "妈", "ma1", "/mother/"),
    new DictEntry("吗", "吗", "ma5", "/question particle/"),
    new DictEntry("马", "马", "ma3", "/horse/"),
  ]);
  assert.deepEqual(words(d.searchByPinyin("ma")), ["妈", "吗", "马"]);
  assert.deepEqual(words(d.searchByPinyin("ma3")), ["马"]);
});

test("shortEnglish is cut at 60 characters", () => {
  const long = "a".repeat(40) + " " + "b".repeat(40);
  const e = new DictEntry("x", "x", "x1", `/${long}/`);
  assert.equal(e.shortEnglish.length, 60);
  assert.ok(e.shortEnglish.endsWith("…"));
  assert.equal(new DictEntry("x", "x", "x1", "/CL:個/").toWord().english, null);
});

// ---- Input detection, English index and combined search ----

const searchEntries = [
  new DictEntry("吃", "吃", "chi1", "/to eat/to consume/"),
  new DictEntry("食", "食", "shi2", "/to eat/food/"),
  new DictEntry("吃飯", "吃饭", "chi1 fan4", "/to have a meal/to eat/"),
  new DictEntry("喫", "喫", "chi1", "/variant of 吃[chi1]/to eat/"),
  new DictEntry("蘋果", "苹果", "ping2 guo3", "/apple/CL:個|个[ge4]/"),
  new DictEntry("蘋果汁", "苹果汁", "ping2 guo3 zhi1", "/apple juice/"),
  new DictEntry("大蘋果", "大苹果", "Da4 ping2 guo3", "/Big Apple (nickname for New York City)/"),
  new DictEntry("我", "我", "wo3", "/I; me; my/"),
  new DictEntry("長", "长", "chang2", "/long; length/"),
  new DictEntry("龍", "龙", "long2", "/dragon/"),
  new DictEntry("你好", "你好", "ni3 hao3", "/hello; hi/"),
];
const sdict = new Dictionary(searchEntries, new Set(["吃", "苹果", "我", "长"]));

test("detects the kind of input", () => {
  assert.equal(QueryDetector.detect("  "), QueryKind.Empty);
  assert.equal(QueryDetector.detect("你好"), QueryKind.Han);
  assert.equal(QueryDetector.detect("ni 好"), QueryKind.Han);
  for (const q of ["nihao", "ni hao", "ni3hao3", "hao3", "nǐhǎo", "xi'an", "lve", "zhongguo"]) {
    assert.equal(QueryDetector.detect(q), QueryKind.Pinyin, q);
  }
  for (const q of ["apple", "to eat", "hello", "computer", "eat"]) {
    assert.equal(QueryDetector.detect(q), QueryKind.English, q);
  }
  assert.ok(QueryDetector.isPinyinSpelling("zhuangyuan"));
  assert.ok(!QueryDetector.isPinyinSpelling("apple"));
  assert.ok(!QueryDetector.isPinyinSpelling(""));
});

test("normalises English", () => {
  assert.equal(Dictionary.normalizeEnglish("To eat (sth)"), "eat");
  assert.equal(Dictionary.normalizeEnglish("an apple"), "apple");
  assert.equal(Dictionary.normalizeEnglish("to"), "to");
  assert.equal(Dictionary.normalizeEnglish("variant of 吃[chi1]"), "variant of");
  assert.equal(Dictionary.normalizeEnglish("'Café', isn't it? 好"), "café isn't it");
});

test("English ranks exact, then prefix, then words", () => {
  assert.deepEqual(words(sdict.searchByEnglish("apple")), ["苹果", "苹果汁", "大苹果"]);
  assert.deepEqual(words(sdict.searchByEnglish("Apple Juice")), ["苹果汁"]);
  assert.deepEqual(words(sdict.searchByEnglish("xyz")), []);
  // Classifier notes are not meanings.
  assert.deepEqual(words(sdict.searchByEnglish("ge4")), []);
});

test("English puts common words first and variants last", () => {
  // All four mean exactly "to eat": the common word first, the variant last.
  const expected = ["吃", "食", "吃饭", "喫"];
  assert.deepEqual(words(sdict.searchByEnglish("eat")), expected);
  assert.deepEqual(words(sdict.searchByEnglish("to eat")), expected);
  assert.deepEqual(words(sdict.searchByEnglish("me")), ["我"]);
});

test("Han search lists exact, then starts, then contains", () => {
  assert.deepEqual(words(sdict.searchByHan("苹果")), ["苹果", "苹果汁", "大苹果"]);
  assert.deepEqual(words(sdict.searchByHan("蘋果")), ["苹果", "苹果汁", "大苹果"]);
  const r = sdict.search("苹果");
  assert.equal(r.kind, QueryKind.Han);
  assert.ok(r.hasExact);
  assert.ok(!r.showBreakdown);
  assert.ok(!r.isEmpty);
});

test("sentences get a breakdown", () => {
  const r = sdict.search("我吃苹果");
  assert.ok(!r.hasExact);
  assert.ok(r.showBreakdown);
  assert.deepEqual(r.segments.filter((s) => s.entry !== null).map((s) => s.text), ["我", "吃", "苹果"]);
});

test("Latin input searches pinyin and English", () => {
  const eat = sdict.search("eat");
  assert.equal(eat.kind, QueryKind.English);
  assert.ok(eat.englishFirst);
  assert.equal(eat.english[0].simplified, "吃");

  const chi = sdict.search("chi");
  assert.equal(chi.kind, QueryKind.Pinyin);
  assert.ok(!chi.englishFirst);
  assert.ok(["吃", "喫"].every((w) => words(chi.pinyin).includes(w)));

  // "long" is pinyin (龙) and English (长); the exact English meaning goes first.
  const long = sdict.search("long");
  assert.deepEqual(words(long.pinyin), ["龙"]);
  assert.deepEqual(words(long.english), ["长"]);
  assert.ok(long.englishFirst);

  // With tones it is clearly pinyin.
  assert.ok(!sdict.search("long2").englishFirst);
  assert.deepEqual(words(sdict.search("nǐhǎo").pinyin), ["你好"]);
  assert.ok(sdict.search("  ").isEmpty);
  assert.equal(sdict.search("  ").kind, QueryKind.Empty);
});

test("find picks the reading", () => {
  const e = sdict.find("苹果", "píngguǒ");
  assert.notEqual(e, null);
  assert.equal(e.pinyin, "ping2 guo3");
  assert.equal(sdict.find("吃", null)?.simplified, "吃");
  assert.equal(sdict.find("猫", null), null);
});

const prefixDict = new Dictionary([
  new DictEntry("你", "你", "ni3", "/you/"),
  new DictEntry("泥漿", "泥浆", "ni2 jiang1", "/mud/"),
  new DictEntry("你好嗎", "你好吗", "ni3 hao3 ma5", "/how are you?/"),
  new DictEntry("你好", "你好", "ni3 hao3", "/hello/"),
  new DictEntry("逆耗", "逆耗", "ni4 hao4", "/loss/"),
  new DictEntry("中國", "中国", "Zhong1 guo2", "/China/"),
  new DictEntry("中文", "中文", "Zhong1 wen2", "/Chinese language/"),
  new DictEntry("中", "中", "zhong1", "/middle/"),
  new DictEntry("鐘", "钟", "zhong1", "/clock/"),
], ["你好", "中国", "中文"]);

test("pinyin prefix finds words while typing", () => {
  assert.deepEqual(words(prefixDict.searchByPinyinPrefix("niha")), ["你好", "逆耗", "你好吗"]);
  assert.deepEqual(words(prefixDict.searchByPinyinPrefix("Ni Ha")), ["你好", "逆耗", "你好吗"]);
  // Exact matches first, then longer words (common ones first).
  assert.deepEqual(words(prefixDict.searchByPinyinPrefix("zhong")), ["中", "钟", "中国", "中文"]);
  assert.deepEqual(words(prefixDict.searchByPinyinPrefix("zhongg")), ["中国"]);
  assert.equal(prefixDict.searchByPinyinPrefix("zhong", 2).length, 2);
  assert.deepEqual(prefixDict.searchByPinyinPrefix(""), []);
  assert.deepEqual(prefixDict.searchByPinyinPrefix("xyz"), []);
});

test("pinyin prefix keeps the tones typed", () => {
  assert.deepEqual(words(prefixDict.searchByPinyinPrefix("ni3ha")), ["你好", "你好吗"]);
  assert.deepEqual(words(prefixDict.searchByPinyinPrefix("nǐh")), ["你好", "你好吗"]);
  assert.deepEqual(words(prefixDict.searchByPinyinPrefix("ni3hao3")), ["你好", "你好吗"]);
  assert.deepEqual(words(prefixDict.searchByPinyinPrefix("ni4h")), ["逆耗"]);
  assert.deepEqual(words(prefixDict.searchByPinyinPrefix("ni2")), ["泥浆"]);
  assert.deepEqual(words(prefixDict.searchByPinyinPrefix("zhōngg")), ["中国"]);
  assert.ok(Pinyin.matchesTonedPrefix("ni3h", "ni3 hao3"));
  assert.ok(!Pinyin.matchesTonedPrefix("ni2h", "ni3 hao3"));
  assert.ok(!Pinyin.matchesTonedPrefix("n3", "ni3 hao3"));
  assert.ok(Pinyin.matchesTonedPrefix("lv4", "lu:4 se4"));
});

test("detects unfinished pinyin", () => {
  for (const q of ["niha", "nih", "zho", "zhongg", "ni3ha", "ni h", "nǐh"]) assert.ok(QueryDetector.couldBePinyin(q), q);
  for (const q of ["apple", "hello", "", "你好", "xyz"]) assert.ok(!QueryDetector.couldBePinyin(q), q);
  assert.ok(QueryDetector.isPinyinPrefix("zhongg"));
  assert.ok(QueryDetector.isPinyinPrefix("nihao"));
  assert.ok(!QueryDetector.isPinyinPrefix("apple"));
});

test("search finds words while typing", () => {
  for (const q of ["niha", "nih", "ni3h"]) {
    const r = sdict.search(q);
    assert.deepEqual(words(r.pinyin), ["你好"], q);
    assert.ok(!r.englishFirst, q);
  }
  assert.deepEqual(words(sdict.searchByEnglish("appl")), ["苹果", "苹果汁", "大苹果"]);
  assert.deepEqual(words(sdict.searchByEnglish("apple ju")), ["苹果汁"]);
});

test("shortEnglish skips classifiers", () => {
  assert.equal(searchEntries[4].shortEnglish, "apple");
  assert.deepEqual(searchEntries[4].toWord(), Word("苹果", "píngguǒ", "apple"));
});

test("prepare builds the indexes without changing results", () => {
  const d = new Dictionary(searchEntries, ["吃"]);
  d.preparePinyin();
  d.prepareEnglish();
  assert.deepEqual(words(d.searchByEnglish("eat")), ["吃", "食", "吃饭", "喫"]);
  assert.deepEqual(words(d.searchByPinyinPrefix("chi")), ["吃", "喫", "吃饭"]);
});

test("prepare in slices: searches mid-way and afterwards give the same results", () => {
  const d = new Dictionary(searchEntries, ["吃"]);
  assert.equal(d.prepare(0), false); // the toneless pinyin index, then a slice per later step
  assert.deepEqual(words(d.searchByEnglish("eat")), ["吃", "食", "吃饭", "喫"]);
  let calls = 1;
  while (!d.prepare(0)) calls++;
  assert.ok(calls >= 2, `${calls} slices`); // the pinyin sort, then the English sort (the search built the index)
  assert.equal(d.prepare(0), true);
  assert.deepEqual(words(d.searchByEnglish("eat")), ["吃", "食", "吃饭", "喫"]);
  assert.deepEqual(words(d.searchByPinyinPrefix("chi")), ["吃", "喫", "吃饭"]);
  const fresh = new Dictionary(searchEntries, ["吃"]);
  assert.equal(fresh.prepare(), true); // without a deadline: everything at once
  assert.deepEqual(words(fresh.searchByPinyinPrefix("chi")), ["吃", "喫", "吃饭"]);
});

test("best picks the everyday reading of a character", () => {
  const d = Dictionary.fromText([
    "看\t看\tkan1\tto look after; to take care of",
    "看\t看\tkan4\tto look at; to see/to watch/to read/to visit",
    "沒\t没\tmei2\t(negative prefix for verbs)/have not; not",
    "沒\t没\tmo4\tdrowned/to end/to die/to inundate",
    "吧\t吧\tba1\tbar (serving drinks)/(onom.) bang",
    "吧\t吧\tba5\t(modal particle indicating suggestion)",
    "走\t走\tzou3\tto walk; to go",
  ].join("\n"));
  assert.equal(d.best("看").pinyin, "kan4");
  assert.equal(d.best("没").pinyin, "mei2");
  assert.equal(d.toPinyin("走吧"), "zǒu ba");
});

test("find prefers the everyday entry among those with the same reading", () => {
  const d = Dictionary.fromText([
    "國\t国\tGuo2\tsurname Guo",
    "國\t国\tguo2\tcountry; nation; state",
  ].join("\n"));
  assert.equal(d.find("国", "guo2").pinyin, "guo2");
  assert.equal(d.find("国", "Guo2").pinyin, "guo2");
});

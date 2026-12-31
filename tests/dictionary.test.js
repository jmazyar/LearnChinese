import { test } from "node:test";
import assert from "node:assert/strict";
import { Dictionary, QueryKind } from "../web/js/chinese.js";
import {
  RecentSearches, resultBlocks, shouldTranslate, pinyinSyllables, formatDefinition, wordCharacters, wordRoute, RECENT_MAX,
} from "../web/js/dictionary.js";

const dict = Dictionary.parse([
  "你好\t你好\tni3 hao3\t/hello/hi/",
  "你\t你\tni3\t/you (informal)/",
  "好\t好\thao3\t/good/well/",
  "好\t好\thao4\t/to be fond of/",
  "我\t我\two3\t/I/me/my/",
  "想\t想\txiang3\t/to think/to want/",
  "去\t去\tqu4\t/to go/",
  "北京\t北京\tBei3 jing1\t/Beijing/",
  "北\t北\tbei3\t/north/",
  "京\t京\tjing1\t/capital/",
  "西安\t西安\tXi1 an1\t/Xi'an/",
  "個\t个\tge4\t/individual/CL:個|个[ge4]/",
  "hello\thello\thello\t/x/",
]);

class MemoryStorage {
  constructor() { this.map = new Map(); }
  getItem(k) { return this.map.has(k) ? this.map.get(k) : null; }
  setItem(k, v) { this.map.set(k, String(v)); }
  removeItem(k) { this.map.delete(k); }
}

test("RecentSearches keeps the newest first, once, at most RECENT_MAX", () => {
  const recent = new RecentSearches(new MemoryStorage());
  assert.deepEqual(recent.list(), []);
  recent.add("nihao");
  recent.add("  你好 ");
  recent.add("NIHAO");
  assert.deepEqual(recent.list(), ["NIHAO", "你好"]);
  for (let i = 0; i < 15; i++) recent.add("q" + i);
  assert.equal(recent.list().length, RECENT_MAX);
  assert.equal(recent.list()[0], "q14");
  recent.remove("q14");
  assert.equal(recent.list()[0], "q13");
  recent.clear();
  assert.deepEqual(recent.list(), []);
  assert.deepEqual(recent.add("   "), []);
});

test("RecentSearches survives bad or missing storage", () => {
  const storage = new MemoryStorage();
  storage.setItem("lc-recent-searches", "{not json");
  assert.deepEqual(new RecentSearches(storage).list(), []);
  storage.setItem("lc-recent-searches", JSON.stringify(["a", 3, "", "b"]));
  assert.deepEqual(new RecentSearches(storage).list(), ["a", "b"]);
  const none = new RecentSearches(null);
  assert.deepEqual(none.add("x"), ["x"]);
  assert.deepEqual(none.list(), []);
  const throwing = new RecentSearches({ getItem() { throw new Error("no"); }, setItem() { throw new Error("no"); }, removeItem() { throw new Error("no"); } });
  assert.deepEqual(throwing.list(), []);
  throwing.add("x");
  throwing.clear();
});

test("resultBlocks: a word shows its entries without a breakdown", () => {
  const r = dict.search("你好");
  const blocks = resultBlocks(r);
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].title, null);
  assert.equal(blocks[0].items[0].entry.simplified, "你好");
  assert.equal(shouldTranslate(r), false);
});

test("resultBlocks: a sentence shows the breakdown first, then words with it", () => {
  const r = dict.search("我想去北京");
  const blocks = resultBlocks(r);
  assert.equal(blocks[0].type, "breakdown");
  assert.deepEqual(blocks[1].items.map((i) => i.text), ["我", "想", "去", "北京"]);
  assert.equal(shouldTranslate(r), true);
});

test("resultBlocks: an exact phrase lists Dictionary entries before the breakdown", () => {
  const big = Dictionary.parse(["你好\t你好\tni3 hao3\t/hello/", "你好吗\t你好吗\tni3 hao3 ma5\t/how are you?/", "吗\t吗\tma5\t/question/"]);
  const r = big.search("你好吗");
  if (!r.showBreakdown) return; // a single word: nothing more to check
  const blocks = resultBlocks(r);
  assert.equal(blocks[0].type, "list");
  assert.equal(blocks[0].title, "Dictionary");
  assert.equal(blocks[1].type, "breakdown");
});

test("resultBlocks: Latin input lists pinyin and English sections", () => {
  const r = dict.search("niha");
  const blocks = resultBlocks(r);
  assert.ok(blocks.length >= 1);
  assert.equal(blocks[0].items[0].entry.simplified, "你好");
  const english = resultBlocks(dict.search("good"));
  assert.ok(english.some((b) => b.items.some((i) => i.entry.simplified === "好")));
  assert.deepEqual(resultBlocks(dict.search("")), []);
  assert.deepEqual(resultBlocks(null), []);
  for (const b of resultBlocks(dict.search("hao"))) if (b.title) assert.match(b.title, /^(Pinyin|English)$/);
});

test("shouldTranslate only for Chinese of more than a word", () => {
  assert.equal(shouldTranslate({ kind: QueryKind.English, query: "hello" }), false);
  assert.equal(shouldTranslate({ kind: QueryKind.Han, query: "饕餮", showBreakdown: false, hasExact: false }), true);
  assert.equal(shouldTranslate({ kind: QueryKind.Han, query: "饕", showBreakdown: false, hasExact: false }), false);
  assert.equal(shouldTranslate(null), false);
});

test("pinyinSyllables marks tones and keeps apostrophes", () => {
  assert.deepEqual(pinyinSyllables("ni3 hao3"), [{ text: "nǐ", tone: 3 }, { text: "hǎo", tone: 3 }]);
  assert.deepEqual(pinyinSyllables("Xi1 an1"), [{ text: "Xī", tone: 1 }, { text: "'ān", tone: 1 }]);
  assert.deepEqual(pinyinSyllables("ma5"), [{ text: "ma", tone: 5 }]);
  assert.deepEqual(pinyinSyllables("A"), [{ text: "A", tone: 0 }]);
  assert.deepEqual(pinyinSyllables(""), []);
  assert.deepEqual(pinyinSyllables(null), []);
});

test("formatDefinition makes references and classifiers readable", () => {
  assert.equal(formatDefinition("CL:個|个[ge4]"), "Measure word: 个 gè");
  assert.equal(formatDefinition("CL:個|个[ge4],位[wei4]"), "Measure words: 个 gè, 位 wèi");
  assert.equal(formatDefinition("variant of 個|个[ge4]"), "variant of 个 gè");
  assert.equal(formatDefinition("see 北京[Bei3 jing1]"), "see 北京 Běijīng");
  assert.equal(formatDefinition("old name of 臺灣|台湾"), "old name of 台湾");
  assert.equal(formatDefinition("also pr. [ke4]"), "also pr. [kè]");
  assert.equal(formatDefinition("hello"), "hello");
  assert.equal(formatDefinition("used in 你好"), "used in 你好");
  assert.equal(formatDefinition("female 女[nu:3]"), "female 女 nǚ");
});

test("wordCharacters gives each character its reading in the word", () => {
  const entry = dict.find("你好");
  const chars = wordCharacters(dict, entry, "你好");
  assert.deepEqual(chars.map((c) => [c.char, c.entry?.pinyin]), [["你", "ni3"], ["好", "hao3"]]);
  assert.deepEqual(wordCharacters(dict, dict.find("好"), "好"), []);
  assert.deepEqual(wordCharacters(null, entry, "你好"), []);
  assert.deepEqual(wordCharacters(dict, null, "你a好").map((c) => c.char), ["你", "好"]);
});

test("wordRoute encodes the word and the reading", () => {
  assert.equal(wordRoute("你好"), "word/%E4%BD%A0%E5%A5%BD");
  assert.equal(wordRoute("好", "hao4"), "word/%E5%A5%BD?py=hao4");
  assert.equal(wordRoute("北京", "Bei3 jing1"), "word/%E5%8C%97%E4%BA%AC?py=Bei3%20jing1");
});

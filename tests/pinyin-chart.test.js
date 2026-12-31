import { test } from "node:test";
import assert from "node:assert/strict";
import { PinyinChart, PinyinTexts } from "../web/js/pinyin.js";

const spellings = PinyinChart.syllables.map((s) => s.spelling);

test("syllable count is in the expected range", () => {
  assert.ok(spellings.length >= 395 && spellings.length <= 415, `got ${spellings.length}`);
  assert.equal(new Set(spellings).size, spellings.length, "duplicate spellings");
});

test("valid syllables exist", () => {
  for (const s of [
    "zhi", "chi", "shi", "ri", "zi", "ci", "si", "yu", "nü", "lü", "lüe", "nüe", "jue", "qu", "xu",
    "er", "weng", "yi", "wu", "you", "wei", "wen", "yue", "yuan", "yun", "fo", "diu", "dia",
  ]) assert.ok(PinyinChart.isValid(s), `${s} should be valid`);
});

test("invalid syllables are missing", () => {
  for (const s of [
    "bü", "jü", "qü", "xü", "jüe", "yü", "ju:", "nue", "lue", "fong", "fiao", "lo", "ten", "chua",
    "bong", "ri1", "i", "u", "ü", "ui", "iu", "un", "ueng", "jiu:", "go", "ji_",
  ]) assert.ok(!PinyinChart.isValid(s), `${s} should be invalid`);
});

test("alternative ü spellings are accepted", () => {
  assert.equal(PinyinChart.find("lve")?.spelling, "lüe");
  assert.equal(PinyinChart.find("nu:")?.spelling, "nü");
  assert.equal(PinyinChart.find("LVE")?.spelling, "lüe");
  assert.equal(PinyinChart.find("xyz"), null);
});

test("spelling rules", () => {
  assert.equal(PinyinChart.spell("", "i"), "yi");
  assert.equal(PinyinChart.spell("", "ing"), "ying");
  assert.equal(PinyinChart.spell("", "ia"), "ya");
  assert.equal(PinyinChart.spell("", "iu"), "you");
  assert.equal(PinyinChart.spell("", "u"), "wu");
  assert.equal(PinyinChart.spell("", "ui"), "wei");
  assert.equal(PinyinChart.spell("", "un"), "wen");
  assert.equal(PinyinChart.spell("", "ueng"), "weng");
  assert.equal(PinyinChart.spell("", "üan"), "yuan");
  assert.equal(PinyinChart.spell("j", "ü"), "ju");
  assert.equal(PinyinChart.spell("q", "üe"), "que");
  assert.equal(PinyinChart.spell("l", "ü"), "lü");
  assert.equal(PinyinChart.spell("zh", "-i"), "zhi");
});

test("numbered file name uses v for ü", () => {
  assert.equal(PinyinChart.find("nü").numbered(3), "nv3");
  assert.equal(PinyinChart.find("lüe").numbered(4), "lve4");
  assert.equal(PinyinChart.find("ju").numbered(1), "ju1");
});

test("marked forms place tone marks", () => {
  const ma = PinyinChart.find("ma");
  assert.ok(ma);
  assert.deepEqual([1, 2, 3, 4].map((t) => ma.marked(t)), ["mā", "má", "mǎ", "mà"]);
  assert.equal(PinyinChart.find("nü").marked(3), "nǚ");
  assert.equal(PinyinChart.find("liu").marked(4), "liù");
  assert.equal(PinyinChart.find("gui").marked(4), "guì");
  assert.equal(PinyinChart.find("lüe").marked(4), "lüè");
  assert.equal(PinyinChart.find("dou").marked(1), "dōu");
});

test("every initial has syllables", () => {
  for (const i of PinyinChart.INITIALS) assert.ok(PinyinChart.withInitial(i).length > 0, i);
  assert.equal(
    PinyinChart.INITIALS.reduce((n, i) => n + PinyinChart.withInitial(i).length, 0),
    PinyinChart.syllables.length,
  );
});

test("syllables are ordered by initial, then by final", () => {
  const key = (s) => PinyinChart.INITIALS.indexOf(s.initial) * 100 + PinyinChart.FINALS.indexOf(s.final);
  const keys = PinyinChart.syllables.map(key);
  assert.deepEqual(keys, [...keys].sort((a, b) => a - b));
});

test("labels and chart texts", () => {
  assert.equal(PinyinChart.initialLabel(""), "Ø");
  assert.equal(PinyinChart.initialLabel("zh"), "zh");
  assert.equal(PinyinChart.TONE_DESCRIPTIONS.length, 4);
  assert.equal(PinyinTexts.chart.initialHeader(""), "Initial Ø");
  assert.equal(PinyinTexts.chart.sheetSubtitle(PinyinChart.find("yue")), "Initial Ø · final üe");
});

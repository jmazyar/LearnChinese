import { test } from "node:test";
import assert from "node:assert/strict";
import { seededRandom } from "../web/js/util.js";
import {
  PinyinChart, PinyinExample, PinyinGuide, PinyinQuestion, PinyinQuiz, PinyinTexts, ToneTyping, sameExample,
} from "../web/js/pinyin.js";

const audioName = /^[a-z]+[1-5]$/;
const initialGroups = () => PinyinGuide.INITIAL_GROUPS.map((g) => g.sounds.map((s) => s.example));

test("every example is a valid syllable with an audio file name", () => {
  const examples = PinyinGuide.allExamples;
  assert.ok(examples.length > 60);
  for (const e of examples) {
    assert.ok(PinyinChart.isValid(e.spelling), `${e.spelling} should be valid`);
    assert.ok(e.tone >= 1 && e.tone <= 5, `${e.spelling}${e.tone} tone`);
    assert.match(e.numbered, audioName, `${e.numbered} is not a file name`);
    assert.equal(e.numbered, PinyinChart.find(e.spelling).numbered(e.tone));
  }
});

test("ü is written v in file names and marked in text", () => {
  const green = PinyinExample("lü", 4);
  assert.equal(green.numbered, "lv4");
  assert.equal(green.marked, "lǜ");
  assert.deepEqual(PinyinGuide.TONES.map((t) => t.example.marked), ["mā", "má", "mǎ", "mà", "ma"]);
});

test("initials cover the chart and examples use their initial", () => {
  const sounds = PinyinGuide.INITIAL_GROUPS.flatMap((g) => g.sounds);
  assert.deepEqual(sounds.map((s) => s.letter), [...PinyinChart.INITIALS.filter((i) => i !== ""), "y", "w"]);
  for (const s of sounds.filter((s) => !["y", "w"].includes(s.letter))) {
    assert.equal(PinyinChart.find(s.example.spelling).initial, s.letter);
  }
  // Aspirated pairs carry a note on both members.
  for (const letter of ["b", "p", "d", "t", "g", "k", "j", "q", "zh", "ch", "z", "c"]) {
    assert.ok(sounds.find((s) => s.letter === letter).note !== "", `${letter} needs a note`);
  }
});

test("finals cover the chart and examples use their final", () => {
  const sounds = PinyinGuide.FINAL_GROUPS.flatMap((g) => g.sounds);
  const letters = sounds.map((s) => s.letter);
  assert.deepEqual(new Set(letters), new Set(PinyinChart.FINALS.filter((f) => f !== "-i")));
  assert.equal(new Set(letters).size, sounds.length);
  for (const s of sounds) assert.equal(PinyinChart.find(s.example.spelling).final, s.letter);
});

test("zero initial spellings", () => {
  const map = new Map(PinyinGuide.zeroInitialSpellings);
  assert.equal(map.get("i"), "yi");
  assert.equal(map.get("iu"), "you");
  assert.equal(map.get("u"), "wu");
  assert.equal(map.get("ui"), "wei");
  assert.equal(map.get("ü"), "yu");
  assert.equal(map.get("üan"), "yuan");
  assert.ok(!map.has("a"));
});

test("quiz questions have four distinct options including the answer", () => {
  const groups = initialGroups();
  for (let seed = 0; seed < 200; seed++) {
    const q = PinyinQuiz.question(groups, seededRandom(seed));
    assert.equal(q.options.length, PinyinQuiz.OPTIONS);
    assert.equal(new Set(q.options.map((o) => o.marked)).size, 4);
    assert.ok(q.options.some((o) => q.isCorrect(o)));
    assert.equal(q.options.filter((o) => q.isCorrect(o)).length, 1);
  }
});

test("quiz distractors come from the same group first", () => {
  const curled = PinyinGuide.INITIAL_GROUPS.find((g) => g.title === "Tongue curled").sounds.map((s) => s.example);
  const groups = initialGroups();
  let asked = 0;
  for (let seed = 0; seed < 200; seed++) {
    const q = PinyinQuiz.question(groups, seededRandom(seed));
    if (curled.some((e) => sameExample(e, q.answer))) {
      asked++;
      assert.deepEqual(new Set(q.options), new Set(curled));
    }
  }
  assert.ok(asked > 0, "no seed asked a curled-tongue syllable");
});

test("quiz works with small pools", () => {
  const q = PinyinQuiz.question([[PinyinExample("ma", 1), PinyinExample("ba", 1)]], seededRandom(1));
  assert.equal(q.options.length, 2);
});

test("quiz needs two different examples", () => {
  assert.throws(() => PinyinQuiz.question([[PinyinExample("ma", 1), PinyinExample("ma", 1, "妈")]], seededRandom(1)));
});

test("quiz answers vary with the seed", () => {
  const answers = new Set();
  for (let seed = 0; seed < 50; seed++) answers.add(PinyinQuiz.question(initialGroups(), seededRandom(seed)).answer.marked);
  assert.ok(answers.size > 10);
});

test("tone question offers the four tones of one syllable", () => {
  for (let seed = 0; seed < 50; seed++) {
    const q = PinyinQuiz.toneQuestion(PinyinGuide.TONE_QUIZ_SPELLINGS, seededRandom(seed));
    assert.deepEqual(q.options.map((o) => o.tone), [1, 2, 3, 4]);
    assert.equal(new Set(q.options.map((o) => o.spelling)).size, 1);
    assert.ok(q.options.includes(q.answer));
    assert.ok(PinyinGuide.TONE_QUIZ_SPELLINGS.every((s) => PinyinChart.isValid(s)));
  }
});

test("wrong choice is not correct", () => {
  const q = PinyinQuestion(PinyinExample("ma", 1), [PinyinExample("ma", 1), PinyinExample("ma", 3)]);
  assert.ok(q.isCorrect(PinyinExample("ma", 1, "妈")));
  assert.ok(!q.isCorrect(PinyinExample("ma", 3)));
});

test("tone typing examples convert to their marked form", async () => {
  assert.ok(ToneTyping.EXAMPLES.length >= 6);
  for (const e of ToneTyping.EXAMPLES) {
    assert.equal(ToneTyping.convert(e.typed), e.marked, e.typed);
    const tokens = [...e.typed.matchAll(/[A-Za-zÜü:]+[0-5]/g)].length;
    const syllables = ToneTyping.syllables(e.typed);
    assert.equal(syllables.length, tokens, `${e.typed} should be all valid syllables`);
    for (const s of syllables) assert.match(s, audioName, `${s} is not a file name`);
  }
});

// Without an apostrophe, the plain converter of chinese.js agrees (skipped until that module exists).
test("tone typing agrees with Pinyin.toMarked", async (t) => {
  let Pinyin;
  try {
    ({ Pinyin } = await import("../web/js/chinese.js"));
  } catch {
    t.skip("web/js/chinese.js is not there yet");
    return;
  }
  for (const e of ToneTyping.EXAMPLES.filter((e) => !e.marked.includes("'"))) {
    assert.equal(Pinyin.toMarked(e.typed), e.marked);
  }
});

test("tone typing handles neutral, ü and apostrophe", () => {
  assert.equal(ToneTyping.convert("ma0"), "ma");
  assert.equal(ToneTyping.convert("ma5"), "ma");
  assert.equal(ToneTyping.convert("ma"), "ma");
  assert.equal(ToneTyping.convert("lv4"), "lǜ");
  assert.equal(ToneTyping.convert("lu:4"), "lǜ");
  assert.equal(ToneTyping.convert("nv3"), "nǚ");
  assert.equal(ToneTyping.convert("lu:e4"), "lüè");
  assert.equal(ToneTyping.convert("ju4"), "jù");
  assert.equal(ToneTyping.convert("ni3hao3"), "nǐhǎo");
  assert.equal(ToneTyping.convert("gui4 liu4 dou1"), "guì liù dōu");
  assert.equal(ToneTyping.convert("xi1an1"), "xī'ān");
  assert.equal(ToneTyping.convert("xi1 an1"), "xī ān");
  assert.deepEqual(ToneTyping.syllables("Ni3hao3"), ["ni3", "hao3"]);
  assert.deepEqual(ToneTyping.syllables("nü3 ma0 qx4"), ["nv3", "ma5"]);
});

test("tone typing keeps capitals and other text", () => {
  assert.equal(ToneTyping.convert("Ni3 hao3!"), "Nǐ hǎo!");
  assert.equal(ToneTyping.convert("Xi1An1"), "Xī'Ān");
  assert.equal(ToneTyping.convert(""), "");
  assert.deepEqual(ToneTyping.syllables(""), []);
});

test("tone typing rules are part of the guide", () => {
  assert.ok(PinyinGuide.TONE_TYPING_RULES.length >= 5);
  const all = PinyinGuide.allExamples;
  assert.ok(PinyinGuide.TONE_TYPING_RULES.flatMap((r) => r.examples).every((e) => all.some((a) => sameExample(a, e))));
});

test("guide texts", () => {
  const { guide, toneTyping } = PinyinTexts;
  assert.equal(guide.chartLink.text(), `All ${PinyinChart.syllables.length} syllables. Tap one to hear its four tones.`);
  assert.equal(guide.quiz.wrong("mā"), "It was mā. Tap any option to compare.");
  assert.equal(toneTyping.toneBadge(PinyinGuide.TONES[4]), "5 / 0");
  assert.equal(toneTyping.toneDetail(PinyinGuide.TONES[2]), `Pitch 214 · ${PinyinGuide.TONES[2].description}`);
  assert.equal(ToneTyping.convert(toneTyping.initialInput), "nǐ hǎo");
});

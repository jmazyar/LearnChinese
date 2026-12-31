import { test } from "node:test";
import assert from "node:assert/strict";
import { characterMatches, courseCharacters, hanCharacters, neighbours, toneOfMark, toneRuns } from "../web/js/characters.js";
import { Word } from "../web/js/review.js";

test("toneOfMark reads the tone of a marked vowel", () => {
  assert.equal(toneOfMark("ā"), 1);
  assert.equal(toneOfMark("é"), 2);
  assert.equal(toneOfMark("ǚ"), 3);
  assert.equal(toneOfMark("Ò"), 4);
  assert.equal(toneOfMark("a"), 0);
  assert.equal(toneOfMark("ü"), 0);
});

test("toneRuns splits pinyin into coloured vowels and plain runs", () => {
  assert.deepEqual(toneRuns("nǐ hǎo"), [
    { text: "n", tone: 0 }, { text: "ǐ", tone: 3 }, { text: " h", tone: 0 }, { text: "ǎ", tone: 3 }, { text: "o", tone: 0 },
  ]);
  assert.deepEqual(toneRuns("ma"), [{ text: "ma", tone: 0 }]);
  assert.deepEqual(toneRuns(""), []);
  assert.deepEqual(toneRuns(null), []);
});

test("hanCharacters keeps distinct Han characters in order", () => {
  assert.deepEqual(hanCharacters("你好，你们! abc"), ["你", "好", "们"]);
  assert.deepEqual(hanCharacters(""), []);
});

const levels = [
  { level: { id: "a", title: "A" }, words: [Word("你好", "nǐ hǎo", "hello"), Word("你", "nǐ", "you"), Word("好", "hǎo", "good")] },
  { level: { id: "b", title: "B" }, words: [Word("你们", "nǐmen", "you (plural)")] },
  { level: { id: "c", title: "C" }, words: [Word("好", "hǎo", "good")] },
];

test("courseCharacters lists each character once, at its first level, with its words", () => {
  const out = courseCharacters(levels);
  assert.deepEqual(out.map((l) => l.level.id), ["a", "b"], "levels without new characters are left out");
  assert.deepEqual(out[0].chars.map((c) => c.char), ["你", "好"]);
  assert.deepEqual(out[1].chars.map((c) => c.char), ["们"]);
  const ni = out[0].chars[0];
  assert.equal(ni.pinyin, "nǐ");
  assert.equal(ni.english, "you");
  assert.deepEqual(ni.words.map((w) => w.hanzi), ["你好", "你", "你们"]);
  assert.equal(out[1].chars[0].pinyin, null, "unknown until the dictionary fills it in");
  assert.deepEqual(out[0].chars[1].words.map((w) => w.hanzi), ["你好", "好"], "a word is listed once");
});

test("characterMatches finds characters by hanzi, pinyin and meaning", () => {
  const [ni, hao] = courseCharacters(levels)[0].chars;
  assert.ok(characterMatches(ni, ""));
  assert.ok(characterMatches(ni, "你"));
  assert.ok(characterMatches(ni, "你们"), "each character of a typed word");
  assert.ok(!characterMatches(hao, "你"));
  assert.ok(characterMatches(hao, "hao"));
  assert.ok(characterMatches(hao, "Ha"));
  assert.ok(characterMatches(hao, "hǎo"));
  assert.ok(characterMatches(hao, "hao3"));
  assert.ok(!characterMatches(hao, "hao4"));
  assert.ok(!characterMatches(hao, "hào"));
  assert.ok(characterMatches(hao, "good"));
  assert.ok(characterMatches(ni, "plural"), "the meanings of its words");
  assert.ok(!characterMatches(ni, "xyz"));
});

test("neighbours gives the previous and next character", () => {
  assert.deepEqual(neighbours(["a", "b", "c"], "b"), { previous: "a", next: "c" });
  assert.deepEqual(neighbours(["a", "b", "c"], "a"), { previous: null, next: "b" });
  assert.deepEqual(neighbours(["a", "b", "c"], "c"), { previous: "b", next: null });
  assert.deepEqual(neighbours(["a"], "z"), { previous: null, next: null });
});

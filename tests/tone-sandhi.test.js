import { test } from "node:test";
import assert from "node:assert/strict";
import { Clip, SpokenSyllable, ToneSandhi, pronunciationPlan } from "../web/js/chinese.js";

const sandhi = (chars, pinyin) => ToneSandhi.forWord(pinyin.split(" "), chars).join(" ");

test("3rd tone before 3rd becomes 2nd", () => {
  assert.equal(sandhi("你好", "ni3 hao3"), "ni2 hao3");
  assert.equal(sandhi("很好", "hen3 hao3"), "hen2 hao3");
  // Flat rule for runs (teaching simplification): all but the last 3rd tone become 2nd.
  assert.equal(sandhi("我也很好", "wo3 ye3 hen3 hao3"), "wo2 ye2 hen2 hao3");
  assert.equal(ToneSandhi.forWord(["ni3", "hao3"]).join(" "), "ni2 hao3");
});

test("the neutral tone breaks a 3rd-tone run and stays", () => {
  assert.equal(sandhi("你们", "ni3 men5"), "ni3 men5");
  assert.equal(sandhi("姐姐", "jie3 jie5"), "jie3 jie5");
});

test("不 before a 4th tone", () => {
  assert.equal(sandhi("不是", "bu4 shi4"), "bu2 shi4");
  assert.equal(sandhi("不好", "bu4 hao3"), "bu4 hao3");
  assert.equal(sandhi("不来", "bu4 lai2"), "bu4 lai2");
  // 部分 is not 不: needs the character.
  assert.equal(sandhi("部分", "bu4 fen4"), "bu4 fen4");
});

test("一 changes by the following tone", () => {
  assert.equal(sandhi("一个", "yi1 ge4"), "yi2 ge4");
  assert.equal(sandhi("一天", "yi1 tian1"), "yi4 tian1");
  assert.equal(sandhi("一起", "yi1 qi3"), "yi4 qi3");
  assert.equal(sandhi("一年", "yi1 nian2"), "yi4 nian2");
});

test("一 stays 1st tone at the end, in ordinals and in numbers", () => {
  assert.equal(sandhi("一", "yi1"), "yi1");
  assert.equal(sandhi("第一", "di4 yi1"), "di4 yi1");
  assert.equal(sandhi("十一", "shi2 yi1"), "shi2 yi1");
  assert.equal(sandhi("一十", "yi1 shi2"), "yi1 shi2");
  assert.equal(sandhi("一二三", "yi1 er4 san1"), "yi1 er4 san1");
  assert.equal(sandhi("第一次", "di4 yi1 ci4"), "di4 yi1 ci4");
});

test("一 at the end of a word stays across words", () => {
  const words = [ToneSandhi.syllablesOf("统一", "tong3 yi1"), ToneSandhi.syllablesOf("中国", "Zhong1 guo2")];
  assert.deepEqual(ToneSandhi.forPhrase(words), [["tong3", "yi1"], ["Zhong1", "guo2"]]);
});

test("rules apply across words", () => {
  const words = [ToneSandhi.syllablesOf("我", "wo3"), ToneSandhi.syllablesOf("不", "bu4"), ToneSandhi.syllablesOf("是", "shi4")];
  assert.deepEqual(ToneSandhi.forPhrase(words), [["wo3"], ["bu2"], ["shi4"]]);
});

test("syllablesOf drops non-syllables and aligns characters", () => {
  assert.deepEqual(ToneSandhi.syllablesOf("你好", "ni3 hao3"), [SpokenSyllable("ni3", "你"), SpokenSyllable("hao3", "好")]);
  assert.deepEqual(ToneSandhi.syllablesOf("马克思", "Ma3 ke4"), [SpokenSyllable("Ma3", null), SpokenSyllable("ke4", null)]);
  assert.deepEqual(ToneSandhi.syllablesOf("A·波", "A1 · bo1"), [SpokenSyllable("A1", "A"), SpokenSyllable("bo1", "波")]);
});

test("the plan uses word recordings, else sandhi syllables, and skips unknown text", () => {
  const plan = pronunciationPlan(
    [["你好", "ni3 hao3"], ["，", null], ["我", "wo3"], ["很好", "hen3 hao3"], ["OK", null]],
    (t) => t === "很好",
  );
  assert.deepEqual(plan, [Clip.Syllable("ni2"), Clip.Syllable("hao3"), Clip.Syllable("wo2"), Clip.Word("很好")]);
});

test("the plan is empty without known words", () => {
  assert.deepEqual(pronunciationPlan([["hello", null]], () => true), []);
});

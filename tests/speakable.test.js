import { test } from "node:test";
import assert from "node:assert/strict";
import { Clip, Dictionary, Speakable } from "../web/js/chinese.js";

const { Plain, Hanzi, PinyinWord } = Speakable;

test("characters take their reading from brackets or adjacent pinyin", () => {
  const text = "Most characters combine parts. 妈 (mā, mother) = 女 woman + 马 mǎ.";
  assert.deepEqual(Speakable.parse(text), [
    Plain("Most characters combine parts. "),
    Hanzi("妈", ["ma1"]),
    Plain(" ("),
    PinyinWord("mā", ["ma1"], true),
    Plain(", mother) = "),
    Hanzi("女"),
    Plain(" woman + "),
    Hanzi("马", ["ma3"]),
    Plain(" "),
    PinyinWord("mǎ", ["ma3"], true),
    Plain("."),
  ]);
});

test("tone-marked pinyin is speakable but English is not", () => {
  assert.deepEqual(
    Speakable.parse("mā and mǎ are different words"),
    [PinyinWord("mā", ["ma1"]), Plain(" and "), PinyinWord("mǎ", ["ma3"]), Plain(" are different words")],
  );
  assert.deepEqual(
    Speakable.parse("中国 is Zhōngguó"),
    [Hanzi("中国"), Plain(" is "), PinyinWord("Zhōngguó", ["zhong1", "guo2"])],
  );
});

test("a question is one piece with its mark", () => {
  assert.deepEqual(Speakable.parse("你多大？ “How old are you?”"), [Hanzi("你多大？"), Plain(" “How old are you?”")]);
});

test("patterns split into their parts", () => {
  assert.deepEqual(
    Speakable.parse("太 + adjective + 了: 太贵了！"),
    [Hanzi("太"), Plain(" + adjective + "), Hanzi("了"), Plain(": "), Hanzi("太贵了！")],
  );
  assert.deepEqual(Speakable.parse("the frame 快…了"), [Plain("the frame "), Hanzi("快"), Plain("…"), Hanzi("了")]);
});

test("text without Chinese or tones is plain", () => {
  const text = "Pinyin is not English spelling: x sounds close to “sh” and zh to “j”, b like p.";
  assert.deepEqual(Speakable.parse(text), [Plain(text)]);
  assert.ok(!Speakable.hasSpeakable(text));
  assert.deepEqual(Speakable.parse(""), []);
});

test("full-width punctuation", () => {
  // A comma between characters joins a sentence; 。 ends it; 、 separates.
  assert.deepEqual(Speakable.parse("你好，我叫小明。我是学生。"), [Hanzi("你好，我叫小明。"), Hanzi("我是学生。")]);
  assert.deepEqual(Speakable.parse("妈、马"), [Hanzi("妈"), Plain("、"), Hanzi("马")]);
  assert.deepEqual(
    Speakable.parse("你好（nǐ hǎo）"),
    [Hanzi("你好", ["ni3", "hao3"]), Plain("（"), PinyinWord("nǐ hǎo", ["ni3", "hao3"], true), Plain("）")],
  );
  // A comma before Latin text is not part of the piece.
  assert.deepEqual(Speakable.parse("好， ok"), [Hanzi("好"), Plain("， ok")]);
});

test("a reading needs a matching syllable count", () => {
  assert.deepEqual(
    Speakable.parse("不客气 bú kèqi"),
    [Hanzi("不客气", ["bu2", "ke4", "qi5"]), Plain(" "), PinyinWord("bú kèqi", ["bu2", "ke4", "qi5"], true)],
  );
  assert.deepEqual(Speakable.parse("你好 hǎo"), [Hanzi("你好"), Plain(" "), PinyinWord("hǎo", ["hao3"])]);
});

test("pinyin syllables", () => {
  assert.deepEqual(Speakable.syllables("Zhōngguó"), ["zhong1", "guo2"]);
  assert.deepEqual(Speakable.syllables("Xī'ān"), ["xi1", "an1"]);
  assert.deepEqual(Speakable.syllables("dàngāo"), ["dan4", "gao1"]);
  assert.deepEqual(Speakable.syllables("bàba"), ["ba4", "ba5"]);
  assert.deepEqual(Speakable.syllables("nǚ"), ["nv3"]);
  assert.deepEqual(Speakable.syllables("zhèr"), ["zhe4"]);
  assert.deepEqual(Speakable.syllables("ni3hao3"), ["ni3", "hao3"]);
  assert.deepEqual(Speakable.syllables("lv4"), ["lv4"]);
  assert.deepEqual(Speakable.syllables("ā"), ["a1"]);
  assert.equal(Speakable.syllables("ma"), null); // no tone
  assert.equal(Speakable.syllables("café"), null);
  assert.equal(Speakable.syllables("3rd"), null);
  assert.equal(Speakable.syllables("mp3"), null);
  assert.equal(Speakable.syllables(""), null);
});

test("clips prefer recordings, then the reading, then the dictionary", () => {
  const dictionary = Dictionary.parse(["中國\t中国\tZhong1 guo2\t/China/", "好\t好\thao3\t/good/"]);
  const recorded = new Set(["你多大？"]);
  assert.deepEqual(Speakable.clips(Hanzi("你多大？"), dictionary, (t) => recorded.has(t)), [Clip.Word("你多大？")]);
  assert.deepEqual(Speakable.clips(Hanzi("你好", ["ni3", "hao3"]), null, () => false), [Clip.Syllable("ni2"), Clip.Syllable("hao3")]);
  assert.deepEqual(
    Speakable.clips(Hanzi("中国"), dictionary, () => false),
    [Clip.Syllable("Zhong1"), Clip.Syllable("guo2")], // CC-CEDICT capitals; file names are lowercased
  );
  assert.deepEqual(Speakable.clips(Hanzi("中国"), null, () => false), []);
  assert.deepEqual(Speakable.clips(PinyinWord("mā", ["ma1"]), null, () => false), [Clip.Syllable("ma1")]);
  assert.deepEqual(Speakable.clips(Plain("hi"), dictionary, () => true), []);
  assert.ok(Speakable.hasSpeakable("mā"));
});

test("a Chinese piece without its own recording can use the recording of its characters", () => {
  assert.deepEqual(Speakable.clips(Hanzi("你多大？"), null, (t) => t === "你多大"), [Clip.Word("你多大")]);
});

test("span and clip shapes", () => {
  assert.deepEqual(Plain("x"), { kind: "plain", text: "x" });
  assert.deepEqual(Hanzi("好"), { kind: "hanzi", text: "好", pinyin: null });
  assert.deepEqual(PinyinWord("mā", ["ma1"]), { kind: "pinyin", text: "mā", syllables: ["ma1"], isReading: false });
  assert.deepEqual(Clip.Word("好"), { kind: "word", text: "好" });
  assert.deepEqual(Clip.Syllable("hao3"), { kind: "syllable", numbered: "hao3" });
});

// Pure helpers of the Stories screens (StoryView in web/js/stories.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { Story, StoryPlayback, StoryView, StoriesTexts } from "../web/js/stories.js";

const entry = (pinyinMarked, definitions) => ({ pinyinMarked, definitions });
const word = (text) => ({ text, entry: entry("x", ["d"]) });
const plain = (text) => ({ text, entry: null });
const texts = (runs) => runs.map((run) => run.map((s) => s.text).join("|"));

test("speakers: first speaker on the left, the next on the right, alternating", () => {
  const story = Story({ id: "a", title: "A", lines: [], speakers: [{ name: "甲", emoji: "" }, { name: "乙", emoji: "" }, { name: "丙", emoji: "" }] });
  const map = StoryView.speakers(story);
  assert.deepEqual([...map.keys()], ["甲", "乙", "丙"]);
  assert.deepEqual([...map.values()].map((v) => v.right), [false, true, false]);
  assert.equal(map.get("乙").index, 1);
});

test("meaning and word: up to three definitions joined", () => {
  const e = entry("nǐ hǎo", ["hello", "hi", "how are you", "fourth"]);
  assert.equal(StoryView.meaning(e), ["hello", "hi", "how are you"].slice(0, StoriesTexts.word.definitions).join("; "));
  assert.deepEqual(StoryView.word("你好", e), { hanzi: "你好", pinyin: "nǐ hǎo", english: "hello; hi; how are you", image: null });
  assert.equal(StoryView.word("么", entry("me", [])).english, null);
});

test("runs: punctuation sticks to its word", () => {
  assert.deepEqual(texts(StoryView.runs([word("你好"), plain("！"), word("你"), word("叫"), word("名字"), plain("？")])),
    ["你好|！", "你", "叫", "名字|？"]);
  assert.deepEqual(texts(StoryView.runs([plain("“"), word("好"), plain("”，"), word("我")])), ["“|好|”，", "我"]);
  assert.deepEqual(texts(StoryView.runs([word("书"), plain("《"), word("红楼梦"), plain("》。")])), ["书", "《|红楼梦|》。"]);
  assert.deepEqual(texts(StoryView.runs([plain("Anna "), word("说"), plain("：“")])), ["Anna ", "说|：", "“"]);
  assert.deepEqual(texts(StoryView.runs([plain("。")])), ["。"]);
  assert.deepEqual(StoryView.runs([]), []);
});

test("awaitPlayback: waits for the grace time, then two idle polls", async () => {
  const slept = [];
  const busy = [true, true, false, true, false, false];
  const audio = { get isBusy() { return busy.length ? busy.shift() : false; } };
  await StoryView.awaitPlayback(audio, () => false, async (ms) => { slept.push(ms); });
  assert.equal(slept[0], StoryPlayback.START_GRACE_MS);
  assert.equal(slept.length, 1 + 6);
});

test("awaitPlayback: stops at MAX_LINE_MS and when cancelled", async () => {
  let polls = 0;
  await StoryView.awaitPlayback({ isBusy: true }, () => false, async () => { polls++; });
  assert.equal(polls, 1 + Math.ceil((StoryPlayback.MAX_LINE_MS - StoryPlayback.START_GRACE_MS) / StoryPlayback.POLL_MS));
  polls = 0;
  await StoryView.awaitPlayback({ isBusy: true }, () => polls >= 3, async () => { polls++; });
  assert.equal(polls, 3);
});

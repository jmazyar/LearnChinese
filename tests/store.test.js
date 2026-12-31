import { test } from "node:test";
import assert from "node:assert/strict";
import { Store } from "../web/js/store.js";

class MemoryStorage {
  constructor(initial = {}) { this.data = { ...initial }; }
  getItem(k) { return k in this.data ? this.data[k] : null; }
  setItem(k, v) { this.data[k] = String(v); }
}

const DAY = 20000;

test("reads the format of the Kotlin web app", () => {
  const stored = JSON.stringify({
    completed_lessons: ["ss", ["greetings-1", "numbers-1"]],
    xp: ["i", 120],
    streak: ["i", 4],
    last_day: ["s", "2024-10-04"], // epoch day 20000
    text_scale: ["f", 1.3],
    sound_effects: ["b", false],
    review_deck: ["s", JSON.stringify([{ word: { hanzi: "你好", pinyin: "nǐ hǎo", english: "hello" }, box: 2, due: 20001 }])],
    saved_words: ["s", JSON.stringify([{ hanzi: "猫", english: "cat" }])],
    junk: ["?", 1],
  });
  const store = new Store(new MemoryStorage({ progress: stored }), () => DAY);
  const s = store.get();
  assert.deepEqual([...s.completed], ["greetings-1", "numbers-1"]);
  assert.equal(s.xp, 120);
  assert.equal(s.streak, 4);
  assert.equal(s.textScale, 1.3);
  assert.equal(s.soundOn, false);
  assert.equal(s.unlockAll, false);
  assert.equal(s.deck.get("你好").box, 2);
  assert.equal(s.saved.get("猫").english, "cat");
});

test("a streak older than yesterday counts as zero", () => {
  const store = new Store(new MemoryStorage({ progress: JSON.stringify({ streak: ["i", 9], last_day: ["s", "2024-10-01"] }) }), () => DAY);
  assert.equal(store.get().streak, 0);
});

test("completing lessons adds XP, grows the streak and learns words", () => {
  let today = DAY;
  const storage = new MemoryStorage();
  const store = new Store(storage, () => today);
  let calls = 0;
  store.subscribe(() => calls++);
  store.completeLesson("a", 10, [{ hanzi: "一", pinyin: "yī", english: "one" }]);
  assert.equal(store.get().xp, 10);
  assert.equal(store.get().streak, 1);
  assert.ok(store.get().completed.has("a"));
  assert.ok(store.get().deck.has("一"));
  today++;
  store.completeReview(5);
  assert.equal(store.get().streak, 2);
  assert.equal(store.get().xp, 15);
  assert.equal(calls, 2);
  // Saved in the shared format, so a reload reads the same values.
  const again = new Store(storage, () => today);
  assert.equal(again.get().xp, 15);
  assert.equal(JSON.parse(storage.data.progress).xp[0], "i");
});

test("sessions, saved words, settings and tips", () => {
  const store = new Store(new MemoryStorage(), () => DAY);
  store.writeSession("x", JSON.stringify({ version: 1, total: 4, done: 2, queue: [], history: [] }));
  store.writeSession("x", null);
  assert.equal(store.savedSession("x"), null);
  store.setSaved({ hanzi: "书", english: "book" }, true);
  assert.ok(store.get().saved.has("书"));
  assert.ok(store.get().deck.has("书"));
  store.setSaved({ hanzi: "书" }, false);
  assert.ok(!store.get().saved.has("书"));
  assert.ok(store.get().deck.has("书"), "unsaving keeps the review card");
  store.setTextScale(5);
  assert.equal(store.get().textScale, 1.75);
  store.setUnlockAll(true);
  assert.equal(store.get().unlockAll, true);
  store.markTipSeen("Choice");
  assert.ok(store.get().seenTips.has("Choice"));
  store.resetTips();
  assert.equal(store.get().seenTips.size, 0);
  store.markStoryFinished("s1");
  assert.ok(store.get().finishedStories.has("s1"));
});

test("recordAnswer ignores words not in the deck", () => {
  const store = new Store(new MemoryStorage(), () => DAY);
  let calls = 0;
  store.subscribe(() => calls++);
  store.recordAnswer(["不在"], true);
  assert.equal(calls, 0);
});

test("backup and restore", () => {
  const a = new Store(new MemoryStorage(), () => DAY);
  a.completeLesson("a", 10);
  const text = a.exportText();
  const b = new Store(new MemoryStorage(), () => DAY);
  assert.equal(b.importText("not json"), false);
  assert.equal(b.importText(JSON.stringify({ x: 1 })), false);
  assert.equal(b.importText(text), true);
  assert.equal(b.get().xp, 10);
});

test("writing an unchanged lesson run neither saves nor notifies", () => {
  const storage = new MemoryStorage();
  const store = new Store(storage, () => DAY);
  let changes = 0;
  store.subscribe(() => changes++);
  store.writeSession("x", null);
  assert.equal(changes, 0, "nothing to clear");
  assert.equal(storage.getItem("progress"), null);
  store.writeSession("x", "{}");
  store.writeSession("x", "{}");
  assert.equal(changes, 1);
});

test("unchanged values are not decoded again", () => {
  const store = new Store(new MemoryStorage(), () => DAY);
  store.setSaved({ hanzi: "猫", pinyin: "māo", english: "cat", image: null }, true);
  const before = store.get();
  store.setSoundOn(false);
  const after = store.get();
  assert.notEqual(before, after);
  assert.equal(after.deck, before.deck, "the deck is reused while its text is the same");
  assert.equal(after.saved, before.saved);
  store.recordAnswer(["猫"], true);
  assert.notEqual(store.get().deck, before.deck);
  assert.equal(store.get().deck.get("猫").box, 1);
});

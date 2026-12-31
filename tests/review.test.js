import { test } from "node:test";
import assert from "node:assert/strict";
import {
  REVIEW_LESSON_ID, ReviewBuilder, ReviewCard, SAVED_LESSON_ID, SavedWords, Scheduler, Word,
  decodeDeck, decodeReviewCard, encodeDeck,
} from "../web/js/review.js";
import { EpochDays, emojiFileName, seededRandom } from "../web/js/util.js";

const today = 20_000;
const word = (h) => Word(h, null, `meaning of ${h}`);
const cardOf = (h, due, box = 0, lapses = 0) => ReviewCard(word(h), { box, due, lapses });

test("intervals grow with correct answers", () => {
  let card = cardOf("好", today);
  let day = today;
  const intervals = [];
  for (let i = 0; i < 7; i++) {
    card = Scheduler.answer(card, true, day);
    intervals.push(card.interval);
    assert.equal(card.due, day + card.interval);
    day = card.due;
  }
  assert.deepEqual(intervals.slice(0, 5), [1, 3, 7, 16, 35]);
  for (let i = 1; i < intervals.length; i++) assert.ok(intervals[i] > intervals[i - 1], `intervals ${intervals}`);
});

test("a correct answer before the due day does not promote", () => {
  const card = cardOf("好", today + 3, 2);
  assert.deepEqual(Scheduler.answer(card, true, today), card);
});

test("a lapse resets to one day", () => {
  const card = ReviewCard(word("好"), { box: 4, interval: 16, due: today });
  const after = Scheduler.answer(card, false, today);
  assert.equal(after.box, 0);
  assert.equal(after.interval, 1);
  assert.equal(after.due, today + 1);
  assert.equal(after.lapses, 1);
  assert.ok(after.ease < card.ease);
  // After a lapse, the ladder starts again from 1 day.
  assert.equal(Scheduler.answer(after, true, today + 1).interval, 1);
  assert.equal(card.box, 4, "the input card is not changed");
});

test("learn adds new words due tomorrow and keeps old ones", () => {
  const old = cardOf("你", today - 5, 3);
  const input = new Map([["你", old]]);
  const deck = Scheduler.learn(input, [word("你"), word("好")], today);
  assert.deepEqual(deck.get("你"), old);
  assert.equal(deck.get("好").due, today + 1);
  assert.equal(input.size, 1, "the input deck is not changed");
});

test("record ignores words not in the deck", () => {
  const deck = new Map([["你", cardOf("你", today)]]);
  const after = Scheduler.record(deck, ["你", "我"], false, today);
  assert.deepEqual([...after.keys()], ["你"]);
  assert.equal(after.get("你").lapses, 1);
  assert.equal(deck.get("你").lapses, 0, "the input deck is not changed");
});

test("due selection is most overdue first", () => {
  const deck = [cardOf("a", today), cardOf("b", today - 10), cardOf("c", today + 1), cardOf("d", today - 3)];
  assert.deepEqual(Scheduler.due(deck, today).map((c) => c.word.hanzi), ["b", "d", "a"]);
  assert.equal(Scheduler.dueCount(deck, today), 3);
  assert.equal(Scheduler.dueCount(new Map(deck.map((c) => [c.word.hanzi, c])).values(), today), 3);
});

test("a session is capped and falls back to the weakest", () => {
  const many = Array.from({ length: 30 }, (_, i) => cardOf(`w${i + 1}`, today - (i + 1)));
  const session = Scheduler.session(many, today);
  assert.equal(session.length, Scheduler.SESSION_SIZE);
  assert.equal(session[0].word.hanzi, "w30");

  const notDue = [cardOf("strong", today + 30, 5), cardOf("weak", today + 1, 0, 2), cardOf("mid", today + 7, 2)];
  assert.deepEqual(Scheduler.session(notDue, today).map((c) => c.word.hanzi), ["weak", "mid", "strong"]);
});

test("tested words per exercise type", () => {
  assert.deepEqual(Scheduler.testedWords({ type: "choice", prompt: "好", options: ["good", "bad"], answer: 0 }), ["好"]);
  assert.deepEqual(Scheduler.testedWords({ type: "choice", prompt: "good", options: ["你", "好"], answer: 1 }), ["好"]);
  assert.deepEqual(Scheduler.testedWords({ type: "listen", speak: "好", options: ["好"], answer: 0 }), ["好"]);
  assert.deepEqual(Scheduler.testedWords({ type: "write", character: "好" }), ["好"]);
  assert.deepEqual(Scheduler.testedWords({ type: "arrange", english: "I'm good", answer: ["我", "好"] }), ["我", "好"]);
  assert.deepEqual(Scheduler.testedWords({ type: "tone", pinyin: "hao3", hanzi: " 好 " }), ["好"]);
  assert.deepEqual(Scheduler.testedWords({ type: "tone", pinyin: "hao3" }), []);
});

test("wordsOf takes intro cards with a word and a meaning", () => {
  const lesson = {
    id: "x", title: "X", exercises: [],
    intro: [
      { hanzi: " 好 ", pinyin: "hǎo", english: "good", image: "👍" },
      { hanzi: "好", english: "again" },
      { hanzi: "你", english: " " },
      { note: "tip" },
      { hanzi: "我", english: "I" },
    ],
  };
  assert.deepEqual(Scheduler.wordsOf(lesson), [Word("好", "hǎo", "good", "👍"), Word("我", null, "I")]);
});

function checkReview(lesson, words) {
  assert.equal(lesson.exercises.length, words.length);
  for (const ex of lesson.exercises) {
    switch (ex.type) {
      case "choice":
        assert.ok(ex.answer >= 0 && ex.answer < ex.options.length && new Set(ex.options).size === ex.options.length);
        break;
      case "listen":
        assert.equal(ex.options[ex.answer], ex.speak);
        break;
      case "write":
        assert.equal(ex.character.length, 1);
        break;
      default:
        assert.fail(`unexpected ${JSON.stringify(ex)}`);
    }
  }
  const tested = new Set(lesson.exercises.flatMap((ex) => Scheduler.testedWords(ex)));
  assert.deepEqual(tested, new Set(words.map((w) => w.hanzi)));
}

test("a built review has one valid exercise per word", () => {
  const words = ["你", "好", "我们", "爸爸", "妈妈"].map(word);
  // Kotlin tested Random(1); here several seeds cover the different exercise kinds.
  const kinds = new Set();
  for (let seed = 1; seed <= 50; seed++) {
    const lesson = ReviewBuilder.build(words, words, seededRandom(seed));
    assert.equal(lesson.id, REVIEW_LESSON_ID);
    assert.equal(lesson.title, "Review");
    assert.deepEqual(lesson.intro, []);
    checkReview(lesson, words);
    for (const ex of lesson.exercises) kinds.add(ex.type + (ex.instruction ?? ""));
  }
  assert.deepEqual(kinds, new Set(["choice", "choiceSelect the correct character", "listen", "write"]));
});

test("built exercises have the course JSON shape without null fields", () => {
  const words = [Word("你", null, null), Word("好", "hǎo", "good", "👍"), Word("猫", "māo", "cat")];
  for (let seed = 1; seed <= 20; seed++) {
    const lesson = ReviewBuilder.build(words, words, seededRandom(seed));
    for (const ex of lesson.exercises) {
      assert.ok(Object.values(ex).every((v) => v !== null && v !== undefined), JSON.stringify(ex));
      // A word without a meaning can only be practised by listening or writing.
      if (ex.type === "choice") assert.notEqual(ex.prompt, "你");
    }
  }
});

// ---- Saved words ----

test("encode/decode keeps order and fields", () => {
  let saved = new Map();
  saved = SavedWords.updated(saved, Word("你好", "nǐhǎo", "hello"), true);
  saved = SavedWords.updated(saved, Word("猫", "māo", "cat"), true);
  const decoded = SavedWords.decode(SavedWords.encode(saved));
  assert.deepEqual([...decoded.keys()], ["你好", "猫"]);
  assert.deepEqual(decoded.get("猫"), Word("猫", "māo", "cat"));
  assert.deepEqual(SavedWords.decode(null), new Map());
  assert.deepEqual(SavedWords.decode("not json"), new Map());
});

test("the stored format matches kotlinx.serialization", () => {
  const saved = SavedWords.updated(new Map(), Word("猫", null, "cat"), true);
  assert.equal(SavedWords.encode(saved), '[{"hanzi":"猫","english":"cat"}]');
  // Unknown keys are ignored; missing optional fields become null.
  const decoded = SavedWords.decode('[{"hanzi":"好","pinyin":"hǎo","extra":1}]');
  assert.deepEqual(decoded.get("好"), Word("好", "hǎo"));
  // Like kotlinx, one invalid item makes the whole list unreadable.
  assert.deepEqual(SavedWords.decode('[{"hanzi":"好"},{"pinyin":"x"}]'), new Map());
  assert.deepEqual(SavedWords.decode('{"hanzi":"好"}'), new Map());
});

test("a stored review deck decodes with the Kotlin defaults", () => {
  const deck = decodeDeck('[{"word":{"hanzi":"好","english":"good"},"box":2,"interval":3,"due":20001},{"word":{"hanzi":"你"}}]');
  assert.deepEqual(deck.get("好"), ReviewCard(Word("好", null, "good"), { box: 2, interval: 3, due: 20001 }));
  assert.deepEqual(deck.get("你"), ReviewCard(Word("你")));
  assert.equal(deck.get("你").ease, 2.3);
  assert.deepEqual(decodeDeck(encodeDeck(deck)), deck);
  assert.deepEqual(decodeDeck("garbage"), new Map());
  assert.throws(() => decodeReviewCard({ word: { hanzi: "好" }, box: "2" }));
});

test("saving again updates in place and unsaving removes", () => {
  let saved = SavedWords.updated(new Map(), Word("a", null, "1"), true);
  saved = SavedWords.updated(saved, Word("b"), true);
  saved = SavedWords.updated(saved, Word("a", null, "2"), true);
  assert.deepEqual([...saved.keys()], ["a", "b"]);
  assert.equal(saved.get("a").english, "2");
  assert.deepEqual([...SavedWords.updated(saved, Word("a"), false).keys()], ["b"]);
  assert.deepEqual([...saved.keys()], ["a", "b"], "the input map is not changed");
});

test("learn can schedule for today", () => {
  const deck = Scheduler.learn(new Map(), [Word("猫")], today, 0);
  assert.equal(deck.get("猫").due, today);
  assert.equal(Scheduler.dueCount(deck.values(), today), 1);
});

test("the saved session takes due words, then the weakest", () => {
  const words = Array.from({ length: 15 }, (_, i) => Word(`w${i + 1}`, null, `m${i + 1}`));
  const deck = new Map([
    ["w1", ReviewCard(words[0], { due: today + 5, box: 3 })],
    ["w2", ReviewCard(words[1], { due: today - 2 })],
    ["w3", ReviewCard(words[2], { due: today + 1, box: 0, lapses: 2 })],
    ["w4", ReviewCard(words[3], { due: today + 9, box: 5 })],
  ]);
  // w5..w15 are not in the deck and count as due today.
  const session = ReviewBuilder.savedSession(words, deck, today);
  assert.equal(session.length, Scheduler.SESSION_SIZE);
  assert.equal(session[0].hanzi, "w2");
  assert.ok(!session.map((w) => w.hanzi).includes("w4"));

  const notDue = ReviewBuilder.savedSession(words.slice(0, 4), deck, today);
  assert.deepEqual(notDue.map((w) => w.hanzi), ["w2", "w3", "w1", "w4"]);
  assert.deepEqual(ReviewBuilder.savedSession([], deck, today), []);
});

test("the saved lesson uses its id", () => {
  const words = ["你", "好", "猫"].map(word);
  const lesson = ReviewBuilder.build(words, words, seededRandom(2), SAVED_LESSON_ID, "Saved words");
  assert.equal(lesson.id, SAVED_LESSON_ID);
  assert.equal(lesson.title, "Saved words");
  assert.equal(lesson.exercises.length, words.length);
});

test("epoch days match ISO dates", () => {
  // The streak's stored day ("last_day") was written with LocalDate.toString(); EpochDays must agree.
  const start = Date.UTC(1999, 11, 25) / 86400000;
  const end = Date.UTC(2101, 2, 5) / 86400000;
  for (let day = start; day <= end; day++) {
    const iso = new Date(day * 86400000).toISOString().slice(0, 10);
    assert.equal(EpochDays.format(day), iso);
    assert.equal(EpochDays.parse(iso), day);
  }
  assert.equal(EpochDays.parse("2023-02-29"), null);
  assert.equal(EpochDays.parse("garbage"), null);
});

test("emoji names are encoded", () => {
  assert.equal(emojiFileName("🐴"), "1f434");
  assert.equal(emojiFileName("❤️"), "2764");
});

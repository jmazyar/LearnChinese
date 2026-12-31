// Lesson step order (teach, then practise), hints, explanations and answer outcomes (LessonPlanTest.kt).
import { test } from "node:test";
import assert from "node:assert/strict";
import { IntroCard, parseExercise, parseLesson } from "../web/js/course.js";
import {
  ExerciseKind, Feedback, LessonPlan, LessonSession, LessonStep, Outcome, ShownStep,
} from "../web/js/lesson-plan.js";
import { Scheduler } from "../web/js/review.js";
import { Sfx, SoundSynth } from "../web/js/audio.js";

const Choice = (prompt, options, answer, extra = {}) => parseExercise({ type: "choice", prompt, options, answer, ...extra });
const Listen = (speak, options, answer) => parseExercise({ type: "listen", speak, options, answer });
const Tone = (pinyin, hanzi) => parseExercise({ type: "tone", pinyin, ...(hanzi ? { hanzi } : {}) });
const Arrange = (english, answer) => parseExercise({ type: "arrange", english, answer });
const Write = (character) => parseExercise({ type: "write", character });

test("correct answer per exercise type", () => {
  assert.equal(LessonPlan.correctAnswer(Choice("好", ["bad", "good"], 1)), "good");
  assert.equal(LessonPlan.correctAnswer(Listen("好", ["好"], 0)), "好");
  assert.equal(LessonPlan.correctAnswer(Tone("ma3", "马")), "mǎ  马");
  assert.equal(LessonPlan.correctAnswer(Arrange("I'm good", ["我", "好"])), "我好");
  assert.equal(LessonPlan.correctAnswer(Write("好")), "好");
});

test("correct answer with bad index does not throw", () => {
  // The lesson screen used to index options directly and crashed on bad lesson data.
  assert.equal(LessonPlan.correctAnswer(Choice("好", ["good"], 3)), "");
  assert.equal(LessonPlan.correctAnswer(Listen("好", [], 0)), "");
  assert.equal(LessonPlan.correctAnswer(Choice("好", ["good"], -1)), "");
});

const card = (hanzi) => IntroCard({ hanzi, pinyin: `pin-${hanzi}`, english: `means-${hanzi}` });
const tip = IntroCard({ image: "💡", note: "A tip" });
const choice = (prompt, ...options) => Choice(prompt, options, 0);
const lesson = (intro, ...exercises) => parseLesson({ id: "l", title: "Lesson", intro, exercises });

function label(step) {
  switch (step.type) {
    case "teach": return "T:" + (step.card.hanzi ?? "tip");
    case "coach": return "C:" + step.kind;
    default: {
      const e = step.exercise;
      switch (e.type) {
        case "choice": return "P:" + e.prompt;
        case "listen": return "L:" + e.speak;
        case "tone": return "N:" + e.pinyin;
        case "arrange": return "A:" + e.english;
        default: return "W:" + e.character;
      }
    }
  }
}

test("exercises follow the last card they need", () => {
  const l = lesson(
    [card("你"), card("好"), tip, card("老师")],
    choice("你好", "hello", "bye"), // needs 你 and 好
    Write("你"), // needs 你
    choice("hello", "hi", "bye"), // needs nothing
    choice("老师", "teacher", "mom"), // needs 老师
    Listen("我", ["我", "他"], 0), // no card in this lesson
  );
  assert.deepEqual(LessonPlan.steps(l).map(label), ["T:你", "W:你", "T:好", "P:你好", "T:tip", "T:老师", "P:hello", "P:老师", "L:我"]);
});

test("options, answer tiles and tone hanzi count as dependencies", () => {
  const l = lesson(
    [card("马"), card("妈"), card("是")],
    Arrange("It is a horse", ["是", "马"]),
    Tone("ma1", "妈"),
    Choice("horse", ["妈", "马"], 1),
  );
  assert.deepEqual(LessonPlan.steps(l).map(label), ["T:马", "T:妈", "N:ma1", "P:horse", "T:是", "A:It is a horse"]);
});

test("without cards exercises keep their order", () => {
  const steps = LessonPlan.steps(lesson([], choice("a", "x", "y"), Write("人"), choice("b", "x", "y")));
  assert.deepEqual(steps.map(label), ["P:a", "W:人", "P:b"]);
});

test("tip-only lesson teaches first", () => {
  const steps = LessonPlan.steps(lesson([tip], choice("a", "x", "y"), choice("b", "x", "y")));
  assert.deepEqual(steps.map(label), ["T:tip", "P:a", "P:b"]);
});

test("a grammar tip at the end gets a matching exercise", () => {
  const grammar = IntroCard({ image: "💡", note: "Add 的 between: 很大的苹果" });
  const l = lesson(
    [card("大"), card("苹果"), grammar],
    choice("大", "big", "small"),
    choice("苹果", "apple", "pear"),
    Arrange("a very big apple", ["很", "大", "的", "苹果"]),
    Write("大"),
  );
  const steps = LessonPlan.steps(l).map(label);
  assert.equal(steps[steps.length - 2], "T:tip");
  assert.equal(steps.at(-1), "A:a very big apple");
});

test("a tip never takes the only exercise of a word without matching", () => {
  const l = lesson([card("你"), tip], choice("你", "you", "me"));
  assert.deepEqual(LessonPlan.steps(l).map(label), ["T:你", "P:你", "T:tip"]);
});

test("frame patterns match their parts in order", () => {
  assert.ok(LessonPlan.matchesPattern("太…了", "这个太贵了！"));
  assert.ok(LessonPlan.matchesPattern("快…了", "快下雨了。"));
  assert.ok(!LessonPlan.matchesPattern("太…了", "了不起，太好"));
  assert.ok(LessonPlan.matchesPattern("你好", "你好吗"));
  assert.ok(LessonPlan.matchesPattern("太...了", "太贵了"));
});

test("every card and exercise is kept once", () => {
  const l = lesson(
    [card("一"), tip, card("二"), card("三")],
    choice("三", "3", "2"), choice("一", "1", "2"), Write("二"), choice("x", "一", "二"),
  );
  const steps = LessonPlan.steps(l);
  assert.equal(steps.length, l.intro.length + l.exercises.length);
  assert.deepEqual(steps.filter((s) => s.type === "teach").map((s) => s.card), l.intro);
  const practised = steps.filter((s) => s.type === "practice").map((s) => s.exercise);
  assert.equal(practised.length, l.exercises.length);
  assert.ok(l.exercises.every((e) => practised.includes(e)));
});

test("coaching comes before the first exercise of each new kind", () => {
  const l = lesson(
    [],
    choice("a", "x", "y"),
    Write("人"),
    choice("b", "x", "y"),
    Write("大"),
    Listen("我", ["我", "他"], 0),
  );
  const steps = LessonPlan.steps(l, new Set([ExerciseKind.Choice]));
  assert.deepEqual(steps.map(label), ["P:a", "C:Write", "W:人", "P:b", "W:大", "C:Listen", "L:我"]);

  const fresh = LessonPlan.steps(l, new Set());
  assert.equal(label(fresh[0]), "C:Choice");
  assert.equal(fresh.filter((s) => s.type === "coach").length, 3);
});

test("every kind has coaching", () => {
  for (const kind of Object.values(ExerciseKind)) {
    const c = LessonPlan.coaching(kind);
    assert.ok(c.title.trim() !== "" && c.body.trim() !== "");
  }
  assert.equal(LessonPlan.coaching(ExerciseKind.Tone).points.length, 5);
});

test("focus cards prefer the tested word", () => {
  const cards = [card("你"), card("好"), card("你好"), card("老师"), card("我"), tip];
  const hanzi = (list) => list.map((c) => c.hanzi);
  assert.deepEqual(hanzi(LessonPlan.focusCards(choice("你好", "hello", "bye"), cards)), ["你好"]);
  assert.deepEqual(hanzi(LessonPlan.focusCards(Choice("teacher", ["妈妈", "老师"], 1), cards)), ["老师"]);
  assert.deepEqual(hanzi(LessonPlan.focusCards(Arrange("I am a teacher", ["我", "是", "老师"]), cards)), ["老师", "我"]);
  // Contained, not exact: 你们 contains 你.
  assert.deepEqual(hanzi(LessonPlan.focusCards(Write("你们"), cards)), ["你"]);
  assert.deepEqual(LessonPlan.focusCards(Tone("ma3"), cards), []);
  assert.deepEqual(LessonPlan.focusCards(choice("你好", "a", "b"), []), []);
});

test("explanation uses explain, then cards", () => {
  const cards = [card("谢谢")];
  const withNote = Choice("谢谢", ["thanks", "bye"], 0, { explain: "Said twice." });
  assert.equal(LessonPlan.explanation(withNote, cards), "Said twice.");
  assert.equal(LessonPlan.explanation(choice("谢谢", "thanks", "bye"), cards), "谢谢 pin-谢谢 — means-谢谢");
  assert.equal(LessonPlan.explanation(choice("hello", "a", "b"), []), null);
  assert.equal(LessonPlan.describe(tip), null);

  const tone = LessonPlan.explanation(Tone("ma3"), []);
  assert.ok(tone != null && tone.includes("3rd tone"), `tone explanation: ${tone}`);
});

test("review words become cards", () => {
  const cards = LessonPlan.cardsOf([{ hanzi: "好", pinyin: "hǎo", english: "good", image: "👍" }]);
  assert.deepEqual(cards, [IntroCard({ hanzi: "好", pinyin: "hǎo", english: "good", image: "👍" })]);
});

test("skip is not correct and not requeued", () => {
  assert.ok(!Outcome.countsAsCorrect(Outcome.Skipped));
  assert.ok(!Outcome.requeue(Outcome.Skipped));
  assert.ok(Outcome.requeue(Outcome.Wrong));
  assert.ok(!Outcome.countsAsCorrect(Outcome.Wrong));
  assert.ok(Outcome.countsAsCorrect(Outcome.Correct));
  assert.ok(!Outcome.requeue(Outcome.Correct));
});

test("skip lowers XP and accuracy", () => {
  assert.equal(LessonPlan.xp(0, 0), 15);
  assert.equal(LessonPlan.xp(1, 1), 13);
  assert.equal(LessonPlan.xp(9, 0), 10);
  assert.equal(LessonPlan.accuracy(4, 0, 0), 100);
  assert.equal(LessonPlan.accuracy(3, 0, 1), 75);
  assert.equal(LessonPlan.accuracy(0, 0, 0), 100);
  assert.equal(LessonPlan.accuracy(2, 1, 0), 66);
});

test("skip schedules the word soon", () => {
  const today = 20_000;
  const deck = new Map([["我", { word: { hanzi: "我", pinyin: null, english: "I", image: null }, box: 3, interval: 16, ease: 2.3, due: today, lapses: 0 }]]);
  const after = Scheduler.record(deck, ["我"], Outcome.countsAsCorrect(Outcome.Skipped), today).get("我");
  assert.equal(after.due, today + 1);
  assert.equal(after.box, 0);
  assert.equal(after.lapses, 1);
});

test("sound clips are short and fade", () => {
  for (const sfx of Object.values(Sfx)) {
    const clip = SoundSynth.renderSfx(sfx);
    const ms = (clip.length * 1000) / SoundSynth.SAMPLE_RATE;
    assert.ok(ms >= 100 && ms <= 800, `${sfx} is ${ms} ms`);
    // Samples are floats in -1..1 here (16-bit integers in Kotlin): 1000 and 200 scaled down.
    assert.ok(clip.some((v) => v > 1000 / 32768), `${sfx} is silent`);
    assert.ok(Math.abs(clip[0]) < 200 / 32768, `${sfx} starts with a click`);
    assert.ok(Math.abs(clip[clip.length - 1]) < 200 / 32768, `${sfx} ends with a click`);
  }
});

function session() {
  const steps = [
    LessonStep.Teach(card("你")),
    LessonStep.Practice(choice("你", "you", "me")),
    LessonStep.Practice(choice("好", "good", "bad")),
  ];
  return [new LessonSession(steps), steps];
}

const fb = (outcome) => Feedback(outcome, "answer", null, "mine");

test("forward stops at the live step and exercises cannot be skipped", () => {
  const [s, steps] = session();
  assert.ok(!s.canGoBack);
  assert.ok(!s.canGoForward);
  assert.ok(!s.forward());
  assert.equal(s.advance(), steps[0]);
  assert.equal(s.viewed.step, steps[1]);
  // An unanswered exercise can't be passed: no forward, no advance, no continue.
  assert.ok(!s.canGoForward);
  assert.ok(!s.forward());
  assert.equal(s.advance(), null);
  assert.ok(!s.continueAfterFeedback());
  assert.equal(s.live, steps[1]);

  assert.ok(s.back());
  assert.ok(!s.isLive);
  assert.deepEqual(s.viewed, ShownStep(steps[0]));
  assert.ok(s.forward());
  assert.ok(s.isLive);
  assert.ok(!s.forward());
  assert.equal(s.position, 1);
});

test("going back and forth never records twice", () => {
  const [s, steps] = session();
  s.advance();
  assert.ok(s.answer(fb(Outcome.Correct)));
  assert.ok(!s.answer(fb(Outcome.Wrong)), "answered once");
  assert.ok(s.continueAfterFeedback());
  assert.ok(!s.continueAfterFeedback());

  // Looking back at the answered exercise shows the answer, read-only.
  assert.ok(s.back());
  assert.deepEqual(s.viewed, ShownStep(steps[1], fb(Outcome.Correct)));
  assert.ok(!s.answer(fb(Outcome.Wrong)));
  assert.ok(!s.continueAfterFeedback());
  assert.ok(s.back());
  assert.equal(s.advance(), null, "teach cards are not passed again while looking back");
  assert.ok(!s.back());
  assert.equal(s.correct, 1);
  assert.equal(s.mistakes, 0);
  assert.equal(s.done, 2);

  // Answering is only possible back on the live step.
  assert.ok(s.forward());
  assert.ok(s.forward());
  assert.ok(s.isLive);
  assert.equal(s.live, steps[2]);
  assert.ok(s.answer(fb(Outcome.Correct)));
  assert.equal(s.correct, 2);
});

test("wrong answers come back and progress follows the live step", () => {
  const [s, steps] = session();
  s.advance();
  s.answer(fb(Outcome.Wrong));
  s.continueAfterFeedback();
  assert.equal(s.live, steps[2]);
  assert.ok(Math.abs(s.progress - 1 / 3) < 0.001);

  s.answer(fb(Outcome.Skipped));
  s.continueAfterFeedback();
  assert.equal(s.live, steps[1], "the wrong one comes back");
  assert.equal(s.history.length, 3);
  assert.equal(s.history[1].step, steps[1]);
  assert.equal(s.history[1].feedback.outcome, Outcome.Wrong);

  s.back();
  s.back();
  assert.ok(Math.abs(s.progress - 2 / 3) < 0.001, "viewing doesn't move progress");
  assert.equal(s.viewed.feedback.outcome, Outcome.Wrong);
  while (s.forward()) {
    // walk back to the live step
  }
  assert.ok(s.isLive);
  assert.equal(s.viewed.feedback, null);
  s.answer(fb(Outcome.Correct));
  s.continueAfterFeedback();
  assert.ok(s.isFinished);
  assert.equal(s.viewed, null);
  assert.ok(Math.abs(s.progress - 1) < 0.001);
  assert.deepEqual([s.correct, s.mistakes, s.skipped], [1, 1, 1]);
});

test("empty session is finished", () => {
  const s = new LessonSession([]);
  assert.ok(s.isFinished);
  assert.equal(s.viewed, null);
  assert.equal(s.advance(), null);
  assert.ok(!s.answer(fb(Outcome.Correct)));
  assert.equal(s.progress, 0);
});

test("session getters return copies", () => {
  const [s] = session();
  s.upcoming.length = 0;
  s.history.push("x");
  assert.equal(s.upcoming.length, 3);
  assert.equal(s.history.length, 0);
});

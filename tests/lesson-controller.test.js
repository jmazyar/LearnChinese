// The lesson screen's state machine (LessonViewModel in LessonScreen.kt) with a fake store.
import { test } from "node:test";
import assert from "node:assert/strict";
import { IntroCard, parseExercise, parseLesson } from "../web/js/course.js";
import {
  ExerciseKind, LessonController, LessonMode, LessonPhase, LessonSession, LessonPlan, Outcome, SessionSnapshots,
} from "../web/js/lesson-plan.js";
import { REVIEW_LESSON_ID, SAVED_LESSON_ID } from "../web/js/review.js";
import { seededRandom } from "../web/js/util.js";

const ALL_KINDS = Object.values(ExerciseKind);

const card = (hanzi) => IntroCard({ hanzi, pinyin: `pin-${hanzi}`, english: `means-${hanzi}` });

const lesson = parseLesson({
  id: "l1",
  title: "Lesson",
  intro: [card("你"), card("好")],
  exercises: [
    { type: "choice", prompt: "你", options: ["you", "me"], answer: 0 },
    { type: "choice", prompt: "好", options: ["good", "bad"], answer: 0 },
    { type: "arrange", english: "you good", answer: ["你", "好"] },
  ],
});
// Steps with every tip seen: T你, P你, T好, P好, A — 5 steps.

/** A fake progress store with the API of store.js, recording every call. */
function fakeStore(initial = {}) {
  const state = {
    completed: new Set(), xp: 0, streak: 0, deck: new Map(), saved: new Map(), seenTips: new Set(ALL_KINDS),
    sessionProgress: new Map(), soundOn: true, textScale: 1, unlockAll: false, finishedStories: new Set(),
    ...initial,
  };
  const sessions = new Map();
  const listeners = new Set();
  const calls = [];
  const changed = () => listeners.forEach((fn) => fn());
  return {
    state, sessions, calls,
    get: () => state,
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    savedSession: (id) => (sessions.has(id) ? SessionSnapshots.decode(sessions.get(id)) : null),
    writeSession(id, text) {
      calls.push(["writeSession", id, text]);
      if (text == null) sessions.delete(id);
      else sessions.set(id, text);
    },
    completeLesson(id, xp, words = []) { calls.push(["completeLesson", id, xp, words]); sessions.delete(id); state.completed.add(id); },
    completeReview(xp) { calls.push(["completeReview", xp]); },
    recordAnswer(words, correct) { calls.push(["recordAnswer", [...words], correct]); },
    markTipSeen(kind) { calls.push(["markTipSeen", kind]); state.seenTips.add(kind); },
    setSoundOn(on) { calls.push(["setSoundOn", on]); state.soundOn = on; changed(); },
    /** Simulates a change from elsewhere (another tab). */
    set(changes) { Object.assign(state, changes); changed(); },
  };
}

function setup({ store = fakeStore(), lessonId = "l1", mode = LessonMode.Resume, load = () => lesson, vocabulary = [] } = {}) {
  const played = [];
  const sfx = [];
  const timers = [];
  const audio = { muted: false, play: (...args) => played.push(args) };
  const deps = {
    store,
    loadLesson: async (id) => load(id),
    loadVocabulary: async () => vocabulary,
    audio,
    sounds: { play: (s) => sfx.push(s) },
    today: () => 20_000,
    random: seededRandom(7),
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    clearTimeout: () => {},
  };
  const c = new LessonController(deps, lessonId, mode);
  return { c, store, played, sfx, timers, audio };
}

const calls = (store, name) => store.calls.filter((x) => x[0] === name);

test("modes and routes", () => {
  assert.equal(LessonMode.route(LessonMode.Fresh), "fresh");
  assert.equal(LessonMode.of("browse"), LessonMode.Browse);
  assert.equal(LessonMode.of("resume"), LessonMode.Resume);
  assert.equal(LessonMode.of(undefined), LessonMode.Resume);
  assert.equal(LessonMode.of("nonsense"), LessonMode.Resume);
});

test("loads, teaches, answers and completes a lesson", async () => {
  const { c, store, sfx, played, timers } = setup();
  assert.equal(c.phase, LessonPhase.Loading);
  assert.ok(c.isSaved && !c.isReview && !c.isBrowse);
  let changes = 0;
  c.subscribe(() => changes++);
  await c.start();
  assert.equal(c.phase, LessonPhase.Active);
  assert.ok(changes > 0);
  assert.equal(c.cards, lesson.intro);
  assert.equal(c.viewed.step.type, "teach");
  assert.equal(c.forwardAction, "next");
  assert.deepEqual(calls(store, "writeSession").at(-1), ["writeSession", "l1", null], "nothing to save yet");

  c.next(); // teach 你
  assert.equal(c.viewed.step.type, "practice");
  assert.equal(c.forwardAction, null, "an unanswered exercise can't be passed");
  assert.deepEqual(c.hints.map((h) => h.hanzi), ["你"]);
  assert.ok(store.sessions.has("l1"), "the run is saved after the first step");
  assert.equal(SessionSnapshots.decode(store.sessions.get("l1")).progress, 1 / 5);

  c.submit(Outcome.Wrong, "me");
  assert.equal(c.viewed.feedback.outcome, Outcome.Wrong);
  assert.equal(c.viewed.feedback.correctAnswer, "you");
  assert.equal(c.viewed.feedback.given, "me");
  assert.equal(c.viewed.feedback.explanation, "你 pin-你 — means-你");
  assert.deepEqual(calls(store, "recordAnswer"), [["recordAnswer", ["你"], false]]);
  assert.deepEqual(sfx, ["Wrong"]);
  assert.equal(timers.at(-1).ms, 450);
  timers.at(-1).fn();
  assert.deepEqual(played, [["你"]], "after a mistake the prompt's characters are spoken");
  assert.equal(c.forwardAction, "continue");

  c.submit(Outcome.Correct, "you"); // already answered: ignored
  assert.equal(calls(store, "recordAnswer").length, 1);
  c.continueAfterFeedback();

  c.next(); // teach 好
  c.submit(Outcome.Correct, "good");
  c.continueAfterFeedback();
  c.submit(Outcome.Correct, "你好"); // arrange
  assert.equal(timers.at(-1).ms, 250, "built sentences are spoken");
  c.continueAfterFeedback();

  // The wrong one comes back; its word was already graded, so it is not recorded again.
  assert.equal(c.viewed.step.exercise, lesson.exercises[0]);
  c.submit(Outcome.Correct, "you");
  assert.deepEqual(calls(store, "recordAnswer").map((x) => x[1]), [["你"], ["好"]]);
  c.continueAfterFeedback();

  assert.deepEqual(c.phase, LessonPhase.Finished(LessonPlan.xp(1, 0), LessonPlan.accuracy(3, 1, 0)));
  assert.equal(c.phase.xp, 14);
  assert.equal(c.phase.accuracy, 75);
  assert.equal(sfx.at(-1), "Complete");
  const [, id, xp, words] = calls(store, "completeLesson")[0];
  assert.equal(id, "l1");
  assert.equal(xp, 14);
  assert.deepEqual(words.map((w) => w.hanzi), ["你", "好"]);
  assert.ok(!store.sessions.has("l1"), "a finished run is not kept");
  assert.equal(calls(store, "writeSession").at(-1)[2], null);
});

test("resumes a saved run where it was left", async () => {
  const store = fakeStore();
  const first = setup({ store });
  await first.c.start();
  first.c.next();
  first.c.submit(Outcome.Correct, "you");
  first.c.back();
  first.c.dispose();

  const { c } = setup({ store });
  await c.start();
  assert.equal(c.position, 0, "looking back at the first card, as when it was closed");
  assert.ok(!c.isLive);
  assert.equal(c.forwardAction, "forward");
  c.forward();
  assert.ok(c.isLive);
  assert.equal(c.viewed.feedback.outcome, Outcome.Correct, "the answer given before closing is kept");
  c.submit(Outcome.Wrong);
  assert.equal(c.session.mistakes, 0, "not answered twice");
  assert.equal(calls(store, "recordAnswer").length, 1);
});

test("fresh drops the saved run; restart starts over", async () => {
  const store = fakeStore();
  const first = setup({ store });
  await first.c.start();
  first.c.next();
  first.c.dispose();
  assert.ok(store.sessions.has("l1"));

  const { c } = setup({ store, mode: LessonMode.Fresh });
  await c.start();
  assert.equal(c.position, 0);
  assert.equal(c.viewed.step.type, "teach");
  c.next();
  c.submit(Outcome.Correct);
  const runId = c.runId;
  c.restart();
  assert.equal(c.runId, runId + 1);
  assert.equal(c.position, 0);
  assert.equal(c.session.correct, 0);
  assert.equal(calls(store, "writeSession").at(-1)[2], null, "the saved run is cleared");
});

test("a saved run that no longer fits the lesson is dropped", async () => {
  const store = fakeStore();
  store.sessions.set("l1", "{broken");
  const { c } = setup({ store });
  await c.start();
  assert.equal(c.position, 0);
  assert.equal(c.phase, LessonPhase.Active);
});

test("coach cards are shown once and marked seen", async () => {
  const store = fakeStore({ seenTips: new Set(["Arrange", "Bogus"]) });
  const { c } = setup({ store });
  await c.start();
  c.next(); // teach 你
  assert.equal(c.viewed.step.type, "coach");
  assert.equal(c.viewed.step.kind, ExerciseKind.Choice);
  c.next();
  assert.deepEqual(calls(store, "markTipSeen"), [["markTipSeen", "Choice"]]);
});

test("browse shows every answer and records nothing", async () => {
  const store = fakeStore();
  const { c } = setup({ store, mode: LessonMode.Browse });
  await c.start();
  assert.ok(c.isBrowse && !c.isSaved);
  assert.ok(!c.isLive);
  let steps = 1;
  while (c.canGoForward) {
    c.forward();
    steps++;
    if (c.viewed.step.type === "practice") assert.ok(c.viewed.feedback.revealed);
  }
  assert.equal(steps, 5);
  assert.equal(c.progress, 1);
  assert.equal(c.forwardAction, null, "the UI closes the lesson at the end");
  c.next();
  c.submit(Outcome.Wrong);
  assert.equal(c.phase, LessonPhase.Active);
  assert.deepEqual(store.calls, []);
});

test("a lesson that can't be loaded fails", async () => {
  const { c } = setup({ load: () => { throw new Error("missing"); } });
  await c.start();
  assert.equal(c.phase, LessonPhase.Failed);
  assert.equal(c.viewed, null);
});

test("sound toggle mutes audio and effects, and leaving unmutes", async () => {
  const { c, store, audio, sfx } = setup({ store: fakeStore({ soundOn: false }) });
  await c.start();
  assert.equal(c.soundOn, false);
  assert.equal(audio.muted, true);
  c.next();
  c.submit(Outcome.Correct);
  assert.deepEqual(sfx, [], "no effects while muted");
  c.toggleSound();
  assert.equal(c.soundOn, true);
  assert.equal(audio.muted, false);
  assert.deepEqual(calls(store, "setSoundOn"), [["setSoundOn", true]]);
  store.set({ soundOn: false }); // changed elsewhere
  assert.equal(c.soundOn, false);
  assert.equal(audio.muted, true);
  c.dispose();
  assert.equal(audio.muted, false);
});

const word = (hanzi, english) => ({ hanzi, pinyin: null, english, image: null });
const reviewCard = (w, due) => ({ word: w, box: 0, interval: 0, ease: 2.3, due, lapses: 0 });

test("a review is built from the deck, graded, and gives XP without saving", async () => {
  const words = [word("你", "you"), word("好", "good"), word("我", "I")];
  const deck = new Map(words.map((w) => [w.hanzi, reviewCard(w, 19_999)]));
  const store = fakeStore({ deck });
  const vocabulary = [word("他", "he"), word("她", "she"), word("是", "to be")];
  const { c } = setup({ store, lessonId: REVIEW_LESSON_ID, vocabulary });
  assert.ok(c.isReview && !c.isSaved);
  await c.start();
  assert.equal(c.phase, LessonPhase.Active);
  assert.equal(c.lesson.title, "Review");
  assert.equal(c.lesson.exercises.length, 3);
  assert.deepEqual(c.cards.map((x) => x.hanzi), ["你", "好", "我"]);
  for (const ex of c.lesson.exercises) if (ex.type === "choice") assert.ok(ex.instruction, "defaults applied");
  let guard = 0;
  while (c.phase.type === "Active" && guard++ < 20) {
    if (c.viewed.step.type === "practice") {
      c.submit(Outcome.Correct);
      c.continueAfterFeedback();
    } else {
      c.next();
    }
  }
  assert.deepEqual(c.phase, LessonPhase.Finished(15, 100));
  assert.deepEqual(calls(store, "completeReview"), [["completeReview", 15]]);
  assert.deepEqual(calls(store, "completeLesson"), []);
  assert.deepEqual(calls(store, "writeSession"), []);
  assert.equal(calls(store, "recordAnswer").length, 3);
});

test("an empty review finishes at once without XP", async () => {
  const store = fakeStore();
  const { c } = setup({ store, lessonId: REVIEW_LESSON_ID });
  await c.start();
  assert.deepEqual(c.phase, LessonPhase.Finished(0, 100));
  assert.deepEqual(calls(store, "completeReview"), []);
});

test("a saved-words session practises the saved words", async () => {
  const saved = new Map([["猫", word("猫", "cat")], ["狗", word("狗", "dog")]]);
  const store = fakeStore({ saved });
  const { c } = setup({ store, lessonId: SAVED_LESSON_ID, vocabulary: [word("鱼", "fish"), word("鸟", "bird")] });
  await c.start();
  assert.equal(c.lesson.title, "Saved words");
  assert.equal(c.lesson.id, SAVED_LESSON_ID);
  assert.equal(c.lesson.exercises.length, 2);
  assert.deepEqual(new Set(c.cards.map((x) => x.hanzi)), new Set(["猫", "狗"]));
});

test("dispose stops a load in flight and pending speech", async () => {
  let release;
  const { c, timers, played } = setup({ load: () => new Promise((r) => { release = r; }) });
  const started = c.start();
  c.dispose();
  release(lesson);
  await started;
  assert.equal(c.phase, LessonPhase.Loading);

  const second = setup();
  await second.c.start();
  second.c.next();
  second.c.submit(Outcome.Wrong);
  second.c.dispose();
  second.timers.at(-1).fn();
  assert.deepEqual(second.played, []);
  assert.equal(timers.length + played.length, 0);
});

test("the controller session is a LessonSession", async () => {
  const { c } = setup();
  assert.ok(c.session instanceof LessonSession);
});

test("a failing subscriber does not stop the lesson from finishing", async () => {
  const { c, store } = setup();
  await c.start();
  const original = console.error;
  console.error = () => {};
  try {
    c.subscribe(() => { throw new Error("render failed"); });
    for (let i = 0; i < 20 && c.phase === LessonPhase.Active; i++) {
      if (c.viewed.step.type === "practice") { c.submit(Outcome.Correct); c.continueAfterFeedback(); } else c.next();
    }
  } finally {
    console.error = original;
  }
  assert.equal(c.phase.type, "Finished");
  assert.equal(calls(store, "completeLesson").length, 1);
});

test("a controller closed before it started stays idle", async () => {
  const { c, store } = setup();
  c.dispose();
  await c.start();
  assert.equal(c.phase, LessonPhase.Loading);
  assert.deepEqual(store.calls, []);
});

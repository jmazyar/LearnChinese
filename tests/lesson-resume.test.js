// Saving and continuing an unfinished lesson, and browsing a finished one (LessonResumeTest.kt).
import { test } from "node:test";
import assert from "node:assert/strict";
import { IntroCard, parseExercise, parseLesson } from "../web/js/course.js";
import {
  ExerciseKind, Feedback, LessonPlan, LessonSession, LessonStep, Outcome, SavedStep, SessionSnapshot,
  SessionSnapshots, StepRef,
} from "../web/js/lesson-plan.js";
import { REVIEW_LESSON_ID } from "../web/js/review.js";

const card = (hanzi) => IntroCard({ hanzi, pinyin: `pin-${hanzi}`, english: `means-${hanzi}` });
const choice = (prompt, ...options) => parseExercise({ type: "choice", prompt, options, answer: 0 });

const lesson = {
  id: "l1",
  title: "Lesson",
  intro: [card("你"), card("好")],
  exercises: [choice("你", "you", "me"), choice("好", "good", "bad"), parseExercise({ type: "write", character: "你" })],
};

const fb = (outcome) => Feedback(outcome, "answer", "note", "mine");

/** A run with a coach card, a wrong answer that comes back, and an answered live exercise. */
function playedSession() {
  const s = new LessonSession(LessonPlan.steps(lesson, new Set([ExerciseKind.Write])));
  s.advance(); // teach 你
  s.advance(); // coach Choice
  assert.ok(s.answer(fb(Outcome.Wrong))); // choice 你, comes back at the end
  s.continueAfterFeedback();
  assert.equal(s.live.type, "practice"); // write 你
  s.answer(fb(Outcome.Skipped));
  s.continueAfterFeedback();
  s.advance(); // teach 好
  s.answer(fb(Outcome.Correct)); // choice 好, not continued yet
  s.back();
  s.back();
  return s;
}

/** A copy of a snapshot with some fields changed (Kotlin's copy()). */
const copy = (snapshot, changes) => SessionSnapshot({ ...snapshot, ...changes });

function roundTrip(s, graded = new Set()) {
  const snapshot = SessionSnapshots.capture(lesson, s, graded);
  assert.ok(snapshot, "an unfinished run is saved");
  const decoded = SessionSnapshots.decode(SessionSnapshots.encode(snapshot));
  assert.deepEqual(decoded, snapshot);
  return SessionSnapshots.restore(lesson, decoded);
}

test("cached fingerprint gives the same snapshot", () => {
  const s = playedSession();
  const fingerprint = SessionSnapshots.fingerprint(lesson);
  assert.deepEqual(SessionSnapshots.capture(lesson, s, [], fingerprint), SessionSnapshots.capture(lesson, s));
});

test("snapshot round trip resumes at the same position with history", () => {
  const s = playedSession();
  const restored = roundTrip(s, new Set(["你"]));
  const r = restored.session;

  assert.deepEqual(restored.graded, new Set(["你"]));
  assert.equal(r.position, s.position);
  assert.deepEqual(r.history, s.history);
  assert.deepEqual(r.upcoming, s.upcoming);
  assert.deepEqual(r.liveFeedback, s.liveFeedback);
  assert.deepEqual(r.viewed, s.viewed);
  assert.equal(r.total, s.total);
  assert.deepEqual([r.done, r.correct, r.mistakes, r.skipped], [s.done, s.correct, s.mistakes, s.skipped]);
  assert.equal(r.progress, s.progress);

  // Back works through what was seen before closing.
  while (r.back()) {
    // to the start
  }
  assert.deepEqual(r.viewed.step, LessonStep.Teach(card("你")));
  assert.deepEqual(r.history[1].step, LessonStep.Coach(ExerciseKind.Choice));
  assert.equal(r.history[2].feedback.outcome, Outcome.Wrong);

  // The answered live exercise is not answered again, then the run goes on to the end.
  while (r.forward()) {
    // back to the live step
  }
  assert.ok(r.isLive);
  assert.ok(!r.answer(fb(Outcome.Wrong)));
  assert.ok(r.continueAfterFeedback());
  assert.deepEqual(r.live, LessonStep.Practice(lesson.exercises[0]), "the wrong answer comes back");
  r.answer(fb(Outcome.Correct));
  r.continueAfterFeedback();
  assert.ok(r.isFinished);
  assert.deepEqual([r.correct, r.mistakes, r.skipped], [2, 1, 1]);
  assert.equal(SessionSnapshots.capture(lesson, r), null, "finished runs are not saved");
});

test("nothing is saved before the first step", () => {
  const s = new LessonSession(LessonPlan.steps(lesson));
  assert.equal(SessionSnapshots.capture(lesson, s), null);
  s.advance();
  assert.ok(SessionSnapshots.capture(lesson, s).progress > 0);
});

test("incompatible snapshots are rejected", () => {
  const snapshot = SessionSnapshots.capture(lesson, playedSession());
  assert.ok(SessionSnapshots.restore(lesson, snapshot));

  // The lesson changed.
  const fewer = { ...lesson, exercises: lesson.exercises.slice(0, -1) };
  assert.equal(SessionSnapshots.restore(fewer, snapshot), null);
  const edited = { ...lesson, exercises: [choice("你", "you", "him"), ...lesson.exercises.slice(1)] };
  assert.equal(SessionSnapshots.restore(edited, snapshot), null);
  assert.equal(SessionSnapshots.restore({ ...lesson, id: "other" }, snapshot), null);

  // Refs or counts that don't fit.
  const bad = [
    copy(snapshot, { queue: [...snapshot.queue, StepRef.of(StepRef.PRACTICE, 99)] }),
    copy(snapshot, { queue: [StepRef.of(StepRef.TEACH, -1)] }),
    copy(snapshot, { history: [...snapshot.history, SavedStep(StepRef.of("nonsense", 0))] }),
    copy(snapshot, { history: [...snapshot.history, SavedStep(StepRef.of(StepRef.COACH, -1, "Dance"))] }),
    copy(snapshot, { position: snapshot.history.length + 1 }),
    copy(snapshot, { position: -1 }),
    copy(snapshot, { done: snapshot.done + 1 }),
    copy(snapshot, { correct: snapshot.correct + 1 }),
    copy(snapshot, { queue: [], total: snapshot.done }),
    copy(snapshot, { liveFeedback: { ...snapshot.liveFeedback, outcome: "Maybe" } }),
    copy(snapshot, { version: SessionSnapshots.VERSION + 1 }),
  ];
  bad.forEach((it, i) => assert.equal(SessionSnapshots.restore(lesson, it), null, `bad snapshot ${i}`));

  // Unreadable text.
  assert.equal(SessionSnapshots.decode("not json"), null);
  assert.equal(SessionSnapshots.decode('{"lessonId":"l1"}'), null);
});

test("review sessions are not saved", () => {
  const review = { id: REVIEW_LESSON_ID, title: "Review", intro: [], exercises: [choice("马", "horse", "mom")] };
  const s = new LessonSession(LessonPlan.steps(review));
  s.answer(fb(Outcome.Correct));
  // Its exercises are not in the path lesson, so it can't be referenced.
  assert.equal(SessionSnapshots.capture(lesson, s), null);
});

test("browse allows forward everywhere and records nothing", () => {
  const steps = LessonPlan.browseSteps(lesson);
  const b = LessonSession.browse(steps);
  assert.ok(b.isBrowse);
  assert.equal(b.total, LessonPlan.steps(lesson).length);
  assert.ok(steps.every((it) => it.step.type !== "coach"), "no coach cards");
  for (const shown of steps.filter((it) => it.step.type === "practice")) {
    assert.ok(shown.feedback.revealed);
    assert.equal(shown.feedback.correctAnswer, LessonPlan.correctAnswer(shown.step.exercise));
  }
  assert.equal(steps.find((it) => it.step.exercise === lesson.exercises[0]).feedback.correctAnswer, "you");

  assert.equal(b.position, 0);
  assert.ok(!b.canGoBack);
  for (let i = 1; i < steps.length; i++) {
    assert.ok(!b.isLive);
    assert.equal(b.advance(), null);
    assert.ok(!b.answer(fb(Outcome.Wrong)));
    assert.ok(!b.continueAfterFeedback());
    assert.ok(b.canGoForward, `forward on step ${i}`);
    assert.ok(b.forward());
    assert.deepEqual(b.viewed, steps[i]);
  }
  assert.ok(!b.canGoForward, "stops at the last step");
  assert.ok(!b.forward());
  assert.ok(Math.abs(b.progress - 1) < 0.001);
  assert.ok(b.back());
  assert.ok(b.forward());

  assert.deepEqual([b.done, b.correct, b.mistakes, b.skipped], [0, 0, 0, 0]);
  assert.equal(SessionSnapshots.capture(lesson, b), null, "browsing is never saved");
});

// ---- Compatibility with runs saved by the Kotlin app ----

test("encoding leaves defaults out, like kotlinx.serialization", () => {
  const s = new LessonSession(LessonPlan.steps(lesson, new Set(Object.values(ExerciseKind))));
  s.advance(); // teach 你
  const text = SessionSnapshots.encode(SessionSnapshots.capture(lesson, s));
  const fp = SessionSnapshots.fingerprint(lesson);
  assert.equal(
    text,
    `{"version":1,"lessonId":"l1","fingerprint":${fp},"introCount":2,"exerciseCount":3,"total":5,` +
      '"queue":[{"type":"practice","index":0},{"type":"practice","index":2},{"type":"teach","index":1},{"type":"practice","index":1}],' +
      '"history":[{"step":{"type":"teach","index":0}}],"position":1,"done":1}',
  );
});

test("a snapshot written by the Kotlin app restores", () => {
  const fp = SessionSnapshots.fingerprint(lesson);
  // Field order shuffled, defaults omitted, an unknown key: all as kotlinx accepts them.
  const text = `{"lessonId":"l1","version":1,"fingerprint":${fp},"introCount":2,"exerciseCount":3,"total":6,` +
    '"queue":[{"type":"practice","index":2},{"type":"teach","index":1},{"type":"practice","index":1}],' +
    '"history":[{"step":{"type":"teach","index":0}},{"step":{"type":"coach","kind":"Choice"}},' +
    '{"step":{"type":"practice","index":0},"feedback":{"outcome":"Correct","correctAnswer":"you","given":"you"}}],' +
    '"position":3,"done":3,"correct":1,"graded":["你"],"future":"ignored"}';
  const snapshot = SessionSnapshots.decode(text);
  assert.ok(snapshot);
  assert.equal(snapshot.progress, 0.5);
  assert.equal(snapshot.liveFeedback, null);
  assert.equal(snapshot.mistakes, 0);
  const restored = SessionSnapshots.restore(lesson, snapshot);
  assert.ok(restored);
  assert.deepEqual(restored.graded, new Set(["你"]));
  assert.deepEqual(restored.session.live, LessonStep.Practice(lesson.exercises[2]));
  assert.deepEqual(restored.session.history[2].feedback, Feedback("Correct", "you", null, "you"));
});

test("decode rejects wrong types", () => {
  const fp = SessionSnapshots.fingerprint(lesson);
  const base = { version: 1, lessonId: "l1", fingerprint: fp, introCount: 2, exerciseCount: 3, total: 3, queue: [], history: [], position: 0, done: 0 };
  assert.ok(SessionSnapshots.decode(JSON.stringify(base)));
  assert.equal(SessionSnapshots.decode(JSON.stringify({ ...base, done: "0" })), null);
  assert.equal(SessionSnapshots.decode(JSON.stringify({ ...base, lessonId: null })), null);
  assert.equal(SessionSnapshots.decode(JSON.stringify({ ...base, queue: [{ index: 1 }] })), null);
  assert.equal(SessionSnapshots.decode(JSON.stringify({ ...base, correct: 1.5 })), null);
  assert.equal(SessionSnapshots.decode("[]"), null);
  assert.equal(SessionSnapshots.decode(""), null);
});

test("structurally equal steps are found in a freshly parsed lesson", () => {
  const s = playedSession();
  const reparsed = parseLesson(JSON.parse(JSON.stringify(lesson)));
  assert.deepEqual(SessionSnapshots.capture(reparsed, s), SessionSnapshots.capture(lesson, s));
});

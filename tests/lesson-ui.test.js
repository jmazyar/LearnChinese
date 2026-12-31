// Pure helpers of the lesson screen (web/js/lesson.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  contourPoints, feedbackTitle, lessonKey, listenPieces, needsLeaveConfirm, optionStatus, resumeHash,
} from "../web/js/lesson.js";
import { Feedback, LessonPhase, Outcome } from "../web/js/lesson-plan.js";

test("optionStatus before and after answering", () => {
  const base = { answer: 1, options: ["a", "b", "c"] };
  assert.equal(optionStatus(0, { ...base, selected: 0 }), "selected");
  assert.equal(optionStatus(1, { ...base, selected: 0 }), "");
  assert.equal(optionStatus(1, { ...base, selected: 0, locked: true }), "correct");
  assert.equal(optionStatus(0, { ...base, selected: 0, locked: true }), "wrong");
  assert.equal(optionStatus(2, { ...base, selected: 0, locked: true }), "");
  // Looking back: the pick is found from what was answered.
  assert.equal(optionStatus(2, { ...base, locked: true, given: "c" }), "wrong");
  assert.equal(optionStatus(0, { ...base, locked: true, given: "c" }), "");
  // Browsing (nothing given): only the right answer is marked.
  assert.deepEqual([0, 1, 2].map((i) => optionStatus(i, { ...base, locked: true })), ["", "correct", ""]);
});

test("contourPoints maps pitch 5 to the top and 1 to the bottom", () => {
  assert.equal(contourPoints([5, 5], 40, 24, 3), "3,3 37,3");
  assert.equal(contourPoints([5, 1], 40, 24, 3), "3,3 37,21");
  assert.equal(contourPoints([2, 1, 4], 40, 24, 3), "3,16.5 20,21 37,7.5");
  assert.equal(contourPoints([3], 40, 24, 3), "3,12 37,12");
});

test("lessonKey", () => {
  assert.deepEqual(lessonKey({ key: "1" }), { type: "pick", index: 0 });
  assert.deepEqual(lessonKey({ key: "4" }), { type: "pick", index: 3 });
  assert.equal(lessonKey({ key: "0" }), null);
  assert.deepEqual(lessonKey({ key: "Enter" }), { type: "enter" });
  assert.deepEqual(lessonKey({ key: " " }), { type: "replay" });
  assert.deepEqual(lessonKey({ key: "ArrowLeft" }), { type: "back" });
  assert.deepEqual(lessonKey({ key: "ArrowRight" }), { type: "forward" });
  assert.deepEqual(lessonKey({ key: "Backspace" }), { type: "undo" });
  assert.equal(lessonKey({ key: "1", ctrlKey: true }), null);
  assert.equal(lessonKey({ key: "a" }), null);
});

test("resumeHash swaps only the fresh mode", () => {
  assert.equal(resumeHash("#/lesson/greetings-1?mode=fresh"), "#/lesson/greetings-1?mode=resume");
  assert.equal(resumeHash("#/lesson/x?a=1&mode=fresh"), "#/lesson/x?a=1&mode=resume");
  assert.equal(resumeHash("#/lesson/x?mode=browse"), "#/lesson/x?mode=browse");
  assert.equal(resumeHash("#/lesson/x?mode=freshly"), "#/lesson/x?mode=freshly");
});

test("needsLeaveConfirm only for a live run with progress", () => {
  const session = (history, liveFeedback = null) => ({ history, liveFeedback });
  assert.equal(needsLeaveConfirm({ phase: LessonPhase.Active, isBrowse: false, session: session([]) }), false);
  assert.equal(needsLeaveConfirm({ phase: LessonPhase.Active, isBrowse: false, session: session([1]) }), true);
  assert.equal(needsLeaveConfirm({ phase: LessonPhase.Active, isBrowse: false, session: session([], {}) }), true);
  assert.equal(needsLeaveConfirm({ phase: LessonPhase.Active, isBrowse: true, session: session([1]) }), false);
  assert.equal(needsLeaveConfirm({ phase: LessonPhase.Finished(10, 100), isBrowse: false, session: session([1]) }), false);
  assert.equal(needsLeaveConfirm({ phase: LessonPhase.Loading, isBrowse: false, session: session([]) }), false);
});

test("feedbackTitle", () => {
  assert.equal(feedbackTitle(Feedback(Outcome.Correct, "a")), "Nice work! 🎉");
  assert.equal(feedbackTitle(Feedback(Outcome.Wrong, "a")), "Correct answer:");
  assert.equal(feedbackTitle(Feedback(Outcome.Skipped, "写")), "Skipped — you'll practise 写 later");
  assert.equal(feedbackTitle(Feedback(Outcome.Correct, "a", null, null, true)), "Answer:");
});

test("listenPieces skips plain text and readings", () => {
  const pieces = listenPieces("Put 好 hǎo after a name: 老师好.");
  assert.deepEqual(pieces.map((p) => p.text), ["好", "老师好"]);
  assert.deepEqual(listenPieces(null), []);
  assert.deepEqual(listenPieces("No Chinese here."), []);
});

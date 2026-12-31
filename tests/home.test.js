import { test } from "node:test";
import assert from "node:assert/strict";
import { zigzagShift, percentOf, reviewSubtitle, xpLabel, streakText, nextLessonId, lessonRoute, nodeLabel } from "../web/js/home.js";
import { CourseLevels, NodeState, XpLevel } from "../web/js/course.js";
import { LessonMode } from "../web/js/lesson-plan.js";

const course = {
  levels: [{ id: "a", title: "A", subtitle: "", description: "" }, { id: "b", title: "B", subtitle: "", description: "" }],
  units: [
    { id: "u1", title: "U1", level: "a", description: "", lessons: [{ id: "l1", title: "L1", file: "" }, { id: "l2", title: "L2", file: "" }] },
    { id: "u2", title: "U2", level: "b", description: "", lessons: [{ id: "l3", title: "L3", file: "" }, { id: "l4", title: "L4", file: "" }] },
  ],
};
const groups = CourseLevels.groups(course);

test("zigzag follows the Kotlin offsets and wraps", () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 7].map(zigzagShift), [0, 48 / 72, 1, 48 / 72, 0, -48 / 72, -1, -48 / 72]);
  assert.equal(zigzagShift(8), 0);
  assert.equal(zigzagShift(10), 1);
});

test("percentages round down and clamp", () => {
  assert.equal(percentOf(0.379), 37);
  assert.equal(percentOf(1), 100);
  assert.equal(percentOf(1.4), 100);
  assert.equal(percentOf(-1), 0);
  assert.equal(percentOf(undefined), 0);
});

test("review subtitle texts", () => {
  assert.equal(reviewSubtitle(0, 0), "Finish a lesson to start reviewing its words");
  assert.equal(reviewSubtitle(5, 1), "1 word due");
  assert.equal(reviewSubtitle(5, 3), "3 words due");
  assert.equal(reviewSubtitle(5, 0), "All caught up · practise your weakest words");
});

test("xp label and streak text", () => {
  assert.equal(xpLabel(XpLevel.of(60)), "Level 2, 10 of 75 XP to the next level");
  assert.equal(streakText(0), null);
  assert.equal(streakText(1), "🔥 1 day");
  assert.equal(streakText(4), "🔥 4 days");
});

test("next lesson is after the furthest finished one", () => {
  assert.equal(nextLessonId(groups, new Set()), "l1");
  assert.equal(nextLessonId(groups, new Set(["l1"])), "l2");
  assert.equal(nextLessonId(groups, new Set(["l3"])), "l4");
  assert.equal(nextLessonId(groups, new Set(["l2", "l3", "l4"])), "l1");
  assert.equal(nextLessonId(groups, ["l1", "l2", "l3", "l4"]), null);
});

test("lesson routes and node labels", () => {
  assert.equal(lessonRoute("greetings-1"), "lesson/greetings-1?mode=resume");
  assert.equal(lessonRoute("a b", LessonMode.Browse), "lesson/a%20b?mode=browse");
  assert.equal(lessonRoute("x", LessonMode.Fresh), "lesson/x?mode=fresh");
  assert.equal(nodeLabel("Hello", NodeState.Open), "Start Hello");
  assert.equal(nodeLabel("Hello", NodeState.Open, 0.5), "Continue Hello, 50% done");
  assert.equal(nodeLabel("Hello", NodeState.Done), "Hello, finished");
  assert.equal(nodeLabel("Hello", NodeState.Locked, 0.5), "Hello, locked");
});

// Grouping units by level, unlocking lessons, XP levels and text size (CourseLevelsTest.kt),
// plus content parsing defaults and the Kotlin-compatible lesson encoding.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CourseLevels, ExerciseKind, NodeState, TextScale, XpLevel, encodeLesson, exerciseKind, javaHashCode,
  parseCourse, parseExercise, parseLesson,
} from "../web/js/course.js";

const unit = (id, level, lessons) => ({
  id, title: id, description: "", level,
  lessons: Array.from({ length: lessons }, (_, i) => ({ id: `${id}-${i + 1}`, title: `${id} ${i + 1}`, file: `${id}-${i + 1}.json` })),
});

const beginner = { id: "beginner", title: "Beginner", subtitle: "HSK 1", description: "" };
const elementary = { id: "elementary", title: "Elementary", subtitle: "HSK 1–2", description: "" };

// a1, a2 | b1 | c1, c2 (elementary) | x1 (unknown level) | y1 (no level)
const course = {
  levels: [beginner, elementary],
  units: [unit("a", "beginner", 2), unit("c", "elementary", 2), unit("x", "advanced", 1), unit("b", "beginner", 1), unit("y", "", 1)],
};

const ids = (list) => list.map((x) => x.id);

test("groups units by level in course order", () => {
  const groups = CourseLevels.groups(course);
  assert.deepEqual(groups.map((g) => g.level.id), ["beginner", "elementary", ""]);
  assert.deepEqual(ids(groups[0].units), ["a", "b"]);
  assert.deepEqual(ids(groups[1].units), ["c"]);
  assert.equal(groups[2].level.title, "More");
  assert.deepEqual(ids(groups[2].units), ["x", "y"]);
  assert.deepEqual(ids(groups[0].lessons), ["a-1", "a-2", "b-1"]);
});

test("without levels everything is one group", () => {
  const plain = { levels: [], units: [unit("a", "", 1), unit("b", "beginner", 1)] };
  const groups = CourseLevels.groups(plain);
  assert.equal(groups.length, 1);
  assert.deepEqual(ids(groups[0].units), ["a", "b"]);
  assert.deepEqual(CourseLevels.groups({ levels: [], units: [] }), []);
});

test("levels without units and an empty More group are left out", () => {
  const c = { levels: [beginner, elementary], units: [unit("a", "beginner", 1)] };
  assert.deepEqual(CourseLevels.groups(c).map((g) => g.level.id), ["beginner"]);
});

test("first lesson of every level is open", () => {
  const states = CourseLevels.lessonStates(course, new Set());
  assert.equal(states.get("a-1"), NodeState.Open);
  assert.equal(states.get("a-2"), NodeState.Locked);
  assert.equal(states.get("b-1"), NodeState.Locked);
  assert.equal(states.get("c-1"), NodeState.Open);
  assert.equal(states.get("c-2"), NodeState.Locked);
  assert.equal(states.get("x-1"), NodeState.Open);
  assert.equal(states.get("y-1"), NodeState.Locked);
  assert.equal(states.size, 7);
});

test("lessons unlock in order within a level", () => {
  const states = CourseLevels.lessonStates(course, new Set(["a-1", "a-2", "c-1"]));
  assert.equal(states.get("a-1"), NodeState.Done);
  assert.equal(states.get("a-2"), NodeState.Done);
  assert.equal(states.get("b-1"), NodeState.Open); // across units of the same level
  assert.equal(states.get("c-1"), NodeState.Done);
  assert.equal(states.get("c-2"), NodeState.Open);
});

test("starting at a later level unlocks only that level", () => {
  const states = CourseLevels.lessonStates(course, new Set(["c-1"]));
  assert.equal(states.get("c-2"), NodeState.Open);
  assert.equal(states.get("a-1"), NodeState.Open);
  assert.equal(states.get("a-2"), NodeState.Locked);
});

test("unlock all opens every unfinished lesson", () => {
  const states = CourseLevels.lessonStates(course, new Set(["a-1"]), true);
  assert.equal(states.get("a-1"), NodeState.Done);
  assert.ok([...states].filter(([id]) => id !== "a-1").every(([, s]) => s === NodeState.Open));
  assert.equal(states.size, 7);
});

test("lesson states accept groups and plain arrays of ids", () => {
  const groups = CourseLevels.groups(course);
  assert.deepEqual(CourseLevels.lessonStates(groups, ["a-1"]), CourseLevels.lessonStates(course, new Set(["a-1"])));
});

test("default group holds the next unfinished lesson", () => {
  const groups = CourseLevels.groups(course);
  assert.equal(CourseLevels.defaultGroup(groups, new Set()), 0);
  assert.equal(CourseLevels.defaultGroup(groups, new Set(["a-1"])), 0);
  assert.equal(CourseLevels.defaultGroup(groups, new Set(["a-1", "a-2", "b-1"])), 1);
  // A learner who started at Elementary stays there rather than going back to Beginner.
  assert.equal(CourseLevels.defaultGroup(groups, new Set(["c-1"])), 1);
  // After the last lesson, back to the first unfinished one.
  assert.equal(CourseLevels.defaultGroup(groups, new Set(["y-1"])), 0);
  const all = new Set(groups.flatMap((g) => g.lessons).map((l) => l.id));
  assert.equal(CourseLevels.defaultGroup(groups, all), 2);
  assert.equal(CourseLevels.defaultGroup([], new Set()), 0);
});

test("next lesson: after the furthest finished one, else the first unfinished", () => {
  const groups = CourseLevels.groups(course);
  assert.equal(CourseLevels.nextLesson(groups, new Set()).id, "a-1");
  assert.equal(CourseLevels.nextLesson(groups, ["c-1"]).id, "c-2");
  assert.equal(CourseLevels.nextLesson(groups, ["a-1", "c-2"]).id, "x-1", "after the furthest, not the earliest gap");
  assert.equal(CourseLevels.nextLesson(groups, new Set(["y-1"])).id, "a-1");
  assert.equal(CourseLevels.nextLesson(groups, groups.flatMap((g) => g.lessons).map((l) => l.id)), null);
  assert.equal(CourseLevels.nextLesson([], new Set()), null);
});

test("level is reached after finishing the previous one or starting it", () => {
  const groups = CourseLevels.groups(course);
  assert.ok(CourseLevels.isReached(groups, 0, new Set()));
  assert.ok(!CourseLevels.isReached(groups, 1, new Set()));
  assert.ok(!CourseLevels.isReached(groups, 1, new Set(["a-1"])));
  assert.ok(CourseLevels.isReached(groups, 1, new Set(["a-1", "a-2", "b-1"])));
  assert.ok(CourseLevels.isReached(groups, 1, new Set(["c-1"])));
  assert.ok(!CourseLevels.isReached(groups, 5, new Set()));
});

test("XP levels grow by twenty-five each time", () => {
  const level = (l, into, needed) => ({ level: l, into, needed, fraction: into / needed });
  assert.deepEqual(XpLevel.of(0), level(1, 0, 50));
  assert.deepEqual(XpLevel.of(49), level(1, 49, 50));
  assert.deepEqual(XpLevel.of(50), level(2, 0, 75));
  assert.deepEqual(XpLevel.of(130), level(3, 5, 100));
  assert.deepEqual(XpLevel.of(-10), level(1, 0, 50));
  assert.ok(Math.abs(XpLevel.of(25).fraction - 0.5) < 0.0001);
});

test("text scale steps stay in range", () => {
  const near = (a, b) => assert.ok(Math.abs(a - b) < 0.0001, `${a} != ${b}`);
  near(TextScale.step(1, 1), 1.15);
  near(TextScale.step(1, -1), 0.85);
  near(TextScale.step(0.85, -1), 0.85);
  near(TextScale.step(1.75, 1), 1.75);
  near(TextScale.clamp(1.28), 1.3);
  assert.equal(TextScale.percent(1.15), 115);
  assert.equal(TextScale.clamp(undefined), 1);
  assert.equal(TextScale.clamp(9), 1.75);
});

// ---- Parsing ----

test("course parsing applies defaults and ignores unknown keys", () => {
  const c = parseCourse('{"units":[{"id":"u","title":"U","lessons":[{"id":"l","title":"L","file":"l.json","x":1}]}],"extra":true}');
  assert.deepEqual(c, {
    levels: [],
    units: [{ id: "u", title: "U", description: "", lessons: [{ id: "l", title: "L", file: "l.json" }], level: "" }],
  });
  const withLevel = parseCourse({ levels: [{ id: "b", title: "B" }], units: [] });
  assert.deepEqual(withLevel.levels, [{ id: "b", title: "B", subtitle: "", description: "" }]);
});

test("parsing rejects missing or mistyped required fields", () => {
  assert.throws(() => parseCourse("{}"), /units/);
  assert.throws(() => parseLesson({ id: "l", title: "L" }), /exercises/);
  assert.throws(() => parseExercise({ type: "choice", prompt: "x", options: ["a"] }), /answer/);
  assert.throws(() => parseExercise({ type: "choice", prompt: "x", options: ["a"], answer: "0" }), /integer/);
  assert.throws(() => parseExercise({ type: "dance" }), /unknown exercise type/);
  assert.throws(() => parseExercise({ type: "tone", pinyin: "ma1", hanzi: 3 }), /hanzi/);
  assert.throws(() => parseLesson("not json"));
});

test("exercise kinds", () => {
  assert.equal(exerciseKind(parseExercise({ type: "write", character: "人" })), ExerciseKind.Write);
  assert.equal(exerciseKind({ type: "listen" }), "Listen");
  assert.throws(() => exerciseKind({ type: "dance" }));
});

test("lesson encoding matches kotlinx.serialization", () => {
  const lesson = parseLesson({
    id: "l1", title: "Hello \"quoted\"",
    intro: [{ hanzi: "你好", pinyin: null, english: "hello", note: "a\nb" }, {}],
    exercises: [
      { type: "choice", prompt: "你好", options: ["hi", "bye"], answer: 0, instruction: "Select the correct meaning" },
      { type: "choice", prompt: "hi", options: ["你", "好"], answer: 1, instruction: "Pick", explain: "x" },
      { explain: null, type: "arrange", english: "I", answer: ["我"], distractors: [] },
    ],
  });
  assert.equal(
    encodeLesson(lesson),
    '{"id":"l1","title":"Hello \\"quoted\\"","intro":[{"hanzi":"你好","english":"hello","note":"a\\nb"},{}],' +
      '"exercises":[{"type":"choice","prompt":"你好","options":["hi","bye"],"answer":0},' +
      '{"type":"choice","prompt":"hi","instruction":"Pick","options":["你","好"],"answer":1,"explain":"x"},' +
      '{"type":"arrange","english":"I","answer":["我"]}]}',
  );
  assert.equal(encodeLesson(parseLesson({ id: "x", title: "X", exercises: [] })), '{"id":"x","title":"X","exercises":[]}');
});

test("java hash code", () => {
  assert.equal(javaHashCode(""), 0);
  assert.equal(javaHashCode("a"), 97);
  assert.equal(javaHashCode("hello"), 99162322);
  // Overflows wrap to a signed 32-bit value, as in Java.
  assert.equal(javaHashCode("Hello, World!"), 1498789909);
  assert.equal(javaHashCode("polygenelubricants"), -2147483648);
  assert.equal(javaHashCode("你好"), 652829);
});

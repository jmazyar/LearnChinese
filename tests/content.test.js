// Validates the bundled course JSON (ContentTest.kt).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { CourseLevels, parseCourse, parseExercise, parseLesson } from "../web/js/course.js";
import { Pinyin } from "../web/js/chinese.js";

const dir = fileURLToPath(new URL("../web/content/course/", import.meta.url));
const TONE_PINYIN = /^[a-zv]+[1-4]$/;

function course() {
  const file = dir + "course.json";
  assert.ok(existsSync(file), `missing ${file}`);
  return parseCourse(readFileSync(file, "utf8"));
}

/** Every lesson listed in the course, paired with its reference. */
function lessons() {
  return course().units.flatMap((u) => u.lessons).map((ref) => {
    const file = dir + ref.file;
    assert.ok(existsSync(file), `lesson ${ref.id}: missing ${file}`);
    try {
      return [ref, parseLesson(readFileSync(file, "utf8"))];
    } catch (e) {
      assert.fail(`lesson ${ref.id} (${ref.file}) does not parse: ${e.message}`);
    }
  });
}

const isBlank = (s) => s.trim() === "";

function checkOptions(where, options, answer) {
  assert.ok(options.length >= 2, `${where}: needs at least 2 options`);
  assert.ok(answer >= 0 && answer < options.length, `${where}: answer ${answer} out of range`);
  assert.equal(new Set(options).size, options.length, `${where}: duplicate options ${options}`);
  assert.ok(options.every((o) => !isBlank(o)), `${where}: blank option`);
}

function checkImage(where, image) {
  if (image != null) assert.ok(!isBlank(image), `${where}: blank image`);
}

test("course has units and lessons", () => {
  const c = course();
  assert.ok(c.units.length > 0, "course has no units");
  for (const unit of c.units) {
    assert.ok(unit.lessons.length > 0, `unit ${unit.id} has no lessons`);
    assert.ok(!isBlank(unit.title), `unit ${unit.id} has a blank title`);
  }
});

test("levels are valid", () => {
  const c = course();
  assert.ok(c.levels.length > 0, "course has no levels");
  const levelIds = c.levels.map((l) => l.id);
  assert.equal(new Set(levelIds).size, levelIds.length, `duplicate level ids: ${levelIds}`);
  for (const level of c.levels) {
    assert.ok(!isBlank(level.id), "level has a blank id");
    assert.ok(!isBlank(level.title), `level ${level.id} has a blank title`);
    assert.ok(c.units.some((u) => u.level === level.id), `level ${level.id} has no units`);
  }
  for (const unit of c.units) assert.ok(levelIds.includes(unit.level), `unit ${unit.id}: unknown level '${unit.level}'`);
  // Units are listed level by level, so the path reads in course order.
  const order = c.units.map((u) => levelIds.indexOf(u.level));
  assert.deepEqual(order, [...order].sort((a, b) => a - b), `units are not ordered by level: ${order}`);
  assert.deepEqual(CourseLevels.groups(c).map((g) => g.level.id), levelIds);
});

test("ids are unique and match", () => {
  const c = course();
  const unitIds = c.units.map((u) => u.id);
  assert.equal(new Set(unitIds).size, unitIds.length, `duplicate unit ids: ${unitIds}`);
  const refs = c.units.flatMap((u) => u.lessons);
  assert.equal(new Set(refs.map((r) => r.id)).size, refs.length, "duplicate lesson ids");
  assert.equal(new Set(refs.map((r) => r.file)).size, refs.length, "duplicate lesson files");
  for (const [ref, lesson] of lessons()) assert.equal(lesson.id, ref.id, `lesson id in ${ref.file}`);
});

test("every lesson has exercises", () => {
  for (const [ref, lesson] of lessons()) assert.ok(lesson.exercises.length > 0, `lesson ${ref.id} has no exercises`);
});

test("exercises are valid", () => {
  for (const [ref, lesson] of lessons()) {
    lesson.exercises.forEach((exercise, i) => {
      const where = `lesson ${ref.id}, exercise ${i}`;
      switch (exercise.type) {
        case "choice":
          checkOptions(where, exercise.options, exercise.answer);
          checkImage(where, exercise.image);
          break;
        case "listen":
          checkOptions(where, exercise.options, exercise.answer);
          assert.ok(!isBlank(exercise.speak), `${where}: blank speak`);
          break;
        case "tone": {
          assert.match(exercise.pinyin, TONE_PINYIN, `${where}: bad tone pinyin '${exercise.pinyin}'`);
          const tone = Pinyin.toneOf(exercise.pinyin);
          assert.ok(tone >= 1 && tone <= 4, `${where}: tone out of range`);
          break;
        }
        case "arrange":
          assert.ok(exercise.answer.length > 0, `${where}: empty answer`);
          assert.ok(exercise.answer.every((t) => !isBlank(t)), `${where}: blank tile`);
          break;
        case "write":
          assert.equal(exercise.character.length, 1, `${where}: '${exercise.character}' is not one character`);
          break;
        default: // a newly added exercise type has no checks yet
      }
    });
  }
});

test("intro images are not blank", () => {
  for (const [ref, lesson] of lessons()) {
    lesson.intro.forEach((card, i) => checkImage(`lesson ${ref.id}, intro ${i}`, card.image));
  }
});

test("decodes every exercise type", () => {
  const json = `[
    {"type": "choice", "prompt": "你好", "pinyin": "nǐ hǎo", "image": "👋",
     "options": ["hello", "goodbye", "thanks"], "answer": 0, "extra": "ignored"},
    {"type": "listen", "speak": "谢谢", "options": ["谢谢", "再见"], "answer": 0},
    {"type": "tone", "pinyin": "ma3", "hanzi": "马"},
    {"type": "arrange", "english": "I love China", "answer": ["我", "爱", "中国"], "distractors": ["你"]},
    {"type": "write", "character": "人", "pinyin": "rén", "english": "person"}
  ]`;
  const exercises = JSON.parse(json).map((e) => parseExercise(e));
  assert.equal(exercises.length, 5);

  const [choice, listen, tone, arrange, write] = exercises;
  assert.equal(choice.type, "choice");
  assert.equal(choice.prompt, "你好");
  assert.deepEqual(choice.options, ["hello", "goodbye", "thanks"]);
  assert.equal(choice.answer, 0);
  assert.equal(choice.instruction, "Select the correct meaning");
  assert.equal(choice.image, "👋");
  assert.equal(choice.extra, undefined);

  assert.equal(listen.speak, "谢谢");
  assert.equal(listen.instruction, "What do you hear?");

  assert.equal(tone.pinyin, "ma3");
  assert.equal(tone.hanzi, "马");

  assert.deepEqual(arrange.answer, ["我", "爱", "中国"]);
  assert.deepEqual(arrange.distractors, ["你"]);

  assert.equal(write.character, "人");
  assert.equal(write.english, "person");
});

test("decodes lesson with intro", () => {
  const lesson = parseLesson(`{"id": "l1", "title": "Hello",
    "intro": [{"hanzi": "你好", "pinyin": "nǐ hǎo", "english": "hello", "image": "👋"}],
    "exercises": [{"type": "tone", "pinyin": "ni3"}]}`);
  assert.equal(lesson.id, "l1");
  assert.equal(lesson.intro.length, 1);
  assert.equal(lesson.intro[0].hanzi, "你好");
  assert.deepEqual(lesson.exercises, [{ type: "tone", pinyin: "ni3", hanzi: null, audio: null, explain: null }]);
});

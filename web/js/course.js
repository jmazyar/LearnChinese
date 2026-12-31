// Course content models, levels and lesson unlocking, as pure functions so they can be unit tested.
// Port of CourseLevels.kt plus the content data classes and TextScale of Content.kt.
//
// Content objects are plain objects with the field names of the Kotlin data classes. The parse
// functions apply every default value and ignore unknown keys, like the Kotlin JSON reader
// (kotlinx.serialization with ignoreUnknownKeys and the "type" class discriminator), and throw on
// missing or mistyped required fields, so a broken lesson file shows a message instead of half a lesson.

// ---- Content schemas ----
//
// Each field: [name, kind, default]. A field without a default (undefined) is required. The order
// is the declaration order of the Kotlin class, which encodeLesson() relies on (see there).
// Kinds: "str", "str?" (string or null), "int", "strs" (list of strings), or a parse function.

const NULL = null;

const SCHEMAS = {
  CourseLevel: [["id", "str"], ["title", "str"], ["subtitle", "str", ""], ["description", "str", ""]],
  LessonRef: [["id", "str"], ["title", "str"], ["file", "str"]],
  IntroCard: [
    ["hanzi", "str?", NULL], ["pinyin", "str?", NULL], ["english", "str?", NULL],
    ["image", "str?", NULL], ["audio", "str?", NULL], ["note", "str?", NULL],
  ],
};
SCHEMAS.CourseUnit = [
  ["id", "str"], ["title", "str"], ["description", "str", ""],
  ["lessons", listOf("LessonRef")], ["level", "str", ""],
];
SCHEMAS.Course = [["levels", listOf("CourseLevel"), []], ["units", listOf("CourseUnit")]];

/** Exercise schemas by their `type` (the Kotlin @SerialName). */
const EXERCISES = {
  choice: [
    ["prompt", "str"], ["pinyin", "str?", NULL], ["image", "str?", NULL], ["speak", "str?", NULL],
    ["audio", "str?", NULL], ["instruction", "str", "Select the correct meaning"],
    ["options", "strs"], ["answer", "int"], ["explain", "str?", NULL],
  ],
  listen: [
    ["speak", "str"], ["audio", "str?", NULL], ["instruction", "str", "What do you hear?"],
    ["options", "strs"], ["answer", "int"], ["explain", "str?", NULL],
  ],
  tone: [["pinyin", "str"], ["hanzi", "str?", NULL], ["audio", "str?", NULL], ["explain", "str?", NULL]],
  arrange: [["english", "str"], ["answer", "strs"], ["distractors", "strs", []], ["explain", "str?", NULL]],
  write: [["character", "str"], ["pinyin", "str?", NULL], ["english", "str?", NULL], ["explain", "str?", NULL]],
};

SCHEMAS.Lesson = [
  ["id", "str"], ["title", "str"], ["intro", listOf("IntroCard"), []], ["exercises", listOf(parseExercise)],
];

/** Exercise types, as in the lesson files. */
export const EXERCISE_TYPES = Object.freeze(Object.keys(EXERCISES));

function listOf(item) {
  const parse = typeof item === "function" ? item : (json, where) => parseObject(item, json, where);
  const fn = (json, where) => {
    if (!Array.isArray(json)) throw new TypeError(`${where}: expected a list`);
    return json.map((x, i) => parse(x, `${where}[${i}]`));
  };
  fn.itemSchema = item;
  return fn;
}

function parseValue(kind, value, where) {
  switch (kind) {
    case "str":
      if (typeof value !== "string") throw new TypeError(`${where}: expected a string`);
      return value;
    case "str?":
      if (value !== null && typeof value !== "string") throw new TypeError(`${where}: expected a string or null`);
      return value;
    case "int":
      if (!Number.isInteger(value)) throw new TypeError(`${where}: expected an integer`);
      return value;
    case "strs":
      if (!Array.isArray(value) || !value.every((s) => typeof s === "string")) {
        throw new TypeError(`${where}: expected a list of strings`);
      }
      return [...value];
    default:
      return kind(value, where);
  }
}

function parseFields(fields, json, where, out = {}) {
  if (json === null || typeof json !== "object" || Array.isArray(json)) {
    throw new TypeError(`${where}: expected an object`);
  }
  for (const [name, kind, def] of fields) {
    const value = json[name];
    if (value === undefined) {
      if (def === undefined) throw new TypeError(`${where}: missing field '${name}'`);
      out[name] = Array.isArray(def) ? [] : def;
    } else {
      out[name] = parseValue(kind, value, `${where}.${name}`);
    }
  }
  return out;
}

function parseObject(schema, json, where) {
  return parseFields(SCHEMAS[schema], json, where);
}

/** Parses course.json (text or an already parsed object) into a Course. */
export function parseCourse(json) {
  return parseObject("Course", typeof json === "string" ? JSON.parse(json) : json, "course");
}

/** Parses a lesson file (text or an already parsed object) into a Lesson. */
export function parseLesson(json) {
  return parseObject("Lesson", typeof json === "string" ? JSON.parse(json) : json, "lesson");
}

/** Parses one intro card; every field is optional. */
export function parseIntroCard(json, where = "card") {
  return parseObject("IntroCard", json, where);
}

/**
 * Parses one exercise: `type` picks the kind ("choice", "listen", "tone", "arrange", "write") and
 * is kept as the first field. Also handy to build exercises with defaults in tests and reviews.
 */
export function parseExercise(json, where = "exercise") {
  const type = json?.type;
  const fields = EXERCISES[type];
  if (!fields) throw new TypeError(`${where}: unknown exercise type '${type}'`);
  return parseFields(fields, json, where, { type });
}

/** The kinds of exercise, by their Kotlin names; stored in seen tips and saved "coach" steps. */
export const ExerciseKind = Object.freeze({
  Choice: "Choice", Listen: "Listen", Tone: "Tone", Arrange: "Arrange", Write: "Write",
});

const KIND_OF_TYPE = Object.freeze({
  choice: ExerciseKind.Choice, listen: ExerciseKind.Listen, tone: ExerciseKind.Tone,
  arrange: ExerciseKind.Arrange, write: ExerciseKind.Write,
});

/** The ExerciseKind of an exercise (Kotlin `Exercise.kind()`). */
export function exerciseKind(exercise) {
  const kind = KIND_OF_TYPE[exercise.type];
  if (!kind) throw new TypeError(`unknown exercise type '${exercise.type}'`);
  return kind;
}

/** Builds an IntroCard from the given fields, with the others null. */
export const IntroCard = (fields = {}) => parseIntroCard(fields);

// ---- Kotlin-compatible encoding, for SessionSnapshots.fingerprint ----

/**
 * The lesson as kotlinx.serialization encodes it (compact, fields in declaration order, values
 * equal to their default left out, "type" first in exercises). Saved lesson runs carry the hash of
 * this text, so it must stay byte-identical to the Kotlin app's for old saves to restore.
 * JSON.stringify escapes strings the same way kotlinx does (quote, backslash, control characters).
 */
export function encodeLesson(lesson) {
  return encodeFields(SCHEMAS.Lesson, lesson);
}

function encodeFields(fields, obj, prefix = "") {
  const parts = prefix ? [prefix] : [];
  for (const [name, kind, def] of fields) {
    const value = obj[name] ?? null;
    if (def !== undefined && isDefault(value, def)) continue;
    parts.push(JSON.stringify(name) + ":" + encodeValue(kind, value));
  }
  return "{" + parts.join(",") + "}";
}

function encodeValue(kind, value) {
  if (kind === "str" || kind === "str?" || kind === "int" || kind === "strs") return JSON.stringify(value);
  const item = kind.itemSchema;
  return "[" + value.map((x) => (typeof item === "function" ? encodeExercise(x) : encodeFields(SCHEMAS[item], x))).join(",") + "]";
}

function encodeExercise(ex) {
  return encodeFields(EXERCISES[ex.type], ex, `"type":${JSON.stringify(ex.type)}`);
}

function isDefault(value, def) {
  if (Array.isArray(def)) return Array.isArray(value) && value.length === 0;
  return value === def;
}

/** Java's String.hashCode() over UTF-16 code units, as a signed 32-bit integer. */
export function javaHashCode(text) {
  let h = 0;
  for (let i = 0; i < text.length; i++) h = (Math.imul(h, 31) + text.charCodeAt(i)) | 0;
  return h;
}

// ---- Levels and unlocking ----

/** How a lesson on the path looks: finished, ready to start, or not yet available. */
export const NodeState = Object.freeze({ Done: "Done", Open: "Open", Locked: "Locked" });

/** One level of the course with its units, in course order; `lessons` are those of all its units. */
export function LevelGroup(level, units) {
  return Object.freeze({ level, units, lessons: units.flatMap((u) => u.lessons) });
}

export const CourseLevels = Object.freeze({
  /** The group for units without a known level; also the only group of a course without levels. */
  More: Object.freeze({ id: "", title: "More", subtitle: "", description: "" }),

  /**
   * Groups the units by level, in the order of `course.levels`, keeping the course order of the
   * units. Units with an empty or unknown level go to a final "More" group. Levels without units
   * are left out. Without levels, the whole course is one group.
   */
  groups(course) {
    const levels = course.levels ?? [];
    if (levels.length === 0) {
      return course.units.length === 0 ? [] : [LevelGroup(CourseLevels.More, course.units)];
    }
    const known = new Set(levels.map((l) => l.id));
    const groups = levels.map((level) => LevelGroup(level, course.units.filter((u) => (u.level ?? "") === level.id)));
    const rest = course.units.filter((u) => !known.has(u.level ?? ""));
    return [...groups, LevelGroup(CourseLevels.More, rest)].filter((g) => g.units.length > 0);
  },

  /**
   * The state of every lesson, as a Map of lesson id → NodeState. Within a level, lessons unlock
   * one after another; the first lesson of every level is always open, so learners can start at
   * the level that suits them. With `unlockAll`, every unfinished lesson is open.
   * `courseOrGroups` is a Course or the result of groups().
   */
  lessonStates(courseOrGroups, completed, unlockAll = false) {
    const groups = Array.isArray(courseOrGroups) ? courseOrGroups : CourseLevels.groups(courseOrGroups);
    const done = completed instanceof Set ? completed : new Set(completed);
    const states = new Map();
    for (const group of groups) {
      const lessons = group.lessons;
      lessons.forEach((lesson, i) => {
        let state;
        if (done.has(lesson.id)) state = NodeState.Done;
        else if (unlockAll || i === 0 || done.has(lessons[i - 1].id)) state = NodeState.Open;
        else state = NodeState.Locked;
        states.set(lesson.id, state);
      });
    }
    return states;
  },

  /**
   * The index of the group to show first: the one with the learner's next unfinished lesson, that
   * is the first unfinished lesson after the furthest finished one (or else the first unfinished
   * lesson). With everything finished, the last group.
   */
  defaultGroup(groups, completed) {
    const next = CourseLevels.nextLesson(groups, completed);
    if (!next) return Math.max(groups.length - 1, 0);
    return Math.max(groups.findIndex((g) => g.lessons.includes(next)), 0);
  },

  /**
   * The learner's next lesson (a LessonRef): the first unfinished lesson after the furthest
   * finished one, or else the first unfinished lesson. Null when every lesson is finished.
   */
  nextLesson(groups, completed) {
    const done = completed instanceof Set ? completed : new Set(completed);
    const all = groups.flatMap((g) => g.lessons);
    let furthest = -1;
    all.forEach((l, i) => { if (done.has(l.id)) furthest = i; });
    const isOpen = (l) => !done.has(l.id);
    return all.find((l, i) => i > furthest && isOpen(l)) ?? all.find(isOpen) ?? null;
  },

  /**
   * Whether the learner has reached group `index`: it is the first group, they finished a lesson
   * in it, or they finished every lesson of the group before it.
   */
  isReached(groups, index, completed) {
    if (index <= 0) return true;
    const group = groups[index];
    if (!group) return false;
    const done = completed instanceof Set ? completed : new Set(completed);
    return group.lessons.some((l) => done.has(l.id)) || groups[index - 1].lessons.every((l) => done.has(l.id));
  },
});

/** XP from level `level` to the next: 50, 75, 100, … (a lesson gives 10–15). */
function xpStep(level) {
  return 50 + 25 * (level - 1);
}

/**
 * The learner's experience level from total XP: `level` from 1, `into` XP earned within it,
 * `needed` for the next, and `fraction` = into / needed.
 */
export const XpLevel = Object.freeze({
  step: xpStep,
  of(xp) {
    let level = 1;
    let rest = Math.max(xp, 0);
    while (rest >= xpStep(level)) {
      rest -= xpStep(level);
      level++;
    }
    const needed = xpStep(level);
    return { level, into: rest, needed, fraction: needed <= 0 ? 0 : rest / needed };
  },
});

// ---- Text size ----

/** The app's text size steps, as factors on top of the browser's font size. */
export const TextScale = Object.freeze({
  STEPS: Object.freeze([0.85, 1, 1.15, 1.3, 1.5, 1.75]),

  /** The nearest step (the first of two equally near ones); 1 for a value that is not a number. */
  clamp(scale) {
    if (typeof scale !== "number" || Number.isNaN(scale)) return 1;
    let best = TextScale.STEPS[0];
    for (const s of TextScale.STEPS) if (Math.abs(s - scale) < Math.abs(best - scale)) best = s;
    return best;
  },

  /** The next step up (+1) or down (-1), staying within the steps. */
  step(scale, direction) {
    const i = TextScale.STEPS.indexOf(TextScale.clamp(scale));
    return TextScale.STEPS[Math.min(Math.max(i + direction, 0), TextScale.STEPS.length - 1)];
  },

  percent(scale) {
    return Math.round(TextScale.clamp(scale) * 100);
  },
});

// How a lesson is taught and run: which steps come in which order, hints and explanations
// (LessonPlan.kt), saving an unfinished run (LessonResume.kt), and the lesson screen's state
// machine without the UI (LessonViewModel in LessonScreen.kt) as LessonController.
// No DOM access, so node can import and test everything here.

import { ExerciseKind, IntroCard, encodeLesson, exerciseKind, javaHashCode, parseLesson } from "./course.js";
import { Pinyin } from "./chinese.js";
import { PinyinChart } from "./pinyin.js";
import { REVIEW_LESSON_ID, ReviewBuilder, SAVED_LESSON_ID, Scheduler } from "./review.js";
import { codePoints, distinctBy, isHan, todayEpochDay } from "./util.js";

export { ExerciseKind, exerciseKind };

const KINDS = Object.values(ExerciseKind);

const isBlank = (s) => s == null || s.trim() === "";
const hasHan = (s) => codePoints(s).some((cp) => isHan(cp));

// ---- Steps, outcomes, coaching ----

/**
 * One screen of a lesson, a plain object with a `type`: "teach" (an intro card: a new word or a
 * tip; `card`), "coach" (a one-time "How this works" card before the first exercise of a kind;
 * `kind`) or "practice" (`exercise`). The types are those of StepRef.
 */
export const LessonStep = Object.freeze({
  TEACH: "teach",
  COACH: "coach",
  PRACTICE: "practice",
  Teach: (card) => ({ type: "teach", card }),
  Coach: (kind) => ({ type: "coach", kind }),
  Practice: (exercise) => ({ type: "practice", exercise }),
});

/** The result of one answer; Skipped: the learner chose not to answer (e.g. skipped writing). */
export const Outcome = Object.freeze({
  Correct: "Correct",
  Wrong: "Wrong",
  Skipped: "Skipped",
  /** Every outcome, in Kotlin's order. */
  entries: Object.freeze(["Correct", "Wrong", "Skipped"]),
  /** Counts as correct for XP, accuracy and spaced repetition. */
  countsAsCorrect: (outcome) => outcome === "Correct",
  /** Comes back at the end of the lesson. Skips are not re-queued, so a lesson always ends. */
  requeue: (outcome) => outcome === "Wrong",
});

/** Text for a "How this works" card. */
export const Coaching = (emoji, title, body, points = []) => ({ emoji, title, body, points });

/**
 * What the learner saw after answering: the outcome, the right answer, a teaching note and,
 * when there is one, what the learner answered. `revealed`: shown while browsing, not given.
 */
export const Feedback = (outcome, correctAnswer, explanation = null, given = null, revealed = false) =>
  ({ outcome, correctAnswer, explanation, given, revealed });

/** A step that was shown in this session; `feedback` is the answer given, for exercises. */
export const ShownStep = (step, feedback = null) => ({ step, feedback });

const TONE_MARKS = ["mā", "má", "mǎ", "mà"];

export const LessonPlan = Object.freeze({
  coaching(kind) {
    switch (kind) {
      case ExerciseKind.Choice: return Coaching(
        "👆",
        "Pick the right answer",
        "Read the word at the top (tap ▶ to hear it), then tap the answer you think is right and press Check.",
        ["Stuck? Tap 💡 Hint to see the word again.", "Mistakes are fine: wrong answers come back at the end."],
      );
      case ExerciseKind.Listen: return Coaching(
        "👂",
        "Listen and choose",
        "You will hear a word. Tap ▶ to hear it again as often as you like, then pick the characters you heard.",
        ["Listen to the tones: the pitch changes the meaning."],
      );
      case ExerciseKind.Tone: return Coaching(
        "🎵",
        "Hear the tone",
        "Mandarin has 4 tones. The same syllable means different things with a different pitch. " +
          "Listen to the pitch, then pick the matching mark.",
        [...PinyinChart.TONE_DESCRIPTIONS.map((d, i) => `${TONE_MARKS[i]}   ${d}`), "ma   neutral tone: short and light, no mark"],
      );
      case ExerciseKind.Arrange: return Coaching(
        "🧩",
        "Build the sentence",
        "Tap words to build the sentence; tap a word again to remove it. Then press Check.",
        ["Chinese word order is often the same as English: who, then does what.", "Some tiles are extra."],
      );
      case ExerciseKind.Write: return Coaching(
        "✍️",
        "Write the character",
        "Trace each stroke in order, starting from where the dot appears. Tap \"Show me\" to watch the strokes first.",
        ["Strokes usually go top to bottom and left to right.", "If you can't write now, skip: the word will come back later."],
      );
      default: throw new TypeError(`unknown exercise kind '${kind}'`);
    }
  },

  /** Every string of an exercise that may contain Chinese. */
  texts(exercise) {
    switch (exercise.type) {
      case "choice": return [exercise.prompt, ...(exercise.speak != null ? [exercise.speak] : []), ...exercise.options];
      case "listen": return [exercise.speak, ...exercise.options];
      case "tone": return exercise.hanzi != null ? [exercise.hanzi] : [];
      case "arrange": return [...exercise.answer, exercise.answer.join(""), ...(exercise.distractors ?? [])];
      case "write": return [exercise.character];
      default: return [];
    }
  },

  /** Indexes of the `cards` an exercise needs: those whose hanzi appears in the exercise. */
  dependencies(exercise, cards) {
    const texts = LessonPlan.texts(exercise);
    const out = [];
    cards.forEach((card, i) => {
      const hanzi = card.hanzi?.trim();
      if (hanzi && texts.some((text) => LessonPlan.matchesPattern(hanzi, text))) out.push(i);
    });
    return out;
  },

  /** `hanzi` is in `text`; a frame like 太…了 matches when its parts appear in order (太贵了). */
  matchesPattern(hanzi, text) {
    const parts = hanzi.split(/…|\.\.\./).map((p) => p.trim()).filter((p) => p !== "");
    if (parts.length <= 1) return text.includes(hanzi);
    let from = 0;
    for (const part of parts) {
      const at = text.indexOf(part, from);
      if (at < 0) return false;
      from = at + part.length;
    }
    return true;
  },

  /**
   * Interleaves teaching and practice: each exercise comes right after the last intro card it
   * needs, keeping the original exercise order otherwise. Exercises that need no card come after
   * all cards. Tip cards (no hanzi) keep their position. Before the first exercise of each kind
   * not in `seenKinds` (an iterable of ExerciseKind; default all), a coach step is inserted.
   */
  steps(lesson, seenKinds = KINDS) {
    const cards = lesson.intro;
    const anchors = LessonPlan.anchorsWithTipPractice(lesson.exercises, cards);
    const ordered = [];
    // Exercises are added in their original order within each card's group.
    lesson.exercises.forEach((e, j) => { if (anchors[j] < 0) ordered.push(LessonStep.Practice(e)); });
    cards.forEach((card, i) => {
      ordered.push(LessonStep.Teach(card));
      lesson.exercises.forEach((e, j) => { if (anchors[j] === i) ordered.push(LessonStep.Practice(e)); });
    });
    const coached = new Set(seenKinds);
    const out = [];
    for (const step of ordered) {
      if (step.type === LessonStep.PRACTICE) {
        const kind = exerciseKind(step.exercise);
        if (!coached.has(kind)) {
          coached.add(kind);
          out.push(LessonStep.Coach(kind));
        }
      }
      out.push(step);
    }
    return out;
  },

  /**
   * The card index each exercise follows: the last card it needs. Then every tip card (grammar,
   * no hanzi) that would be followed by no exercise gets one moved behind it, so a tip is always
   * practised: the earlier exercise that shares the most characters with the tip's note
   * (sentence building preferred). An exercise is only moved later, never before a card it needs,
   * and never if that would leave its own card with nothing to practise, unless it matches the tip.
   */
  anchorsWithTipPractice(exercises, cards) {
    const anchors = exercises.map((e) => {
      const deps = LessonPlan.dependencies(e, cards);
      return deps.length ? Math.max(...deps) : cards.length - 1;
    });
    const groupSize = (anchor) => anchors.filter((a) => a === anchor).length;
    cards.forEach((tip, tipIndex) => {
      if (!isBlank(tip.hanzi) || anchors.includes(tipIndex)) return;
      const han = new Set(Array.from(tip.note ?? "").filter((c) => isHan(c)));
      // Candidates as [index, overlap]; compared by overlap, then sentence building, then
      // group size, then index (the largest wins, as with Kotlin's maxWithOrNull).
      let best = null;
      let bestKey = null;
      anchors.forEach((anchor, i) => {
        if (!(anchor >= 0 && anchor < tipIndex)) return;
        const text = LessonPlan.texts(exercises[i]).join("");
        let overlap = 0;
        for (const c of han) if (text.includes(c)) overlap++;
        const size = groupSize(anchor);
        const ownCardIsTip = isBlank(cards[anchor].hanzi);
        if (!(size > 1 || (overlap > 0 && !ownCardIsTip))) return;
        const key = [overlap, exercises[i].type === "arrange" ? 1 : 0, size, i];
        if (bestKey === null || compareKeys(key, bestKey) > 0) {
          best = i;
          bestKey = key;
        }
      });
      if (best !== null) anchors[best] = tipIndex;
    });
    return anchors;
  },

  /**
   * The cards for the word(s) an exercise tests, for hints and explanations: cards matching a
   * tested word exactly, else cards contained in one, else every card the exercise uses.
   */
  focusCards(exercise, cards, limit = 3) {
    const words = distinctBy(cards.filter((c) => !isBlank(c.hanzi)), (c) => c.hanzi.trim());
    const tested = Scheduler.testedWords(exercise);
    let found = words.filter((c) => tested.includes(c.hanzi.trim()));
    if (found.length === 0) found = words.filter((c) => tested.some((t) => t.includes(c.hanzi.trim())));
    if (found.length === 0) found = LessonPlan.dependencies(exercise, words).map((i) => words[i]);
    return found.slice(0, limit);
  },

  /** A short teaching note shown after an answer, or null if there is nothing to say. */
  explanation(exercise, cards) {
    if (!isBlank(exercise.explain)) return exercise.explain.trim();
    const lines = LessonPlan.focusCards(exercise, cards).map((c) => LessonPlan.describe(c)).filter((l) => l != null);
    if (exercise.type === "tone") {
      const tone = Pinyin.toneOf(exercise.pinyin);
      const description = PinyinChart.TONE_DESCRIPTIONS[tone - 1];
      if (description != null) lines.unshift(`${Pinyin.syllableToMarked(exercise.pinyin)} · ${description}`);
    }
    const text = [...new Set(lines)].join("\n");
    return text === "" ? null : text;
  },

  /** `谢谢 xièxie — thank you`, or null for a card that teaches no word. */
  describe(card) {
    const hanzi = card.hanzi?.trim() ?? "";
    if (hanzi === "") return null;
    const rest = isBlank(card.pinyin) ? "" : card.pinyin;
    const meaning = isBlank(card.english) ? null : card.english;
    if (rest === "" && meaning == null) return null;
    let out = hanzi;
    if (rest !== "") out += " " + rest;
    if (meaning != null) out += " — " + meaning;
    return out;
  },

  /** The right answer of an exercise as the lesson screen shows it, e.g. `mǎ  马` for a tone. */
  correctAnswer(exercise) {
    switch (exercise.type) {
      case "choice":
      case "listen": return exercise.options[exercise.answer] ?? "";
      case "tone": return Pinyin.syllableToMarked(exercise.pinyin) + (exercise.hanzi != null ? "  " + exercise.hanzi : "");
      case "arrange": return exercise.answer.join("");
      case "write": return exercise.character;
      default: return "";
    }
  },

  /**
   * Every step of a lesson, already "done", for browsing a finished lesson: teach cards as they are
   * and each exercise with its right answer revealed. No "How this works" cards.
   */
  browseSteps(lesson) {
    return LessonPlan.steps(lesson).map((step) =>
      step.type === LessonStep.PRACTICE
        ? ShownStep(step, Feedback(
          Outcome.Correct,
          LessonPlan.correctAnswer(step.exercise),
          LessonPlan.explanation(step.exercise, lesson.intro),
          null,
          true,
        ))
        : ShownStep(step));
  },

  /** Intro cards made from review words, so review sessions can show hints too. */
  cardsOf(words) {
    return words.map((w) => IntroCard({ hanzi: w.hanzi, pinyin: w.pinyin ?? null, english: w.english ?? null, image: w.image ?? null }));
  },

  xp(mistakes, skipped) {
    return 10 + Math.max(5 - mistakes - skipped, 0);
  },

  /** Percentage of answers that were right; skips count against it. */
  accuracy(correct, mistakes, skipped) {
    const answered = correct + mistakes + skipped;
    return answered === 0 ? 100 : Math.trunc((correct * 100) / answered);
  },
});

function compareKeys(a, b) {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  return 0;
}

// ---- LessonSession ----

/**
 * The state of one lesson run: the queue of steps still to do (the live one first), scores and a
 * history of the steps already done, which the learner can look back through read-only.
 *
 * Positions `0 until history.length` are finished steps; position `history.length` is the live
 * step. Answers are only accepted on the live step and only once, so going back and forth never
 * records anything twice.
 */
export class LessonSession {
  #queue;
  #shown = [];
  #total;
  #isBrowse;
  #done = 0;
  #correct = 0;
  #mistakes = 0;
  #skipped = 0;
  #liveFeedback = null;
  #position = 0;

  /** A new run of `steps`. (`options` is internal: see browse() and restore().) */
  constructor(steps, { total = steps.length, isBrowse = false } = {}) {
    this.#queue = [...steps];
    this.#total = total;
    this.#isBrowse = isBrowse;
  }

  /** Steps in the whole run, done or not. */
  get total() { return this.#total; }
  /** Browsing a finished lesson: every step is in history and nothing can be answered. */
  get isBrowse() { return this.#isBrowse; }
  get done() { return this.#done; }
  get correct() { return this.#correct; }
  get mistakes() { return this.#mistakes; }
  get skipped() { return this.#skipped; }
  /** The answer to the live exercise, once given and until the learner continues. */
  get liveFeedback() { return this.#liveFeedback; }
  /** The position being viewed: an index into history, or `history.length` for the live step. */
  get position() { return this.#position; }
  /** The steps already done (a copy). */
  get history() { return [...this.#shown]; }
  /** The steps still to do, the live one first (a copy). */
  get upcoming() { return [...this.#queue]; }
  get live() { return this.#queue[0] ?? null; }
  get isFinished() { return this.#queue.length === 0; }
  get isLive() { return this.#position === this.#shown.length; }
  get canGoBack() { return this.#position > 0; }
  /** While browsing, forward stops at the last step; otherwise at the live step. */
  get canGoForward() { return this.#position < this.#shown.length - (this.#isBrowse ? 1 : 0); }

  /** Progress of the live step, whatever is being viewed; while browsing, of the viewed step. */
  get progress() {
    if (this.#total === 0) return 0;
    if (this.#isBrowse) return Math.min(this.#position + 1, this.#total) / this.#total;
    return this.#done / this.#total;
  }

  /** The step on screen, with its answer if it has one (a ShownStep), or null. */
  get viewed() {
    if (this.isLive) return this.live ? ShownStep(this.live, this.#liveFeedback) : null;
    return this.#shown[this.#position];
  }

  back() {
    if (!this.canGoBack) return false;
    this.#position--;
    return true;
  }

  forward() {
    if (!this.canGoForward) return false;
    this.#position++;
    return true;
  }

  /** Moves past the live teaching or "How this works" card; returns it, or null if nothing moved. */
  advance() {
    const step = this.live;
    if (!step || !this.isLive || step.type === LessonStep.PRACTICE) return null;
    this.#queue.shift();
    this.#shown.push(ShownStep(step));
    this.#done++;
    this.#position = this.#shown.length;
    return step;
  }

  /**
   * Records the answer (a Feedback) to the live exercise. Returns false, recording nothing, when
   * not on the live step, when it is not an exercise or when it was already answered.
   */
  answer(feedback) {
    if (!this.isLive || this.#liveFeedback != null || this.live?.type !== LessonStep.PRACTICE) return false;
    if (feedback.outcome === Outcome.Correct) this.#correct++;
    else if (feedback.outcome === Outcome.Wrong) this.#mistakes++;
    else this.#skipped++;
    this.#liveFeedback = feedback;
    return true;
  }

  /** After an answer, moves on; a wrong answer comes back at the end. Returns false if nothing moved. */
  continueAfterFeedback() {
    const feedback = this.#liveFeedback;
    if (feedback == null || !this.isLive) return false;
    const step = this.#queue.shift();
    this.#shown.push(ShownStep(step, feedback));
    if (Outcome.requeue(feedback.outcome)) this.#queue.push(step);
    else this.#done++;
    this.#liveFeedback = null;
    this.#position = this.#shown.length;
    return true;
  }

  /** A read-only walk through `steps` (ShownSteps), starting at the first; see LessonPlan.browseSteps. */
  static browse(steps) {
    const s = new LessonSession([], { total: steps.length, isBrowse: true });
    s.#shown.push(...steps);
    return s;
  }

  /**
   * A session continued from saved state, or null when the state is not consistent: every step
   * not yet done is still in `queue`, so `done + queue.length === total`, and every answer counted
   * is in `history` or is `liveFeedback`.
   */
  static restore({ total, queue, history, liveFeedback = null, position, done, correct = 0, mistakes = 0, skipped = 0 }) {
    const ints = [total, position, done, correct, mistakes, skipped];
    if (!ints.every(Number.isInteger)) return null;
    if (queue.length === 0 || position < 0 || position > history.length) return null;
    if ([done, correct, mistakes, skipped].some((n) => n < 0) || done + queue.length !== total) return null;
    if (liveFeedback != null && queue[0].type !== LessonStep.PRACTICE) return null;
    const answers = [...history.map((h) => h.feedback).filter((f) => f != null), ...(liveFeedback != null ? [liveFeedback] : [])];
    const count = (o) => answers.filter((f) => f.outcome === o).length;
    if (count(Outcome.Correct) !== correct || count(Outcome.Wrong) !== mistakes || count(Outcome.Skipped) !== skipped) return null;
    const s = new LessonSession(queue, { total });
    s.#shown.push(...history);
    s.#liveFeedback = liveFeedback;
    s.#position = position;
    s.#done = done;
    s.#correct = correct;
    s.#mistakes = mistakes;
    s.#skipped = skipped;
    return s;
  }
}

// ---- Saving and continuing a run (LessonResume.kt) ----
//
// Steps are stored as references into the lesson (card and exercise indexes), not as copies, and
// checked against the lesson on load. The JSON is that of the Kotlin app (kotlinx.serialization:
// declared field order, default values left out, unknown keys ignored), so runs saved by it restore.

/** A step of a lesson by reference: TEACH and PRACTICE use `index`, COACH uses `kind`. */
export const StepRef = Object.freeze({
  TEACH: "teach",
  COACH: "coach",
  PRACTICE: "practice",
  of: (type, index = -1, kind = null) => ({ type, index, kind }),
});

export const SavedFeedback = (outcome, correctAnswer, explanation = null, given = null) =>
  ({ outcome, correctAnswer, explanation, given });

export const SavedStep = (step, feedback = null) => ({ step, feedback });

/**
 * The saved state of an unfinished lesson run (fields as in Kotlin, defaults filled in), with a
 * non-enumerable `progress` getter: how far the run is, 0 to 1. `fingerprint` changes whenever
 * the lesson content changes, so an old save is not applied to a new lesson; `graded` lists the
 * words already graded for review in this run.
 */
export function SessionSnapshot({
  version, lessonId, fingerprint, introCount, exerciseCount, total, queue, history,
  liveFeedback = null, position, done, correct = 0, mistakes = 0, skipped = 0, graded = [],
}) {
  const s = {
    version, lessonId, fingerprint, introCount, exerciseCount, total, queue, history,
    liveFeedback, position, done, correct, mistakes, skipped, graded,
  };
  Object.defineProperty(s, "progress", {
    get() { return this.total <= 0 ? 0 : Math.min(Math.max(this.done / this.total, 0), 1); },
  });
  return s;
}

// Schemas for decoding and encoding: [name, kind, default]; no default = required.
const FEEDBACK_FIELDS = [["outcome", "str"], ["correctAnswer", "str"], ["explanation", "str?", null], ["given", "str?", null]];
const STEP_REF_FIELDS = [["type", "str"], ["index", "int", -1], ["kind", "str?", null]];
const SAVED_STEP_FIELDS = [["step", STEP_REF_FIELDS], ["feedback", FEEDBACK_FIELDS, null]];
const SNAPSHOT_FIELDS = [
  ["version", "int"], ["lessonId", "str"], ["fingerprint", "int"], ["introCount", "int"],
  ["exerciseCount", "int"], ["total", "int"], ["queue", [STEP_REF_FIELDS]], ["history", [SAVED_STEP_FIELDS]],
  ["liveFeedback", FEEDBACK_FIELDS, null], ["position", "int"], ["done", "int"],
  ["correct", "int", 0], ["mistakes", "int", 0], ["skipped", "int", 0], ["graded", "strs", []],
];

function decodeFields(fields, json) {
  if (json === null || typeof json !== "object" || Array.isArray(json)) throw new TypeError("expected an object");
  const out = {};
  for (const [name, kind, def] of fields) {
    const value = json[name];
    if (value === undefined) {
      if (def === undefined) throw new TypeError(`missing field '${name}'`);
      out[name] = Array.isArray(def) ? [] : def;
    } else if (value === null && def === null) {
      out[name] = null;
    } else {
      out[name] = decodeValue(kind, value);
    }
  }
  return out;
}

function decodeValue(kind, value) {
  if (kind === "str" || kind === "str?") {
    if (typeof value !== "string") throw new TypeError("expected a string");
    return value;
  }
  if (kind === "int") {
    if (!Number.isInteger(value) || value < -(2 ** 31) || value >= 2 ** 31) throw new TypeError("expected an Int");
    return value;
  }
  if (kind === "strs") {
    if (!Array.isArray(value) || !value.every((s) => typeof s === "string")) throw new TypeError("expected strings");
    return [...value];
  }
  if (kind.length === 1 && Array.isArray(kind[0])) {
    if (!Array.isArray(value)) throw new TypeError("expected a list");
    return value.map((v) => decodeFields(kind[0], v));
  }
  return decodeFields(kind, value);
}

function encodeFields(fields, obj) {
  const parts = [];
  for (const [name, kind, def] of fields) {
    const value = obj[name] ?? null;
    if (def !== undefined && (Array.isArray(def) ? value?.length === 0 : value === def)) continue;
    parts.push(JSON.stringify(name) + ":" + encodeValue(kind, value));
  }
  return "{" + parts.join(",") + "}";
}

function encodeValue(kind, value) {
  if (typeof kind === "string") return JSON.stringify(kind === "strs" ? [...value] : value);
  if (kind.length === 1 && Array.isArray(kind[0])) return "[" + value.map((v) => encodeFields(kind[0], v)).join(",") + "]";
  return encodeFields(kind, value);
}

/** Structural equality of JSON-like values, as Kotlin data class equals(). */
function deepEqual(a, b) {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => Object.hasOwn(b, k) && deepEqual(a[k], b[k]));
}

const indexOfEqual = (list, item) => list.findIndex((x) => x === item || deepEqual(x, item));

export const SessionSnapshots = Object.freeze({
  VERSION: 1,

  /** The hash of the lesson's Kotlin JSON (see encodeLesson in course.js), as the Kotlin app computed it. */
  fingerprint(lesson) {
    return javaHashCode(encodeLesson(lesson));
  },

  /** The snapshot as JSON text, as the Kotlin app wrote it. */
  encode(snapshot) {
    return encodeFields(SNAPSHOT_FIELDS, snapshot);
  },

  /** The snapshot in `text`, or null if it can't be read. */
  decode(text) {
    try {
      return SessionSnapshot(decodeFields(SNAPSHOT_FIELDS, JSON.parse(text)));
    } catch {
      return null;
    }
  },

  /**
   * The state of `session` to save, or null when there is nothing worth saving: the run is
   * finished or nothing was done yet, or a step is not part of `lesson` (e.g. a review).
   * Pass `lessonFingerprint` when saving often: computing it serialises the whole lesson.
   */
  capture(lesson, session, graded = [], lessonFingerprint = SessionSnapshots.fingerprint(lesson)) {
    if (session.isBrowse || session.isFinished) return null;
    const shown = session.history;
    if (shown.length === 0 && session.liveFeedback == null) return null;
    const queue = [];
    for (const step of session.upcoming) {
      const ref = refOf(lesson, step);
      if (!ref) return null;
      queue.push(ref);
    }
    const history = [];
    for (const s of shown) {
      const ref = refOf(lesson, s.step);
      if (!ref) return null;
      history.push(SavedStep(ref, s.feedback ? saveFeedback(s.feedback) : null));
    }
    return SessionSnapshot({
      version: SessionSnapshots.VERSION,
      lessonId: lesson.id,
      fingerprint: lessonFingerprint,
      introCount: lesson.intro.length,
      exerciseCount: lesson.exercises.length,
      total: session.total,
      queue,
      history,
      liveFeedback: session.liveFeedback ? saveFeedback(session.liveFeedback) : null,
      position: session.position,
      done: session.done,
      correct: session.correct,
      mistakes: session.mistakes,
      skipped: session.skipped,
      graded: [...graded],
    });
  },

  /**
   * Continues a saved run of `lesson` as `{ session, graded: Set }`, or null if the snapshot does
   * not fit it (the lesson changed, an index is out of range, the counts don't add up): then
   * start afresh. Never throws: a corrupt save must never break the lesson.
   */
  restore(lesson, snapshot) {
    try {
      return restoreOrNull(lesson, snapshot);
    } catch {
      return null;
    }
  },
});

/** A continued session and the words it already graded for review. */
export const RestoredSession = (session, graded) => ({ session, graded });

function restoreOrNull(lesson, s) {
  if (s.version !== SessionSnapshots.VERSION || s.lessonId !== lesson.id) return null;
  if (s.introCount !== lesson.intro.length || s.exerciseCount !== lesson.exercises.length) return null;
  if (s.fingerprint !== SessionSnapshots.fingerprint(lesson)) return null;
  const queue = [];
  for (const ref of s.queue) {
    const step = stepOf(lesson, ref);
    if (!step) return null;
    queue.push(step);
  }
  const history = [];
  for (const saved of s.history) {
    const step = stepOf(lesson, saved.step);
    if (!step) return null;
    let feedback = null;
    if (saved.feedback != null) {
      feedback = loadFeedback(saved.feedback);
      if (!feedback) return null;
    }
    // Only exercises have answers.
    if ((feedback != null) !== (step.type === LessonStep.PRACTICE)) return null;
    history.push(ShownStep(step, feedback));
  }
  let live = null;
  if (s.liveFeedback != null) {
    live = loadFeedback(s.liveFeedback);
    if (!live) return null;
  }
  const session = LessonSession.restore({
    total: s.total,
    queue,
    history,
    liveFeedback: live,
    position: s.position,
    done: s.done,
    correct: s.correct ?? 0,
    mistakes: s.mistakes ?? 0,
    skipped: s.skipped ?? 0,
  });
  return session ? RestoredSession(session, new Set(s.graded ?? [])) : null;
}

function refOf(lesson, step) {
  switch (step.type) {
    case LessonStep.TEACH: {
      const i = indexOfEqual(lesson.intro, step.card);
      return i >= 0 ? StepRef.of(StepRef.TEACH, i) : null;
    }
    case LessonStep.COACH: return StepRef.of(StepRef.COACH, -1, step.kind);
    case LessonStep.PRACTICE: {
      const i = indexOfEqual(lesson.exercises, step.exercise);
      return i >= 0 ? StepRef.of(StepRef.PRACTICE, i) : null;
    }
    default: return null;
  }
}

function stepOf(lesson, ref) {
  const at = (list) => (Number.isInteger(ref.index) && ref.index >= 0 ? list[ref.index] : undefined);
  switch (ref.type) {
    case StepRef.TEACH: { const card = at(lesson.intro); return card ? LessonStep.Teach(card) : null; }
    case StepRef.COACH: return KINDS.includes(ref.kind) ? LessonStep.Coach(ref.kind) : null;
    case StepRef.PRACTICE: { const ex = at(lesson.exercises); return ex ? LessonStep.Practice(ex) : null; }
    default: return null;
  }
}

const saveFeedback = (f) => SavedFeedback(f.outcome, f.correctAnswer, f.explanation ?? null, f.given ?? null);

const loadFeedback = (f) =>
  Outcome.entries.includes(f.outcome) ? Feedback(f.outcome, f.correctAnswer, f.explanation ?? null, f.given ?? null) : null;

// ---- The lesson screen's state (LessonViewModel) ----

/** How a lesson is opened; `LessonMode.route(mode)` is its value in the URL ("resume", "fresh", "browse"). */
export const LessonMode = Object.freeze({
  /** Continue a saved run if there is one, else start one. */
  Resume: "Resume",
  /** Start a new scored run, dropping any saved one. */
  Fresh: "Fresh",
  /** Walk through a finished lesson with the answers shown; records nothing. */
  Browse: "Browse",
  route: (mode) => String(mode).toLowerCase(),
  /** The mode of a route value; Resume for anything unknown. */
  of: (route) => ["Resume", "Fresh", "Browse"].find((m) => m.toLowerCase() === route) ?? "Resume",
});

/** Where the lesson screen is: `{ type: "Loading" | "Active" | "Failed" }` or `{ type: "Finished", xp, accuracy }`. */
export const LessonPhase = Object.freeze({
  Loading: Object.freeze({ type: "Loading" }),
  Active: Object.freeze({ type: "Active" }),
  /** The lesson could not be loaded (unknown id or unreadable file). */
  Failed: Object.freeze({ type: "Failed" }),
  Finished: (xp, accuracy) => Object.freeze({ type: "Finished", xp, accuracy }),
});

/**
 * The state machine of one lesson screen, without any UI (Kotlin's LessonViewModel). A UI renders
 * from the state getters, calls the actions, and re-renders on every change via subscribe().
 *
 * Dependencies (`deps`):
 *  - `store`: the progress store (store.js): get(), subscribe(), savedSession(), writeSession(),
 *    completeLesson(), completeReview(), recordAnswer(), markTipSeen(), setSoundOn().
 *  - `loadLesson(id)`: the Lesson (or a promise of it); throws/rejects when it can't be loaded.
 *  - `loadVocabulary()`: every course Word (or a promise), for review distractors with a small deck.
 *  - `audio` (optional): `{ muted, play(text, asset, syllable) }` (AudioPlayer): muted while sound
 *    is off, and plays the right answer after a mistake.
 *  - `sounds` (optional): `{ play(sfx) }` with sfx "Correct", "Wrong" or "Complete" (audio.js Sfx).
 *  - `today` (optional): () → epoch day; `random` (optional): seededRandom() for building reviews;
 *    `setTimeout`/`clearTimeout` (optional): for the delayed pronunciation, so tests can control it.
 *
 * Opening a lesson: `new LessonController(deps, lessonId, mode)` then `await start()`. lessonId
 * REVIEW_LESSON_ID ("review") or SAVED_LESSON_ID ("saved") builds a review session instead.
 * Note: after a page reload the UI should reopen a lesson started with mode Fresh as Resume (e.g.
 * by replacing the "fresh" route once opened), or the saved run would be dropped.
 */
export class LessonController {
  #deps;
  #listeners = new Set();
  #session = new LessonSession([]);
  #lesson = null;
  /** SessionSnapshots.fingerprint of the lesson, computed once rather than on every save. */
  #fingerprint = 0;
  #exerciseCount = 0;
  /** Words already graded for review in this session: only the first answer counts. */
  #graded = new Set();
  #ready = false;
  #disposed = false;
  #timers = new Set();
  #unsubscribe = null;
  #mode;

  // State for the UI, copied from the session by sync().
  #phase = LessonPhase.Loading;
  #viewed = null;
  #position = 0;
  #runId = 0;
  #isLive = true;
  #canGoBack = false;
  #canGoForward = false;
  #progress = 0;
  #soundOn = true;
  #cards = [];

  constructor(deps, lessonId, mode = LessonMode.Resume) {
    this.#deps = deps;
    this.#mode = mode;
    /** The lesson id this controller runs. */
    this.lessonId = lessonId;
    /** A review session: of the deck, or of the saved words (SAVED_LESSON_ID). */
    this.isReview = lessonId === REVIEW_LESSON_ID || lessonId === SAVED_LESSON_ID;
    /** Browsing a finished lesson: free back and forward, answers shown, nothing recorded. */
    this.isBrowse = mode === LessonMode.Browse && !this.isReview;
    /** Unfinished runs of path lessons are saved, so they can be continued later. */
    this.isSaved = !this.isReview && !this.isBrowse;
  }

  /** LessonPhase: Loading, Active, Failed or Finished(xp, accuracy). */
  get phase() { return this.#phase; }
  /** The step on screen (live or looked back at) as a ShownStep `{ step, feedback }`, or null. */
  get viewed() { return this.#viewed; }
  /** The viewed position in this session; changes for every step shown, so each one starts fresh. */
  get position() { return this.#position; }
  /** Changes when the lesson starts over, so the first step starts fresh too. Key views by `${runId}/${position}`. */
  get runId() { return this.#runId; }
  /** The viewed step is the live one (answerable); otherwise looking back (or browsing). */
  get isLive() { return this.#isLive; }
  get canGoBack() { return this.#canGoBack; }
  get canGoForward() { return this.#canGoForward; }
  /** Progress of the live step (0..1), not the viewed one; while browsing, of the viewed one. */
  get progress() { return this.#progress; }
  get soundOn() { return this.#soundOn; }
  /** The word cards hints and explanations come from: the lesson's intro, or the known words in a review. */
  get cards() { return this.#cards; }
  /** The loaded (or built) lesson, or null while loading. */
  get lesson() { return this.#lesson; }
  /** The underlying LessonSession (read-only use: scores, history). */
  get session() { return this.#session; }

  /** The hint cards for the viewed exercise (LessonPlan.focusCards); empty for other steps. */
  get hints() {
    const step = this.#viewed?.step;
    return step?.type === LessonStep.PRACTICE ? LessonPlan.focusCards(step.exercise, this.#cards) : [];
  }

  /**
   * What swiping left / the Continue of a card does: "next" on a live card, "continue" on an
   * answered live exercise, "forward" while looking back, or null when nothing (an unanswered
   * exercise, or the last browsed step, where the UI may close the lesson).
   */
  get forwardAction() {
    if (this.#phase !== LessonPhase.Active || !this.#viewed) return null;
    if (!this.#isLive) return this.#canGoForward ? "forward" : null;
    if (this.#viewed.step.type === LessonStep.PRACTICE) return this.#viewed.feedback ? "continue" : null;
    return "next";
  }

  /** Calls `fn(controller)` after every state change; returns a function that unsubscribes. */
  subscribe(fn) {
    this.#listeners.add(fn);
    return () => this.#listeners.delete(fn);
  }

  #emit() {
    // A failing listener (the UI) must not stop the run: finishing still has to be recorded.
    for (const fn of [...this.#listeners]) {
      try { fn(this); } catch (e) { console.error(e); }
    }
  }

  /** Loads the lesson (or builds the review) and starts, resumes or browses it. Resolves when Active, Failed or Finished. */
  async start() {
    if (this.#disposed || this.#unsubscribe) return; // closed already, or started twice
    const { store } = this.#deps;
    this.#soundOn = store.get().soundOn ?? true;
    this.#applyMute();
    this.#unsubscribe = store.subscribe(() => {
      const on = store.get().soundOn ?? true;
      if (on !== this.#soundOn) {
        this.#soundOn = on;
        this.#applyMute();
        this.#emit();
      }
    });
    let loaded;
    let teach;
    try {
      if (this.isReview) {
        [loaded, teach] = await this.#buildReview();
      } else {
        loaded = await this.#deps.loadLesson(this.lessonId);
        teach = loaded.intro;
      }
    } catch (e) {
      // A missing or broken lesson file shows a message instead of crashing.
      if (this.#disposed) return;
      console.warn(`Lesson ${this.lessonId} could not be loaded`, e);
      this.#phase = LessonPhase.Failed;
      this.#emit();
      return;
    }
    if (this.#disposed) return;
    if (this.isSaved) this.#fingerprint = SessionSnapshots.fingerprint(loaded);
    this.#lesson = loaded;
    this.#cards = teach;
    this.#exerciseCount = loaded.exercises.length;
    if (this.isBrowse) {
      this.#session = LessonSession.browse(LessonPlan.browseSteps(loaded));
    } else {
      const saved = this.isSaved && this.#mode === LessonMode.Resume ? store.savedSession(this.lessonId) : null;
      // A save that no longer fits the lesson is dropped (and overwritten by the next save).
      const restored = saved ? SessionSnapshots.restore(loaded, saved) : null;
      if (restored) for (const w of restored.graded) this.#graded.add(w);
      this.#session = restored?.session ?? new LessonSession(LessonPlan.steps(loaded, this.#seenKinds()));
    }
    this.#ready = true;
    this.#phase = LessonPhase.Active;
    this.#sync();
    if (!this.isBrowse && this.#session.isFinished) this.#finish();
  }

  #seenKinds() {
    const seen = this.#deps.store.get().seenTips ?? new Set();
    return new Set([...seen].filter((name) => KINDS.includes(name)));
  }

  async #buildReview() {
    const { store } = this.#deps;
    const { deck, saved: savedMap } = store.get();
    const today = this.#deps.today ? this.#deps.today() : todayEpochDay();
    const saved = this.lessonId === SAVED_LESSON_ID ? [...savedMap.values()] : null;
    const words = saved
      ? ReviewBuilder.savedSession(saved, deck, today)
      : Scheduler.session([...deck.values()], today).map((c) => c.word);
    const known = distinctBy([...[...deck.values()].map((c) => c.word), ...(saved ?? [])], (w) => w.hanzi);
    // Distractors from the deck; with a small deck, add words from the whole course.
    const pool = known.length >= 8 ? known : [...known, ...(await this.#deps.loadVocabulary())];
    const title = saved ? "Saved words" : "Review";
    // Parsed, so the exercises get their default fields (e.g. a choice's instruction) like lesson files.
    const lesson = parseLesson(ReviewBuilder.build(words, pool, this.#deps.random, this.lessonId, title));
    return [lesson, LessonPlan.cardsOf(known)];
  }

  /** Copies the session into the UI state, saves it and notifies subscribers. */
  #sync() {
    const s = this.#session;
    this.#viewed = s.viewed;
    this.#position = s.position;
    this.#isLive = s.isLive;
    this.#canGoBack = s.canGoBack;
    this.#canGoForward = s.canGoForward;
    this.#progress = s.progress;
    this.#save();
    this.#emit();
  }

  #save() {
    if (!this.isSaved || !this.#ready || !this.#lesson || this.#disposed) return;
    const snapshot = SessionSnapshots.capture(this.#lesson, this.#session, this.#graded, this.#fingerprint);
    this.#deps.store.writeSession(this.lessonId, snapshot ? SessionSnapshots.encode(snapshot) : null);
  }

  /** Drops this run, saved state included, and starts the lesson again (path lessons only). */
  restart() {
    const current = this.#lesson;
    if (!current || !this.isSaved) return;
    this.#session = new LessonSession(LessonPlan.steps(current, this.#seenKinds()));
    this.#graded.clear();
    this.#runId++;
    this.#phase = LessonPhase.Active;
    this.#sync();
    if (this.#session.isFinished) this.#finish();
  }

  /** Looks at the previous step. */
  back() {
    if (this.#session.back()) this.#sync();
  }

  /** Looks at the next step, up to the live one (browsing: up to the last). */
  forward() {
    if (this.#session.forward()) this.#sync();
  }

  /** Moves past a live teaching or "How this works" card (marking the tip seen). */
  next() {
    const step = this.#session.advance();
    if (!step) return;
    if (step.type === LessonStep.COACH) this.#deps.store.markTipSeen(step.kind);
    this.#sync();
    if (this.#session.isFinished) this.#finish();
  }

  /**
   * Records the answer to the live exercise: `outcome` an Outcome, `given` what the learner
   * answered (shown as "You answered"), if anything. Plays the effect and, after a mistake (and
   * every built sentence), the right answer. Ignored when the live step was already answered.
   */
  submit(outcome, given = null) {
    const live = this.#session.live;
    if (live?.type !== LessonStep.PRACTICE) return;
    const exercise = live.exercise;
    const feedback = Feedback(outcome, LessonPlan.correctAnswer(exercise), LessonPlan.explanation(exercise, this.#cards), given);
    if (!this.#session.answer(feedback)) return;
    const words = Scheduler.testedWords(exercise).filter((w) => {
      if (this.#graded.has(w)) return false;
      this.#graded.add(w);
      return true;
    });
    if (words.length > 0) this.#deps.store.recordAnswer(words, Outcome.countsAsCorrect(outcome));
    this.#sync();
    if (outcome === Outcome.Correct) this.#sound("Correct");
    else if (outcome === Outcome.Wrong) this.#sound("Wrong");
    // Let the learner hear the right answer after a mistake (and every built sentence).
    if (outcome === Outcome.Wrong) this.#speakAnswer(exercise, 450);
    else if (exercise.type === "arrange") this.#speakAnswer(exercise, 250);
  }

  /** After the feedback of the live exercise, moves on; a wrong answer comes back at the end. */
  continueAfterFeedback() {
    if (!this.#session.continueAfterFeedback()) return;
    this.#sync();
    if (this.#session.isFinished) this.#finish();
  }

  /** Turns all sounds (effects, pronunciations, speech) off or on, and remembers it. */
  toggleSound() {
    this.#soundOn = !this.#soundOn;
    this.#applyMute();
    this.#deps.store.setSoundOn?.(this.#soundOn);
    this.#emit();
  }

  /** Call when the lesson screen closes: stops listening, cancels pending sounds and unmutes the other screens. */
  dispose() {
    this.#disposed = true;
    this.#unsubscribe?.();
    this.#unsubscribe = null;
    const clear = this.#deps.clearTimeout ?? globalThis.clearTimeout;
    for (const t of this.#timers) clear(t);
    this.#timers.clear();
    this.#listeners.clear();
    // The mute switch belongs to lessons: leaving one restores sound for the other screens.
    if (this.#deps.audio) this.#deps.audio.muted = false;
  }

  #applyMute() {
    // Mutes pronunciations and speech too, not just effects.
    if (this.#deps.audio && !this.#disposed) this.#deps.audio.muted = !this.#soundOn;
  }

  #sound(sfx) {
    if (this.#soundOn) this.#deps.sounds?.play(sfx);
  }

  #speakAnswer(exercise, delayMs) {
    const audio = this.#deps.audio;
    if (!audio) return;
    const set = this.#deps.setTimeout ?? globalThis.setTimeout;
    const timer = set(() => {
      this.#timers.delete(timer);
      if (this.#disposed) return;
      switch (exercise.type) {
        case "choice": {
          const answer = exercise.options[exercise.answer];
          if (answer != null && hasHan(answer)) audio.play(answer);
          else if (exercise.speak != null) audio.play(exercise.speak, exercise.audio);
          else if (hasHan(exercise.prompt)) audio.play(exercise.prompt);
          break;
        }
        case "listen": audio.play(exercise.speak, exercise.audio); break;
        case "tone": audio.play(exercise.hanzi ?? Pinyin.toMarked(exercise.pinyin), exercise.audio, exercise.pinyin); break;
        case "arrange": audio.play(exercise.answer.join("")); break;
        case "write": audio.play(exercise.character); break;
      }
    }, delayMs);
    this.#timers.add(timer);
  }

  #finish() {
    if (this.isBrowse) return;
    const s = this.#session;
    const xp = this.isReview && this.#exerciseCount === 0 ? 0 : LessonPlan.xp(s.mistakes, s.skipped);
    const accuracy = LessonPlan.accuracy(s.correct, s.mistakes, s.skipped);
    this.#phase = LessonPhase.Finished(xp, accuracy);
    this.#sound("Complete");
    const words = this.#lesson ? Scheduler.wordsOf(this.#lesson) : [];
    // completeLesson also clears the saved run.
    if (!this.isReview) this.#deps.store.completeLesson(this.lessonId, xp, words);
    else if (xp > 0) this.#deps.store.completeReview(xp);
    this.#emit();
  }
}

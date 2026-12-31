// Stories: short dialogues and narrated stories for reading and listening, with comprehension
// questions; and picture words, a picture dictionary by topic with a quiz per topic.
// Content: web/content/stories/stories.json and web/content/stories/pictures.json.
// Port of Stories.kt. The logic comes first; the screens follow in their own section.

import { distinctBy, seededRandom, shuffled } from "./util.js";
import { h, zh, py, icon, button, iconButton, speakerButton, picture, spinner, emptyState, topBar, tabHeader, openDialog, speakableText, replace, tonedPy } from "./ui.js";
import { hasHan, isMostlyHan, formatDefinition } from "./chinese.js";
import { Word } from "./review.js";
import { Sfx } from "./audio.js";

// ---- Logic ----

// Parsing follows kotlinx.serialization with ContentJson's settings: unknown keys are ignored,
// missing optional fields get the Kotlin defaults, and a missing required field or a value of the
// wrong type throws (so a broken file is noticed, and load functions can fall back to an empty list).

function fail(where, message) {
  throw new Error(`${where}: ${message}`);
}

function object(value, where) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) fail(where, "expected an object");
  return value;
}

/** A string field; `fallback` undefined means required. Explicit null is refused unless `nullable`. */
function string(obj, key, where, fallback, nullable = false) {
  const value = obj[key];
  if (value === undefined) {
    if (fallback === undefined) fail(where, `missing "${key}"`);
    return fallback;
  }
  if (value === null && nullable) return null;
  if (typeof value !== "string") fail(where, `"${key}" should be a string`);
  return value;
}

/** A list field, each item read by `read(item, where)`; `fallback` undefined means required. */
function list(obj, key, where, read, fallback) {
  const value = obj[key];
  if (value === undefined) {
    if (fallback === undefined) fail(where, `missing "${key}"`);
    return fallback;
  }
  if (!Array.isArray(value)) fail(where, `"${key}" should be a list`);
  return value.map((item, i) => read(item, `${where}.${key}[${i}]`));
}

function integer(obj, key, where) {
  const value = obj[key];
  if (value === undefined) fail(where, `missing "${key}"`);
  if (!Number.isInteger(value)) fail(where, `"${key}" should be a whole number`);
  return value;
}

const parseJson = (json) => (typeof json === "string" ? JSON.parse(json) : json);

// ---- Stories ----

/** A speaker of a dialogue: `{ name, emoji = "" }`. */
export const StorySpeaker = ({ name, emoji = "" }) => ({ name, emoji });

/** One line of a story: `{ speaker = null, hanzi, pinyin = "", english = "" }`; `speaker` is a StorySpeaker name in a dialogue, null in a narrated story. */
export const StoryLine = ({ speaker = null, hanzi, pinyin = "", english = "" }) => ({ speaker, hanzi, pinyin, english });

/** A comprehension question: `{ question, options, answer (index into options), explain = null }`. */
export const StoryQuestion = ({ question, options, answer, explain = null }) => ({ question, options, answer, explain });

/**
 * A story with the Kotlin defaults. `level` is a CourseLevel id. The computed Kotlin property
 * `isDialogue` (it has speakers) is a field set here.
 */
export function Story({ id, title, titleHanzi = "", level = "", emoji = "", description = "", speakers = [], lines, questions = [] }) {
  return { id, title, titleHanzi, level, emoji, description, speakers, lines, questions, isDialogue: speakers.length > 0 };
}

function readSpeaker(value, where) {
  const o = object(value, where);
  return StorySpeaker({ name: string(o, "name", where), emoji: string(o, "emoji", where, "") });
}

function readLine(value, where) {
  const o = object(value, where);
  return StoryLine({
    speaker: string(o, "speaker", where, null, true),
    hanzi: string(o, "hanzi", where),
    pinyin: string(o, "pinyin", where, ""),
    english: string(o, "english", where, ""),
  });
}

function readQuestion(value, where) {
  const o = object(value, where);
  return StoryQuestion({
    question: string(o, "question", where),
    options: list(o, "options", where, (v, w) => (typeof v === "string" ? v : fail(w, "should be a string"))),
    answer: integer(o, "answer", where),
    explain: string(o, "explain", where, null, true),
  });
}

function readStory(value, where) {
  const o = object(value, where);
  const id = string(o, "id", where);
  where = `story ${id}`;
  return Story({
    id,
    title: string(o, "title", where),
    titleHanzi: string(o, "titleHanzi", where, ""),
    level: string(o, "level", where, ""),
    emoji: string(o, "emoji", where, ""),
    description: string(o, "description", where, ""),
    speakers: list(o, "speakers", where, readSpeaker, []),
    lines: list(o, "lines", where, readLine),
    questions: list(o, "questions", where, readQuestion, []),
  });
}

/** Parses a StoryCollection (`{ stories: [...] }`, as text or an already parsed object) into its list of stories. Throws if broken. */
export function parseStories(json) {
  return list(object(parseJson(json), "stories.json"), "stories", "stories.json", readStory);
}

/** The level group for stories without a known level; the same as CourseLevels.More. */
const MORE_LEVEL = Object.freeze({ id: "", title: "More", subtitle: "", description: "" });

export const Stories = Object.freeze({
  /** Path of the stories, relative to web/. */
  ASSET: "content/stories/stories.json",

  parse: parseStories,

  /**
   * Stories grouped by course level, in the order of `levels` (CourseLevel objects); unknown levels
   * go to a final "More" group (CourseLevels.More). Empty groups are left out. Returns [level, stories] pairs.
   */
  groups(stories, levels) {
    const known = new Set(levels.map((l) => l.id));
    const groups = levels.map((level) => [level, stories.filter((s) => s.level === level.id)]);
    const rest = stories.filter((s) => !known.has(s.level));
    return [...groups, [MORE_LEVEL, rest]].filter(([, list]) => list.length > 0);
  },

  /** The level to show first: the picked one if it is a group, else the first group with an unread story, else 0. */
  selectedGroup(groups, pickedLevelId, finishedIds) {
    const picked = groups.findIndex(([level]) => level.id === pickedLevelId);
    if (picked >= 0) return picked;
    const unread = groups.findIndex(([, list]) => list.some((s) => !finishedIds.has(s.id)));
    return unread >= 0 ? unread : 0;
  },
});

// ---- Picture words ----

/**
 * A picture word: `{ emoji, hanzi, pinyin = "", english = "" }`. Kotlin's `toWord()` is the helper
 * PictureWords.toWord(item).
 */
export const PictureWord = ({ emoji, hanzi, pinyin = "", english = "" }) => ({ emoji, hanzi, pinyin, english });

/** A topic of picture words: `{ id, title, titleHanzi = "", emoji = "", items = [] }`. */
export const PictureCategory = ({ id, title, titleHanzi = "", emoji = "", items = [] }) => ({ id, title, titleHanzi, emoji, items });

function readPictureWord(value, where) {
  const o = object(value, where);
  return PictureWord({
    emoji: string(o, "emoji", where),
    hanzi: string(o, "hanzi", where),
    pinyin: string(o, "pinyin", where, ""),
    english: string(o, "english", where, ""),
  });
}

function readCategory(value, where) {
  const o = object(value, where);
  const id = string(o, "id", where);
  where = `category ${id}`;
  return PictureCategory({
    id,
    title: string(o, "title", where),
    titleHanzi: string(o, "titleHanzi", where, ""),
    emoji: string(o, "emoji", where, ""),
    items: list(o, "items", where, readPictureWord, []),
  });
}

/** Parses a PictureCollection (`{ categories: [...] }`, text or object) into its list of categories. Throws if broken. */
export function parsePictures(json) {
  return list(object(parseJson(json), "pictures.json"), "categories", "pictures.json", readCategory);
}

export const PictureWords = Object.freeze({
  /** Path of the picture words, relative to web/. */
  ASSET: "content/stories/pictures.json",

  parse: parsePictures,

  /** A picture word as a Word (`{ hanzi, pinyin, english, image }`) to save for review, with its picture; blank fields are null. */
  toWord(item) {
    return { hanzi: item.hanzi, pinyin: item.pinyin.trim() ? item.pinyin : null, english: item.english.trim() ? item.english : null, image: item.emoji };
  },
});

export const PictureRoundKind = Object.freeze({
  /** The word is shown and spoken; pick its picture. */
  PickPicture: "PickPicture",
  /** A picture is shown; pick its word. */
  PickWord: "PickWord",
});

/** One quiz round: its kind, the answer and the options (which contain the answer object itself). */
export class PictureRound {
  constructor(kind, answer, options) {
    this.kind = kind;
    this.answer = answer;
    this.options = options;
  }

  get answerIndex() {
    return this.options.indexOf(this.answer);
  }
}

export const PictureQuiz = Object.freeze({
  ROUNDS: 10,
  OPTIONS: 4,

  /**
   * `count` rounds over `items`, alternating "which picture is …?" and "what is this?". Each word
   * is asked once before any is asked again (never twice in a row), and each round has OPTIONS
   * distinct options (by picture and by word) including the answer. Empty if there are too few items.
   * `random` comes from seededRandom(), so a quiz can be rebuilt from its seed.
   */
  rounds(items, random = seededRandom(), count = PictureQuiz.ROUNDS) {
    const pool = distinctBy(distinctBy(items, (it) => it.hanzi), (it) => it.emoji);
    if (pool.length < PictureQuiz.OPTIONS || count <= 0) return [];
    const answers = [];
    while (answers.length < count) {
      const next = shuffled(pool, random);
      if (answers.length > 0 && next[0] === answers[answers.length - 1]) {
        [next[0], next[next.length - 1]] = [next[next.length - 1], next[0]];
      }
      answers.push(...next);
    }
    return answers.slice(0, count).map((answer, i) => {
      const others = shuffled(pool.filter((it) => it !== answer), random).slice(0, PictureQuiz.OPTIONS - 1);
      return new PictureRound(
        i % 2 === 0 ? PictureRoundKind.PickPicture : PictureRoundKind.PickWord,
        answer,
        shuffled([...others, answer], random),
      );
    });
  },
});

// ---- Story playback timing ("Play all") ----

/**
 * Timing of "Play all": pause between lines, grace time for playback to start, polling interval,
 * and the longest a line is waited for. The player counts as done after being idle twice in a row,
 * because a chain of recordings has short gaps.
 */
export const StoryPlayback = Object.freeze({
  LINE_PAUSE_MS: 350,
  START_GRACE_MS: 500,
  POLL_MS: 120,
  MAX_LINE_MS: 20000,
});

// ---- Static texts of the screens ----

/** The UI texts of the Stories tab, the story reader, its questions and the picture words. */
export const StoriesTexts = Object.freeze({
  title: "Stories",
  sections: Object.freeze({ stories: "Stories", pictures: "Picture words" }),

  list: Object.freeze({
    intro: "Short dialogues and stories to read and listen to. Tap a word for its meaning.",
    loadFailed: "The stories couldn't be loaded. Try reinstalling the app.",
    /** A level chip: `Beginner  2/5`. */
    levelChip: (level, finished, total) => `${level.title}  ${finished}/${total}`,
    /** The small line of a story card: `Dialogue · 12 lines`. */
    cardInfo: (story) => `${story.isDialogue ? "Dialogue" : "Story"} · ${story.lines.length} lines`,
    done: "✓",
  }),

  reader: Object.freeze({
    notFound: "This story couldn't be opened.",
    back: "Back",
    backToStories: "Back to stories",
    pinyin: "Pinyin",
    english: "English",
    playAll: "▶ Play all",
    stop: "■ Stop",
    hint: "Tap a word for its meaning, a line for its English, or ▶ to hear it.",
    /** The button under the lines. */
    done: (story) => (story.questions.length === 0 ? "Finish" : "Questions →"),
    /** Avatar of a speaker without an emoji. */
    defaultSpeakerEmoji: "🙂",
  }),

  word: Object.freeze({
    save: "⭐ Save",
    saved: "✓ Saved",
    saveHint: "Saved words come up in your reviews.",
    /** How many dictionary definitions the word sheet shows, joined by "; ". */
    definitions: 3,
  }),

  questions: Object.freeze({
    progress: (index, total) => `Question ${index + 1} of ${total}`,
    check: "Check",
    continue: "Continue",
    correct: "Nice work! 🎉",
    wrong: (question) => `Correct answer: ${question.options[question.answer] ?? ""}`,
  }),

  finished: Object.freeze({
    emoji: "🎉",
    title: "Story complete!",
    score: (correct, total) => `${correct} of ${total} questions right`,
    backToStories: "Back to stories",
    readAgain: "Read again",
  }),

  pictures: Object.freeze({
    intro: "Learn everyday words from pictures: numbers, animals, food, the home and more. " +
      "Pick a topic, tap a picture to hear it, then test yourself with a quiz.",
    loadFailed: "The picture words couldn't be loaded. Try reinstalling the app.",
    wordCount: (category) => `${category.items.length} words`,
    quiz: "🎯 Quiz",
    categoryHint: "Tap a picture to hear the word. ⭐ Save it to practise it in your reviews.",
    quizButton: "🎯 Quiz: test yourself",
    backToPictureWords: "Back to picture words",
  }),

  pictureQuiz: Object.freeze({
    title: (category) => `Quiz · ${category.title}`,
    backToPictures: "Back to the pictures",
    tooFew: `This topic needs at least ${PictureQuiz.OPTIONS} pictures for a quiz.`,
    progress: (index, total) => `Round ${index + 1} of ${total}`,
    pickPicture: "Which picture is",
    pickWord: "What is this?",
    correct: "Nice work! 🎉",
    wrong: "Not quite",
    /** The answer line under the verdict. */
    answer: (word) => `${word.hanzi}  ${word.pinyin}  ·  ${word.english}`,
    /** In "what is this?", an option after answering shows its English too. */
    option: (word, checked) => (checked ? `${word.pinyin} · ${word.english}` : word.pinyin),
    continue: (index, total) => (index + 1 < total ? "Continue" : "See my score"),
    finishedTitle: "Quiz complete!",
    finishedEmoji: (score, total) => (score === total ? "🏆" : score * 2 >= total ? "🎉" : "💪"),
    score: (score, total) => `${score} of ${total} right`,
    tryAgain: "Try again",
  }),
});

// ---- Screens ----

// The Stories tab (stories and picture words), the story reader (#/story/<id>), a topic of picture
// words (#/pictures/<id>) and its quiz (#/pictures/<id>/quiz). Screens build their DOM only when
// mounted; the helpers in StoryView are pure (tests/stories-screens.test.js).

/** Pure helpers of the screens. */
export const StoryView = Object.freeze({
  /**
   * Each speaker's name → { index, speaker, right }. In a dialogue the first speaker is on the left
   * and the others alternate right, left, … (like a chat).
   */
  speakers(story) {
    const map = new Map();
    story.speakers.forEach((speaker, index) => {
      if (!map.has(speaker.name)) map.set(speaker.name, { index, speaker, right: index % 2 === 1 });
    });
    return map;
  },

  /** The meaning shown for a tapped word: its first few dictionary definitions, joined by "; ". */
  meaning(entry) {
    return entry.definitions.slice(0, StoriesTexts.word.definitions).map(formatDefinition).join("; ");
  },

  /** The Word saved for review from a tapped word of a story. */
  word(text, entry) {
    return Word(text, entry.pinyinMarked, StoryView.meaning(entry) || null);
  },

  /**
   * Groups segmented text into runs that must not be broken across lines: each tappable word
   * keeps the closing punctuation after it (。，？…) and the opening punctuation before it (“《（).
   * Returns a list of runs, each a list of segments ({ text, entry }); punctuation pieces have entry null.
   */
  runs(segments) {
    const runs = [];
    let open = "";
    for (const seg of segments) {
      if (seg.entry && hasHan(seg.text)) {
        runs.push(open ? [{ text: open, entry: null }, seg] : [seg]);
        open = "";
        continue;
      }
      let text = open + seg.text;
      open = "";
      const close = runs.length > 0 && text.match(CLOSING);
      if (close && runs[runs.length - 1].some((s) => s.entry)) {
        runs[runs.length - 1].push({ text: close[0], entry: null });
        text = text.slice(close[0].length);
      }
      const opening = text.match(OPENING);
      if (opening) {
        open = opening[0];
        text = text.slice(0, text.length - open.length);
      }
      if (text) runs.push([{ text, entry: null }]);
    }
    if (open) runs.push([{ text: open, entry: null }]);
    return runs;
  },

  /**
   * Waits until the line just started has finished playing (see StoryPlayback): a grace time for
   * playback to start, then until the player is idle twice in a row, at most MAX_LINE_MS.
   * Returns early when `cancelled()` becomes true.
   */
  async awaitPlayback(audio, cancelled = () => false, sleep = delay) {
    await sleep(StoryPlayback.START_GRACE_MS);
    let idle = 0;
    let waited = StoryPlayback.START_GRACE_MS;
    while (idle < 2 && waited < StoryPlayback.MAX_LINE_MS && !cancelled()) {
      idle = audio.isBusy ? 0 : idle + 1;
      await sleep(StoryPlayback.POLL_MS);
      waited += StoryPlayback.POLL_MS;
    }
  },
});

const CLOSING = /^[。，、；：？！）》」』”’〉】…·．,.;:?!)\]%]+/u;
const OPENING = /[（《「『“‘〈【(\[]+$/u;
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const reducedMotion = () => globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

// ---- Loading (once per app run; a failed load is retried next time) ----

let storiesPromise = null;
let picturesPromise = null;

function loadStories(app) {
  return (storiesPromise ??= app.content.stories().then(parseStories).catch((e) => {
    console.warn("Stories not loaded", e);
    storiesPromise = null;
    return [];
  }));
}

function loadPictures(app) {
  return (picturesPromise ??= app.content.pictures().then(parsePictures).catch((e) => {
    console.warn("Picture words not loaded", e);
    picturesPromise = null;
    return [];
  }));
}

const loadLevels = (app) => app.content.course().then((c) => c.levels ?? []).catch(() => []);

/** Says a picture word: its recording, else its syllables (with the dictionary's reading), else speech. */
function speakPicture(app, dictionary, item) {
  app.audio.speakWord(item.hanzi, dictionary?.find(item.hanzi, item.pinyin)?.pinyin ?? null);
}

function playSfx(app, kind) {
  if (app.store.get().soundOn) app.audio.sfx(kind);
}

/** A page's "not found" state with a back button. */
function notFound(app, text) {
  return [topBar({ title: StoriesTexts.title, back: true, app }),
    emptyState("📖", text, null, button(StoriesTexts.reader.back, () => app.back(), { kind: "tonal" }))];
}

/** A top bar with the topic's picture before its titles. */
function pictureTopBar(image, options) {
  const bar = topBar(options);
  const pic = picture(image, 36, "stories-bar-pic");
  if (pic) bar.insertBefore(pic, bar.querySelector(".topbar-title"));
  return bar;
}

// ---- The Stories tab ----

/** The tab's state while the app runs: the open section and the level the learner picked. */
const tabState = { section: "stories", pickedLevel: null };

export function mountStories(root, app) {
  const T = StoriesTexts;
  const screen = h("div", { class: "screen stories-tab" });
  root.append(screen);

  const storiesPanel = h("div", { class: "stack stories-panel", id: "stories-panel-stories" });
  const picturesPanel = h("div", { class: "stack stories-panel", id: "stories-panel-pictures" });
  const segButtons = new Map();
  const seg = h("div", { class: "stories-seg", role: "group", "aria-label": "Section" });
  for (const key of ["stories", "pictures"]) {
    const b = h("button", { type: "button", class: "stories-seg-btn", "aria-controls": "stories-panel-" + key, onclick: () => show(key) },
      icon("check", { cls: "icon stories-seg-check" }), h("span", null, T.sections[key]));
    segButtons.set(key, b);
    seg.append(b);
  }
  screen.append(tabHeader(app, T.title), seg, storiesPanel, picturesPanel);

  // Stories
  let storyData = null; // { stories, levels }
  let finishedKey = null;
  let chipScroll = 0;
  const renderStories = () => {
    if (!storyData) return;
    const finished = app.store.get().finishedStories;
    finishedKey = [...finished].join("\n");
    const intro = h("p", { class: "muted" }, T.list.intro);
    const groups = Stories.groups(storyData.stories, storyData.levels);
    if (groups.length === 0) {
      replace(storiesPanel, intro, emptyState("📚", T.list.loadFailed));
      return;
    }
    const selected = Stories.selectedGroup(groups, tabState.pickedLevel, finished);
    const oldChips = storiesPanel.querySelector(".stories-levels");
    if (oldChips) chipScroll = oldChips.scrollLeft;
    const chips = groups.length > 1 ? h("div", { class: "h-scroll stories-levels", role: "group", "aria-label": "Level" },
      groups.map(([level, list], i) => h("button", {
        type: "button", class: "chip", "aria-pressed": String(i === selected),
        onclick: () => { tabState.pickedLevel = level.id; renderStories(); },
      }, T.list.levelChip(level, list.filter((s) => finished.has(s.id)).length, list.length)))) : null;
    const list = groups[selected]?.[1] ?? [];
    replace(storiesPanel, intro, chips, h("div", { class: "stack stories-cards" }, list.map((s) => storyCard(app, s, finished.has(s.id)))));
    if (chips) {
      chips.scrollLeft = chipScroll;
      // Keep the selected chip in view.
      const active = chips.children[selected];
      if (active && (active.offsetLeft < chips.scrollLeft || active.offsetLeft + active.offsetWidth > chips.scrollLeft + chips.clientWidth)) {
        chips.scrollLeft = active.offsetLeft - 16;
      }
    }
  };

  // Picture words
  let picturesLoaded = false;
  const loadPicturePanel = () => {
    if (picturesLoaded) return;
    picturesLoaded = true;
    replace(picturesPanel, spinner());
    loadPictures(app).then((categories) => {
      const intro = h("p", { class: "muted" }, categories.length ? T.pictures.intro : T.pictures.loadFailed);
      replace(picturesPanel, intro, categories.length
        ? h("div", { class: "grid stories-cats" }, categories.map((c) => categoryCard(app, c)))
        : emptyState("🖼️", T.pictures.loadFailed));
      if (!categories.length) picturesLoaded = false;
    });
  };

  let storiesLoading = false;
  const loadStoryPanel = () => {
    if (storyData || storiesLoading) return;
    storiesLoading = true;
    replace(storiesPanel, spinner());
    Promise.all([loadStories(app), loadLevels(app)]).then(([stories, levels]) => {
      storiesLoading = false;
      storyData = stories.length ? { stories, levels } : null;
      if (storyData) renderStories();
      else replace(storiesPanel, h("p", { class: "muted" }, T.list.intro), emptyState("📚", T.list.loadFailed));
    });
  };

  function show(key) {
    tabState.section = key;
    for (const [k, b] of segButtons) b.setAttribute("aria-pressed", String(k === key));
    storiesPanel.hidden = key !== "stories";
    picturesPanel.hidden = key !== "pictures";
    if (key === "stories") loadStoryPanel();
    else loadPicturePanel();
  }
  show(tabState.section);

  const unsubscribe = app.store.subscribe((state) => {
    if (storyData && [...state.finishedStories].join("\n") !== finishedKey) renderStories();
  });
  return { dispose: unsubscribe };
}

function storyCard(app, story, done) {
  const T = StoriesTexts.list;
  return h("button", {
    type: "button", class: ["card", "stories-card", done && "done"],
    onclick: () => app.navigate("story/" + encodeURIComponent(story.id)),
  },
  picture(story.emoji, 48, "stories-card-pic") ?? h("span", { class: "stories-card-pic" }),
  h("span", { class: "stories-card-text" },
    h("span", { class: "stories-card-title" }, story.title),
    story.titleHanzi.trim() ? zh(story.titleHanzi, "hanzi stories-card-hanzi") : null,
    story.description.trim() ? h("span", { class: "stories-card-desc" }, story.description) : null,
    h("span", { class: "stories-card-info" }, T.cardInfo(story))),
  done ? h("span", { class: "stories-done" }, icon("check"), h("span", { class: "sr-only" }, "Finished")) : null);
}

function categoryCard(app, category) {
  const T = StoriesTexts.pictures;
  const path = "pictures/" + encodeURIComponent(category.id);
  return h("div", { class: "card stories-cat" },
    h("button", { type: "button", class: "stories-cat-open", onclick: () => app.navigate(path) },
      picture(category.emoji, 56),
      h("span", { class: "stories-cat-title" }, category.title),
      category.titleHanzi.trim() ? zh(category.titleHanzi, "hanzi stories-cat-hanzi") : null,
      h("span", { class: "stories-cat-count" }, T.wordCount(category))),
    h("button", {
      type: "button", class: "btn btn-tonal btn-sm stories-cat-quiz", "aria-label": `Quiz: ${category.title}`,
      onclick: () => app.navigate(path + "/quiz"),
    }, T.quiz));
}

// ---- Word sheets: a tapped story word or a picture word, with ▶ and ⭐ Save ----

/**
 * Opens a bottom sheet for a word: optional picture, hanzi, pinyin, meaning, a play button and
 * Save (saved words come up in the reviews).
 */
function openWordSheet(app, { word, image = null, meaning = null, onPlay }) {
  const T = StoriesTexts.word;
  let unsubscribe = () => {};
  openDialog((close) => {
    const saveButton = h("button", { type: "button", class: "btn stories-save" });
    const hint = h("p", { class: "muted small" }, T.saveHint);
    const update = (state) => {
      const saved = state.saved.has(word.hanzi);
      saveButton.className = "btn stories-save " + (saved ? "btn-outline" : "btn-tonal");
      saveButton.textContent = saved ? T.saved : T.save;
      saveButton.setAttribute("aria-pressed", String(saved));
      hint.hidden = saved;
    };
    saveButton.addEventListener("click", () => app.store.setSaved(word, !app.store.get().saved.has(word.hanzi)));
    update(app.store.get());
    unsubscribe = app.store.subscribe(update);
    return h("div", { class: "dialog-body stories-sheet" },
      iconButton("close", "Close", () => close(), { cls: "stories-sheet-close" }),
      image ? picture(image, 120) : null,
      zh(word.hanzi, "hanzi stories-sheet-hanzi"),
      word.pinyin ? tonedPy(word.pinyin, "pinyin-lg") : null,
      meaning ? h("p", { class: "stories-sheet-meaning" }, meaning) : null,
      h("div", { class: "stories-sheet-actions" }, speakerButton(onPlay, { size: 64 }), saveButton),
      hint);
  }, { sheet: true, label: word.hanzi, onClose: () => unsubscribe() });
}

// ---- Reading a story ----

/** Pinyin and English shown under the lines; kept while the app runs. */
const readerPrefs = { pinyin: true, english: false };

export function mountStory(root, app, { id }) {
  const T = StoriesTexts;
  const screen = h("div", { class: "screen stories-story" });
  root.append(screen);
  screen.append(spinner());

  let disposed = false;
  let stageCleanup = () => {};
  let dictionary = null;
  const dictionaryReady = app.content.dictionary().then((d) => { dictionary = d; return d; });

  loadStories(app).then((all) => {
    if (disposed) return;
    const story = all.find((s) => s.id === id);
    if (!story) {
      replace(screen, notFound(app, T.reader.notFound));
      return;
    }
    const state = { questionIndex: 0, correct: 0 };
    const toolbar = h("div", { class: "stories-toolbar" });
    const head = h("div", { class: "stories-head" },
      topBar({
        title: story.title,
        subtitle: story.titleHanzi.trim() ? zh(story.titleHanzi) : null,
        back: true, app,
        actions: [picture(story.emoji, 40)],
      }),
      toolbar);
    const body = h("div", { class: "stack stories-body" });
    replace(screen, head, body);

    const stage = (build) => {
      stageCleanup();
      stageCleanup = build() || (() => {});
      root.scrollTo({ top: 0 });
    };

    const finish = () => {
      playSfx(app, Sfx.Complete);
      app.store.markStoryFinished(story.id);
      stage(() => finishedView());
    };

    const readerView = () => {
      toolbar.hidden = false;
      return buildReader(app, story, toolbar, body, () => dictionary, dictionaryReady, () => {
        state.questionIndex = 0;
        state.correct = 0;
        if (story.questions.length === 0) finish();
        else stage(() => questionView());
      });
    };

    const questionView = () => {
      toolbar.hidden = true;
      const question = story.questions[state.questionIndex];
      buildQuestion(app, question, state.questionIndex, story.questions.length, body, (correct) => {
        if (correct) state.correct++;
        if (state.questionIndex + 1 < story.questions.length) {
          state.questionIndex++;
          stage(() => questionView());
        } else finish();
      });
    };

    const finishedView = () => {
      toolbar.hidden = true;
      const total = story.questions.length;
      replace(body, h("div", { class: "stories-finished" },
        h("div", { class: "stories-finished-emoji", "aria-hidden": "true" }, T.finished.emoji),
        h("h2", null, T.finished.title),
        total > 0 ? h("p", { class: ["stories-score", state.correct === total && "perfect"] }, T.finished.score(state.correct, total)) : null,
        h("div", { class: "stack stories-finished-actions" },
          button(T.finished.backToStories, () => app.back(), { cls: "btn-block btn-lg" }),
          button(T.finished.readAgain, () => stage(() => readerView()), { kind: "outline", cls: "btn-block" }))));
      body.querySelector("h2").setAttribute("tabindex", "-1");
      body.querySelector("h2").focus({ preventScroll: true });
    };

    stage(() => readerView());
  });

  return () => {
    disposed = true;
    stageCleanup();
    app.audio.stop();
  };
}

/** The reader: toolbar (Pinyin, English, Play all) and the lines. Returns its cleanup. */
function buildReader(app, story, toolbar, body, getDictionary, dictionaryReady, onDone) {
  const T = StoriesTexts.reader;
  const speakers = StoryView.speakers(story);
  const revealed = new Set();
  let segments = null;
  let playRun = 0;
  let playing = null;
  let alive = true;

  // Toolbar
  const pinyinChip = h("button", { type: "button", class: "chip", onclick: () => { readerPrefs.pinyin = !readerPrefs.pinyin; applyVisibility(); } },
    icon("check", { cls: "icon stories-chip-check" }), T.pinyin);
  const englishChip = h("button", { type: "button", class: "chip", onclick: () => { readerPrefs.english = !readerPrefs.english; revealed.clear(); applyVisibility(); } },
    icon("check", { cls: "icon stories-chip-check" }), T.english);
  const playButton = h("button", { type: "button", class: "btn btn-tonal btn-sm stories-playall", onclick: () => (playing == null ? playAll() : stopAll()) });
  replace(toolbar, pinyinChip, englishChip, h("span", { class: "spacer" }), playButton);

  // Lines
  const lines = story.lines.map((line, i) => {
    const info = line.speaker != null ? speakers.get(line.speaker) : null;
    const right = !!info && story.isDialogue && info.right;
    const pinyinEl = line.pinyin.trim() ? py(line.pinyin, "pinyin stories-line-pinyin") : null;
    const hanziEl = h("p", { class: "stories-line-hanzi", lang: "zh-CN" }, line.hanzi);
    const englishEl = line.english.trim() ? h("p", { class: "stories-line-english" }, line.english) : null;
    const translateBtn = englishEl ? iconButton("translate", "Show English", () => toggleLine(i), { cls: "stories-line-translate", pressed: false }) : null;
    const bubble = h("div", {
      class: "stories-bubble",
      onclick: (e) => { if (!e.target.closest("button") && !getSelection()?.toString()) toggleLine(i); },
    },
    h("div", { class: "stories-bubble-text" }, pinyinEl, hanziEl, englishEl),
    h("div", { class: "stories-bubble-actions" },
      speakerButton(() => { if (playing != null) stopAll(); speakLine(i); }, { size: 44, label: "Play this line" }),
      translateBtn));
    const avatar = info ? h("div", { class: "stories-avatar" },
      h("span", { class: "stories-avatar-emoji", "aria-hidden": "true" }, info.speaker.emoji.trim() || T.defaultSpeakerEmoji),
      zh(info.speaker.name, "stories-avatar-name")) : null;
    const row = h("div", { class: ["stories-line", info ? (right ? "right" : "left") : "narration"] },
      info && !right ? avatar : null, bubble, info && right ? avatar : null);
    return { line, row, pinyinEl, hanziEl, englishEl, translateBtn };
  });

  replace(body,
    h("p", { class: "muted small" }, T.hint),
    h("div", { class: "stories-lines" }, lines.map((l) => l.row)),
    button(T.done(story), () => { stopAll(); onDone(); }, { cls: "btn-block btn-lg stories-done-btn" }));

  function applyVisibility() {
    pinyinChip.setAttribute("aria-pressed", String(readerPrefs.pinyin));
    englishChip.setAttribute("aria-pressed", String(readerPrefs.english));
    lines.forEach((l, i) => {
      if (l.pinyinEl) l.pinyinEl.hidden = !readerPrefs.pinyin;
      const shown = readerPrefs.english || revealed.has(i);
      if (l.englishEl) l.englishEl.hidden = !shown;
      if (l.translateBtn) {
        l.translateBtn.setAttribute("aria-pressed", String(shown));
        l.translateBtn.setAttribute("aria-label", shown ? "Hide English" : "Show English");
        l.translateBtn.title = shown ? "Hide English" : "Show English";
      }
    });
  }

  function toggleLine(i) {
    if (!lines[i].englishEl) return;
    if (readerPrefs.english) {
      // With English on for every line, a tap hides it for this line only: switch to per-line mode.
      readerPrefs.english = false;
      lines.forEach((_, j) => { if (j !== i) revealed.add(j); });
    } else if (revealed.has(i)) revealed.delete(i);
    else revealed.add(i);
    applyVisibility();
  }

  function updatePlayButton() {
    replace(playButton, icon(playing == null ? "play" : "stop"), h("span", null, playing == null ? T.playAll.replace(/^▶\s*/, "") : T.stop.replace(/^■\s*/, "")));
    playButton.setAttribute("aria-pressed", String(playing != null));
  }

  function setPlaying(i) {
    playing = i;
    lines.forEach((l, j) => l.row.classList.toggle("playing", j === i));
    updatePlayButton();
  }

  function speakLine(i) {
    const line = story.lines[i];
    if (segments) app.audio.speakSentence(segments[i], line.hanzi);
    else app.audio.play(line.hanzi);
  }

  function stopAll() {
    playRun++;
    if (playing != null) app.audio.stop();
    setPlaying(null);
  }

  async function playAll() {
    const run = ++playRun;
    const cancelled = () => run !== playRun || !alive;
    for (let i = 0; i < lines.length; i++) {
      if (cancelled()) return;
      setPlaying(i);
      lines[i].row.scrollIntoView({ block: "center", behavior: reducedMotion() ? "auto" : "smooth" });
      speakLine(i);
      await StoryView.awaitPlayback(app.audio, cancelled);
      if (cancelled()) return;
      await delay(StoryPlayback.LINE_PAUSE_MS);
    }
    if (!cancelled()) setPlaying(null);
  }

  // Tappable words, once the dictionary is there.
  const fillWords = (dictionary) => {
    if (!alive || !dictionary) return;
    segments = story.lines.map((line) => dictionary.segment(line.hanzi));
    const piece = (seg) => (seg.entry && hasHan(seg.text)
      ? h("button", { type: "button", class: "stories-word", onclick: () => openWord(seg) }, seg.text)
      : seg.text);
    lines.forEach((l, i) => replace(l.hanziEl, StoryView.runs(segments[i]).map((run) =>
      run.length === 1 && !run[0].entry ? run[0].text : h("span", { class: "stories-run" }, run.map(piece)))));
  };
  const openWord = (seg) => {
    if (playing != null) stopAll();
    const play = () => app.audio.speakWord(seg.text, seg.entry.pinyin);
    play();
    openWordSheet(app, { word: StoryView.word(seg.text, seg.entry), meaning: StoryView.meaning(seg.entry), onPlay: play });
  };
  if (getDictionary()) fillWords(getDictionary());
  else dictionaryReady.then(fillWords);

  applyVisibility();
  updatePlayButton();
  return () => {
    alive = false;
    stopAll();
  };
}

/** One comprehension question; `onNext(correct)` after Continue. */
function buildQuestion(app, question, index, total, body, onNext) {
  const T = StoriesTexts.questions;
  let selected = null;
  let checked = false;
  const options = question.options.map((option, i) => h("button", {
    type: "button", class: ["stories-option", isMostlyHan(option) && "han"], lang: isMostlyHan(option) ? "zh-CN" : null,
    "aria-pressed": "false", onclick: () => select(i),
  }, option));
  const checkButton = button(T.check, () => check(), { cls: "btn-block btn-lg", disabled: true });
  const footer = h("div", { class: "stories-footer" }, checkButton);
  const title = h("h2", { class: "stories-question", tabindex: "-1", lang: isMostlyHan(question.question) ? "zh-CN" : null }, question.question);
  replace(body,
    h("div", { class: "progress", role: "progressbar", "aria-label": T.progress(index, total), "aria-valuemin": "0", "aria-valuemax": String(total), "aria-valuenow": String(index) },
      h("span", { style: { "--value": (index / total) * 100 + "%" } })),
    h("p", { class: "stories-step" }, T.progress(index, total)),
    title,
    h("div", { class: "stack stories-options", role: "group", "aria-label": "Answers" }, options),
    footer);
  title.focus({ preventScroll: true });

  function select(i) {
    if (checked) return;
    selected = i;
    options.forEach((o, j) => o.setAttribute("aria-pressed", String(j === i)));
    checkButton.disabled = false;
  }

  function check() {
    if (selected == null || checked) return;
    checked = true;
    const correct = selected === question.answer;
    playSfx(app, correct ? Sfx.Correct : Sfx.Wrong);
    options.forEach((o, j) => {
      o.disabled = true;
      if (j === question.answer) o.classList.add("correct");
      else if (j === selected) o.classList.add("wrong");
    });
    const heading = h("h3", { class: "stories-verdict", tabindex: "-1" }, correct ? T.correct : T.wrong(question));
    replace(footer, h("div", { class: ["stories-feedback", correct ? "correct" : "wrong"], role: "status" },
      heading,
      question.explain ? speakableText(app, question.explain, { tag: "p", cls: "stories-explain" }) : null,
      button(T.continue, () => onNext(correct), { cls: ["btn-block btn-lg", correct ? "btn-correct" : "btn-wrong"].join(" ") })));
    footer.lastChild.lastChild.focus({ preventScroll: true });
  }
}

// ---- A topic of picture words ----

export function mountPictures(root, app, { id }) {
  const T = StoriesTexts.pictures;
  const screen = h("div", { class: "screen stories-pictures" });
  root.append(screen);
  screen.append(spinner());
  let disposed = false;
  let unsubscribe = () => {};
  let dictionary = null;
  app.content.dictionary().then((d) => { dictionary = d; });

  loadPictures(app).then((all) => {
    if (disposed) return;
    const category = all.find((c) => c.id === id);
    if (!category) {
      replace(screen, notFound(app, StoriesTexts.reader.notFound.replace("story", "topic")));
      return;
    }
    const quiz = () => app.navigate("pictures/" + encodeURIComponent(category.id) + "/quiz");
    const stars = new Map();
    const cards = category.items.map((item) => {
      const star = h("span", { class: "stories-pic-star", hidden: true }, "⭐", h("span", { class: "sr-only" }, " saved"));
      stars.set(item.hanzi, star);
      return h("button", {
        type: "button", class: "card stories-pic",
        onclick: () => {
          const play = () => speakPicture(app, dictionary, item);
          play();
          openWordSheet(app, { word: PictureWords.toWord(item), image: item.emoji, meaning: item.english || null, onPlay: play });
        },
      },
      star,
      picture(item.emoji, 80),
      zh(item.hanzi, "hanzi stories-pic-hanzi"),
      item.pinyin ? tonedPy(item.pinyin, "pinyin stories-pic-pinyin") : null,
      item.english ? h("span", { class: "stories-pic-english" }, item.english) : null);
    });
    replace(screen,
      pictureTopBar(category.emoji, {
        title: category.title,
        subtitle: category.titleHanzi.trim() ? zh(category.titleHanzi) : null,
        back: true, app,
        actions: [button(T.quiz, quiz, { kind: "tonal", cls: "btn-sm stories-top-quiz" })],
      }),
      h("p", { class: "muted small" }, T.categoryHint),
      cards.length ? h("div", { class: "grid stories-pics" }, cards) : emptyState("🖼️", T.loadFailed),
      cards.length ? button(T.quizButton, quiz, { cls: "btn-block btn-lg" }) : null);
    const update = (state) => { for (const [hanzi, star] of stars) star.hidden = !state.saved.has(hanzi); };
    update(app.store.get());
    unsubscribe = app.store.subscribe(update);
  });

  return () => {
    disposed = true;
    unsubscribe();
    app.audio.stop();
  };
}

// ---- Picture quiz ----

export function mountPictureQuiz(root, app, { id }) {
  const T = StoriesTexts.pictureQuiz;
  const screen = h("div", { class: "screen stories-quiz" });
  root.append(screen);
  screen.append(spinner());
  let disposed = false;
  let dictionary = null;
  app.content.dictionary().then((d) => { dictionary = d; });

  loadPictures(app).then((all) => {
    if (disposed) return;
    const category = all.find((c) => c.id === id);
    if (!category) {
      replace(screen, notFound(app, StoriesTexts.reader.notFound.replace("story", "topic")));
      return;
    }
    const body = h("div", { class: "stack stories-quiz-body" });
    replace(screen, pictureTopBar(category.emoji, {
      title: T.title(category),
      subtitle: category.titleHanzi.trim() ? zh(category.titleHanzi) : null,
      back: true, app,
    }), body);

    const speak = (item) => speakPicture(app, dictionary, item);
    const backToPictures = () => app.navigate("pictures/" + encodeURIComponent(category.id), { replace: true });
    let rounds = [];
    let index = 0;
    let score = 0;

    const start = () => {
      rounds = PictureQuiz.rounds(category.items, seededRandom());
      index = 0;
      score = 0;
      render();
    };

    const render = () => {
      if (disposed) return;
      root.scrollTo({ top: 0 });
      if (rounds.length === 0) {
        replace(body, emptyState("🖼️", T.tooFew, null, button(T.backToPictures, backToPictures, { kind: "tonal" })));
      } else if (index >= rounds.length) {
        const total = rounds.length;
        replace(body, h("div", { class: "stories-finished" },
          h("div", { class: "stories-finished-emoji", "aria-hidden": "true" }, T.finishedEmoji(score, total)),
          h("h2", { tabindex: "-1" }, T.finishedTitle),
          h("p", { class: ["stories-score", score === total && "perfect"] }, T.score(score, total)),
          h("div", { class: "stack stories-finished-actions" },
            button(T.tryAgain, start, { cls: "btn-block btn-lg" }),
            button(T.backToPictures, backToPictures, { kind: "outline", cls: "btn-block" }))));
        body.querySelector("h2").focus({ preventScroll: true });
      } else {
        roundView(rounds[index]);
      }
    };

    const roundView = (round) => {
      const total = rounds.length;
      const answer = round.answer;
      let selected = null;
      const pickPicture = round.kind === PictureRoundKind.PickPicture;
      const footer = h("div", { class: "stories-footer" });
      const optionButtons = round.options.map((option, i) => h("button", {
        type: "button",
        class: ["stories-qopt", pickPicture ? "pic" : "word"],
        // The pictures are decorative to screen readers: their English word stands in for them.
        "aria-label": pickPicture ? option.english.trim() || `Picture ${i + 1}` : null,
        onclick: () => choose(i),
      }, pickPicture
        ? [picture(option.emoji, 88), h("span", { class: "stories-qopt-label", hidden: true }, zh(option.hanzi, "hanzi stories-qopt-hanzi"), py(option.pinyin, "pinyin small"))]
        : [zh(option.hanzi, "hanzi stories-qopt-hanzi"), py(T.option(option, false), "pinyin stories-qopt-pinyin")]));

      const prompt = pickPicture
        ? h("div", { class: "stories-prompt" },
          h("p", { class: "stories-prompt-label" }, T.pickPicture),
          h("div", { class: "row stories-prompt-word" },
            h("div", { class: "stack-sm center" }, zh(answer.hanzi, "hanzi stories-prompt-hanzi"), tonedPy(answer.pinyin, "pinyin-lg")),
            speakerButton(() => speak(answer), { size: 56 })))
        : h("div", { class: "stories-prompt" },
          h("p", { class: "stories-prompt-label" }, T.pickWord),
          picture(answer.emoji, 120));

      replace(body,
        h("div", { class: "progress", role: "progressbar", "aria-label": T.progress(index, total), "aria-valuemin": "0", "aria-valuemax": String(total), "aria-valuenow": String(index) },
          h("span", { style: { "--value": (index / total) * 100 + "%" } })),
        h("p", { class: "stories-step" }, T.progress(index, total)),
        prompt,
        h("div", { class: pickPicture ? "stories-qgrid" : "stack stories-qlist", role: "group", "aria-label": "Answers" }, optionButtons),
        footer);

      if (pickPicture) speak(answer);

      function choose(i) {
        if (selected != null) return;
        selected = i;
        const correct = i === round.answerIndex;
        playSfx(app, correct ? Sfx.Correct : Sfx.Wrong);
        if (!pickPicture) speak(answer);
        optionButtons.forEach((b, j) => {
          b.disabled = true;
          b.removeAttribute("aria-label");
          if (j === round.answerIndex) b.classList.add("correct");
          else if (j === i) b.classList.add("wrong");
          // After answering every option shows its word, so the wrong ones teach too.
          if (pickPicture) b.querySelector(".stories-qopt-label").hidden = false;
          else b.querySelector(".stories-qopt-pinyin").textContent = T.option(round.options[j], true);
        });
        replace(footer, h("div", { class: ["stories-feedback", correct ? "correct" : "wrong"], role: "status" },
          h("h3", { class: "stories-verdict" }, correct ? T.correct : T.wrong),
          h("p", { class: "stories-answer" }, zh(answer.hanzi, "hanzi"), "  ", py(answer.pinyin), "  ·  ", answer.english),
          button(T.continue(index, total), () => {
            if (correct) score++;
            index++;
            if (index >= rounds.length) playSfx(app, Sfx.Complete);
            render();
          }, { cls: ["btn-block btn-lg", correct ? "btn-correct" : "btn-wrong"].join(" ") })));
        footer.querySelector(".btn").focus({ preventScroll: true });
      }
    };

    start();
  });

  return () => {
    disposed = true;
    app.audio.stop();
  };
}

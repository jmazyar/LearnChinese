// Spaced-repetition review (pure JS, no DOM). Days are epoch days (see util.js), passed in by the caller.
// Decks and saved words are Maps keyed by hanzi (insertion-ordered); functions never mutate their input.

import { isMostlyHan } from "./chinese.js";
import { distinctBy, seededRandom, shuffled } from "./util.js";

/** The lesson id that opens a review session instead of a course lesson. */
export const REVIEW_LESSON_ID = "review";

/** The lesson id that opens a practice session over the words saved from the dictionary. */
export const SAVED_LESSON_ID = "saved";

/** A word taught by an intro card: {hanzi, pinyin, english, image}, the optional fields null when absent. */
export function Word(hanzi, pinyin = null, english = null, image = null) {
  return { hanzi, pinyin, english, image };
}

/**
 * A learned word and its schedule. `box` counts correct reviews in a row; `interval` is the
 * current gap in days; `due` is the epoch day it should next be reviewed.
 */
export function ReviewCard(word, { box = 0, interval = 0, ease = Scheduler.START_EASE, due = 0, lapses = 0 } = {}) {
  return { word, box, interval, ease, due, lapses };
}

const isOptionalString = (v) => v === undefined || v === null || typeof v === "string";
const isOptionalNumber = (v) => v === undefined || (typeof v === "number" && Number.isFinite(v));

/**
 * A Word from stored JSON (as kotlinx.serialization wrote it): missing optional fields become null,
 * unknown keys are ignored. Throws if it is not a valid Word, as kotlinx did.
 */
export function decodeWord(json) {
  if (json === null || typeof json !== "object" || typeof json.hanzi !== "string" ||
    !isOptionalString(json.pinyin) || !isOptionalString(json.english) || !isOptionalString(json.image)) {
    throw new TypeError("not a Word");
  }
  return Word(json.hanzi, json.pinyin ?? null, json.english ?? null, json.image ?? null);
}

/** A Word as stored: null fields left out (kotlinx does not encode default values). */
export function encodeWord(word) {
  const out = { hanzi: word.hanzi };
  for (const key of ["pinyin", "english", "image"]) if (word[key] != null) out[key] = word[key];
  return out;
}

/** A ReviewCard from stored JSON, with the Kotlin defaults for missing fields. Throws if invalid. */
export function decodeReviewCard(json) {
  if (json === null || typeof json !== "object") throw new TypeError("not a ReviewCard");
  for (const key of ["box", "interval", "ease", "due", "lapses"]) {
    if (!isOptionalNumber(json[key])) throw new TypeError("not a ReviewCard");
  }
  return ReviewCard(decodeWord(json.word), {
    box: json.box ?? 0,
    interval: json.interval ?? 0,
    ease: json.ease ?? Scheduler.START_EASE,
    due: json.due ?? 0,
    lapses: json.lapses ?? 0,
  });
}

/** A ReviewCard as stored: same field names as the Kotlin version, defaults left out like kotlinx. */
export function encodeReviewCard(card) {
  const out = { word: encodeWord(card.word) };
  if (card.box !== 0) out.box = card.box;
  if (card.interval !== 0) out.interval = card.interval;
  if (card.ease !== Scheduler.START_EASE) out.ease = card.ease;
  if (card.due !== 0) out.due = card.due;
  if (card.lapses !== 0) out.lapses = card.lapses;
  return out;
}

/** Decodes a stored deck (a JSON list of cards) into a Map keyed by hanzi; empty if missing or invalid. */
export function decodeDeck(text) {
  if (!text) return new Map();
  try {
    const list = JSON.parse(text);
    if (!Array.isArray(list)) return new Map();
    return new Map(list.map(decodeReviewCard).map((c) => [c.word.hanzi, c]));
  } catch {
    return new Map();
  }
}

/** Encodes a deck Map as the stored JSON list. */
export function encodeDeck(deck) {
  return JSON.stringify([...deck.values()].map(encodeReviewCard));
}

const byKeys = (...keys) => (a, b) => {
  for (const key of keys) {
    const d = key(a) - key(b);
    if (d !== 0) return d;
  }
  return 0;
};

/** Leitner / SM-2-lite scheduling. */
export const Scheduler = Object.freeze({
  START_EASE: 2.3,
  MIN_EASE: 1.3,
  SESSION_SIZE: 10,

  /** Intervals in days after 1, 2, 3… correct reviews in a row; later ones grow by the ease. */
  LADDER: Object.freeze([1, 3, 7, 16, 35]),

  /** Intro cards that teach a word with a meaning. */
  wordsOf(lesson) {
    const words = [];
    for (const c of lesson.intro ?? []) {
      const hanzi = c.hanzi?.trim();
      if (!hanzi || c.english == null || c.english.trim().length === 0) continue;
      words.push(Word(hanzi, c.pinyin ?? null, c.english, c.image ?? null));
    }
    return distinctBy(words, (w) => w.hanzi);
  },

  /** Adds words not in the deck yet; their first review is in `firstReviewIn` days (tomorrow by default). */
  learn(deck, words, today, firstReviewIn = 1) {
    const out = new Map(deck);
    for (const w of words) if (!out.has(w.hanzi)) out.set(w.hanzi, ReviewCard(w, { due: today + firstReviewIn }));
    return out;
  },

  /**
   * The card after one answer. A correct answer only moves the card up when it is due, so
   * answering the same word several times in a day does not push it far into the future.
   * A wrong answer always sends it back to a 1-day interval.
   */
  answer(card, correct, today) {
    if (correct) {
      if (card.due > today) return card;
      const box = card.box + 1;
      const interval = Scheduler.LADDER[box - 1] ?? Math.max(card.interval + 1, Math.round(card.interval * card.ease));
      return { ...card, box, interval, due: today + interval, ease: card.ease + 0.05 };
    }
    return {
      ...card,
      box: 0,
      interval: 1,
      due: today + 1,
      lapses: card.lapses + 1,
      ease: Math.max(Scheduler.MIN_EASE, card.ease - 0.2),
    };
  },

  /** Applies an answer to the given words (iterable of hanzi) that are in the deck; others are ignored. */
  record(deck, words, correct, today) {
    const out = new Map(deck);
    for (const w of words) {
      const card = out.get(w);
      if (card !== undefined) out.set(w, Scheduler.answer(card, correct, today));
    }
    return out;
  },

  /** How many cards (any iterable, e.g. deck.values()) are due. */
  dueCount(deck, today) {
    let n = 0;
    for (const c of deck) if (c.due <= today) n++;
    return n;
  },

  /** Due cards, most overdue first, then the weaker ones. */
  due(deck, today, limit = Scheduler.SESSION_SIZE) {
    return [...deck].filter((c) => c.due <= today)
      .sort(byKeys((c) => c.due, (c) => c.box, (c) => -c.lapses))
      .slice(0, Math.max(0, limit));
  },

  /** The weakest cards, for practice when nothing is due. */
  weakest(deck, limit = Scheduler.SESSION_SIZE) {
    return [...deck].sort(byKeys((c) => c.box, (c) => -c.lapses, (c) => c.ease, (c) => c.due))
      .slice(0, Math.max(0, limit));
  },

  /** What a review session should practice: due cards, or the weakest ones if none are due. */
  session(deck, today, limit = Scheduler.SESSION_SIZE) {
    const cards = [...deck];
    const due = Scheduler.due(cards, today, limit);
    return due.length > 0 ? due : Scheduler.weakest(cards, limit);
  },

  /** The deck words an exercise tests (filter with the deck: other strings are ignored). */
  testedWords(exercise) {
    let words;
    switch (exercise.type) {
      // The tested word is whichever side is Chinese text: the prompt ("好" -> pick the meaning)
      // or the correct option ("good" -> pick 好). See isMostlyHan for what counts as Chinese.
      case "choice": {
        const option = exercise.options[exercise.answer];
        if (isMostlyHan(exercise.prompt)) words = [exercise.prompt];
        else words = option !== undefined && isMostlyHan(option) ? [option] : [];
        break;
      }
      case "listen": words = [exercise.speak]; break;
      case "tone": words = exercise.hanzi != null ? [exercise.hanzi] : []; break;
      case "write": words = [exercise.character]; break;
      case "arrange": words = exercise.answer; break;
      default: words = [];
    }
    return [...new Set(words.map((w) => w.trim()))];
  },
});

/** A choice/listen/write exercise object as in the course JSON, without null fields. */
function exercise(fields) {
  const out = {};
  for (const [key, value] of Object.entries(fields)) if (value != null) out[key] = value;
  return out;
}

function hanziOptions(w, pool, random) {
  const wrong = shuffled(
    [...new Set(pool.filter((p) => p.hanzi !== w.hanzi && (w.english == null || p.english !== w.english)).map((p) => p.hanzi))],
    random,
  ).slice(0, 3);
  return shuffled([...wrong, w.hanzi], random);
}

function listen(w, pool, random) {
  const options = hanziOptions(w, pool, random);
  return exercise({ type: "listen", speak: w.hanzi, options, answer: options.indexOf(w.hanzi) });
}

function character(w, pool, random) {
  if (w.english == null) return listen(w, pool, random);
  const options = hanziOptions(w, pool, random);
  return exercise({
    type: "choice",
    prompt: w.english,
    image: w.image,
    instruction: "Select the correct character",
    options,
    answer: options.indexOf(w.hanzi),
  });
}

function meaning(w, pool, random) {
  const correct = w.english;
  if (correct == null) return character(w, pool, random);
  const wrong = shuffled([...new Set(pool.map((p) => p.english).filter((e) => e != null && e !== correct))], random).slice(0, 3);
  const options = shuffled([...wrong, correct], random);
  return exercise({ type: "choice", prompt: w.hanzi, pinyin: w.pinyin, speak: w.hanzi, options, answer: options.indexOf(correct) });
}

/** Builds a review lesson ({id, title, intro: [], exercises}, as in the course JSON) out of existing exercise types. */
export const ReviewBuilder = Object.freeze({
  /**
   * One exercise per word, rotating through meaning, character, listening and (for single
   * characters) writing. Distractors come from `pool`: the deck, plus course words if needed.
   * `random` comes from seededRandom().
   */
  build(words, pool, random = seededRandom(), id = REVIEW_LESSON_ID, title = "Review") {
    const others = distinctBy([...words, ...pool], (w) => w.hanzi);
    const exercises = shuffled(words.map((w, i) => {
      const kinds = w.hanzi.length === 1 ? 4 : 3;
      switch ((i + random.nextInt(kinds)) % kinds) {
        case 0: return meaning(w, others, random);
        case 1: return character(w, others, random);
        case 2: return listen(w, others, random);
        default: return exercise({ type: "write", character: w.hanzi, pinyin: w.pinyin, english: w.english });
      }
    }), random);
    return { id, title, intro: [], exercises };
  },

  /**
   * The saved words to practise: those due in the deck (most overdue first), then the weakest,
   * up to `limit`. A saved word missing from the deck counts as due today.
   */
  savedSession(saved, deck, today, limit = Scheduler.SESSION_SIZE) {
    const cards = [...saved].map((w) => {
      const card = deck.get(w.hanzi);
      return card !== undefined ? { ...card, word: w } : ReviewCard(w, { due: today });
    });
    const due = Scheduler.due(cards, today, limit);
    const picked = new Set(due.map((c) => c.word.hanzi));
    const rest = Scheduler.weakest(cards.filter((c) => !picked.has(c.word.hanzi)), limit - due.length);
    return [...due, ...rest].map((c) => c.word);
  },
});

/** Words saved from the dictionary, stored as a JSON list (oldest first) and kept as a Map keyed by hanzi. */
export const SavedWords = Object.freeze({
  decode(text) {
    if (!text) return new Map();
    try {
      const list = JSON.parse(text);
      if (!Array.isArray(list)) return new Map();
      return new Map(list.map(decodeWord).map((w) => [w.hanzi, w]));
    } catch {
      return new Map();
    }
  },

  encode(words) {
    return JSON.stringify([...words.values()].map(encodeWord));
  },

  /** Adds (or updates, keeping its place) or removes `word`. */
  updated(words, word, saved) {
    const out = new Map(words);
    if (saved) out.set(word.hanzi, word);
    else out.delete(word.hanzi);
    return out;
  },
});

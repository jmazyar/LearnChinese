// The app's files: the course and stories (content/…, in git) and what CI builds (generated/…:
// the dictionary, stroke data, recordings and pictures). Every file is fetched once and kept;
// offline, the service worker answers from its cache.

import { parseCourse, parseLesson } from "./course.js";
import { Dictionary } from "./chinese.js";
import { Scheduler } from "./review.js";
import { distinctBy, emojiFileName } from "./util.js";

const once = new Map();

/** Fetches a file of the site once; `as` is "json", "text" or "arrayBuffer". Rejects when it is missing. */
export function load(path, as = "json") {
  const key = as + ":" + path;
  if (!once.has(key)) {
    const promise = fetch(path).then((r) => {
      if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
      return r[as]();
    });
    // A failed load may be retried later (for example when the connection is back).
    promise.catch(() => once.delete(key));
    once.set(key, promise);
  }
  return once.get(key);
}

export class Content {
  /** The course: levels, units and lesson references. */
  course() {
    return (this.coursePromise ??= load("content/course/course.json").then(parseCourse));
  }

  /** The lesson with `id`; rejects if the course has none. */
  async lesson(id) {
    const course = await this.course();
    const ref = course.units.flatMap((u) => u.lessons).find((l) => l.id === id);
    if (!ref) throw new Error(`No lesson ${id} in the course`);
    return parseLesson(await load("content/course/" + ref.file));
  }

  /** Every word taught by the course, in course order. */
  vocabulary() {
    return (this.vocabularyPromise ??= this.course().then(async (course) => {
      const refs = course.units.flatMap((u) => u.lessons);
      const lessons = await Promise.all(refs.map((r) => this.lesson(r.id).catch(() => null)));
      return distinctBy(lessons.filter(Boolean).flatMap((l) => Scheduler.wordsOf(l)), (w) => w.hanzi);
    }));
  }

  /** The stories JSON (parsed by stories.js). */
  stories() { return load("content/stories/stories.json"); }

  /** The picture words JSON (parsed by stories.js). */
  pictures() { return load("content/stories/pictures.json"); }

  /** Stroke outlines and medians by character ({strokes, medians}); empty when missing. */
  strokes() {
    return (this.strokesPromise ??= load("generated/strokes.json").catch(() => ({})));
  }

  /**
   * The CC-CEDICT dictionary, or null when it is missing. Built once (a second or so on a phone);
   * words with a recording (HSK words and course texts) rank first.
   */
  dictionary() {
    return (this.dictionaryPromise ??= Promise.all([
      load("generated/cedict.tsv", "text"),
      load("generated/audio/words.tsv", "text").catch(() => ""),
    ]).then(([text, words]) => {
      const common = new Set(words.split("\n").map((l) => l.split("\t")[0].trim()).filter(Boolean));
      return Dictionary.fromText(text, common);
    }).catch((e) => {
      console.warn("Dictionary not loaded", e);
      this.dictionaryPromise = null;
      return null;
    }));
  }
}

/** The URL of a lesson picture: a path as given, or for an emoji its picture generated/images/<codepoints>.webp. */
export function imageUrl(image) {
  if (!image || !image.trim()) return null;
  return image.includes("/") ? image : "generated/images/" + emojiFileName(image) + ".webp";
}

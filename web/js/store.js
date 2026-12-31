// Progress and settings, kept in the browser's localStorage under one key ("progress").
//
// The stored format is the one of the earlier Kotlin web app, so its users keep their progress:
// a JSON object of `key: [type, value]`, type "b" (boolean), "i" (int), "f" (float), "s" (string)
// or "ss" (set of strings). The key names are those of the Android app's DataStore file.
// Every read is synchronous; every change is saved at once and announced to subscribers, and a
// change made in another tab of the app is picked up through the "storage" event.

import { Scheduler, SavedWords, decodeDeck, encodeDeck } from "./review.js";
import { SessionSnapshots } from "./lesson-plan.js";
import { TextScale } from "./course.js";
import { EpochDays, todayEpochDay } from "./util.js";

const STORAGE_KEY = "progress";
const SESSION_PREFIX = "lesson_session_";

const K = Object.freeze({
  completed: ["completed_lessons", "ss"],
  xp: ["xp", "i"],
  streak: ["streak", "i"],
  lastDay: ["last_day", "s"],
  deck: ["review_deck", "s"],
  saved: ["saved_words", "s"],
  seenTips: ["seen_tips", "ss"],
  sound: ["sound_effects", "b"],
  textScale: ["text_scale", "f"],
  unlockAll: ["unlock_all", "b"],
  finishedStories: ["finished_stories", "ss"],
  writtenChars: ["written_characters", "ss"],
});

/** Reads the stored values as a Map of key → JS value (Set for "ss"); bad entries are dropped. */
function decodeValues(text) {
  const values = new Map();
  if (!text) return values;
  let raw;
  try { raw = JSON.parse(text); } catch { return values; }
  if (!raw || typeof raw !== "object") return values;
  for (const [key, pair] of Object.entries(raw)) {
    if (!Array.isArray(pair) || pair.length < 2) continue;
    const [type, value] = pair;
    if (type === "b" && typeof value === "boolean") values.set(key, { type, value });
    else if ((type === "i" || type === "f") && typeof value === "number") values.set(key, { type, value });
    else if (type === "s" && typeof value === "string") values.set(key, { type, value });
    else if (type === "ss" && Array.isArray(value)) values.set(key, { type, value: new Set(value.map(String)) });
  }
  return values;
}

function encodeValues(values) {
  const out = {};
  for (const [key, { type, value }] of values) out[key] = [type, type === "ss" ? [...value] : value];
  return JSON.stringify(out);
}

/**
 * The progress store. `storage` is localStorage (or a stand-in with getItem/setItem in tests);
 * `today` gives the current epoch day.
 */
export class Store {
  /** Decoded values by key, `{ raw, value }`, so get() only decodes what changed (the deck is large). */
  #decoded = new Map();

  constructor(storage = globalThis.localStorage, today = () => todayEpochDay()) {
    this.storage = storage;
    this.today = today;
    this.listeners = new Set();
    this.values = decodeValues(this.read());
    this.snapshot = null;
    if (typeof window !== "undefined") {
      window.addEventListener("storage", (e) => {
        // key is null when another tab cleared the storage.
        if (e.key !== STORAGE_KEY && e.key !== null) return;
        this.values = decodeValues(this.read());
        this.changed();
      });
    }
  }

  read() {
    try { return this.storage?.getItem(STORAGE_KEY) ?? null; } catch { return null; }
  }

  /** Calls `fn(state)` after every change; returns a function that stops it. */
  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  changed() {
    this.snapshot = null;
    const state = this.get();
    for (const fn of [...this.listeners]) {
      try { fn(state); } catch (e) { console.error(e); }
    }
  }

  value([key]) {
    return this.values.get(key)?.value;
  }

  /** Changes values in one step: `edit(set, remove)` calls set(K.x, value) / remove(key name). */
  edit(transform) {
    const next = new Map(this.values);
    transform(
      ([key, type], value) => next.set(key, { type, value: type === "ss" ? new Set(value) : value }),
      (key) => next.delete(Array.isArray(key) ? key[0] : key),
      (k) => next.get(k[0])?.value,
    );
    this.values = next;
    try {
      this.storage?.setItem(STORAGE_KEY, encodeValues(next));
    } catch (e) {
      console.warn("Progress not saved (storage full or blocked)", e);
    }
    this.changed();
  }

  /**
   * Everything, decoded: { completed: Set, xp, streak, deck: Map<hanzi, ReviewCard>,
   * saved: Map<hanzi, Word>, seenTips: Set, sessionProgress: Map<lessonId, 0..1>, soundOn,
   * textScale, unlockAll, finishedStories: Set, writtenChars: Set }. The same object until the next change.
   */
  get() {
    if (this.snapshot) return this.snapshot;
    const lastDay = EpochDays.parse(this.value(K.lastDay));
    const alive = lastDay != null && lastDay >= this.today() - 1;
    const previous = this.#decoded;
    const decoded = new Map();
    const decode = (key, raw, fn) => {
      const hit = previous.get(key);
      const value = hit && hit.raw === raw ? hit.value : fn(raw);
      decoded.set(key, { raw, value });
      return value;
    };
    const sessionProgress = new Map();
    for (const [key, { type, value }] of this.values) {
      if (!key.startsWith(SESSION_PREFIX) || type !== "s") continue;
      const progress = decode(key, value, (raw) => SessionSnapshots.decode(raw)?.progress ?? null);
      if (progress != null) sessionProgress.set(key.slice(SESSION_PREFIX.length), progress);
    }
    const deck = decode(K.deck[0], this.value(K.deck) ?? null, decodeDeck);
    const saved = decode(K.saved[0], this.value(K.saved) ?? null, SavedWords.decode);
    this.#decoded = decoded;
    this.snapshot = Object.freeze({
      completed: this.value(K.completed) ?? new Set(),
      xp: this.value(K.xp) ?? 0,
      streak: alive ? this.value(K.streak) ?? 0 : 0,
      deck,
      saved,
      seenTips: this.value(K.seenTips) ?? new Set(),
      sessionProgress,
      soundOn: this.value(K.sound) ?? true,
      textScale: TextScale.clamp(this.value(K.textScale) ?? 1),
      unlockAll: this.value(K.unlockAll) ?? false,
      finishedStories: this.value(K.finishedStories) ?? new Set(),
      writtenChars: this.value(K.writtenChars) ?? new Set(),
    });
    return this.snapshot;
  }

  /** The saved unfinished run of a lesson, or null. */
  savedSession(lessonId) {
    const entry = this.values.get(SESSION_PREFIX + lessonId);
    return entry?.type === "s" ? SessionSnapshots.decode(entry.value) : null;
  }

  /** Saves the encoded run of a lesson; null clears it. Does nothing when that is already stored. */
  writeSession(lessonId, text) {
    if ((this.values.get(SESSION_PREFIX + lessonId)?.value ?? null) === text) return;
    this.edit((set, remove) => {
      if (text == null) remove(SESSION_PREFIX + lessonId);
      else set([SESSION_PREFIX + lessonId, "s"], text);
    });
  }

  /** Saves or unsaves a word. Saving also adds it to the review deck, due today; unsaving keeps its card. */
  setSaved(word, saved) {
    this.edit((set, _remove, get) => {
      set(K.saved, SavedWords.encode(SavedWords.updated(SavedWords.decode(get(K.saved) ?? null), word, saved)));
      if (saved) set(K.deck, encodeDeck(Scheduler.learn(decodeDeck(get(K.deck)), [word], this.today(), 0)));
    });
  }

  markTipSeen(kind) {
    this.edit((set, _r, get) => set(K.seenTips, new Set([...(get(K.seenTips) ?? []), kind])));
  }

  /** Shows every "How this works" card again. */
  resetTips() {
    this.edit((_s, remove) => remove(K.seenTips));
  }

  setSoundOn(on) { this.edit((set) => set(K.sound, !!on)); }
  setUnlockAll(on) { this.edit((set) => set(K.unlockAll, !!on)); }
  setTextScale(scale) { this.edit((set) => set(K.textScale, TextScale.clamp(scale))); }

  markStoryFinished(id) {
    this.edit((set, _r, get) => set(K.finishedStories, new Set([...(get(K.finishedStories) ?? []), id])));
  }

  markCharacterWritten(char) {
    if (this.get().writtenChars.has(char)) return;
    this.edit((set, _r, get) => set(K.writtenChars, new Set([...(get(K.writtenChars) ?? []), char])));
  }

  /** Marks a lesson finished: its saved run is dropped, its words join the review deck, XP and streak grow. */
  completeLesson(id, xp, words = []) {
    this.edit((set, remove, get) => {
      set(K.completed, new Set([...(get(K.completed) ?? []), id]));
      remove(SESSION_PREFIX + id);
      if (words.length) set(K.deck, encodeDeck(Scheduler.learn(decodeDeck(get(K.deck)), words, this.today())));
      this.#addXp(set, get, xp);
    });
  }

  /** XP and streak for a finished review; reviews are not lessons on the path. */
  completeReview(xp) {
    this.edit((set, _r, get) => this.#addXp(set, get, xp));
  }

  /** Records one answer for the given words (hanzi); words not in the deck are ignored. */
  recordAnswer(words, correct) {
    const list = [...words];
    if (!list.length) return;
    const deck = this.get().deck;
    if (!list.some((w) => deck.has(w))) return;
    this.edit((set) => set(K.deck, encodeDeck(Scheduler.record(deck, list, correct, this.today()))));
  }

  #addXp(set, get, xp) {
    set(K.xp, (get(K.xp) ?? 0) + xp);
    const today = this.today();
    const last = EpochDays.parse(get(K.lastDay));
    const streak = get(K.streak);
    set(K.streak, last === today ? streak ?? 1 : last === today - 1 ? (streak ?? 0) + 1 : 1);
    set(K.lastDay, EpochDays.format(today));
  }

  /** Everything as one JSON text, for a backup file. */
  exportText() {
    return this.read() ?? "{}";
  }

  /** Replaces everything with a backup made by exportText(); returns false if it is not one. */
  importText(text) {
    let raw;
    try { raw = JSON.parse(text); } catch { return false; }
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return false;
    const values = decodeValues(text);
    if (Object.keys(raw).length && !values.size) return false;
    this.values = values;
    try { this.storage?.setItem(STORAGE_KEY, encodeValues(values)); } catch { return false; }
    this.changed();
    return true;
  }
}

// The Dictionary tab (search as you type in characters, pinyin or English; a word-by-word
// breakdown and an offline translation of sentences; saved words; recent searches) and the word
// page (#/word/<hanzi>?py=<numbered pinyin>): every reading and meaning, the characters of the
// word, longer words with it, stroke order, save and play.
//
// The pure helpers at the top (RecentSearches, resultBlocks, shouldTranslate,
// formatDefinition, wordCharacters, wordRoute) are tested in tests/dictionary.test.js.

import { h, zh, py, icon, iconButton, button, speakerButton, spinner, emptyState, topBar, tabHeader, replace, speakableText, toast, tonedPy } from "./ui.js";
import { Pinyin, QueryKind, formatDefinition } from "./chinese.js";

export { formatDefinition };
import { Translator } from "./translate.js";
import { isHan } from "./util.js";

// ---- Pure helpers ----

/** Results shown at first and added by each "Show more". */
export const PAGE_SIZE = 50;
/** Results asked of the dictionary (ranking costs the same; only the first PAGE_SIZE are drawn). */
export const SEARCH_LIMIT = 300;
/** Typing pauses this long before the dictionary searches. */
export const SEARCH_DEBOUNCE_MS = 120;
export const RECENT_KEY = "lc-recent-searches";
export const RECENT_MAX = 10;

/** The last searches, newest first, kept in `storage` (localStorage or a stand-in with getItem/setItem/removeItem). */
export class RecentSearches {
  constructor(storage, { key = RECENT_KEY, max = RECENT_MAX } = {}) {
    this.storage = storage;
    this.key = key;
    this.max = max;
  }

  list() {
    try {
      const value = JSON.parse(this.storage?.getItem(this.key) ?? "[]");
      return Array.isArray(value) ? value.filter((q) => typeof q === "string" && q.trim()).slice(0, this.max) : [];
    } catch {
      return [];
    }
  }

  /** Puts `query` first (once; case and surrounding spaces ignored when comparing). */
  add(query) {
    const q = String(query ?? "").trim().replace(/\s+/g, " ");
    if (!q) return this.list();
    const key = q.toLowerCase();
    const next = [q, ...this.list().filter((x) => x.toLowerCase() !== key)].slice(0, this.max);
    this.#write(next);
    return next;
  }

  remove(query) {
    const next = this.list().filter((x) => x !== query);
    this.#write(next);
    return next;
  }

  clear() {
    try { this.storage?.removeItem(this.key); } catch { /* blocked */ }
  }

  #write(list) {
    try { this.storage?.setItem(this.key, JSON.stringify(list)); } catch { /* full or blocked */ }
  }
}

const hanCount = (text) => [...String(text)].filter((c) => isHan(c)).length;

/** True when a Chinese query is more than one word: worth a sentence translation. */
export function shouldTranslate(r) {
  if (!r || r.kind !== QueryKind.Han) return false;
  return r.showBreakdown || (!r.hasExact && hanCount(r.query) >= 2);
}

/**
 * What a search shows, in order, as Kotlin's DictionarySearch did. Blocks:
 * { type: "breakdown" } (the word-by-word card, with the translation),
 * { type: "list", key, title, items: [{ entry, text }] } (`title` null when there is one list).
 */
export function resultBlocks(r) {
  if (!r || r.kind === QueryKind.Empty) return [];
  const blocks = [];
  if (r.kind === QueryKind.Han) {
    const breakdownFirst = r.showBreakdown && !r.hasExact;
    const words = r.segments.filter((s) => s.entry !== null).map((s) => ({ entry: s.entry, text: s.text }));
    const breakdown = () => {
      blocks.push({ type: "breakdown" });
      if (words.length) blocks.push({ type: "list", key: "words", title: null, items: words });
    };
    if (breakdownFirst) breakdown();
    if (r.han.length) {
      const title = r.showBreakdown ? (r.hasExact ? "Dictionary" : "Words with " + r.query) : null;
      blocks.push({ type: "list", key: "han", title, items: r.han.map((e) => ({ entry: e, text: e.simplified })) });
    }
    if (r.showBreakdown && !breakdownFirst) breakdown();
    return blocks;
  }
  let sections = [["Pinyin", r.pinyin], ["English", r.english]];
  if (r.englishFirst) sections.reverse();
  sections = sections.filter(([, list]) => list.length);
  for (const [title, list] of sections) {
    blocks.push({ type: "list", key: title.toLowerCase(), title: sections.length > 1 ? title : null, items: list.map((e) => ({ entry: e, text: e.simplified })) });
  }
  return blocks;
}

/**
 * Each Chinese character of a word of two or more characters, with the reading it has in this
 * word when the syllables line up (else its most common reading): [{ char, entry|null }].
 */
export function wordCharacters(dictionary, entry, word) {
  const chars = [...String(word ?? "")];
  if (!dictionary || chars.length < 2) return [];
  const syllables = entry?.pinyin?.split(" ").filter(Boolean);
  const aligned = syllables && syllables.length === chars.length ? syllables : null;
  const out = [];
  chars.forEach((c, i) => {
    if (!isHan(c)) return;
    out.push({ char: c, entry: dictionary.find(c, aligned ? aligned[i] : null) });
  });
  return out;
}

/** The route of a word's page; `pinyin` (numbered) picks the reading. */
export function wordRoute(hanzi, pinyin = null) {
  return "word/" + encodeURIComponent(hanzi) + (pinyin ? "?py=" + encodeURIComponent(pinyin) : "");
}

// ---- Shared bits of both screens ----

function localStore() {
  try { return globalThis.localStorage ?? null; } catch { return null; }
}

/** Calls `fn(budgetMs)` at an idle moment; returns a function that cancels the call. */
function idle(fn) {
  if (globalThis.requestIdleCallback) {
    const id = requestIdleCallback((deadline) => fn(Math.max(4, Math.min(16, deadline.timeRemaining()))), { timeout: 2000 });
    return () => cancelIdleCallback(id);
  }
  const id = setTimeout(() => fn(8), 50);
  return () => clearTimeout(id);
}

const isDesktop = () => {
  try { return matchMedia("(hover: hover) and (pointer: fine)").matches; } catch { return false; }
};

/** Pinyin with each syllable in its tone colour. */
function tonedPinyin(numbered, cls = "dict-pinyin") {
  return tonedPy(Pinyin.formatWord(numbered), cls);
}

/** A ☆ / ★ toggle; its state is refreshed from the store by refreshSaveButtons. */
function saveButton(app, word, { big = false } = {}) {
  const b = h("button", {
    type: "button", class: ["icon-btn", "dict-save", big && "dict-save-big"], dataset: { saveHanzi: word.hanzi },
    onclick: (e) => {
      e.stopPropagation();
      const on = !app.store.get().saved.has(word.hanzi);
      app.store.setSaved(word, on);
      toast(on ? `Saved ${word.hanzi} to practise` : `Removed ${word.hanzi} from saved words`);
    },
  }, h("span", { "aria-hidden": "true" }));
  setSaveState(b, app.store.get().saved.has(word.hanzi));
  return b;
}

function setSaveState(b, saved) {
  b.setAttribute("aria-pressed", String(saved));
  const label = saved ? "Remove from saved words" : "Save word to practise";
  b.setAttribute("aria-label", label);
  b.title = label;
  b.firstChild.textContent = saved ? "★" : "☆";
  b.classList.toggle("on", saved);
}

function refreshSaveButtons(container, saved) {
  for (const b of container.querySelectorAll("[data-save-hanzi]")) setSaveState(b, saved.has(b.dataset.saveHanzi));
  for (const b of container.querySelectorAll("[data-save-label]")) {
    const on = saved.has(b.dataset.saveLabel);
    b.querySelector("span").textContent = on ? "★ Saved" : "☆ Save to practise";
    b.setAttribute("aria-pressed", String(on));
  }
}

const savedKey = (saved) => [...saved.keys()].join("\n");

/** A result row: pinyin above the characters, meanings, save and play. */
function entryRow(app, entry, text, { onOpen, onAction = () => {} }) {
  const traditional = entry.traditional !== entry.simplified && text === entry.simplified ? entry.traditional : null;
  return h("div", { class: "list-item dict-row" },
    h("button", { type: "button", class: "dict-row-main", onclick: () => onOpen(entry) },
      tonedPy(entry.pinyinMarked, "dict-row-pinyin"),
      h("span", { class: "dict-row-word" }, zh(text, "dict-row-hanzi"), traditional ? zh(traditional, "dict-row-trad") : null),
      h("span", { class: "dict-row-def" }, entry.definitions.slice(0, 3).map(formatDefinition).join("; "))),
    h("div", { class: "dict-row-actions" },
      saveButton(app, entry.toWord()),
      speakerButton(() => { onAction(); app.audio.speakWord(text, entry.pinyin); }, { size: 44, label: "Play " + text })));
}

/** A compact row (characters of a word, other readings, longer words). */
function smallRow(app, { hanzi, entry, onClick, extra = null }) {
  return h("div", { class: "list-item dict-small-row" },
    h("button", { type: "button", class: "dict-row-main dict-small-main", onclick: onClick },
      hanzi ? zh(hanzi, "dict-small-hanzi") : null,
      h("span", { class: "dict-small-text" },
        entry ? tonedPinyin(entry.pinyin, "dict-row-pinyin") : null,
        h("span", { class: "dict-row-def" }, entry ? entry.definitions.slice(0, 2).map(formatDefinition).join("; ") : "Not in the dictionary"))),
    extra);
}

/** Renders `items` into a list, PAGE_SIZE at a time, with a "Show more" button. */
function pagedList(items, render, { cls = "" } = {}) {
  const list = h("div", { class: ["list", "dict-list", cls] });
  const wrap = h("div", { class: "stack-sm" }, list);
  let shown = 0;
  const more = button("Show more", () => showNext(), { kind: "text", cls: "dict-more" });
  const showNext = () => {
    const next = items.slice(shown, shown + PAGE_SIZE);
    list.append(...next.map(render));
    shown += next.length;
    if (shown >= items.length) more.remove();
    else more.querySelector("span").textContent = `Show more (${items.length - shown})`;
  };
  showNext();
  if (shown < items.length) wrap.append(more);
  return wrap;
}

// ---- Offline sentence translation ----

const translations = new Map(); // text -> English, for this session
let translatorUsed = false; // the engine was loaded by this tab (auto-translate from then on)

function rememberTranslation(text, english) {
  translations.set(text, english);
  if (translations.size > 60) translations.delete(translations.keys().next().value);
}

/** The "Translate" card of a Chinese sentence; translates at once when the engine is warm. */
function translateCard(text, { isCurrent, onAction = () => {} }) {
  const body = h("div", { class: "dict-tr-body" });
  const card = h("section", { class: "card flat dict-tr", "aria-label": "English translation" },
    h("div", { class: "dict-tr-head" }, icon("translate"), h("h3", null, "Translation"), h("span", { class: "badge" }, "Offline")),
    body);

  const showIdle = () => replace(body,
    h("p", { class: "muted small" }, "Translate this text into English on your device, without the internet."),
    button("Translate", start, { kind: "tonal", icon: "translate", cls: "dict-tr-btn" }));

  const showProgress = (stage, fraction) => {
    const share = Math.max(0, Math.min(1, fraction || 0));
    const label = stage === "download" ? `Loading the translator… ${Math.round(share * 100)}%`
      : stage === "init" ? "Starting the translator…" : "Translating…";
    const bar = h("div", { class: "progress", role: "progressbar", "aria-label": label, "aria-valuemin": "0", "aria-valuemax": "100", "aria-valuenow": String(Math.round(share * 100)) },
      h("span", { style: { "--value": (stage === "init" ? 100 : share * 100) + "%" } }));
    replace(body, h("p", { class: "small muted", role: "status" }, label), bar,
      stage !== "translate" ? h("p", { class: "tiny muted" }, "The first translation takes a few seconds while the language model loads.") : null);
  };

  const showResult = (english) => replace(body,
    h("p", { class: "dict-tr-text", lang: "en" }, english || "(no translation)"),
    h("div", { class: "row dict-tr-actions" },
      h("span", { class: "tiny muted spacer" }, "Machine translation: a helpful guide, not always exact."),
      navigator.clipboard ? iconButton("copy", "Copy the translation", () => {
        navigator.clipboard.writeText(english).then(() => toast("Translation copied"), () => {});
      }) : null));

  const showError = (message) => replace(body,
    h("p", { class: "small" }, message),
    button("Try again", start, { kind: "text", icon: "refresh" }));

  const start = () => { onAction(); run(); };

  async function run() {
    if (!Translator.isSupported()) {
      replace(body, h("p", { class: "small muted" },
        "Offline translation needs a newer browser (with WebAssembly SIMD), such as a recent Chrome, Edge, Firefox or Safari 16.4+. The dictionary and the word-by-word breakdown still work."));
      return;
    }
    if (translations.has(text)) { showResult(translations.get(text)); return; }
    showProgress(translatorUsed && Translator.state === "ready" ? "translate" : "download", 0);
    try {
      const english = await Translator.translate(text, {
        channel: "dictionary",
        onProgress: (stage, fraction) => { if (isCurrent()) showProgress(stage, fraction); },
      });
      translatorUsed = true;
      rememberTranslation(text, english);
      if (isCurrent()) showResult(english);
    } catch (e) {
      if (!isCurrent()) return;
      if (e?.name === "AbortError") { showIdle(); return; }
      console.warn("Translation failed", e);
      showError(/memory|stopped/i.test(String(e?.message)) ?
        "The translator ran out of memory on this device. Close other apps or tabs and try again." :
        "The translation could not be made. Check that the app finished preparing for offline use, then try again.");
    }
  }

  if (translations.has(text)) showResult(translations.get(text));
  else if (translatorUsed && Translator.isSupported()) run();
  else showIdle();
  return card;
}

// ---- The Dictionary tab ----

export function mountDictionary(root, app) {
  const recent = new RecentSearches(localStore());
  let dictionary = null;
  let dictState = "loading"; // "loading" | "ready" | "missing"
  let result = null;
  let marks = true;
  let timer = 0;
  let searchToken = 0;
  let disposed = false;
  let cancelPrepare = () => {};
  let lastSaved = savedKey(app.store.get().saved);

  const field = h("input", {
    type: "search", class: "dict-input", enterkeyhint: "search", autocomplete: "off", autocorrect: "off",
    autocapitalize: "off", spellcheck: "false", placeholder: "你好, nihao, ni3hao3 or hello", "aria-label": "Search the dictionary",
    oninput: () => onInput(),
    onkeydown: (e) => {
      if (e.key === "Enter") { e.preventDefault(); search(); keep(); if (!isDesktop()) field.blur(); }
      else if (e.key === "Escape" && field.value) { e.preventDefault(); setQuery(""); }
    },
  });
  const clear = iconButton("close", "Clear the search", () => { setQuery(""); field.focus(); }, { cls: "dict-clear" });
  clear.hidden = true;
  const status = h("p", { class: "sr-only", role: "status", "aria-live": "polite" });
  const results = h("div", { class: "dict-results" });

  // The header scrolls away; the search field stays at the top (more room for results on phones).
  const header = tabHeader(app, "Dictionary");
  header.classList.add("dict-header");
  const top = h("div", { class: "dict-top" }, h("label", { class: "search-field dict-search" }, icon("search"), field, clear));
  const screen = h("div", { class: "screen dict-screen" }, header, top, status, results);
  replace(root, screen);

  // ---- Loading ----

  function load() {
    dictState = "loading";
    app.content.dictionary().then((d) => {
      if (disposed) return;
      dictionary = d;
      dictState = d ? "ready" : "missing";
      if (d) prepareIndexes(d);
      if (field.value.trim()) search();
      else render();
    });
  }

  /**
   * Builds the pinyin and English indexes in short slices at idle moments (a few hundred ms of
   * work in all), so the first searches are quick without blocking typing or scrolling.
   */
  function prepareIndexes(d) {
    const step = (budget) => {
      if (disposed) return;
      if (!d.prepare(performance.now() + budget)) cancelPrepare = idle(step);
    };
    cancelPrepare = idle(step);
  }

  // ---- Searching ----

  function onInput() {
    clear.hidden = !field.value;
    clearTimeout(timer);
    if (!field.value.trim()) { search(); return; }
    timer = setTimeout(() => search(), SEARCH_DEBOUNCE_MS);
  }

  function setQuery(q) {
    field.value = q;
    clear.hidden = !q;
    clearTimeout(timer);
    search();
  }

  function search() {
    clearTimeout(timer);
    const q = field.value.trim();
    // Same query (Enter after the debounced search): keep the results, and a translation under way.
    if (q && dictState === "ready" && result && result.query === q) return;
    searchToken++;
    if (!q || dictState !== "ready") { result = null; render(); return; }
    result = dictionary.search(q, SEARCH_LIMIT);
    render();
    root.scrollTop = 0;
  }

  /** Remembers the current query among the recent searches (when it found something). */
  function keep() {
    if (result && !result.isEmpty) recent.add(result.query);
  }

  const openEntry = (entry) => {
    keep();
    app.navigate(wordRoute(entry.simplified, entry.pinyin));
  };

  // ---- Rendering ----

  function render() {
    const q = field.value.trim();
    if (!q) { renderHome(); return; }
    if (dictState === "loading") {
      replace(results, spinner("Preparing the dictionary…"));
      status.textContent = "";
      return;
    }
    if (dictState === "missing") { replace(results, missing()); return; }
    if (!result) return;
    const r = result;
    const token = searchToken;
    const blocks = resultBlocks(r);
    const translate = shouldTranslate(r);
    if (r.isEmpty) {
      status.textContent = "No matches";
      replace(results,
        translate ? translateCard(r.query, { isCurrent: () => token === searchToken, onAction: keep }) : null,
        emptyState("🔍", "No matches", "Type pinyin without spaces (nihao, ni3hao3), Chinese characters or an English word."));
      return;
    }
    const count = blocks.reduce((n, b) => n + (b.type === "list" ? b.items.length : 0), 0);
    status.textContent = count === 1 ? "1 result" : count + (count >= SEARCH_LIMIT ? "+" : "") + " results";
    const out = [];
    for (const b of blocks) {
      if (b.type === "breakdown") {
        out.push(h("h2", { class: "section-title" }, "Word by word"), breakdownCard(r));
        if (translate) out.push(translateCard(r.query, { isCurrent: () => token === searchToken, onAction: keep }));
      } else {
        if (b.title) out.push(h("h2", { class: "section-title" }, b.title));
        out.push(pagedList(b.items, ({ entry, text }) => entryRow(app, entry, text, { onOpen: openEntry, onAction: keep })));
      }
    }
    if (translate && !blocks.some((b) => b.type === "breakdown")) out.unshift(translateCard(r.query, { isCurrent: () => token === searchToken, onAction: keep }));
    replace(results, out);
  }

  function breakdownCard(r) {
    const segments = h("div", { class: "dict-segments" });
    for (const s of r.segments) {
      if (!s.entry) {
        if (s.text.trim()) segments.append(zh(s.text, "dict-seg-plain"));
        continue;
      }
      segments.append(h("button", {
        type: "button", class: "dict-seg", onclick: () => openEntry(s.entry),
        "aria-label": `${s.text}, ${s.entry.pinyinMarked}: ${s.entry.shortEnglish}`,
      }, tonedPinyin(s.entry.pinyin, "dict-seg-pinyin"), zh(s.text, "dict-seg-hanzi")));
    }
    const line = py(dictionary.toPinyin(r.query, marks), "dict-bd-pinyin");
    const toggle = h("button", {
      type: "button", class: "chip dict-marks", "aria-pressed": String(marks),
      onclick: () => {
        marks = !marks;
        toggle.setAttribute("aria-pressed", String(marks));
        line.textContent = dictionary.toPinyin(r.query, marks);
      },
    }, "Tone marks");
    return h("div", { class: "card dict-breakdown" },
      segments,
      h("div", { class: "row dict-bd-line" },
        line,
        speakerButton(() => { keep(); app.audio.speakSentence(r.segments, r.query); }, { size: 48, label: "Play the sentence" })),
      h("div", { class: "row" }, toggle, h("span", { class: "tiny muted" }, "Tap a word for its meanings.")));
  }

  function missing() {
    return emptyState("📖", "The dictionary is not available",
      "It could not be loaded. If you are offline, open the app once with an internet connection so it can be saved for offline use.",
      button("Try again", () => { replace(results, spinner("Preparing the dictionary…")); load(); }, { kind: "tonal", icon: "refresh" }));
  }

  function renderHome() {
    status.textContent = "";
    const out = [h("p", { class: "muted small dict-intro" },
      "Look up a word in Chinese characters (你好), pinyin with or without tones (nihao, ni3hao3, nǐhǎo) " +
      "or English (hello). Results appear as you type: \"niha\" already finds 你好. " +
      "Paste a Chinese sentence to see it word by word and translate it. Tap a result for details, ☆ to save it for practice.")];
    if (dictState === "missing") out.push(missing());
    const searches = recent.list();
    if (searches.length) {
      out.push(h("div", { class: "row dict-section-head" },
        h("h2", { class: "section-title spacer" }, "Recent searches"),
        button("Clear", () => { recent.clear(); renderHome(); }, { kind: "text", cls: "btn-sm", label: "Clear recent searches" })));
      out.push(h("div", { class: "row-wrap dict-recent" }, searches.map((q) =>
        h("button", { type: "button", class: "chip", lang: hanCount(q) ? "zh-CN" : null, onclick: () => { setQuery(q); } }, q))));
    }
    out.push(savedSection());
    replace(results, out);
  }

  function savedSection() {
    const saved = app.store.get().saved;
    const words = [...saved.values()].reverse();
    const wrap = h("section", { class: "stack-sm dict-saved", "aria-label": "Saved words" },
      h("h2", { class: "section-title" }, words.length ? `Saved words (${words.length})` : "Saved words"));
    if (!words.length) {
      wrap.append(h("p", { class: "muted small" },
        "No saved words yet. Tap ☆ next to a word in the dictionary to save it; saved words can be " +
        "practised here and also come up in your reviews."));
      return wrap;
    }
    wrap.append(
      button("Practise saved words", () => app.navigate("lesson/saved"), { kind: "primary", icon: "play", cls: "btn-block" }),
      h("p", { class: "muted tiny" }, `${words.length} saved. They also come up in your reviews. Tap ★ to remove a word.`),
      pagedList(words, (w) => h("div", { class: "list-item dict-row" },
        h("button", { type: "button", class: "dict-row-main", onclick: () => app.navigate(wordRoute(w.hanzi, w.pinyin)) },
          w.pinyin ? tonedPy(w.pinyin, "dict-row-pinyin") : null,
          h("span", { class: "dict-row-word" }, zh(w.hanzi, "dict-row-hanzi")),
          w.english ? h("span", { class: "dict-row-def" }, w.english) : null),
        h("div", { class: "dict-row-actions" },
          saveButton(app, w),
          speakerButton(() => app.audio.speakWord(w.hanzi, findPinyin(w)), { size: 44, label: "Play " + w.hanzi })))));
    return wrap;
  }

  /** The numbered pinyin of a saved word (its reading in the dictionary), or null. */
  const findPinyin = (w) => (dictionary ? dictionary.find(w.hanzi, w.pinyin)?.pinyin ?? null : null);

  // ---- Store changes: stars, and the saved list when it shows ----

  const unsubscribe = app.store.subscribe((state) => {
    const key = savedKey(state.saved);
    if (key === lastSaved) return;
    lastSaved = key;
    refreshSaveButtons(results, state.saved);
    if (!field.value.trim()) {
      const old = results.querySelector(".dict-saved");
      if (old) old.replaceWith(savedSection());
    }
  });

  render();
  load();
  if (isDesktop()) requestAnimationFrame(() => field.focus({ preventScroll: true }));

  return {
    onShow() {
      if (isDesktop() && document.activeElement !== field) field.focus({ preventScroll: true });
      if (!field.value.trim()) renderHome(); // recent searches may have changed on a word page
    },
    onHide() {
      app.audio.stop();
      // The word pages are part of this tab: keep the translator while one is open.
      if (translatorUsed && !app.route.startsWith("word/")) {
        Translator.release();
        translatorUsed = false;
      }
    },
    dispose() {
      disposed = true;
      clearTimeout(timer);
      cancelPrepare();
      unsubscribe();
      app.audio.stop();
      if (translatorUsed) { Translator.release(); translatorUsed = false; }
    },
  };
}

// ---- The word page ----

export function mountWord(root, app, { hanzi }, query = {}) {
  const word = String(hanzi ?? "").trim();
  const wanted = query.py || null;
  let disposed = false;
  const body = h("div", { class: "stack dict-word-body" }, spinner());
  const isChar = [...word].length === 1;
  const screen = h("div", { class: "screen dict-word" },
    topBar({ title: isChar ? "Character" : "Word", back: true, app, actions: [] }),
    body);
  replace(root, screen);

  let unsubscribe = () => {};
  let lastSaved = savedKey(app.store.get().saved);

  app.content.dictionary().then((dictionary) => {
    if (disposed) return;
    render(dictionary);
    unsubscribe = app.store.subscribe((state) => {
      const key = savedKey(state.saved);
      if (key === lastSaved) return;
      lastSaved = key;
      refreshSaveButtons(screen, state.saved);
    });
  });

  function render(dictionary) {
    if (!word) {
      replace(body, emptyState("🤔", "No word given", null, button("Open the dictionary", () => app.navigate("dictionary"), { kind: "tonal" })));
      return;
    }
    const entry = dictionary?.find(word, wanted) ?? null;
    const savedWord = app.store.get().saved.get(word) ?? app.store.get().saved.get(entry?.simplified);
    const simplified = entry?.simplified ?? word;
    const traditional = entry && entry.traditional !== simplified ? entry.traditional : null;
    const asWord = entry?.toWord() ?? savedWord ?? { hanzi: word, pinyin: wanted ? Pinyin.formatWord(wanted) : null, english: null, image: null };
    const definitions = entry ? entry.definitions : (savedWord?.english ? [savedWord.english] : []);
    const others = dictionary ? dictionary.lookup(simplified).filter((e) => e !== entry) : [];
    const characters = wordCharacters(dictionary, entry, simplified);
    const longer = dictionary ? dictionary.searchByHan(simplified, 13).filter((e) => e.simplified !== simplified && e.traditional !== simplified).slice(0, 12) : [];
    const play = () => app.audio.speakWord(simplified, entry?.pinyin ?? null);

    // Header: characters, traditional form, pinyin, play.
    const head = h("div", { class: "card dict-word-head" },
      h("div", { class: "dict-word-main" },
        zh(simplified, "dict-word-hanzi"),
        traditional ? h("p", { class: "muted" }, "Traditional: ", zh(traditional)) : null,
        entry ? tonedPinyin(entry.pinyin, "dict-word-pinyin") : asWord.pinyin ? tonedPy(asWord.pinyin, "dict-word-pinyin") : null),
      speakerButton(play, { size: 72, label: "Play " + simplified }));

    const writeButtons = h("div", { class: "row-wrap" });
    const saveLabel = h("button", {
      type: "button", class: "btn btn-tonal", dataset: { saveLabel: asWord.hanzi },
      onclick: () => {
        const on = !app.store.get().saved.has(asWord.hanzi);
        app.store.setSaved(asWord, on);
        toast(on ? `Saved ${asWord.hanzi} to practise` : `Removed ${asWord.hanzi} from saved words`);
      },
    }, h("span"));
    writeButtons.append(saveLabel);
    if (navigator.clipboard) {
      writeButtons.append(button("Copy", () => navigator.clipboard.writeText(simplified).then(() => toast("Copied " + simplified), () => {}), { kind: "outline", icon: "copy" }));
    }

    const out = [head, writeButtons];
    if (!dictionary) {
      out.push(h("p", { class: "muted small" }, "The dictionary is not available right now, so only what was saved with this word is shown."));
    } else if (!entry) {
      out.push(h("p", { class: "muted small" }, `${word} is not in the dictionary.`));
    }

    if (definitions.length) {
      out.push(h("h2", { class: "section-title" }, "Meanings"),
        h("ol", { class: "card dict-meanings" }, definitions.map((d) => h("li", null, speakableText(app, formatDefinition(d))))));
    }

    const characterList = characters.length ? h("div", { class: "list dict-list" }) : null;
    if (characterList) {
      for (const { char, entry: e } of characters) {
        characterList.append(smallRow(app, {
          hanzi: char, entry: e,
          onClick: () => app.navigate(wordRoute(char, e?.pinyin)),
          extra: h("span", { class: "dict-write-slot", dataset: { char } }),
        }));
      }
      out.push(h("h2", { class: "section-title" }, "Characters"), characterList);
    }

    if (others.length) {
      out.push(h("h2", { class: "section-title" }, "Other readings"),
        h("div", { class: "list dict-list" }, others.map((o) => smallRow(app, {
          hanzi: o.traditional !== (entry?.traditional ?? simplified) ? o.traditional : null, entry: o,
          onClick: () => app.navigate(wordRoute(o.simplified, o.pinyin), { replace: true }),
        }))));
    }

    if (longer.length) {
      out.push(h("h2", { class: "section-title" }, isChar ? `Words with ${simplified}` : `Longer words with ${simplified}`),
        h("div", { class: "list dict-list" }, longer.map((e) => smallRow(app, {
          hanzi: e.simplified, entry: e,
          onClick: () => app.navigate(wordRoute(e.simplified, e.pinyin)),
        }))));
    }

    replace(body, out);
    const actions = screen.querySelector(".topbar-actions");
    actions.append(saveButton(app, asWord));
    refreshSaveButtons(screen, app.store.get().saved);

    // Stroke order: links only for characters with stroke data (a big file, loaded after the page shows).
    const hanChars = [...simplified].filter((c) => isHan(c));
    if (hanChars.length) {
      app.content.strokes().then((strokes) => {
        if (disposed || !strokes) return;
        if (isChar && strokes[simplified]) {
          writeButtons.insertBefore(button("Practise writing", () => app.navigate("write/" + encodeURIComponent(simplified)), { kind: "outline", icon: "brush" }), saveLabel.nextSibling);
        }
        for (const slot of screen.querySelectorAll(".dict-write-slot")) {
          const c = slot.dataset.char;
          if (strokes[c]) slot.replaceWith(iconButton("brush", `Stroke order of ${c}`, () => app.navigate("write/" + encodeURIComponent(c))));
        }
      }).catch(() => {});
    }
  }

  return () => {
    disposed = true;
    unsubscribe();
    app.audio.stop();
  };
}

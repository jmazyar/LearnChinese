// The Characters tab and its pages: the character grid and the writing page, the pinyin guide
// (tones, initials, finals, spelling rules, listening quizzes), the pinyin chart with its tone
// sheet, and the tone-typing converter (ni3 → nǐ).
// Port of CharacterListScreen / CharacterGrid / WritingScreen (WritingScreen.kt), PinyinGuideScreen
// and ToneTypingScreen (PinyinLearn.kt) and PinyinChartView / ToneSheet (ToolsScreen.kt).
//
// The tab has three segments like the Kotlin one: Pinyin (the guide), 汉字 (the characters) and
// ni3 → nǐ (tone typing). The guide and tone typing are also pages of their own (#/pinyin,
// #/tone-typing); the chart is only a page (#/pinyin-chart), opened from the guide.

import { h, zh, py, icon, button, iconButton, speakerButton, spinner, emptyState, topBar, tabHeader, openDialog, replace } from "./ui.js";
import { CourseLevels } from "./course.js";
import { Scheduler } from "./review.js";
import { Pinyin, formatDefinition } from "./chinese.js";
import { Sfx } from "./audio.js";
import { PinyinChart, PinyinGuide, PinyinQuiz, PinyinTexts, ToneTyping } from "./pinyin.js";
import { characterPractice, strokeFrame } from "./writing.js";
import { isHan, distinctBy } from "./util.js";

// ---- Pure helpers (exported for the tests) ----

const TONE_OF_MARK = (() => {
  const map = new Map();
  for (const set of ["āáǎà", "ēéěè", "īíǐì", "ōóǒò", "ūúǔù", "ǖǘǚǜ"]) {
    [...set].forEach((c, i) => { map.set(c, i + 1); map.set(c.toUpperCase(), i + 1); });
  }
  return map;
})();

/** The tone (1-4) of a tone-marked vowel, 0 for any other character. */
export const toneOfMark = (c) => TONE_OF_MARK.get(c) ?? 0;

/**
 * Pinyin split into runs for colouring: each tone-marked vowel is its own run with its tone,
 * the rest has tone 0. `nǐ hǎo` → [{n,0}, {ǐ,3}, { h,0}, {ǎ,3}, {o,0}].
 */
export function toneRuns(text) {
  const runs = [];
  for (const c of String(text ?? "")) {
    const tone = toneOfMark(c);
    const last = runs[runs.length - 1];
    if (tone === 0 && last && last.tone === 0) last.text += c;
    else runs.push({ text: c, tone });
  }
  return runs;
}

/** The distinct Han characters of `text`, in order. */
export const hanCharacters = (text) => distinctBy([...String(text ?? "")].filter((c) => isHan(c)));

/**
 * The characters of the course by level, each only where it first appears:
 * `levels`: [{ level, words: [Word] }] → [{ level, chars: [{ char, pinyin, english, words }] }].
 * `pinyin` / `english` are known when the character is a word of its own; `words` are the course
 * words that contain it. Levels without new characters are left out.
 */
export function courseCharacters(levels) {
  const all = new Map();
  const out = [];
  for (const { level, words } of levels) {
    const chars = [];
    for (const word of words) {
      for (const char of hanCharacters(word.hanzi)) {
        let item = all.get(char);
        if (!item) {
          item = { char, pinyin: null, english: null, words: [] };
          all.set(char, item);
          chars.push(item);
        }
        if (!item.words.some((w) => w.hanzi === word.hanzi)) item.words.push(word);
      }
      if (word.hanzi.length === 1 && all.has(word.hanzi)) {
        const item = all.get(word.hanzi);
        item.pinyin ??= word.pinyin;
        item.english ??= word.english;
      }
    }
    if (chars.length) out.push({ level, chars });
  }
  return out;
}

/**
 * True if a character item matches the search `query`: one of its characters, its pinyin (with
 * or without tones, spaces ignored) or a word of its English meaning or of its words' meanings.
 */
export function characterMatches(item, query) {
  const q = String(query ?? "").trim().toLowerCase();
  if (!q) return true;
  if (hanCharacters(q).length) return hanCharacters(q).includes(item.char);
  if (item.pinyin && /^[a-zü:\dāáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜ\s']+$/i.test(q)) {
    const key = Pinyin.tonelessKey(q);
    if (key && Pinyin.tonelessKey(item.pinyin).startsWith(key) && (!Pinyin.hasTones(q) || toneMatch(item.pinyin, q))) return true;
  }
  const english = [item.english, ...item.words.map((w) => w.english)].filter(Boolean).join(" ").toLowerCase();
  return english.split(/[^a-z']+/).some((w) => w.startsWith(q)) || (q.includes(" ") && english.includes(q));
}

/** Toned query against marked pinyin: `hǎo` / `hao3` must have the same tones in order. */
function toneMatch(marked, query) {
  const tonesOf = (text) => [...Pinyin.toMarked(text)].map(toneOfMark).filter(Boolean);
  const want = tonesOf(query);
  const have = tonesOf(marked);
  return want.every((t, i) => have[i] === t);
}

/** The next / previous character of `list` (strings) around `char`; null at the ends or when absent. */
export function neighbours(list, char) {
  const i = list.indexOf(char);
  if (i < 0) return { previous: null, next: null };
  return { previous: list[i - 1] ?? null, next: list[i + 1] ?? null };
}

// ---- Characters practised (kept on this device) ----

const SEGMENT_KEY = "learnChinese.charactersSegment";
const CHART_VIEW_KEY = "learnChinese.pinyinChartView";

const storage = {
  get(key, fallback) {
    try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage full or blocked */ }
  },
};
/** Characters finished on the writing pad, kept in the progress store (so backups include them). */
const writtenSet = (app) => app.store.get().writtenChars;

// ---- Shared bits ----

/** Pinyin with its tone-marked vowels in their tone colours. */
function pinyinText(text, cls = "pinyin") {
  const el = py("", cls);
  for (const run of toneRuns(text)) el.append(run.tone ? h("span", { class: "tone-" + run.tone }, run.text) : run.text);
  return el;
}

/** Plays a guide example: its syllable recording, else speech. */
const playExample = (app, example) => app.audio.play(example.marked, null, example.numbered);

const sfx = (app, ok) => {
  if (app.store.get().soundOn) app.audio.sfx(ok ? Sfx.Correct : Sfx.Wrong);
};

function sectionHeader({ number, title, subtitle }) {
  return h("div", { class: "pyguide-section" },
    h("div", { class: "pyguide-section-title" }, h("span", { class: "pyguide-number", "aria-hidden": "true" }, String(number)), h("h2", null, title)),
    h("p", { class: "muted" }, subtitle));
}

/** A drawn pitch line on the 1 (low) to 5 (high) scale (one level is drawn as a dot). */
function pitchContour(contour, tone, { width = 56, height = 44 } = {}) {
  const s = 4;
  const y = (level) => height - s - ((level - 1) / 4) * (height - 2 * s);
  const NS = "http://www.w3.org/2000/svg";
  const make = (tag, attrs) => {
    const el = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
    return el;
  };
  const root = make("svg", { viewBox: `0 0 ${width} ${height}`, width, height, class: `pyguide-contour tone-${tone}`, "aria-hidden": "true" });
  for (const level of [1, 3, 5]) root.append(make("line", { x1: 0, x2: width, y1: y(level), y2: y(level), class: "pyguide-contour-guide" }));
  if (contour.length === 1) {
    root.append(make("circle", { cx: width / 2, cy: y(contour[0]), r: s * 1.3, fill: "currentColor" }));
    return root;
  }
  const left = s, right = width - s;
  const pts = contour.map((level, i) => [left + (i * (right - left)) / (contour.length - 1), y(level)]);
  let d = `M${pts[0][0]} ${pts[0][1]}`;
  if (pts.length === 3) {
    const [a, m, b] = pts;
    d += `Q${m[0]} ${2 * m[1] - (a[1] + b[1]) / 2} ${b[0]} ${b[1]}`;
  } else {
    for (const p of pts.slice(1)) d += `L${p[0]} ${p[1]}`;
  }
  root.append(make("path", { d, fill: "none", stroke: "currentColor", "stroke-width": s, "stroke-linecap": "round", "stroke-linejoin": "round" }));
  return root;
}

function exampleChip(app, example) {
  return h("button", {
    type: "button", class: "pyguide-example", onclick: () => playExample(app, example),
    "aria-label": `Play ${example.marked}${example.hanzi ? " " + example.hanzi : ""}${example.meaning ? ", " + example.meaning : ""}`,
  },
  pinyinText(example.marked, "pyguide-example-py"),
  example.hanzi ? h("span", { class: "pyguide-example-meaning" }, zh(example.hanzi, "hanzi"), " ", example.meaning) : null);
}

function ruleCard(app, rule) {
  return h("div", { class: "card flat pyguide-rule" },
    h("h3", null, rule.title),
    h("p", null, rule.text),
    rule.examples.length ? h("div", { class: "h-scroll pyguide-examples" }, rule.examples.map((e) => exampleChip(app, e))) : null);
}

// ---- The pinyin guide ----

function toneCard(app, tone) {
  return h("button", { type: "button", class: "card pyguide-tone", onclick: () => playExample(app, tone.example), "aria-label": `${tone.name}: ${tone.description} Play ${tone.example.marked}` },
    pitchContour(tone.contour, tone.tone),
    h("span", { class: "pyguide-tone-text" }, h("span", { class: "pyguide-tone-name" }, tone.name), h("span", { class: "muted small" }, tone.description)),
    h("span", { class: "pyguide-tone-example" },
      pinyinText(tone.example.marked, "pyguide-tone-py"),
      h("span", { class: "tiny" }, zh(tone.example.hanzi, "hanzi"), " ", tone.example.meaning)));
}

function soundCard(app, s) {
  return h("div", { class: "card pyguide-sound" },
    h("span", { class: ["pyguide-letter", s.letter.length > 3 && "long"] }, s.letter),
    h("span", { class: "pyguide-sound-text" },
      h("span", null, s.sound),
      s.note ? h("span", { class: "pyguide-note small" }, s.note) : null),
    exampleChip(app, s.example));
}

function groupHeader(group) {
  return h("div", { class: "pyguide-group" }, h("h3", null, group.title), h("p", { class: "muted small" }, group.description));
}

/** A listening quiz: hear a syllable, pick it among four. */
function quizCard(app, prompt, next) {
  const T = PinyinTexts.guide.quiz;
  const el = h("div", { class: "card pyguide-quiz" });
  let question = null, choice = null, right = 0, asked = 0;

  const start = () => {
    question = next();
    choice = null;
    playExample(app, question.answer);
    render(true);
  };
  const pickOption = (option) => {
    if (choice) { playExample(app, option); return; }
    choice = option;
    asked++;
    const ok = question.isCorrect(option);
    if (ok) right++;
    sfx(app, ok);
    render(false);
  };
  const render = (focus) => {
    if (!question) {
      replace(el,
        h("h3", null, T.title),
        h("p", null, T.text),
        h("div", null, button(T.start, start, { icon: "play" })));
      return;
    }
    const options = question.options.map((option) => {
      const state = !choice ? "" : question.isCorrect(option) ? "correct" : option === choice ? "wrong" : "";
      return h("button", { type: "button", class: ["pyguide-option", state], onclick: () => pickOption(option) },
        state ? py(option.marked) : pinyinText(option.marked, "pinyin-plain"));
    });
    const ok = choice && question.isCorrect(choice);
    replace(el,
      h("div", { class: "row" },
        h("div", { class: "spacer" }, h("h3", null, prompt), h("p", { class: "small muted" }, T.score(right, asked))),
        speakerButton(() => playExample(app, question.answer), { size: 52, label: "Play the syllable again" })),
      h("div", { class: "pyguide-options" }, options),
      choice ? h("p", { class: ["pyguide-result", ok ? "ok" : "bad"], role: "status" }, ok ? T.correct : T.wrong(question.answer.marked)) : null,
      choice ? h("div", null, button(T.next, start, { icon: "forward" })) : null);
    if (focus) el.querySelector(".pyguide-option")?.focus({ preventScroll: true });
  };
  render(false);
  return el;
}

function introCard() {
  const T = PinyinTexts.guide.intro;
  const parts = [];
  T.parts.forEach((part, i) => {
    if (i > 0) parts.push(h("span", { class: "pyguide-op", "aria-hidden": "true" }, i === T.parts.length - 1 ? "=" : "+"));
    parts.push(h("span", { class: "pyguide-part" },
      h("span", { class: ["pyguide-part-box", part.highlight && "highlight"], lang: "zh-Latn-pinyin" }, part.text),
      h("span", { class: "tiny" }, part.label)));
  });
  return h("div", { class: "card tinted pyguide-intro" },
    h("h2", null, T.title), h("p", null, T.text), h("div", { class: "pyguide-parts" }, parts));
}

function zeroInitialCard() {
  return h("div", { class: "card flat" },
    h("h3", null, PinyinTexts.guide.zeroInitialHeader),
    h("div", { class: "pyguide-zero" }, PinyinGuide.zeroInitialSpellings.map(([final, spelling]) =>
      h("span", null, py(final, ""), " → ", py(spelling, "pinyin")))));
}

function chartLinkCard(app) {
  const T = PinyinTexts.guide.chartLink;
  return h("button", { type: "button", class: "card tinted pyguide-chartlink", onclick: () => app.navigate("pinyin-chart") },
    h("span", { class: "spacer" }, h("span", { class: "pyguide-chartlink-title" }, T.title), h("span", { class: "small" }, T.text())),
    icon("chevron"));
}

/** The whole pinyin guide, as a list of elements. */
function renderGuide(app) {
  const G = PinyinTexts.guide;
  const groupsOf = (groups) => groups.map((g) => g.sounds.map((s) => s.example));
  return [
    introCard(),
    button(G.jumpToChart, () => app.navigate("pinyin-chart"), { kind: "outline", icon: "chevron", cls: "btn-block pyguide-jump" }),

    sectionHeader(G.sections.tones),
    PinyinGuide.TONES.map((t) => toneCard(app, t)),
    PinyinGuide.TONE_RULES.map((r) => ruleCard(app, r)),
    quizCard(app, G.quizzes.tones, () => PinyinQuiz.toneQuestion(PinyinGuide.TONE_QUIZ_SPELLINGS)),

    sectionHeader(G.sections.initials),
    PinyinGuide.INITIAL_GROUPS.map((g) => [groupHeader(g), g.sounds.map((s) => soundCard(app, s))]),
    quizCard(app, G.quizzes.initials, () => PinyinQuiz.question(groupsOf(PinyinGuide.INITIAL_GROUPS))),

    sectionHeader(G.sections.finals),
    PinyinGuide.FINAL_GROUPS.map((g) => [groupHeader(g), g.sounds.map((s) => soundCard(app, s))]),
    h("div", { class: "pyguide-group" }, h("h3", null, G.specialRules)),
    PinyinGuide.FINAL_RULES.map((r) => ruleCard(app, r)),
    quizCard(app, G.quizzes.finals, () => PinyinQuiz.question(groupsOf(PinyinGuide.FINAL_GROUPS))),

    sectionHeader(G.sections.spelling),
    zeroInitialCard(),
    PinyinGuide.SPELLING_RULES.map((r) => ruleCard(app, r)),

    sectionHeader(G.sections.chart),
    chartLinkCard(app),
  ];
}

// ---- Tone typing ----

function toneNumbersCard(app) {
  const T = PinyinTexts.toneTyping;
  return h("div", { class: "card tonetype-numbers" }, PinyinGuide.TONES.map((tone) =>
    h("div", { class: "tonetype-row" },
      h("span", { class: ["tonetype-badge", "tone-bg-" + tone.tone, tone.tone === 5 && "neutral"] }, T.toneBadge(tone)),
      pitchContour(tone.contour, tone.tone, { width: 36, height: 30 }),
      h("span", { class: "tonetype-row-text" },
        h("span", { class: "tonetype-row-main" }, h("span", { class: "small" }, tone.example.numbered + " → "), pinyinText(tone.example.marked, "tonetype-row-py")),
        h("span", { class: "tonetype-row-name" }, tone.name),
        h("span", { class: "small muted" }, T.toneDetail(tone))),
      h("span", { class: "tonetype-row-char" }, zh(tone.example.hanzi, "hanzi-md"), h("span", { class: "tiny" }, tone.example.meaning)),
      speakerButton(() => playExample(app, tone.example), { size: 44, label: `Play ${tone.example.marked}` }))));
}

function renderToneTyping(app) {
  const T = PinyinTexts.toneTyping;
  const speak = (text, numbered) => { if (numbered.length) app.audio.speakWord(text, numbered.join(" ")); };
  const inputId = "tonetype-input-" + Math.random().toString(36).slice(2, 8);
  const input = h("input", {
    id: inputId, class: "field tonetype-input", type: "text", value: T.initialInput, autocomplete: "off", autocapitalize: "off",
    spellcheck: "false", enterkeyhint: "done", "aria-describedby": inputId + "-help", oninput: () => update(),
    onkeydown: (e) => { if (e.key === "Enter") playResult(); },
  });
  const clear = iconButton("close", T.clear, () => { input.value = ""; update(); input.focus(); }, { cls: "tonetype-clear" });
  const result = h("div", { class: "tonetype-result-text", "aria-live": "polite" });
  const speaker = speakerButton(() => playResult(), { size: 60, label: "Play" });
  const playResult = () => speak(ToneTyping.convert(input.value), ToneTyping.syllables(input.value));

  function update() {
    const marked = ToneTyping.convert(input.value);
    const syllables = ToneTyping.syllables(input.value);
    clear.hidden = !input.value;
    if (!marked.trim()) replace(result, h("span", { class: "tonetype-empty" }, T.empty));
    else replace(result, pinyinText(marked, "tonetype-marked"));
    speaker.hidden = syllables.length === 0;
  }

  const examples = ToneTyping.EXAMPLES.map((example) => h("button", {
    type: "button", class: "pyguide-example tonetype-example",
    onclick: () => { input.value = example.typed; update(); speak(example.marked, ToneTyping.syllables(example.typed)); },
  }, h("span", { class: "tonetype-typed" }, example.typed), pinyinText(example.marked, "pyguide-example-py"), h("span", { class: "pyguide-example-meaning" }, example.meaning)));

  update();
  return [
    h("p", { class: "muted" }, T.intro),
    h("div", { class: "tonetype-field" },
      h("label", { for: inputId, class: "tonetype-label" }, T.inputLabel),
      h("div", { class: "tonetype-input-row" }, input, clear),
      h("p", { id: inputId + "-help", class: "tonetype-help small muted" }, T.inputHelp)),
    h("div", { class: "card tinted tonetype-result" }, result, speaker),
    h("div", { class: "h-scroll pyguide-examples" }, examples),
    sectionHeader(T.sections.numbers),
    toneNumbersCard(app),
    sectionHeader(T.sections.rules),
    PinyinGuide.TONE_TYPING_RULES.map((r) => ruleCard(app, r)),
  ];
}

// ---- The character list ----

/** Loads the course's characters by level (see courseCharacters); cached for the session. */
let charactersPromise = null;
function loadCharacters(app) {
  return (charactersPromise ??= app.content.course().then(async (course) => {
    const groups = CourseLevels.groups(course);
    const levels = await Promise.all(groups.map(async (group) => {
      const lessons = await Promise.all(group.lessons.map((ref) => app.content.lesson(ref.id).catch(() => null)));
      return { level: group.level, words: lessons.filter(Boolean).flatMap((l) => Scheduler.wordsOf(l)) };
    }));
    return courseCharacters(levels);
  }).catch((e) => {
    charactersPromise = null;
    throw e;
  }));
}

/** Fills in missing pinyin and meanings from the dictionary. */
async function completeFromDictionary(app, levels) {
  const dictionary = await app.content.dictionary();
  if (!dictionary) return false;
  for (const { chars } of levels) {
    for (const item of chars) {
      if (item.pinyin && item.english) continue;
      const entry = dictionary.best(item.char);
      if (!entry) continue;
      item.pinyin ??= entry.pinyinMarked;
      item.english ??= entry.shortEnglish || null;
    }
  }
  return true;
}

function renderCharacterGrid(app) {
  const panel = h("div", { class: "stack chars-panel" });
  const search = h("input", {
    type: "search", placeholder: "Find: 好, hao, good…", "aria-label": "Find a character by character, pinyin or meaning",
    autocomplete: "off", autocapitalize: "off", spellcheck: "false", enterkeyhint: "search",
  });
  const searchBox = h("label", { class: "search-field chars-search" }, icon("search"), search);
  const body = h("div", { class: "stack" }, spinner("Loading characters…"));
  const extra = h("div", { class: "chars-extra", hidden: true });
  const noMatch = h("p", { class: "muted chars-nomatch", hidden: true }, "No course character matches. Type a Chinese character to practise any character.");
  panel.append(h("p", { class: "muted" }, "Tap a character to practise its strokes"), searchBox, extra, noMatch, body);

  const cells = new Map(); // char → { el, item, pinyinEl }
  let levels = null;

  const cell = (item) => {
    const pinyinEl = h("span", { class: "chars-cell-py" });
    const el = h("button", {
      type: "button", class: "chars-cell", onclick: () => app.navigate("write/" + encodeURIComponent(item.char)),
      "aria-label": `${item.char}${item.pinyin ? " " + item.pinyin : ""}${item.english ? ", " + item.english : ""}: practise writing`,
    }, zh(item.char, "chars-cell-char"), pinyinEl, h("span", { class: "chars-cell-done", "aria-hidden": "true" }, icon("check", { size: 14 })));
    const entry = { el, item, pinyinEl };
    setPinyin(entry);
    return entry;
  };
  const setPinyin = ({ el, item, pinyinEl }) => {
    replace(pinyinEl, item.pinyin ? pinyinText(item.pinyin, "") : "\u00a0");
    el.title = item.english ? `${item.pinyin ?? ""} ${item.english}`.trim() : "";
    el.setAttribute("aria-label", `${item.char}${item.pinyin ? " " + item.pinyin : ""}${item.english ? ", " + item.english : ""}: practise writing`);
  };
  const markDone = () => {
    const done = writtenSet(app);
    for (const [char, { el }] of cells) el.classList.toggle("done", done.has(char));
  };

  const filter = () => {
    if (!levels) return;
    const q = search.value;
    let shown = 0;
    for (const { el, item } of cells.values()) {
      const match = characterMatches(item, q);
      el.hidden = !match;
      if (match) shown++;
    }
    for (const section of body.querySelectorAll(".chars-level")) {
      section.hidden = !section.querySelector(".chars-cell:not([hidden])");
    }
    // Chinese characters that are not in the course can be practised too.
    const others = hanCharacters(q).filter((c) => !cells.has(c));
    extra.hidden = others.length === 0;
    replace(extra, others.length ? [h("h2", { class: "section-title" }, "Other characters"),
      h("div", { class: "chars-grid" }, others.map((c) => h("button", {
        type: "button", class: "chars-cell", onclick: () => app.navigate("write/" + encodeURIComponent(c)), "aria-label": `${c}: practise writing`,
      }, zh(c, "chars-cell-char"), h("span", { class: "chars-cell-py" }, "\u00a0"))))] : []);
    noMatch.hidden = shown > 0 || others.length > 0;
  };
  search.addEventListener("input", filter);

  loadCharacters(app).then((loaded) => {
    levels = loaded;
    if (!levels.length) {
      replace(body, emptyState("📭", "No characters yet", "The course has no words to practise."));
      return;
    }
    const total = levels.reduce((n, l) => n + l.chars.length, 0);
    replace(body, levels.map(({ level, chars }) => {
      const section = h("section", { class: "chars-level" },
        h("h2", { class: "section-title" }, level.title, level.subtitle ? h("span", { class: "chars-level-sub" }, " · " + level.subtitle) : null,
          h("span", { class: "chars-level-count" }, String(chars.length))),
        h("div", { class: "chars-grid" }, chars.map((item) => {
          const entry = cell(item);
          cells.set(item.char, entry);
          return entry.el;
        })));
      return section;
    }), h("p", { class: "muted small center" }, `${total} characters from the course`));
    markDone();
    filter();
    completeFromDictionary(app, levels).then((ok) => {
      if (!ok) return;
      for (const entry of cells.values()) setPinyin(entry);
      filter();
    });
  }).catch((e) => {
    console.warn(e);
    replace(body, emptyState("😕", "Characters could not be loaded", "Check your connection and try again.",
      button("Try again", () => location.reload(), { kind: "tonal" })));
  });

  return { el: panel, refresh: markDone };
}

// ---- The tab ----

const SEGMENTS = [
  { id: "pinyin", label: "Pinyin", aria: "Pinyin guide" },
  { id: "characters", label: "汉字", aria: "Characters", lang: "zh-CN" },
  { id: "typing", label: "ni3 → nǐ", aria: "Tone typing" },
];

export function mountCharacters(root, app) {
  const screen = h("div", { class: "screen chars-screen" });
  root.append(screen);
  let current = storage.get(SEGMENT_KEY, "pinyin");
  if (!SEGMENTS.some((s) => s.id === current)) current = "pinyin";

  const panels = new Map();
  const scrollOf = new Map();
  let grid = null;
  const tabs = SEGMENTS.map((s) => h("button", {
    type: "button", role: "tab", class: "chars-seg", id: "chars-seg-" + s.id, "aria-controls": "chars-panel-" + s.id,
    "aria-label": s.aria, onclick: () => select(s.id, true), onkeydown: (e) => {
      const i = SEGMENTS.indexOf(s);
      const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
      if (!step) return;
      const next = SEGMENTS[(i + step + SEGMENTS.length) % SEGMENTS.length];
      select(next.id, true);
      tabs[SEGMENTS.indexOf(next)].focus();
    },
  }, h("span", { lang: s.lang ?? null }, s.label)));
  const segBar = h("div", { class: "chars-segments", role: "tablist", "aria-label": "Characters sections" }, tabs);
  const head = h("div", { class: "chars-head" }, tabHeader(app, "Characters"), segBar);
  const content = h("div", { class: "chars-content" });
  screen.append(head, content);

  function build(id) {
    const panel = h("div", { class: "stack chars-tabpanel", role: "tabpanel", id: "chars-panel-" + id, "aria-labelledby": "chars-seg-" + id });
    if (id === "pinyin") panel.append(...[renderGuide(app)].flat(Infinity));
    else if (id === "typing") panel.append(...[renderToneTyping(app)].flat(Infinity));
    else {
      grid = renderCharacterGrid(app);
      panel.append(grid.el);
    }
    return panel;
  }

  function select(id, user) {
    if (user && id === current && panels.has(id)) {
      root.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    if (panels.has(current)) scrollOf.set(current, root.scrollTop);
    current = id;
    storage.set(SEGMENT_KEY, id);
    if (!panels.has(id)) {
      const panel = build(id);
      panels.set(id, panel);
      content.append(panel);
    }
    for (const [pid, panel] of panels) panel.hidden = pid !== id;
    tabs.forEach((t, i) => {
      const on = SEGMENTS[i].id === id;
      t.setAttribute("aria-selected", String(on));
      t.tabIndex = on ? 0 : -1;
    });
    if (user) root.scrollTop = scrollOf.get(id) ?? 0;
  }
  select(current, false);

  return {
    onShow() { grid?.refresh(); },
    dispose() { app.audio.stop(); },
  };
}

// ---- Pages ----

export function mountPinyinGuide(root, app) {
  const screen = h("div", { class: "screen" });
  screen.append(topBar({ title: "Pinyin guide", subtitle: "Tones, initials, finals and spelling", back: true, app }), ...[renderGuide(app)].flat(Infinity));
  root.append(screen);
  return () => app.audio.stop();
}

export function mountToneTyping(root, app) {
  const screen = h("div", { class: "screen" });
  screen.append(topBar({ title: "Tone typing", subtitle: "ni3 → nǐ", back: true, app }), ...[renderToneTyping(app)].flat(Infinity));
  root.append(screen);
  return () => app.audio.stop();
}

/** The four tones of one syllable in a bottom sheet. */
function openToneSheet(app, syllable) {
  const T = PinyinTexts.chart;
  const play = (tone) => app.audio.play(syllable.marked(tone), null, syllable.numbered(tone));
  let timer = null;
  const playAll = () => {
    clearTimeout(timer);
    let tone = 1;
    const step = () => { play(tone); if (++tone <= 4) timer = setTimeout(step, 900); };
    step();
  };
  return openDialog((close) => h("div", { class: "dialog-body pychart-sheet" },
    h("div", { class: "row" },
      h("div", { class: "spacer" }, h("h2", { class: "pychart-sheet-title", lang: "zh-Latn-pinyin" }, syllable.spelling), h("p", { class: "muted" }, T.sheetSubtitle(syllable))),
      iconButton("close", "Close", () => close())),
    h("div", { class: "pychart-tones" }, [1, 2, 3, 4].map((tone) => h("button", {
      type: "button", class: "pychart-tone", onclick: () => play(tone), "aria-label": `Play ${syllable.marked(tone)}, ${PinyinChart.TONE_DESCRIPTIONS[tone - 1]}`,
    }, py(syllable.marked(tone), "pychart-tone-py tone-" + tone), h("span", { class: "tiny" }, PinyinChart.TONE_DESCRIPTIONS[tone - 1])))),
    button("Play all four tones", playAll, { kind: "text", icon: "play" })),
  { sheet: true, label: `Tones of ${syllable.spelling}`, onClose: () => clearTimeout(timer) });
}

export function mountPinyinChart(root, app) {
  const T = PinyinTexts.chart;
  const screen = h("div", { class: "screen pychart-screen" });
  root.append(screen);
  let view = storage.get(CHART_VIEW_KEY, "table") === "list" ? "list" : "table";

  const tableChip = h("button", { type: "button", class: "chip", onclick: () => setView("table") }, "Table");
  const listChip = h("button", { type: "button", class: "chip", onclick: () => setView("list") }, "By initial");
  const hint = h("p", { class: "muted small" });
  const holder = h("div");
  screen.append(
    topBar({ title: PinyinTexts.guide.chartTitle, subtitle: `${PinyinChart.syllables.length} syllables`, back: true, app }),
    h("div", { class: "row pychart-bar" }, h("div", { class: "row-wrap", role: "group", "aria-label": "Chart layout" }, tableChip, listChip)),
    hint, holder);

  const onCell = (e) => {
    const b = e.target.closest("[data-syllable]");
    if (!b) return;
    const syllable = PinyinChart.find(b.dataset.syllable);
    if (syllable) openToneSheet(app, syllable);
  };

  let observer = null;
  function setView(v) {
    view = v;
    storage.set(CHART_VIEW_KEY, v);
    tableChip.setAttribute("aria-pressed", String(v === "table"));
    listChip.setAttribute("aria-pressed", String(v === "list"));
    observer?.disconnect();
    observer = null;
    if (v === "table") {
      hint.textContent = "Tap a syllable to hear its four tones. Columns are initials, rows are finals; scroll sideways for more.";
      replace(holder, chartTable(onCell));
    } else {
      hint.textContent = T.hint;
      const { el, observe } = chartList(onCell, root);
      replace(holder, el);
      observer = observe();
    }
  }
  setView(view);
  return () => { observer?.disconnect(); app.audio.stop(); };
}

/** The initials × finals table: sticky header row and first column, scrollable both ways. */
function chartTable(onCell) {
  const valid = new Map(PinyinChart.syllables.map((s) => [s.initial + "|" + s.final, s]));
  const head = h("tr", null, h("th", { class: "pychart-corner", scope: "col" }, h("span", null, "initial →"), h("span", null, "final ↓")),
    PinyinChart.INITIALS.map((i) => h("th", { scope: "col", class: !i && "zero" }, PinyinChart.initialLabel(i))));
  const rows = PinyinChart.FINALS.map((final) => h("tr", null,
    h("th", { scope: "row" }, final),
    PinyinChart.INITIALS.map((initial) => {
      const s = valid.get(initial + "|" + final);
      return h("td", null, s ? h("button", { type: "button", class: "pychart-cell", "data-syllable": s.spelling, lang: "zh-Latn-pinyin" }, s.spelling) : null);
    })));
  const table = h("table", { class: "pychart-table" },
    h("caption", { class: "sr-only" }, "Pinyin syllables: initials in columns, finals in rows"),
    h("thead", null, head), h("tbody", null, rows));
  table.addEventListener("click", onCell);
  return h("div", { class: "pychart-scroll h-scroll", "data-no-swipe": "", tabindex: "0", "aria-label": "Pinyin chart, scrollable" }, table);
}

/** The chart grouped by initial (the Kotlin layout), with a jump bar of initials. */
function chartList(onCell, scroller) {
  const T = PinyinTexts.chart;
  const chips = new Map();
  const sections = PinyinChart.INITIALS.map((initial) => {
    const header = h("h2", { class: "pychart-initial", dataset: { initial } }, T.initialHeader(initial),
      initial ? null : h("span", { class: "muted small" }, "  " + T.zeroInitialNote));
    return h("section", { class: "pychart-group", dataset: { initial } }, header,
      h("div", { class: "pychart-grid" }, PinyinChart.withInitial(initial).map((s) =>
        h("button", { type: "button", class: "pychart-gcell", "data-syllable": s.spelling },
          py(s.spelling, "pychart-gcell-py"), h("span", { class: "tiny muted" }, s.final)))));
  });
  const jump = h("div", { class: "h-scroll pychart-jump", "data-no-swipe": "" }, PinyinChart.INITIALS.map((initial, i) => {
    const chip = h("button", { type: "button", class: "chip", onclick: () => sections[i].scrollIntoView({ behavior: "smooth", block: "start" }) }, PinyinChart.initialLabel(initial));
    chips.set(initial, chip);
    return chip;
  }));
  const el = h("div", { class: "pychart-list" }, jump, h("div", { class: "stack" }, sections));
  el.addEventListener("click", onCell);
  const select = (initial) => {
    for (const [i, chip] of chips) chip.setAttribute("aria-pressed", String(i === initial));
    chips.get(initial)?.scrollIntoView({ inline: "nearest", block: "nearest" });
  };
  select("");
  const observe = () => {
    if (typeof IntersectionObserver === "undefined") return null;
    const obs = new IntersectionObserver((entries) => {
      const top = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
      if (top) select(top.target.dataset.initial);
    }, { root: scroller, rootMargin: "-120px 0px -60% 0px" });
    sections.forEach((s) => obs.observe(s));
    return obs;
  };
  return { el, observe };
}

// ---- The writing page ----

export function mountWriting(root, app, { char } = {}) {
  char = [...String(char ?? "")][0] ?? "";
  const screen = h("div", { class: "screen writing-screen" });
  root.append(screen);
  let practice = null;
  let disposed = false;
  let order = [];

  const prevButton = iconButton("back", "Previous character", () => go(-1), { disabled: true });
  const nextButton = iconButton("forward", "Next character", () => go(1), { disabled: true });
  const go = (step) => {
    const { previous, next } = neighbours(order, char);
    const target = step < 0 ? previous : next;
    if (target) app.navigate("write/" + encodeURIComponent(target), { replace: true });
  };

  const pinyinEl = h("div", { class: "writing-py" });
  const meaningEl = h("p", { class: "writing-meaning" });
  const strokesEl = h("p", { class: "small muted" });
  let entry = null;
  let item = null;
  const speak = () => app.audio.speakWord(char, entry?.pinyin ?? null);
  const header = h("div", { class: "writing-head" },
    zh(char, "writing-char"),
    h("div", { class: "writing-head-text" }, pinyinEl, meaningEl, strokesEl),
    speakerButton(speak, { size: 56, label: `Play ${char}` }));

  const padHolder = h("div", { class: "writing-holder" }, spinner("Loading stroke data…"));
  const doneMessage = h("div", { class: "writing-done-msg", "aria-live": "polite" });
  const orderStrip = h("div", { class: "writing-order", hidden: true });
  const wordsEl = h("div", { class: "writing-words", hidden: true });

  screen.append(
    topBar({ title: "Write " + char, subtitle: null, back: true, app, actions: [prevButton, nextButton] }),
    ...(!char ? [emptyState("✍️", "No character", "Open a character from the Characters tab.")] : [header, padHolder, doneMessage, orderStrip, wordsEl,
      h("div", { class: "row-wrap writing-links" },
        button("Look it up in the dictionary", () => app.navigate("word/" + encodeURIComponent(char)), { kind: "text", icon: "search" }))]));
  if (!char) return () => {};

  const showMeaning = () => {
    const pinyin = entry?.pinyinMarked ?? item?.pinyin ?? null;
    replace(pinyinEl, pinyin ? pinyinText(pinyin, "pinyin-lg") : "");
    const defs = entry ? entry.definitions.filter((d) => !d.startsWith("CL:")).slice(0, 3).map(formatDefinition).join("; ") : item?.english ?? "";
    meaningEl.textContent = defs;
  };

  // Course order (previous / next) and the course words with this character.
  loadCharacters(app).then((levels) => {
    if (disposed) return;
    const flat = levels.flatMap((l) => l.chars);
    order = flat.map((c) => c.char);
    item = flat.find((c) => c.char === char) ?? null;
    const { previous, next } = neighbours(order, char);
    prevButton.disabled = !previous;
    nextButton.disabled = !next;
    if (previous) { prevButton.title = `Previous character: ${previous}`; prevButton.setAttribute("aria-label", prevButton.title); }
    if (next) { nextButton.title = `Next character: ${next}`; nextButton.setAttribute("aria-label", nextButton.title); }
    showMeaning();
    if (item?.words.length) {
      wordsEl.hidden = false;
      replace(wordsEl, h("h2", { class: "section-title" }, "In the course"),
        h("div", { class: "row-wrap" }, item.words.slice(0, 12).map((w) => h("button", {
          type: "button", class: "writing-word", onclick: () => app.audio.play(w.hanzi), "aria-label": `Play ${w.hanzi} ${w.pinyin ?? ""} ${w.english ?? ""}`,
        }, zh(w.hanzi, "hanzi"), w.pinyin ? pinyinText(w.pinyin, "small") : null, w.english ? h("span", { class: "tiny muted" }, w.english) : null))));
    }
    renderDone();
  }).catch(() => {});

  app.content.dictionary().then((dictionary) => {
    if (disposed || !dictionary) return;
    entry = dictionary.best(char);
    showMeaning();
  });

  const renderDone = (justDone = false) => {
    if (!justDone) { replace(doneMessage); return; }
    const { next } = neighbours(order, char);
    replace(doneMessage,
      next ? button(`Next character: ${next}`, () => go(1), { icon: "forward" })
        : button("Back to all characters", () => app.back(), { kind: "tonal" }));
  };

  app.content.strokes().then((strokes) => {
    if (disposed) return;
    const data = strokes?.[char];
    if (!data) {
      replace(padHolder, emptyState("🖌️", `No stroke data for ${char}`,
        Object.keys(strokes ?? {}).length ? "This character is not in the stroke order data." : "Stroke order data is not available in this build."));
      return;
    }
    strokesEl.textContent = `${data.strokes.length} stroke${data.strokes.length === 1 ? "" : "s"}`;
    practice = characterPractice(app, char, data, {
      onComplete: () => {
        app.store.markCharacterWritten(char);
        if (app.store.get().soundOn) app.audio.sfx(Sfx.Complete);
        renderDone(true);
      },
      onStroke: () => renderDone(),
    });
    replace(padHolder, practice.el);
    orderStrip.hidden = false;
    replace(orderStrip, h("h2", { class: "section-title" }, "Stroke order"),
      h("ol", { class: "h-scroll writing-frames", "data-no-swipe": "", "aria-label": `Stroke order of ${char}: ${data.strokes.length} strokes` },
        data.strokes.map((_, i) => h("li", null, strokeFrame(data, i + 1, { size: 56 }), h("span", { class: "tiny muted" }, String(i + 1))))));
  });

  const onKey = (e) => {
    if (e.target.closest?.("input, textarea, dialog") || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === "ArrowLeft") go(-1);
    else if (e.key === "ArrowRight") go(1);
  };
  document.addEventListener("keydown", onKey);

  return () => {
    disposed = true;
    practice?.dispose();
    document.removeEventListener("keydown", onKey);
    app.audio.stop();
  };
}

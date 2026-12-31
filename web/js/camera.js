// The Translate tab: Chinese to English, all on the device (text recognition: ocr.js,
// translation: translate.js, words and pinyin: the dictionary). Two modes (typed text is
// translated in the Dictionary tab):
//
// - Live: the camera preview; about once a second a downscaled frame is read and the English of
//   each line is drawn on its box (and listed below). "Freeze" takes a full-resolution picture
//   and opens it in Photo mode.
// - Photo: a chosen, pasted, dropped or frozen photo with the boxes of the text found, and one
//   card per line: tappable words, pinyin, a play button and the translation. An area (or a line)
//   can be read again closer.
//
// The tab stays mounted, so the last result is still there when the user comes back. The camera
// stream is stopped whenever the tab is left or the page is hidden; the engines' memory is freed
// after the tab has been hidden a minute.
//
// Pure helpers (exported for the tests) come first; nothing touches the DOM at module load.

import { h, zh, py, icon, button, iconButton, speakerButton, emptyState, tabHeader, openDialog, replace, toast, tonedPy } from "./ui.js";
import { Ocr, ocrLinesToText } from "./ocr.js";
import { Translator, TranslationCancelled } from "./translate.js";
import { isHan } from "./util.js";
import { formatDefinition } from "./chinese.js";

/** The long side the frozen photo is kept at (crops are read from it at this resolution). */
export const PHOTO_MAX_SIDE = 3000;
/** The engines are freed after the tab has been hidden this long. */
export const RELEASE_AFTER_MS = 60 * 1000;
/** Crops are scaled up so their long side is about this (the detector's input size). */
const CROP_TARGET_SIDE = 960;
const CROP_MAX_SCALE = 4;
/** Live mode: frames are read at this long side, about once per LIVE_CADENCE_MS. */
export const LIVE_MAX_SIDE = 1280;
export const LIVE_CADENCE_MS = 1000;
/** At most this many line translations are remembered (the live camera reads new lines every second). */
export const TRANSLATION_CACHE_MAX = 500;
/** Where the removed Text mode kept its text; deleted on mount. */
const OLD_TEXT_KEY = "learnChinese.translateText";

// ---- Pure helpers ----

/** True when the text has at least one Chinese character. */
export const hasChinese = (text) => [...String(text ?? "")].some((c) => isHan(c));

/** The bounding rectangle {x, y, w, h} of a box (four [x, y] points). */
export function boxRect(box) {
  const xs = box.map((p) => p[0]), ys = box.map((p) => p[1]);
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

/** The rectangle between two points, clamped to a `width` x `height` image. */
export function rectFromPoints(a, b, width, height) {
  const clampX = (v) => Math.min(width, Math.max(0, v)), clampY = (v) => Math.min(height, Math.max(0, v));
  const x0 = clampX(Math.min(a.x, b.x)), x1 = clampX(Math.max(a.x, b.x));
  const y0 = clampY(Math.min(a.y, b.y)), y1 = clampY(Math.max(a.y, b.y));
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** Whether a selected rectangle is big enough to read (not just a tap). */
export const isUsableRect = (rect, width, height) =>
  rect.w >= Math.max(12, width * 0.03) && rect.h >= Math.max(12, height * 0.02);

/**
 * How to cut `rect` (photo coordinates) out of a `width` x `height` photo for a closer read: the
 * rectangle grown by `pad` (a fraction of its height, at least 4 px), clamped to the photo, and
 * the scale that brings its long side up to about `target` px (at most `maxScale`, never below 1).
 * Returns { x, y, w, h, scale, outW, outH } with integer pixel values.
 */
export function cropPlan(rect, width, height, { pad = 0.25, target = CROP_TARGET_SIDE, maxScale = CROP_MAX_SCALE } = {}) {
  const p = Math.max(4, rect.h * pad);
  const x = Math.max(0, Math.floor(rect.x - p)), y = Math.max(0, Math.floor(rect.y - p));
  const x1 = Math.min(width, Math.ceil(rect.x + rect.w + p)), y1 = Math.min(height, Math.ceil(rect.y + rect.h + p));
  const w = Math.max(1, x1 - x), h = Math.max(1, y1 - y);
  const scale = Math.min(maxScale, Math.max(1, target / Math.max(w, h)));
  return { x, y, w, h, scale, outW: Math.max(1, Math.round(w * scale)), outH: Math.max(1, Math.round(h * scale)) };
}

/**
 * Maps recognized lines from the coordinates of a recognized image (`resultWidth` x
 * `resultHeight`) back to the photo: scaled by `sx`/`sy` and moved by `dx`/`dy`.
 */
export function mapLines(lines, { sx = 1, sy = sx, dx = 0, dy = 0 } = {}) {
  return lines.map((l) => ({ ...l, box: l.box.map(([x, y]) => [dx + x * sx, dy + y * sy]) }));
}

/**
 * Joins the rows of a recognized text that wrap into one (for translating sentences that run over
 * several lines, as in books): a row is joined to the next when it is nearly as long as the
 * longest row and doesn't end a sentence; other rows (signs, menu items) stay on their own line.
 * Chinese rows are joined without a space, others with one.
 */
export function joinParagraph(text) {
  const cjk = (c) => c !== undefined && (isHan(c) || /[\u3000-\u303f\uff00-\uffef]/u.test(c));
  const rows = String(text ?? "").split("\n").map((r) => r.trim()).filter(Boolean);
  const longest = Math.max(0, ...rows.map((r) => [...r].length));
  let out = "";
  let prev = null;
  for (const row of rows) {
    if (prev !== null) {
      const wraps = [...prev].length >= longest * 0.8 && !/[。！？!?…；;：:]$/u.test(prev);
      out += !wraps ? "\n" : cjk(out.at(-1)) && cjk(row[0]) ? "" : " ";
    }
    out += row;
    prev = row;
  }
  return out;
}

/** A word's meaning in a few words, for word-by-word glosses: its first definition without notes in brackets. */
export function gloss(entry) {
  const first = entry.definitions.find((d) => !d.startsWith("CL:")) ?? "";
  return formatDefinition(first).replace(/\s*\([^)]*\)/g, "").replace(/\s*\(.*$/, "").trim();
}

/** The friendly text and bar value (0..1, or null for an indeterminate bar) of a text recognition stage. */
export function ocrProgress(stage, fraction = 0) {
  const pct = (f) => Math.round(Math.min(1, Math.max(0, f || 0)) * 100);
  switch (stage) {
    case "download": return { text: `Preparing text recognition… ${pct(fraction * 0.85)}%`, value: fraction * 0.85 };
    case "init": return { text: `Preparing text recognition… ${pct(0.85 + fraction * 0.15)}%`, value: 0.85 + fraction * 0.15 };
    case "detect": return { text: "Finding the text…", value: null };
    case "recognize": return { text: `Reading the text… ${pct(fraction)}%`, value: fraction };
    default: return { text: "Reading the text…", value: null };
  }
}

/** The friendly text of a translation stage. */
export function translateProgress(stage, fraction = 0) {
  const pct = Math.round(Math.min(1, Math.max(0, fraction || 0)) * 100);
  if (stage === "download") return `Loading the translator… ${pct}%`;
  if (stage === "init") return "Starting the translator…";
  return "Translating…";
}

/**
 * Stores `value` under `key` in `map` as the newest entry, dropping the oldest entries beyond
 * `limit` (a Map keeps insertion order). Returns the map.
 */
export function cacheSet(map, key, value, limit = TRANSLATION_CACHE_MAX) {
  map.delete(key);
  map.set(key, value);
  for (const old of map.keys()) {
    if (map.size <= limit) break;
    map.delete(old);
  }
  return map;
}

/** What to tell the user when text recognition failed with `message` (an Error's message). */
export function ocrErrorText(message) {
  const m = String(message ?? "");
  if (/memory|alloc|OOM|abort/i.test(m)) return "The phone ran out of memory while reading the text. Close other apps or tabs, then try again.";
  if (/stopped responding/i.test(m)) return "Text recognition stopped responding. Please try again.";
  if (/fetch|network|load|download/i.test(m)) return "The text recognition files could not be loaded. Open the app once while online so it can download them, then try again.";
  return m || "Something went wrong while reading the text. Please try again.";
}

/**
 * What to tell the user when the live camera can't start: { title, text }. `error` is what
 * getUserMedia threw, or null when it is missing; `secure`: whether the page is a secure context.
 */
export function cameraErrorInfo(error, { secure = true, available = true } = {}) {
  const choose = "You can still choose a photo instead.";
  if (!secure) return { title: "The camera needs a secure page", text: "Browsers only allow the camera on pages opened over https (or from the installed app). " + choose };
  if (!available) return { title: "No camera access in this browser", text: "This browser can't show a live camera here. " + choose };
  switch (error?.name) {
    case "NotAllowedError":
    case "PermissionDeniedError":
      return { title: "Camera permission was denied", text: "Allow the camera for this app in your browser's or phone's settings, then try again. " + choose };
    case "NotFoundError":
    case "DevicesNotFoundError":
    case "OverconstrainedError":
      return { title: "No camera found", text: "This device doesn't seem to have a camera we can use. " + choose };
    case "NotReadableError":
    case "TrackStartError":
    case "AbortError":
      return { title: "The camera is busy", text: "Another app may be using the camera. Close it and try again. " + choose };
    case "SecurityError":
      return { title: "The camera is blocked", text: "The camera is turned off for this page by the browser's settings. " + choose };
    default:
      return { title: "The camera could not start", text: (error?.message ? error.message + ". " : "") + choose };
  }
}

/** How long the live loop waits before reading the next frame, after one took `elapsed` ms. */
export const liveDelay = (elapsed, cadence = LIVE_CADENCE_MS, min = 120) => Math.max(min, cadence - elapsed);

/**
 * Where to draw the English `text` of a box in a `width` x `height` frame of which only `view`
 * ({x, y, w, h}, frame coordinates) is visible: just below the box when there is room, else above
 * it, kept inside the view where it fits; `size` is the font size (from the box height, within
 * limits set by the view's height).
 */
export function labelPlacement(box, width, height, text = "", view = { x: 0, y: 0, w: width, h: height }) {
  const r = boxRect(box);
  const size = Math.round(Math.min(Math.max(r.h * 0.45, view.h / 40), view.h / 22));
  const textWidth = [...String(text)].length * size * 0.55;
  const right = view.x + view.w - 4;
  const x = Math.max(view.x + 4, Math.min(r.x, right - textWidth));
  const bottom = view.y + view.h;
  const below = r.y + r.h + size * 1.3 <= bottom;
  const y = below ? r.y + r.h + size * 1.05 : Math.max(view.y + size, r.y - size * 0.35);
  return { x, y, size, below };
}

/**
 * The colours to cover a line of text with: `bg`, the median colour of a thin band just inside the
 * edges of `rect` (mostly the sign around the characters), and `fg`, black or white, whichever reads
 * better on it. `data` is RGBA pixels of a `width` x `height` image; `rect` is in its coordinates.
 */
export function lineColors(data, width, height, rect) {
  const x0 = Math.max(0, Math.floor(rect.x)), y0 = Math.max(0, Math.floor(rect.y));
  const x1 = Math.min(width - 1, Math.ceil(rect.x + rect.w)), y1 = Math.min(height - 1, Math.ceil(rect.y + rect.h));
  if (x1 <= x0 || y1 <= y0) return { bg: "rgb(255,255,255)", fg: "#000" };
  const band = Math.max(1, Math.round(Math.min(x1 - x0, y1 - y0) * 0.12));
  const r = [], g = [], b = [];
  const step = Math.max(1, Math.floor(Math.max(x1 - x0, y1 - y0) / 80));
  const add = (x, y) => { const i = (y * width + x) * 4; r.push(data[i]); g.push(data[i + 1]); b.push(data[i + 2]); };
  for (let x = x0; x <= x1; x += step) for (let d = 0; d < band; d++) { add(x, y0 + d); add(x, y1 - d); }
  for (let y = y0 + band; y <= y1 - band; y += step) for (let d = 0; d < band; d++) { add(x0 + d, y); add(x1 - d, y); }
  const median = (list) => list.sort((p, q) => p - q)[list.length >> 1] ?? 255;
  const [R, G, B] = [median(r), median(g), median(b)];
  const lum = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const L = 0.2126 * lum(R) + 0.7152 * lum(G) + 0.0722 * lum(B);
  return { bg: `rgb(${R},${G},${B})`, fg: (L + 0.05) / 0.05 >= 1.05 / (L + 0.05) ? "#000" : "#fff" };
}

/** Rough width of `text` in a sans-serif font at `size` (no layout needed, for the overlay). */
const textWidth = (text, size) => [...text].reduce((w, c) => w + (/[ilj.,'!|:;]/.test(c) ? 0.3 : /[mwMW@]/.test(c) ? 0.85 : /[A-Z]/.test(c) ? 0.7 : 0.6), 0) * size; // bold sans-serif, a little generous

/** `text` broken into lines of at most `maxWidth` at `size`; a word longer than a line gets its own. */
function wrapText(text, size, maxWidth) {
  const lines = [];
  let line = "";
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const next = line ? line + " " + word : word;
    if (line && textWidth(next, size) > maxWidth) { lines.push(line); line = word; } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}

/**
 * How to write the English `text` over a line's `rect` (Lens style): the largest font size, from
 * 80% of the box height down to `minSize`, at which the wrapped text fits inside the box. When even
 * `minSize` does not fit, the box grows (wider up to `maxWidth`, then taller) so the text stays
 * readable. Returns {size, lines, rect} with the rectangle to cover.
 */
export function fitOverlayText(text, rect, { minSize = 10, maxWidth = rect.w } = {}) {
  const lineHeight = 1.15;
  const pad = (size) => size * 0.15;
  for (let size = Math.max(minSize, rect.h * 0.8); size >= minSize; size *= 0.92) {
    const lines = wrapText(text, size, rect.w - 2 * pad(size));
    const widest = Math.max(...lines.map((l) => textWidth(l, size)));
    if (lines.length * size * lineHeight <= rect.h && widest <= rect.w - 2 * pad(size) + 0.5) return { size, lines, rect };
  }
  const size = minSize;
  const width = Math.min(Math.max(rect.w, maxWidth), Math.max(rect.w, textWidth(text, size) + 2 * pad(size)));
  const lines = wrapText(text, size, width - 2 * pad(size));
  const widest = Math.max(...lines.map((l) => textWidth(l, size))) + 2 * pad(size);
  const w = Math.max(width, widest);
  const ht = Math.max(rect.h, lines.length * size * lineHeight + 2 * pad(size));
  const x = rect.x + (rect.w - w) / 2, y = rect.y + (rect.h - ht) / 2;
  return { size, lines, rect: { x, y, w, h: ht } };
}

// ---- The screen ----

export function mountCamera(root, app) {
  const supported = Ocr.isSupported();
  const canTranslate = Translator.isSupported();

  // ---- State ----
  let segment = "live"; // "live" | "photo"
  let showEnglish = true; // the English written over the Chinese (Lens style); off shows the original
  let shown = false;
  let dictionary = null;
  const translations = new Map(); // Chinese line → English (null when it failed)

  // Live camera
  let stream = null;
  let devices = [];
  let deviceId = null;
  let torchOn = false;
  let cameraError = null; // {title, text} shown on the Live start screen
  let cameraToken = 0;
  let liveWanted = false; // the camera was on when the tab or page was hidden: resume on return
  let liveLines = [];
  let liveFrame = { width: 1, height: 1 };
  const livePending = new Set();
  let liveTranslateFailed = false;
  let liveListKey = ""; // what the list under the video shows

  // Photo
  let photoSource = "file"; // "camera" | "file": what "Take another" repeats
  let photo = null; // canvas with the frozen image
  let full = null; // { lines, error } of the whole photo
  let region = null; // { rect, lines, error } of a selected area, or null
  let selected = -1;
  let runToken = 0;
  let busy = false;
  let selecting = false;
  let translateStatus = "";
  let translateFailed = false;

  try { localStorage.removeItem(OLD_TEXT_KEY); } catch { /* storage blocked */ }

  let releaseTimer = null;
  let idleHandle = null;

  // ---- English over the picture ----

  const sampler = document.createElement("canvas");
  /** Adds `colors` ({bg, fg}, see lineColors) to each line, sampled from `source` (w x h). */
  function addColors(lines, source, w, h) {
    const todo = lines.filter((l) => !l.colors);
    if (!todo.length) return;
    try {
      const scale = Math.min(1, 640 / Math.max(w, h));
      const cw = Math.max(1, Math.round(w * scale)), ch = Math.max(1, Math.round(h * scale));
      sampler.width = cw; sampler.height = ch;
      const ctx = sampler.getContext("2d", { willReadFrequently: true });
      ctx.drawImage(source, 0, 0, cw, ch);
      const { data } = ctx.getImageData(0, 0, cw, ch);
      for (const line of todo) {
        const r = boxRect(line.box);
        line.colors = lineColors(data, cw, ch, { x: r.x * scale, y: r.y * scale, w: r.w * scale, h: r.h * scale });
      }
    } catch (e) {
      console.warn("Could not sample the colours", e);
    } finally {
      sampler.width = sampler.height = 1;
    }
  }

  /** The English of `line` written over it, in the colours of the sign; null until it is translated. */
  function englishOver(line, view, { selected = false, onclick = null } = {}) {
    const en = translations.get(line.text.trim());
    if (!en) return null;
    const fit = fitOverlayText(en, boxRect(line.box), { minSize: view.h / 42, maxWidth: view.w * 0.92 });
    const r = { ...fit.rect };
    r.x = Math.max(view.x, Math.min(r.x, view.x + view.w - r.w)); // keep it on screen
    const { bg = "rgb(255,255,255)", fg = "#000" } = line.colors ?? {};
    const lineHeight = fit.size * 1.15;
    const top = r.y + (r.h - fit.lines.length * lineHeight) / 2 + fit.size * 0.92;
    const g = h("svg:g", { class: ["camera-en", selected && "selected", onclick && "tappable"] },
      h("svg:rect", { class: "camera-en-bg", x: r.x, y: r.y, width: r.w, height: r.h, rx: fit.size * 0.18, fill: bg }),
      h("svg:text", { class: "camera-en-text", x: r.x + r.w / 2, y: top, "font-size": fit.size, fill: fg, "text-anchor": "middle" },
        fit.lines.map((text, i) => h("svg:tspan", { x: r.x + r.w / 2, dy: i ? lineHeight : 0 }, text))));
    if (onclick) g.addEventListener("click", onclick);
    return g;
  }

  function languageButton() {
    const b = button(showEnglish ? "Show Chinese" : "Show English", () => toggleLanguage(), { kind: "tonal", icon: "translate", cls: "btn-sm camera-lang" });
    b.setAttribute("aria-pressed", String(!showEnglish));
    return b;
  }

  function toggleLanguage() {
    showEnglish = !showEnglish;
    for (const old of root.querySelectorAll(".camera-lang")) old.replaceWith(languageButton());
    if (stream) drawLive();
    drawOverlay();
  }

  // ---- Layout ----
  const fileInput = h("input", { type: "file", accept: "image/*", hidden: true, onchange: () => takeFile(fileInput) });
  const captureInput = h("input", { type: "file", accept: "image/*", capture: "environment", hidden: true, onchange: () => takeFile(captureInput) });
  const segButtons = {};
  const segBar = h("div", { class: "camera-segments", role: "tablist", "aria-label": "Translate from" },
    [["live", "Live", "camera"], ["photo", "Photo", "image"]].map(([key, label, iconName]) =>
      (segButtons[key] = h("button", { type: "button", role: "tab", class: "camera-seg", id: "camera-seg-" + key, "aria-controls": "camera-pane-" + key, onclick: () => setSegment(key) },
        icon(iconName), h("span", null, label)))));
  const liveBox = h("div", { class: "camera-pane stack", id: "camera-pane-live", role: "tabpanel", "aria-labelledby": "camera-seg-live" });
  const photoBox = h("div", { class: "camera-pane stack", id: "camera-pane-photo", role: "tabpanel", "aria-labelledby": "camera-seg-photo" });
  const screen = h("div", { class: "screen camera-screen" },
    tabHeader(app, "Translate", { subtitle: "Chinese to English, on your device" }),
    segBar, liveBox, photoBox, fileInput, captureInput);
  root.append(screen);

  app.content.dictionary().then((d) => {
    dictionary = d;
    if (photo && !busy) renderPhoto();
  }).catch(() => { /* no dictionary: no pinyin and word meanings */ });

  function setSegment(key) {
    if (segment === key) return;
    if (segment === "live" && key !== "live") stopLive();
    segment = key;
    updateSegments();
    if (key === "live") renderLiveStart();
  }

  function updateSegments() {
    for (const [key, b] of Object.entries(segButtons)) {
      b.setAttribute("aria-selected", String(key === segment));
      b.tabIndex = key === segment ? 0 : -1;
    }
    liveBox.hidden = segment !== "live";
    photoBox.hidden = segment !== "photo";
  }
  // Arrow keys move between the modes (tablist pattern).
  segBar.addEventListener("keydown", (e) => {
    const keys = Object.keys(segButtons);
    const i = keys.indexOf(segment);
    const next = e.key === "ArrowRight" ? keys[(i + 1) % keys.length] : e.key === "ArrowLeft" ? keys[(i + keys.length - 1) % keys.length] : null;
    if (!next) return;
    e.preventDefault();
    setSegment(next);
    segButtons[next].focus();
  });

  const unsupportedCard = () => h("div", { class: "card warm stack-sm", role: "note" },
    h("h2", null, "This browser can't read text from images"),
    h("p", null, "Text recognition needs WebAssembly with SIMD. It works in recent Chrome, Edge and Samsung Internet (version 91 or later), Firefox 89 or later and Safari 16.4 or later (iPhone and iPad with iOS 16.4 or later). Please update your browser. Typed Chinese can still be translated in the Dictionary tab."));

  // ---- Live: start screen ----

  function renderLiveStart() {
    if (stream) return;
    const errorCard = cameraError ? h("div", { class: "card flat camera-error stack-sm", role: "alert" },
      h("h2", null, cameraError.title), h("p", { class: "muted" }, cameraError.text),
      h("div", { class: "row-wrap" },
        button("Open the camera app", () => captureInput.click(), { kind: "tonal", icon: "camera" }),
        button("Choose a photo", () => fileInput.click(), { kind: "outline", icon: "image" }))) : null;
    replace(liveBox,
      h("div", { class: "camera-hero card tinted" },
        h("div", { class: "camera-hero-icon", "aria-hidden": "true" }, icon("translate", { size: 32 })),
        h("p", null, "Point your camera at Chinese text — signs, menus, books — and see the English on it right away. Everything runs on your device, offline.")),
      supported ? errorCard : unsupportedCard(),
      supported ? h("div", { class: "camera-actions stack-sm" },
        button("Start the camera", () => openCamera(), { kind: "primary", icon: "camera", cls: "btn-block btn-lg" }),
        button("Choose a photo", () => fileInput.click(), { kind: "tonal", icon: "image", cls: "btn-block btn-lg" })) : null,
      supported ? h("div", { class: "card flat camera-tips" },
        h("h2", { class: "section-title" }, "For the best results"),
        h("ul", null,
          h("li", null, "Use good light and hold the phone steady."),
          h("li", null, "Get close so the text fills most of the picture, and keep it straight."),
          h("li", null, "Tap Freeze to keep a picture: then you can tap the words, listen and save them."),
          h("li", null, "The first time, the reading and translation engines start up; this takes a few seconds."),
          h("li", null, "To translate Chinese you type or paste, use the Dictionary tab."))) : null);
  }

  // ---- Live: camera ----

  const video = h("video", { class: "camera-video", playsinline: true, muted: true, autoplay: true, "aria-label": "Camera preview" });
  video.muted = true;
  const liveOverlay = h("svg", { class: "camera-live-overlay", preserveAspectRatio: "xMidYMid slice", viewBox: "0 0 1 1", "aria-hidden": "true" });
  const cameraStatus = h("div", { class: "camera-status", role: "status" });
  const liveBanner = h("div", { class: "camera-banner", role: "status", "aria-live": "polite", hidden: true });
  const torchBtn = iconButton("flash", "Flashlight", () => setTorch(!torchOn), { cls: "camera-ctl", pressed: false });
  const switchBtn = iconButton("refresh", "Switch camera", () => switchCamera(), { cls: "camera-ctl" });
  const freezeBtn = h("button", { type: "button", class: "camera-shutter", "aria-label": "Freeze: keep this picture", title: "Freeze", onclick: () => freeze() },
    h("span", { "aria-hidden": "true" }, icon("pause")));
  const liveList = h("div", { class: "camera-live-list stack-sm", "aria-live": "off" });
  const cameraStage = h("div", { class: "camera-stage", "data-no-swipe": "" },
    video, liveOverlay, cameraStatus, liveBanner,
    h("div", { class: "camera-top" }, iconButton("close", "Stop the camera", () => stopLive(true), { cls: "camera-ctl" }), h("span", { class: "spacer" }), languageButton(), torchBtn),
    h("div", { class: "camera-controls" },
      button(null, () => { stopLive(true); fileInput.click(); }, { kind: "text", icon: "image", label: "Choose a photo instead", cls: "camera-ctl camera-gallery" }),
      freezeBtn,
      switchBtn));

  async function openCamera() {
    stopStream(); // a stream still open would be overwritten below and never stopped
    cameraError = null;
    if (segment !== "live") { segment = "live"; updateSegments(); }
    if (!window.isSecureContext) return cameraFailed(cameraErrorInfo(null, { secure: false }));
    if (!navigator.mediaDevices?.getUserMedia) return cameraFailed(cameraErrorInfo(null, { available: false }));
    const token = ++cameraToken;
    torchOn = false;
    torchBtn.hidden = true;
    switchBtn.hidden = true;
    freezeBtn.disabled = true;
    liveLines = [];
    drawLive();
    cameraStatus.hidden = false;
    liveBanner.hidden = true;
    replace(cameraStatus, h("div", { class: "spinner", "aria-hidden": "true" }), h("span", null, "Starting the camera…"));
    replace(liveList);
    liveListKey = "";
    replace(liveBox, cameraStage, liveList);
    scheduleWarmUp();
    let s;
    try {
      s = await startStream(deviceId);
    } catch (e) {
      if (token !== cameraToken) return;
      return cameraFailed(cameraErrorInfo(e));
    }
    if (token !== cameraToken || segment !== "live" || !shown || document.hidden) {
      s.getTracks().forEach((t) => t.stop());
      return;
    }
    stream = s;
    liveWanted = false;
    video.srcObject = s;
    try { await video.play(); } catch { /* muted autoplay normally works */ }
    if (token !== cameraToken) return;
    cameraStatus.hidden = true;
    freezeBtn.disabled = false;
    const track = s.getVideoTracks()[0];
    deviceId = track?.getSettings?.().deviceId ?? deviceId;
    let caps = {};
    try { caps = track?.getCapabilities?.() ?? {}; } catch { /* not supported */ }
    torchBtn.hidden = !caps.torch;
    liveLoop(token);
    try {
      devices = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "videoinput");
    } catch { devices = []; }
    if (token === cameraToken) switchBtn.hidden = devices.length < 2;
  }

  /**
   * Opens the chosen camera, else the back camera, at up to 1080p. When a request can't be met
   * (the chosen camera is gone, or the size is refused, as on some older iPhones), simpler ones
   * are tried, still preferring the back camera, before any camera at all.
   */
  async function startStream(id) {
    const size = { width: { ideal: 1920 }, height: { ideal: 1080 } };
    const back = { facingMode: { ideal: "environment" } };
    const tries = [...(id ? [{ deviceId: { exact: id }, ...size }] : []), { ...back, ...size }, back, true];
    for (let i = 0; ; i++) {
      try {
        return await navigator.mediaDevices.getUserMedia({ video: tries[i], audio: false });
      } catch (e) {
        if (i === tries.length - 1 || !["OverconstrainedError", "NotFoundError", "ConstraintNotSatisfiedError"].includes(e?.name)) throw e;
      }
    }
  }

  function stopStream() {
    if (!stream) return;
    stream.getTracks().forEach((t) => t.stop());
    stream = null;
    video.srcObject = null;
  }

  function cameraFailed(info) {
    stopStream();
    cameraError = info;
    renderLiveStart();
  }

  /** Stops the camera (and the live reading); `show` puts the Live start screen back. */
  function stopLive(show = false) {
    cameraToken++;
    const was = !!stream;
    stopStream();
    if (was || show) renderLiveStart();
  }

  async function switchCamera() {
    if (devices.length < 2) return;
    const i = devices.findIndex((d) => d.deviceId === deviceId);
    deviceId = devices[(i + 1) % devices.length].deviceId;
    stopStream();
    await openCamera();
  }

  async function setTorch(on) {
    const track = stream?.getVideoTracks()[0];
    if (!track) return;
    try {
      await track.applyConstraints({ advanced: [{ torch: on }] });
      torchOn = on;
    } catch {
      toast("The flashlight can't be turned on");
    }
    torchBtn.setAttribute("aria-pressed", String(torchOn));
  }

  /** Reads a frame, shows it, waits, repeats, while this camera session lasts. */
  async function liveLoop(token) {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    let firstRun = true;
    while (token === cameraToken && stream) {
      const t0 = performance.now();
      if (video.readyState >= 2 && video.videoWidth) {
        try {
          const res = await Ocr.recognize(video, {
            maxSide: LIVE_MAX_SIDE,
            onProgress: (stage, f) => {
              if (token !== cameraToken) return;
              if (stage === "download" || stage === "init") showBanner(ocrProgress(stage, f).text);
            },
          });
          if (token !== cameraToken || !stream) return;
          liveFrame = { width: video.videoWidth, height: video.videoHeight };
          liveLines = mapLines(res.lines, { sx: liveFrame.width / res.width, sy: liveFrame.height / res.height })
            .filter((l) => hasChinese(l.text));
          addColors(liveLines, video, liveFrame.width, liveFrame.height);
          if (firstRun || !liveLines.length) showBanner(liveLines.length ? "" : "Looking for Chinese text…");
          else showBanner("");
          firstRun = false;
          drawLive();
          translateLive();
        } catch (e) {
          if (token !== cameraToken) return;
          console.warn("Live text recognition failed", e);
          showBanner(ocrErrorText(e?.message));
          await sleep(3000);
        }
      }
      await sleep(liveDelay(performance.now() - t0));
    }
  }

  function showBanner(text) {
    liveBanner.hidden = !text;
    liveBanner.textContent = text;
  }

  function translateLive() {
    // One request at a time: when translating is slower than reading, newer frames would
    // otherwise queue up requests (the next frame asks for what is still missing).
    if (!canTranslate || livePending.size) return;
    const texts = [...new Set(liveLines.map((l) => l.text.trim()))].filter((t) => !translations.has(t) && !livePending.has(t));
    if (!texts.length) return;
    texts.forEach((t) => livePending.add(t));
    Translator.translateLines(texts).then((out) => {
      texts.forEach((t, i) => cacheSet(translations, t, out[i] || null));
      liveTranslateFailed = false;
    }).catch((e) => {
      if (!(e instanceof TranslationCancelled)) { console.warn("Translation failed", e); liveTranslateFailed = true; }
    }).finally(() => {
      texts.forEach((t) => livePending.delete(t));
      if (stream) drawLive();
    });
  }

  /** Boxes and English labels over the video, and the list below it. */
  function drawLive() {
    const { width, height } = liveFrame;
    liveOverlay.setAttribute("viewBox", `0 0 ${width} ${height}`);
    const shapes = [];
    // The part of the frame the stage shows (the video is scaled to cover it, like the overlay).
    const sw = cameraStage.clientWidth || width, sh = cameraStage.clientHeight || height;
    const scale = Math.max(sw / width, sh / height);
    const view = { w: sw / scale, h: sh / scale };
    view.x = (width - view.w) / 2;
    view.y = (height - view.h) / 2;
    for (const line of liveLines) {
      const over = showEnglish ? englishOver(line, view) : null;
      if (over) { shapes.push(over); continue; }
      shapes.push(h("svg:polygon", { class: "camera-live-box", points: line.box.map((p) => p.join(",")).join(" ") }));
      const en = translations.get(line.text.trim());
      if (!en || showEnglish) continue; // the English comes over it once translated
      const { x, y, size } = labelPlacement(line.box, width, height, en, view);
      shapes.push(h("svg:text", { class: "camera-live-label", x, y, "font-size": size }, en));
    }
    replace(liveOverlay, shapes);
    if (!stream) return;
    // The list below is only rebuilt when its text changes (the boxes move every frame).
    const rows = liveLines.map((line) => {
      const text = line.text.trim();
      const en = translations.get(text);
      return { text, en, note: en || (livePending.has(text) ? "Translating…" : liveTranslateFailed || !canTranslate ? glossOf(text) : "…") };
    });
    const key = JSON.stringify(rows);
    if (key === liveListKey) return;
    liveListKey = key;
    const items = rows.map(({ text, en, note }) => h("div", { class: "camera-live-item" },
      zh(text, "hanzi camera-live-zh"),
      dictionary ? py(dictionary.toPinyin(text), "pinyin small") : null,
      h("span", { class: ["camera-live-en", !en && "muted"] }, note)));
    replace(liveList,
      liveLines.length ? h("p", { class: "muted small" }, "Tap ", h("strong", null, "Freeze"), " to keep the picture, then tap the words for their meanings.") : null,
      items);
  }

  const glossOf = (text) => (dictionary ? dictionary.segment(text).filter((s) => s.entry && hasChinese(s.text)).map((s) => gloss(s.entry)).join(" · ") : "");

  async function freeze() {
    if (!stream || video.readyState < 2 || !video.videoWidth) return;
    freezeBtn.disabled = true;
    const track = stream.getVideoTracks()[0];
    let canvas = null;
    // A full-resolution still where the browser can take one, else the current frame.
    if (typeof ImageCapture === "function" && track) {
      try {
        const blob = await Promise.race([new ImageCapture(track).takePhoto(), new Promise((_, no) => setTimeout(() => no(new Error("timeout")), 2500))]);
        canvas = await blobToCanvas(blob);
      } catch { canvas = null; }
    }
    if (!canvas && video.videoWidth) {
      canvas = h("canvas", { width: video.videoWidth, height: video.videoHeight });
      canvas.getContext("2d").drawImage(video, 0, 0);
    }
    stopLive(true);
    if (!canvas) return;
    photoSource = "camera";
    segment = "photo";
    updateSegments();
    startPhoto(canvas);
  }

  // ---- Photo: files, paste and drop ----

  async function takeFile(input) {
    const file = input.files?.[0];
    input.value = "";
    if (file) await takeBlob(file, input === captureInput ? "camera" : "file");
  }

  /** Decodes an image file (EXIF orientation applied) into a canvas of at most PHOTO_MAX_SIDE. */
  async function blobToCanvas(blob) {
    let bitmap;
    try {
      bitmap = await createImageBitmap(blob, { imageOrientation: "from-image" });
    } catch (e) {
      // Older engines reject the option (their default follows EXIF); some Safari versions fail
      // on big photos: an <img> decodes those.
      bitmap = await createImageBitmap(blob).catch(() => decodeImage(blob));
    }
    const scale = Math.min(1, PHOTO_MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = h("canvas", { width: Math.max(1, Math.round(bitmap.width * scale)), height: Math.max(1, Math.round(bitmap.height * scale)) });
    const ctx = canvas.getContext("2d");
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close?.();
    return canvas;
  }

  async function decodeImage(blob) {
    const url = URL.createObjectURL(blob);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      return Object.assign(img, { width: img.naturalWidth, height: img.naturalHeight });
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  async function takeBlob(blob, source = "file") {
    if (!supported) {
      toast("This browser can't read text from images");
      return;
    }
    if (blob.type && !blob.type.startsWith("image/")) {
      toast("That isn't an image");
      return;
    }
    let canvas;
    try {
      canvas = await blobToCanvas(blob);
    } catch {
      toast("This image can't be opened here — try a JPEG or PNG photo.", 4000);
      return;
    }
    stopLive();
    photoSource = source;
    segment = "photo";
    updateSegments();
    startPhoto(canvas);
  }

  function onPaste(e) {
    if (!shown || document.querySelector("dialog[open]")) return;
    const item = [...(e.clipboardData?.items ?? [])].find((i) => i.kind === "file" && i.type.startsWith("image/"));
    const file = item?.getAsFile();
    if (!file) return;
    e.preventDefault();
    takeBlob(file);
  }
  const onDragOver = (e) => {
    if (![...(e.dataTransfer?.types ?? [])].includes("Files")) return;
    e.preventDefault();
    screen.classList.add("camera-dragging");
  };
  const onDragLeave = (e) => { if (!root.contains(e.relatedTarget)) screen.classList.remove("camera-dragging"); };
  const onDrop = (e) => {
    screen.classList.remove("camera-dragging");
    const file = [...(e.dataTransfer?.files ?? [])].find((f) => f.type.startsWith("image/"));
    if (!file) return;
    e.preventDefault();
    takeBlob(file);
  };
  root.addEventListener("dragover", onDragOver);
  root.addEventListener("dragleave", onDragLeave);
  root.addEventListener("drop", onDrop);

  // ---- Photo: start screen ----

  function renderPhotoStart() {
    replace(photoBox,
      h("div", { class: "camera-hero card tinted" },
        h("div", { class: "camera-hero-icon", "aria-hidden": "true" }, icon("image", { size: 32 })),
        h("p", null, "Choose a photo of Chinese text — a sign, a menu, a page or a screenshot — to read and translate it. Everything runs on your device, offline.")),
      supported ? h("div", { class: "camera-actions stack-sm" },
        button("Choose a photo", () => fileInput.click(), { kind: "primary", icon: "image", cls: "btn-block btn-lg" }),
        button("Take a photo", () => captureInput.click(), { kind: "tonal", icon: "camera", cls: "btn-block btn-lg" }),
        h("p", { class: "camera-drop-hint muted small" }, "You can also paste an image (Ctrl+V) or drop one here.")) : unsupportedCard());
  }

  // ---- Photo: recognition ----

  // The photo view's parts (made once per photo; the result parts are re-rendered).
  let figure = null, overlay = null, selectLayer = null, progressBox = null, resultBox = null, selectHint = null, selectBtn = null;

  function startPhoto(canvas) {
    if (photo && photo !== canvas) photo.width = photo.height = 0; // free its pixels now (iOS limits canvas memory)
    photo = canvas;
    full = null;
    region = null;
    selected = -1;
    selecting = false;
    renderPhoto();
    run(null);
  }

  /** Reads the whole photo (rect null) or a rectangle of it, at a higher resolution. */
  async function run(rect) {
    const token = ++runToken;
    busy = true;
    selected = -1;
    translateStatus = "";
    if (rect) region = { rect, lines: null, error: null };
    renderResults();
    setProgress(ocrProgress("detect"));
    const onProgress = (s, f) => token === runToken && setProgress(ocrProgress(s, f));
    try {
      let lines;
      if (rect) {
        const plan = cropPlan(rect, photo.width, photo.height);
        const crop = h("canvas", { width: plan.outW, height: plan.outH });
        const ctx = crop.getContext("2d");
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(photo, plan.x, plan.y, plan.w, plan.h, 0, 0, plan.outW, plan.outH);
        const res = await Ocr.recognize(crop, { onProgress }).finally(() => { crop.width = crop.height = 0; });
        lines = mapLines(res.lines, { sx: plan.w / res.width, sy: plan.h / res.height, dx: plan.x, dy: plan.y });
      } else {
        const res = await Ocr.recognize(photo, { onProgress });
        lines = mapLines(res.lines, { sx: photo.width / res.width, sy: photo.height / res.height });
      }
      if (token !== runToken) return;
      lines = lines.filter((l) => String(l.text ?? "").trim());
      if (rect) region.lines = lines; else full = { lines, error: null };
    } catch (e) {
      if (token !== runToken) return;
      console.warn("Text recognition failed", e);
      const error = e?.message || String(e);
      if (rect) region.error = error; else full = { lines: [], error };
    }
    if (token !== runToken) return;
    busy = false;
    setProgress(null);
    renderResults();
    translatePhoto();
  }

  const currentLines = () => (region ? region.lines : full?.lines) ?? [];
  const currentError = () => (region ? region.error : full?.error) ?? null;

  function setProgress(p) {
    if (!progressBox) return;
    if (!p) { progressBox.hidden = true; return; }
    progressBox.hidden = false;
    const bar = h("div", { class: ["progress", p.value == null && "camera-indeterminate"], role: "progressbar", "aria-valuemin": "0", "aria-valuemax": "100",
      "aria-valuenow": p.value == null ? null : String(Math.round(p.value * 100)), "aria-label": p.text }, h("span", { style: { "--value": p.value == null ? "35%" : Math.round(p.value * 100) + "%" } }));
    replace(progressBox, h("p", { class: "camera-progress-text" }, p.text), bar);
  }

  async function translatePhoto() {
    translateFailed = false;
    if (!canTranslate) { translateFailed = true; renderResults(); return; }
    const texts = [...new Set(currentLines().map((l) => l.text.trim()).filter((t) => hasChinese(t) && !translations.get(t)))];
    if (!texts.length) return;
    const token = runToken;
    translateStatus = Translator.state === "ready" ? "Translating…" : "Loading the translator…";
    renderResults();
    try {
      const out = await Translator.translateLines(texts, {
        channel: "photo",
        onProgress: (stage, f) => {
          if (token !== runToken) return;
          translateStatus = translateProgress(stage, f);
          const el = resultBox?.querySelector(".camera-translate-status span:last-child");
          if (el) el.textContent = translateStatus;
        },
      });
      texts.forEach((t, i) => cacheSet(translations, t, out[i] || null));
    } catch (e) {
      if (token !== runToken) return;
      if (!(e instanceof TranslationCancelled)) {
        console.warn("Translation failed", e);
        translateFailed = true;
      }
    }
    if (token !== runToken) return;
    translateStatus = "";
    renderResults();
  }

  // ---- Photo: view ----

  function renderPhoto() {
    if (!photo) { renderPhotoStart(); return; }
    const w = photo.width, ht = photo.height;
    photo.classList.add("camera-photo");
    photo.setAttribute("role", "img");
    photo.setAttribute("aria-label", "The photo");
    overlay = h("svg", { class: "camera-overlay", viewBox: `0 0 ${w} ${ht}`, preserveAspectRatio: "none", "aria-hidden": "true" });
    selectLayer = h("div", { class: "camera-select-layer", hidden: !selecting, "data-no-swipe": "" });
    figure = h("div", { class: "camera-figure", "data-no-swipe": "", style: { "--ratio": `${w} / ${ht}`, "--aspect": String(w / ht) } }, photo, overlay, selectLayer);
    progressBox = h("div", { class: "camera-progress card flat", hidden: true, role: "status", "aria-live": "polite" });
    resultBox = h("div", { class: "camera-results stack" });
    selectHint = h("p", { class: "camera-select-hint small", hidden: !selecting }, "Drag over the text you want to read closer.");
    selectBtn = button("Select area", () => setSelecting(!selecting), { kind: "outline", icon: "crop", cls: "btn-sm camera-select-btn" });
    wireSelection();
    replace(photoBox,
      h("div", { class: "camera-toolbar row" },
        photoSource === "camera"
          ? button("Take another", () => openCamera(), { kind: "tonal", icon: "camera", cls: "btn-sm" })
          : button("New photo", () => fileInput.click(), { kind: "tonal", icon: "image", cls: "btn-sm" }),
        photoSource === "camera"
          ? iconButton("image", "Choose a photo", () => fileInput.click())
          : iconButton("camera", "Use the camera", () => openCamera()),
        h("span", { class: "spacer" }),
        languageButton(),
        selectBtn),
      h("div", { class: "camera-figure-wrap" }, figure),
      selectHint,
      progressBox,
      resultBox);
    renderResults();
    if (busy) setProgress(ocrProgress("detect"));
  }

  function setSelecting(on) {
    selecting = on && !busy;
    if (!selectLayer) return;
    selectLayer.hidden = !selecting;
    selectHint.hidden = !selecting;
    updateSelectButton();
  }

  function updateSelectButton() {
    if (!selectBtn) return;
    selectBtn.setAttribute("aria-pressed", String(selecting));
    selectBtn.disabled = busy;
    selectBtn.querySelector("span").textContent = selecting ? "Cancel" : "Select area";
  }

  function wireSelection() {
    let start = null;
    let rect = null;
    const toPhoto = (e) => {
      const r = figure.getBoundingClientRect();
      return { x: ((e.clientX - r.left) / r.width) * photo.width, y: ((e.clientY - r.top) / r.height) * photo.height };
    };
    selectLayer.addEventListener("pointerdown", (e) => {
      if (e.button > 0) return;
      e.preventDefault();
      selectLayer.setPointerCapture?.(e.pointerId);
      start = toPhoto(e);
      rect = null;
    });
    selectLayer.addEventListener("pointermove", (e) => {
      if (!start) return;
      rect = rectFromPoints(start, toPhoto(e), photo.width, photo.height);
      drawOverlay(rect);
    });
    selectLayer.addEventListener("pointerup", () => {
      if (!start) return;
      start = null;
      if (rect && isUsableRect(rect, photo.width, photo.height)) {
        setSelecting(false);
        run(rect);
      } else {
        drawOverlay();
      }
    });
    selectLayer.addEventListener("pointercancel", () => { start = null; drawOverlay(); });
  }

  /** Draws the boxes of the current lines (and the area being selected, or the area read). */
  function drawOverlay(dragRect = null) {
    if (!overlay) return;
    const shapes = [];
    const area = dragRect ?? region?.rect;
    if (area) {
      const { x, y, w, h: hh } = area;
      shapes.push(h("path", { class: "camera-dim", "fill-rule": "evenodd", d: `M0 0H${photo.width}V${photo.height}H0Z M${x} ${y}H${x + w}V${y + hh}H${x}Z` }));
      shapes.push(h("rect", { class: "camera-area", x, y, width: w, height: hh }));
    }
    if (!dragRect) {
      const lines = currentLines();
      if (showEnglish) addColors(lines, photo, photo.width, photo.height);
      const view = { x: 0, y: 0, w: photo.width, h: photo.height };
      lines.forEach((line, i) => {
        const over = showEnglish && hasChinese(line.text) ? englishOver(line, view, { selected: i === selected, onclick: () => selectLine(i, true) }) : null;
        if (over) { shapes.push(over); return; }
        const poly = h("svg:polygon", {
          class: ["camera-box", i === selected && "selected", !hasChinese(line.text) && "other"],
          points: line.box.map((p) => p.join(",")).join(" "),
        });
        poly.addEventListener("click", () => selectLine(i, true));
        shapes.push(poly);
      });
    }
    replace(overlay, shapes);
  }

  function selectLine(i, scroll = false) {
    selected = selected === i && !scroll ? -1 : i;
    drawOverlay();
    resultBox?.querySelectorAll(".camera-line").forEach((el) => el.classList.toggle("selected", Number(el.dataset.index) === selected));
    if (scroll && selected >= 0) resultBox?.querySelector(`.camera-line[data-index="${selected}"]`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }

  function renderResults() {
    if (!resultBox) return;
    drawOverlay();
    updateSelectButton();
    const parts = [];
    if (region) {
      parts.push(h("div", { class: "camera-region-bar card tinted row" },
        icon("crop"), h("span", { class: "grow" }, "Showing the text in the selected area"),
        button("Whole photo", () => { runToken++; busy = false; region = null; selected = -1; translateStatus = ""; setProgress(null); renderResults(); }, { kind: "text", cls: "btn-sm" })));
    }
    if (busy) {
      replace(resultBox, parts);
      return;
    }
    const error = currentError();
    const lines = currentLines();
    if (error) {
      parts.push(h("div", { class: "card flat stack-sm", role: "alert" },
        h("h2", null, "The text could not be read"),
        h("p", { class: "muted" }, ocrErrorText(error)),
        h("div", null, button("Try again", () => run(region?.rect ?? null), { kind: "tonal", icon: "refresh" }))));
    } else if (!lines.some((l) => hasChinese(l.text))) {
      parts.push(emptyState(icon("search", { size: 48 }), "No Chinese text found", "Try getting closer, with good light, and keep the text straight." + (lines.length ? " Other text was found: " + lines.map((l) => l.text).join(" · ") : ""),
        region ? null : button("Select an area", () => setSelecting(true), { kind: "tonal", icon: "crop" })));
    } else {
      parts.push(h("div", { class: "camera-result-actions h-scroll" },
        button("Copy", copyText, { kind: "outline", icon: "copy", cls: "btn-sm" }),
        button("Translate all", openCombined, { kind: "outline", icon: "translate", cls: "btn-sm" }),
        button("Listen", () => speak(ocrLinesToText(lines).replace(/\n/g, "，")), { kind: "outline", icon: "volume", cls: "btn-sm" })));
      if (translateStatus) {
        parts.push(h("p", { class: "camera-translate-status muted small row", role: "status" },
          h("span", { class: "spinner camera-spinner-sm", "aria-hidden": "true" }), h("span", null, translateStatus)));
      }
      if (translateFailed) {
        parts.push(h("p", { class: "muted small", role: "note" }, canTranslate
          ? "The translation is not available right now; the meanings of the words are shown instead."
          : "Sentence translation needs a newer browser; the meanings of the words are shown instead."));
      }
      parts.push(h("p", { class: "muted small" }, `Found ${lines.length} line${lines.length === 1 ? "" : "s"} of text. Tap a word for its meaning.`));
      lines.forEach((line, i) => parts.push(lineCard(line, i)));
      if (!region) parts.push(h("p", { class: "muted small center" }, "Text too small or a line wrong? Use “Select area” to read part of the photo closer."));
    }
    replace(resultBox, parts);
  }

  /** The words of a Chinese text as buttons (words in the dictionary) and plain text. */
  function wordsView(segments, cls = "camera-line-zh") {
    const words = h("p", { class: cls, lang: "zh-CN" });
    let last = null;
    for (const seg of segments) {
      let el;
      if (seg.entry) {
        el = h("button", { type: "button", class: "camera-word", onclick: () => openWord(seg.entry, seg.text), "aria-label": `${seg.text}: ${seg.entry.pinyinMarked}, ${seg.entry.shortEnglish}` }, seg.text);
      } else if (last && !/[\p{L}\p{N}\n]/u.test(seg.text)) {
        // Punctuation stays on the line of the word before it.
        const pair = h("span", { class: "camera-nowrap" });
        last.replaceWith(pair);
        pair.append(last, h("span", { class: "camera-nonword" }, seg.text));
        last = pair;
        continue;
      } else {
        el = h("span", { class: "camera-nonword" }, seg.text);
      }
      words.append(el);
      last = el;
    }
    return words;
  }

  const segmentsOf = (text) => (dictionary ? dictionary.segment(text) : [{ text, entry: null }]);

  function lineCard(line, index) {
    const text = line.text.trim();
    const card = h("article", { class: ["camera-line", "card", index === selected && "selected"], dataset: { index: String(index) } });
    if (!hasChinese(text)) {
      card.classList.add("camera-line-other");
      card.append(h("p", { class: "camera-line-plain" }, text));
      return card;
    }
    const segments = segmentsOf(text);
    const translation = translations.get(text);
    const glosses = glossOf(text);
    replace(card,
      h("div", { class: "camera-line-head" },
        h("div", { class: "camera-line-text" },
          wordsView(segments),
          dictionary ? py(dictionary.toPinyin(text), "pinyin camera-line-py") : null),
        speakerButton(() => speak(text, segments), { size: 44, label: "Play this line" })),
      h("div", { class: "camera-line-foot" },
        translation ? h("p", { class: "camera-line-en", lang: "en" }, translation)
          : translateStatus ? h("p", { class: "camera-line-en pending muted" }, "Translating…")
          : glosses ? h("p", { class: "camera-line-en camera-line-gloss muted", title: "Word by word" }, glosses)
          : h("span", { class: "camera-line-en" }),
        iconButton("search", "Read this line again, closer", () => run(boxRect(line.box)), { cls: "camera-closer" })));
    card.addEventListener("click", (e) => {
      if (e.target.closest("button")) return;
      selectLine(index);
    });
    return card;
  }

  function speak(text, segments = null) {
    if (!text) return;
    app.audio.speakSentence(segments ?? segmentsOf(text), text);
  }

  async function copy(text, done = "Copied") {
    try {
      await navigator.clipboard.writeText(text);
      toast(done);
    } catch {
      openDialog((close) => h("div", { class: "dialog-body" },
        h("h2", null, "Copy the text"),
        h("textarea", { class: "field camera-copy-area", lang: "zh-CN", rows: 6, readonly: true, value: text, onfocus: (e) => e.target.select() }),
        h("div", { class: "dialog-actions" }, button("Done", () => close(), { kind: "text" }))), { label: "Copy the text" });
    }
  }

  const copyText = () => copy(ocrLinesToText(currentLines()), "Text copied");

  function openCombined() {
    const paragraph = joinParagraph(ocrLinesToText(currentLines()));
    const out = h("div", { class: "camera-combined-en", "aria-live": "polite" });
    let alive = true;
    const status = (t) => replace(out, h("div", { class: "row muted" }, h("span", { class: "spinner camera-spinner-sm", "aria-hidden": "true" }), h("span", null, t)));
    openDialog((close) => h("div", { class: "dialog-body camera-combined" },
      h("h2", null, "Translated as one text"),
      h("p", { class: "muted small" }, "Lines that run on (as in books and notices) are joined into sentences before they are translated."),
      h("div", { class: "row camera-combined-zh" },
        h("p", { lang: "zh-CN", class: "grow camera-pre" }, paragraph),
        speakerButton(() => speak(paragraph.replace(/\n/g, "，")), { size: 44, label: "Play the text" })),
      out,
      h("div", { class: "dialog-actions" },
        button("Copy", () => copy(paragraph + (out.dataset.text ? "\n\n" + out.dataset.text : "")), { kind: "text", icon: "copy" }),
        button("Close", () => close(), { kind: "text" }))),
    { sheet: true, label: "Translated as one text", onClose: () => { alive = false; } });
    if (!canTranslate) {
      replace(out, h("p", { class: "muted" }, "Sentence translation needs a newer browser."));
      return;
    }
    status(Translator.state === "ready" ? "Translating…" : "Loading the translator…");
    Translator.translate(paragraph, { onProgress: (s, f) => alive && status(translateProgress(s, f)) }).then((en) => {
      if (!alive) return;
      out.dataset.text = en;
      replace(out, h("p", { lang: "en", class: "camera-combined-text camera-pre" }, en));
    }).catch((e) => {
      if (!alive) return;
      replace(out, h("p", { class: "muted" }, e instanceof TranslationCancelled ? "Translation cancelled." : "The translation is not available right now."));
    });
  }

  // ---- Word sheet ----

  function openWord(entry, shownText) {
    const hanzi = entry.simplified;
    const isSaved = () => app.store.get().saved.has(hanzi);
    const saveBtn = button(isSaved() ? "Saved" : "Save word", () => {
      app.store.setSaved(entry.toWord(), !isSaved());
      updateSave();
      toast(isSaved() ? "Saved to your words for review" : "Removed from your saved words");
    }, { kind: "tonal", icon: isSaved() ? "bookmarked" : "bookmark" });
    const updateSave = () => {
      saveBtn.querySelector("span").textContent = isSaved() ? "Saved" : "Save word";
      saveBtn.replaceChild(icon(isSaved() ? "bookmarked" : "bookmark"), saveBtn.querySelector("svg"));
      saveBtn.setAttribute("aria-pressed", String(isSaved()));
    };
    saveBtn.setAttribute("aria-pressed", String(isSaved()));
    const chars = [...new Set([...hanzi].filter((c) => isHan(c)))];
    let target = null;
    openDialog((close) => {
      const go = (path) => { target = path; close(); };
      return h("div", { class: "dialog-body camera-word-sheet" },
        h("div", { class: "row" },
          h("div", { class: "grow stack-sm" },
            zh(hanzi, "hanzi-lg"),
            entry.traditional && entry.traditional !== hanzi ? h("span", { class: "muted small" }, "Traditional: ", zh(entry.traditional, "hanzi")) : null,
            shownText !== hanzi && shownText !== entry.traditional ? h("span", { class: "muted small" }, "In the text: ", zh(shownText, "hanzi")) : null,
            tonedPy(entry.pinyinMarked, "pinyin-lg")),
          speakerButton(() => app.audio.speakWord(hanzi, entry.pinyin), { label: "Play " + hanzi })),
        h("ol", { class: "camera-defs" }, entry.definitions.slice(0, 8).map((d) => h("li", null, formatDefinition(d)))),
        h("div", { class: "row-wrap" },
          saveBtn,
          ...chars.map((c) => button(chars.length > 1 ? "Write " + c : "Write it", () => go("write/" + encodeURIComponent(c)), { kind: "outline", icon: "brush" })),
          button("Dictionary", () => go("word/" + encodeURIComponent(hanzi)), { kind: "text", icon: "search" })),
        h("div", { class: "dialog-actions" }, button("Close", () => close(), { kind: "text" })));
    }, { sheet: true, label: hanzi, onClose: () => {
      if (!target) return;
      // Closing takes the dialog's history entry away (asynchronously): navigate after that.
      const path = target;
      let done = false;
      const go = () => { if (!done) { done = true; app.navigate(path); } };
      window.addEventListener("popstate", () => setTimeout(go, 0), { once: true });
      setTimeout(go, 350);
    } });
  }

  // ---- Engines: warm up when the camera opens, free them when hidden a while ----

  function scheduleWarmUp() {
    if (!supported || idleHandle !== null) return;
    const warm = () => {
      idleHandle = null;
      if (!shown) return;
      Ocr.warmUp().catch(() => { /* reported when reading */ });
    };
    idleHandle = typeof requestIdleCallback === "function" ? requestIdleCallback(warm, { timeout: 3000 }) : setTimeout(warm, 1500);
  }

  function cancelWarmUp() {
    if (idleHandle === null) return;
    if (typeof cancelIdleCallback === "function") cancelIdleCallback(idleHandle); else clearTimeout(idleHandle);
    idleHandle = null;
  }

  function releaseEngines() {
    clearTimeout(releaseTimer);
    releaseTimer = null;
    if (busy) {
      // An interrupted reading of the whole photo is redone when the tab is shown again.
      if (region) region = null; else full = null;
      busy = false;
    }
    runToken++;
    translateStatus = "";
    Ocr.release();
    Translator.release();
  }

  function onVisibility() {
    if (document.hidden) {
      if (stream) { liveWanted = true; stopLive(true); }
    } else if (liveWanted && shown && segment === "live") {
      openCamera();
    }
  }

  updateSegments();
  renderLiveStart();
  renderPhotoStart();

  return {
    onShow() {
      shown = true;
      clearTimeout(releaseTimer);
      releaseTimer = null;
      document.addEventListener("paste", onPaste);
      document.addEventListener("visibilitychange", onVisibility);
      if (segment === "live" && liveWanted && !document.hidden) openCamera();
      if (photo && !busy && !full) run(null); // its reading was stopped while away
      if (photo && !busy) renderResults();
    },
    onHide() {
      shown = false;
      if (stream) { liveWanted = true; stopLive(true); }
      cancelWarmUp();
      setSelecting(false);
      document.removeEventListener("paste", onPaste);
      document.removeEventListener("visibilitychange", onVisibility);
      clearTimeout(releaseTimer);
      releaseTimer = setTimeout(() => {
        liveWanted = false;
        releaseEngines();
      }, RELEASE_AFTER_MS);
    },
    dispose() {
      shown = false;
      cameraToken++;
      stopStream();
      cancelWarmUp();
      document.removeEventListener("paste", onPaste);
      document.removeEventListener("visibilitychange", onVisibility);
      root.removeEventListener("dragover", onDragOver);
      root.removeEventListener("dragleave", onDragLeave);
      root.removeEventListener("drop", onDrop);
      releaseEngines();
      app.audio.stop();
    },
  };
}

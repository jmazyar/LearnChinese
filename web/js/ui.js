// Shared UI: an element builder, icons, buttons, pictures, dialogs, sheets, toasts, swipes and the
// small controls used on several screens. Screens build their DOM with h() and the classes of
// app.css. Nothing here touches the DOM when the module loads.

import { imageUrl } from "./content.js";
import { TextScale } from "./course.js";
import { Speakable, Pinyin } from "./chinese.js";
import { PinyinChart } from "./pinyin.js";
import { isHan } from "./util.js";

// ---- Elements ----

/**
 * Creates an element. `props`: `class` (string or array; falsy entries skipped), `style` (string or
 * object), `on<event>` handlers (onclick, oninput…), `dataset` (object), any other attribute
 * (`true` sets it empty, `false`/null/undefined leaves it out); a few properties are set directly
 * (value, checked, disabled, hidden, textContent, innerHTML — only for trusted markup).
 * `children`: nodes, strings, numbers, arrays of them; null/undefined/false are skipped.
 */
export function h(tag, props = null, ...children) {
  const el = tag.includes(":") || tag === "svg" || tag === "path" || tag === "circle" || tag === "line" || tag === "polyline" || tag === "g" || tag === "rect" || tag === "text"
    ? document.createElementNS("http://www.w3.org/2000/svg", tag.replace(/^svg:/, ""))
    : document.createElement(tag);
  if (props) setProps(el, props);
  append(el, children);
  return el;
}

const DIRECT = new Set(["value", "checked", "disabled", "hidden", "textContent", "innerHTML", "selected", "indeterminate"]);

function setProps(el, props) {
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false && !DIRECT.has(key)) continue;
    if (key === "class") {
      const names = Array.isArray(value) ? value.filter(Boolean).join(" ") : value;
      if (names) el.setAttribute("class", names);
    } else if (key === "style") {
      if (typeof value === "string") el.style.cssText = value;
      else for (const [k, v] of Object.entries(value)) {
        if (v == null) continue;
        if (k.startsWith("--")) el.style.setProperty(k, v);
        else el.style[k] = v;
      }
    } else if (key === "dataset") {
      Object.assign(el.dataset, value);
    } else if (key.startsWith("on") && typeof value === "function") {
      el.addEventListener(key.slice(2).toLowerCase(), value);
    } else if (DIRECT.has(key)) {
      el[key] = value;
    } else {
      el.setAttribute(key, value === true ? "" : String(value));
    }
  }
}

function append(el, children) {
  for (const child of children) {
    if (child == null || child === false || child === true) continue;
    if (Array.isArray(child)) append(el, child);
    else el.append(child instanceof Node ? child : String(child));
  }
}

/** Replaces the children of `el`. */
export function replace(el, ...children) {
  el.replaceChildren();
  append(el, children);
  return el;
}

/** Text in Chinese, marked lang="zh-CN" so the Chinese font and voice are used. */
export const zh = (text, cls = "hanzi", props = {}) => h("span", { class: cls, lang: "zh-CN", ...props }, text);

/** Pinyin text (lang zh-Latn-pinyin), so screen readers do not read it as English. */
export const py = (text, cls = "pinyin", props = {}) => h("span", { class: cls, lang: "zh-Latn-pinyin", ...props }, text);

const MARK_TONE = new Map();
for (const set of ["āáǎà", "ēéěè", "īíǐì", "ōóǒò", "ūúǔù", "ǖǘǚǜ"]) {
  [...set].forEach((c, i) => { MARK_TONE.set(c, i + 1); MARK_TONE.set(c.toUpperCase(), i + 1); });
}
const LONGEST_SYLLABLE = 6; // zhuang

/**
 * Tone-marked pinyin split into syllables with their tones, for colouring: `nǐhǎo` →
 * [{text: "nǐ", tone: 3}, {text: "hǎo", tone: 3}]; `Xī'ān`, `nǎr` (erhua joins its syllable) and text
 * with spaces or punctuation work too. Unmarked syllables get tone 5 when the text has marks
 * elsewhere, else 0 (no colour); anything that is not pinyin comes through with tone 0.
 */
export function pinyinParts(text) {
  const parts = [];
  const marked = [...String(text ?? "")].some((c) => MARK_TONE.has(c));
  const plain = (t) => {
    const last = parts[parts.length - 1];
    if (last && last.tone === 0) last.text += t; else parts.push({ text: t, tone: 0 });
  };
  for (const m of String(text ?? "").matchAll(/(\p{L}+)|([^\p{L}]+)/gu)) {
    if (m[2]) { plain(m[2]); continue; }
    const word = [...m[1]];
    const bare = word.map((c) => Pinyin.stripTones(c));
    let i = 0;
    while (i < word.length) {
      let len = 0;
      for (let l = Math.min(LONGEST_SYLLABLE, word.length - i); l >= 1; l--) {
        if (PinyinChart.isValid(bare.slice(i, i + l).join(""))) { len = l; break; }
      }
      const last = parts[parts.length - 1];
      if (len === 0) {
        // Not a syllable start: erhua r joins the syllable before it, anything else stays plain.
        if (last && last.tone > 0 && word[i].toLowerCase() === "r") last.text += word[i]; else plain(word[i]);
        i++;
        continue;
      }
      const syllable = word.slice(i, i + len);
      const tone = syllable.map((c) => MARK_TONE.get(c)).find(Boolean) ?? (marked ? 5 : 0);
      if (tone) parts.push({ text: syllable.join(""), tone }); else plain(syllable.join(""));
      i += len;
    }
  }
  return parts;
}

/** Tone-marked pinyin with each syllable in its tone colour (see pinyinParts). */
export function tonedPy(text, cls = "pinyin", props = {}) {
  const el = py("", cls, props);
  for (const part of pinyinParts(text)) el.append(part.tone ? h("span", { class: "tone-" + part.tone }, part.text) : part.text);
  return el;
}

// ---- Icons (Material Symbols outlines, 24×24) ----

const ICONS = {
  home: "M12 3 2 12h3v8h6v-6h2v6h6v-8h3L12 3z",
  book: "M18 2H6c-1.1 0-2 .9-2 2v16c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zM6 4h5v8l-2.5-1.5L6 12V4z",
  brush: "M7 14c-1.66 0-3 1.34-3 3 0 1.31-1.16 2-2 2 .92 1.22 2.49 2 4 2 2.21 0 4-1.79 4-4 0-1.66-1.34-3-3-3zm13.71-9.37-1.34-1.34a.996.996 0 0 0-1.41 0L9 12.25 11.75 15l8.96-8.96a.996.996 0 0 0 0-1.41z",
  search: "M15.5 14h-.79l-.28-.27A6.47 6.47 0 0 0 16 9.5 6.5 6.5 0 1 0 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z",
  camera: "M12 15.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4zM9 2 7.17 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2h-3.17L15 2H9zm3 15c-2.76 0-5-2.24-5-5s2.24-5 5-5 5 2.24 5 5-2.24 5-5 5z",
  play: "M8 5v14l11-7z",
  pause: "M6 19h4V5H6v14zm8-14v14h4V5h-4z",
  stop: "M6 6h12v12H6z",
  back: "M20 11H7.83l5.59-5.59L12 4l-8 8 8 8 1.41-1.41L7.83 13H20v-2z",
  forward: "M12 4l-1.41 1.41L16.17 11H4v2h12.17l-5.58 5.59L12 20l8-8z",
  close: "M19 6.41 17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z",
  check: "M9 16.17 4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z",
  lock: "M18 8h-1V6c0-2.76-2.24-5-5-5S7 3.24 7 6v2H6c-1.1 0-2 .9-2 2v10c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V10c0-1.1-.9-2-2-2zm-6 9c-1.1 0-2-.9-2-2s.9-2 2-2 2 .9 2 2-.9 2-2 2zm3.1-9H8.9V6c0-1.71 1.39-3.1 3.1-3.1s3.1 1.39 3.1 3.1v2z",
  star: "M12 17.27 18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21z",
  info: "M11 7h2v2h-2zm0 4h2v6h-2zm1-9C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm0 18c-4.41 0-8-3.59-8-8s3.59-8 8-8 8 3.59 8 8-3.59 8-8 8z",
  volume: "M3 9v6h4l5 5V4L7 9H3zm13.5 3A4.5 4.5 0 0 0 14 7.97v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z",
  volumeOff: "M16.5 12A4.5 4.5 0 0 0 14 7.97v2.21l2.45 2.45c.03-.2.05-.41.05-.63zm2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51A8.8 8.8 0 0 0 21 12c0-4.28-2.99-7.86-7-8.77v2.06c2.89.86 5 3.54 5 6.71zM4.27 3 3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06a8.99 8.99 0 0 0 3.69-1.81L19.73 21 21 19.73l-9-9L4.27 3zM12 4 9.91 6.09 12 8.18V4z",
  bookmark: "M17 3H7c-1.1 0-2 .9-2 2v16l7-3 7 3V5c0-1.1-.9-2-2-2zm0 15-5-2.18L7 18V5h10v13z",
  bookmarked: "M17 3H7c-1.1 0-2 .9-2 2v16l7-3 7 3V5c0-1.1-.9-2-2-2z",
  refresh: "M17.65 6.35A7.958 7.958 0 0 0 12 4c-4.42 0-7.99 3.58-7.99 8s3.57 8 7.99 8c3.73 0 6.84-2.55 7.73-6h-2.08A5.99 5.99 0 0 1 12 18c-3.31 0-6-2.69-6-6s2.69-6 6-6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z",
  chevron: "M10 6 8.59 7.41 13.17 12l-4.58 4.59L10 18l6-6z",
  translate: "m12.87 15.07-2.54-2.51.03-.03A17.52 17.52 0 0 0 14.07 6H17V4h-7V2H8v2H1v1.99h11.17C11.5 7.92 10.44 9.75 9 11.35 8.07 10.32 7.3 9.19 6.69 8h-2c.73 1.63 1.73 3.17 2.98 4.56l-5.09 5.02L4 19l5-5 3.11 3.11.76-2.04zM18.5 10h-2L12 22h2l1.12-3h4.75L21 22h2l-4.5-12zm-2.62 7 1.62-4.33L19.12 17h-3.24z",
  image: "M21 19V5c0-1.1-.9-2-2-2H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2zM8.5 13.5l2.5 3.01L14.5 12l4.5 6H5l3.5-4.5z",
  textSize: "M9 4v3h5v12h3V7h5V4H9zm-6 8h3v7h3v-7h3V9H3v3z",
  settings: "M19.14 12.94c.04-.3.06-.61.06-.94s-.02-.64-.07-.94l2.03-1.58a.49.49 0 0 0 .12-.61l-1.92-3.32a.49.49 0 0 0-.59-.22l-2.39.96c-.5-.38-1.03-.7-1.62-.94l-.36-2.54a.48.48 0 0 0-.48-.41h-3.84c-.24 0-.43.17-.47.41l-.36 2.54c-.59.24-1.13.57-1.62.94l-2.39-.96a.48.48 0 0 0-.59.22L2.74 8.87a.47.47 0 0 0 .12.61l2.03 1.58c-.05.3-.09.63-.09.94s.02.64.07.94l-2.03 1.58a.49.49 0 0 0-.12.61l1.92 3.32c.12.22.37.29.59.22l2.39-.96c.5.38 1.03.7 1.62.94l.36 2.54c.05.24.24.41.48.41h3.84c.24 0 .44-.17.47-.41l.36-2.54c.59-.24 1.13-.56 1.62-.94l2.39.96c.22.08.47 0 .59-.22l1.92-3.32a.46.46 0 0 0-.12-.61l-2.01-1.58zM12 15.6A3.6 3.6 0 1 1 12 8.4a3.6 3.6 0 0 1 0 7.2z",
  download: "M19 9h-4V3H9v6H5l7 7 7-7zM5 18v2h14v-2H5z",
  upload: "M9 16h6v-6h4l-7-7-7 7h4v6zm-4 2h14v2H5v-2z",
  flash: "M7 2v11h3v9l7-12h-4l4-8z",
  crop: "M17 15h2V7c0-1.1-.9-2-2-2H9v2h8v8zM7 17V1H5v4H1v2h4v10c0 1.1.9 2 2 2h10v4h2v-4h4v-2H7z",
  copy: "M16 1H4c-1.1 0-2 .9-2 2v14h2V3h12V1zm3 4H8c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h11c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2zm0 16H8V7h11v14z",
  delete: "M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z",
  lightbulb: "M9 21c0 .55.45 1 1 1h4c.55 0 1-.45 1-1v-1H9v1zm3-19C8.14 2 5 5.14 5 9c0 2.38 1.19 4.47 3 5.74V17c0 .55.45 1 1 1h6c.55 0 1-.45 1-1v-2.26c1.81-1.27 3-3.36 3-5.74 0-3.86-3.14-7-7-7z",
  edit: "M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04a.996.996 0 0 0 0-1.41l-2.34-2.34a.996.996 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z",
  undo: "M12.5 8c-2.65 0-5.05.99-6.9 2.6L2 7v9h9l-3.62-3.62c1.39-1.16 3.16-1.88 5.12-1.88 3.54 0 6.55 2.31 7.6 5.5l2.37-.78C21.08 11.03 17.15 8 12.5 8z",
  eye: "M12 4.5C7 4.5 2.73 7.61 1 12c1.73 4.39 6 7.5 11 7.5s9.27-3.11 11-7.5c-1.73-4.39-6-7.5-11-7.5zM12 17c-2.76 0-5-2.24-5-5s2.24-5 5-5 5 2.24 5 5-2.24 5-5 5zm0-8c-1.66 0-3 1.34-3 3s1.34 3 3 3 3-1.34 3-3-1.34-3-3-3z",
};

/** An inline SVG icon by name (see ICONS); decorative unless `label` is given. */
export function icon(name, { size = 24, label = null, cls = "icon" } = {}) {
  const svg = h("svg", {
    class: cls, viewBox: "0 0 24 24", width: size, height: size, fill: "currentColor",
    "aria-hidden": label ? null : "true", role: label ? "img" : null, "aria-label": label,
  }, h("path", { d: ICONS[name] || ICONS.info }));
  return svg;
}

// ---- Buttons ----

/**
 * A button. `kind`: "primary" (filled, full width by default in screens), "tonal", "outline",
 * "text" or "danger". `icon`: an icon name shown before the text.
 */
export function button(text, onclick, { kind = "primary", icon: iconName = null, disabled = false, cls = "", label = null, type = "button" } = {}) {
  return h("button", { type, class: ["btn", "btn-" + kind, cls], onclick, disabled, "aria-label": label },
    iconName ? icon(iconName) : null, text != null ? h("span", null, text) : null);
}

/** A round icon-only button with an accessible label. */
export function iconButton(name, label, onclick, { cls = "", disabled = false, pressed = null } = {}) {
  return h("button", { type: "button", class: ["icon-btn", cls], onclick, disabled, "aria-label": label, title: label, "aria-pressed": pressed == null ? null : String(pressed) }, icon(name));
}

/** The big round play button of words and sentences; the whole circle is the touch target. */
export function speakerButton(onclick, { size = 56, label = "Play pronunciation", cls = "" } = {}) {
  return h("button", { type: "button", class: ["speaker-btn", cls], style: { "--size": size + "px" }, onclick, "aria-label": label, title: label }, icon("volume"));
}

// ---- Pictures, loading, empty states ----

/**
 * A lesson picture: the emoji's picture (generated/images/…webp) or an image path; when there is no
 * picture file the emoji itself is shown. `size` in px (scaled with the text size).
 */
export function picture(image, size = 96, cls = "") {
  if (!image || !image.trim()) return null;
  const box = h("span", { class: ["picture", cls], style: { "--size": size / 16 + "rem" }, "aria-hidden": "true" });
  const img = h("img", { src: imageUrl(image), alt: "", loading: "lazy", decoding: "async", draggable: "false" });
  img.addEventListener("error", () => {
    if (image.includes("/")) img.remove();
    else replace(box, h("span", { class: "picture-emoji" }, image));
  }, { once: true });
  box.append(img);
  return box;
}

export const spinner = (text = null) =>
  h("div", { class: "loading", role: "status" }, h("div", { class: "spinner", "aria-hidden": "true" }), text ? h("p", { class: "muted" }, text) : h("span", { class: "sr-only" }, "Loading…"));

export const emptyState = (emoji, title, text = null, ...actions) =>
  h("div", { class: "empty" }, h("div", { class: "empty-emoji", "aria-hidden": "true" }, emoji), h("h2", null, title), text ? h("p", { class: "muted" }, text) : null, actions);

// ---- Top bars ----

/**
 * The bar at the top of a screen: optional back button, title (and subtitle), actions on the right.
 * `back`: a function, or true to go back in history.
 */
export function topBar({ title, subtitle = null, back = null, actions = [], app = null, cls = "" }) {
  const onBack = back === true ? () => (app ? app.back() : history.back()) : back;
  return h("header", { class: ["topbar", cls] },
    onBack ? iconButton("back", "Back", onBack, { cls: "topbar-back" }) : null,
    h("div", { class: "topbar-title" }, h("h1", null, title), subtitle ? h("p", null, subtitle) : null),
    h("div", { class: "topbar-actions" }, actions));
}

/** The top bar of a main tab: its title, the text size button and the About button. */
export function tabHeader(app, title, { subtitle = null, extra = [] } = {}) {
  return topBar({ title, subtitle, actions: [...extra, textSizeButton(app), iconButton("info", "About and settings", () => app.navigate("about"))], cls: "tab-header" });
}

// ---- Dialogs, sheets and toasts ----

/**
 * Opens a modal dialog in the browser's top layer. `content(close)` builds its body. Back
 * (Escape, or the browser's back button) closes it. Resolves with the value passed to close().
 * `sheet: true` shows it as a bottom sheet on phones.
 */
export function openDialog(content, { sheet = false, label = null, cls = "", onClose = null } = {}) {
  return new Promise((resolve) => {
    let result;
    const dialog = h("dialog", { class: ["dialog", sheet && "sheet", cls], "aria-label": label });
    const close = (value) => {
      result = value;
      if (dialog.open) dialog.close();
    };
    const guard = { closedByBack: false, onBack: () => close() };
    dialog.addEventListener("close", () => {
      dialog.remove();
      // Closed by a button: take the dialog's history entry away first, so a screen that
      // navigates right after (in onClose or on the resolved promise) is not undone by it.
      (guard.closedByBack ? Promise.resolve() : dropGuard(guard)).then(() => {
        onClose?.(result);
        resolve(result);
      });
    });
    // A click on the backdrop (outside the dialog's box) closes it.
    dialog.addEventListener("click", (e) => {
      if (e.target !== dialog) return;
      const r = dialog.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) close();
    });
    const body = content(close);
    append(dialog, [sheet ? h("div", { class: "sheet-handle", "aria-hidden": "true" }) : null, body]);
    document.body.append(dialog);
    dialog.showModal();
    pushGuard(guard);
  });
}

/** Asks a yes/no question; resolves true for `ok`. */
export function confirmDialog({ title, text = null, ok = "OK", cancel = "Cancel", danger = false }) {
  return openDialog((close) => h("div", { class: "dialog-body" },
    h("h2", null, title),
    text ? h("p", null, text) : null,
    h("div", { class: "dialog-actions" },
      button(cancel, () => close(false), { kind: "text" }),
      button(ok, () => close(true), { kind: danger ? "danger" : "primary" })),
  ), { label: title }).then((v) => v === true);
}

let toastTimer = null;
/** A short message at the bottom of the screen. */
export function toast(text, ms = 2500) {
  let el = document.getElementById("toast");
  if (!el) {
    el = h("div", { id: "toast", class: "toast", role: "status", "aria-live": "polite", popover: "manual" });
    document.body.append(el);
  }
  el.textContent = text;
  // Shown again, so it is above dialogs opened since (the top layer stacks in order of showing).
  try { if (el.matches(":popover-open")) el.hidePopover(); el.showPopover?.(); } catch { /* no popover support */ }
  el.classList.add("shown");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("shown"), ms);
}

// Back closes the topmost dialog: each open dialog adds a history entry that back removes.
const guards = [];
const pendingPops = [];
function pushGuard(guard) {
  guards.push(guard);
  history.pushState({ ...(history.state || {}), dialog: guards.length }, "");
}
/** Removes a dialog's history entry (it was closed by a button); resolves once that is done. */
function dropGuard(guard) {
  const i = guards.indexOf(guard);
  if (i < 0) return Promise.resolve();
  guards.splice(i, 1);
  if (!history.state?.dialog) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      const k = pendingPops.indexOf(done);
      if (k >= 0) pendingPops.splice(k, 1);
      resolve();
    };
    const timer = setTimeout(done, 600); // never wait forever
    pendingPops.push(done);
    history.back();
  });
}
/** Called by the router on popstate; true when the event belonged to a dialog (the route stays). */
export function handleBackForDialogs() {
  if (pendingPops.length) {
    pendingPops[0]();
    return true;
  }
  const top = guards.pop();
  if (!top) return false;
  top.closedByBack = true;
  top.onBack();
  return true;
}

// ---- Gestures ----

/**
 * Calls onLeft/onRight for a horizontal swipe on `el` (longer than `threshold` px and mostly
 * horizontal). Swipes that start in an element with [data-no-swipe] or a horizontal scroller
 * are left to it. Returns a function that removes the listeners.
 */
export function onSwipe(el, { onLeft, onRight, threshold = 80 }) {
  let start = null;
  const down = (e) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    if (e.target.closest("[data-no-swipe], input, textarea, select, .h-scroll, canvas")) { start = null; return; }
    start = { x: e.clientX, y: e.clientY, t: Date.now() };
  };
  const up = (e) => {
    if (!start) return;
    const dx = e.clientX - start.x, dy = e.clientY - start.y;
    const fast = Date.now() - start.t < 800;
    start = null;
    if (!fast || Math.abs(dx) < threshold || Math.abs(dx) < Math.abs(dy) * 1.8) return;
    if (dx < 0) onLeft?.(); else onRight?.();
  };
  const cancel = () => { start = null; };
  el.addEventListener("pointerdown", down, { passive: true });
  el.addEventListener("pointerup", up, { passive: true });
  el.addEventListener("pointercancel", cancel, { passive: true });
  return () => {
    el.removeEventListener("pointerdown", down);
    el.removeEventListener("pointerup", up);
    el.removeEventListener("pointercancel", cancel);
  };
}

// ---- Settings controls (used on the About page, the lesson bar and the tab headers) ----

/** "Text size" with A− / A+ and the current size; changes the whole app at once. */
export function textSizeControl(app) {
  const percent = h("button", { type: "button", class: "btn btn-text", onclick: () => app.store.setTextScale(1), title: "Normal size" });
  const minus = button("A−", () => app.store.setTextScale(TextScale.step(app.store.get().textScale, -1)), { kind: "outline", label: "Smaller text" });
  const plus = button("A+", () => app.store.setTextScale(TextScale.step(app.store.get().textScale, 1)), { kind: "outline", label: "Larger text" });
  const row = h("div", { class: "setting-row" }, h("span", { class: "setting-label" }, "Text size"), minus, percent, plus);
  const update = (state) => {
    percent.textContent = TextScale.percent(state.textScale) + "%";
    minus.disabled = state.textScale <= TextScale.STEPS[0];
    plus.disabled = state.textScale >= TextScale.STEPS[TextScale.STEPS.length - 1];
  };
  update(app.store.get());
  autoUnsubscribe(row, app.store.subscribe(update));
  return row;
}

/** An "Aa" button that opens the text size control in a small popup. */
export function textSizeButton(app) {
  return h("button", {
    type: "button", class: "icon-btn text-size-btn", "aria-label": "Text size", title: "Text size",
    onclick: () => openDialog((close) => h("div", { class: "dialog-body" }, textSizeControl(app),
      h("div", { class: "dialog-actions" }, button("Done", () => close(), { kind: "text" }))), { label: "Text size", cls: "small" }),
  }, h("span", { "aria-hidden": "true" }, "Aa"));
}

/** A labelled on/off switch row; `get(state)` reads the value, `set(on)` changes it. */
export function switchRow(app, { label, description = null, get, set }) {
  const input = h("input", { type: "checkbox", role: "switch", class: "switch", onchange: () => set(input.checked) });
  const row = h("label", { class: "setting-row switch-row" },
    h("span", { class: "setting-text" }, h("span", { class: "setting-label" }, label), description ? h("span", { class: "setting-desc" }, description) : null),
    input);
  const update = (state) => { input.checked = !!get(state); };
  update(app.store.get());
  autoUnsubscribe(row, app.store.subscribe(update));
  return row;
}

/** "Unlock all lessons": every lesson opens without finishing the ones before it. */
export const unlockAllControl = (app) => switchRow(app, {
  label: "Unlock all lessons",
  description: "Open any lesson without finishing the ones before it.",
  get: (s) => s.unlockAll,
  set: (on) => app.store.setUnlockAll(on),
});

/**
 * Runs `unsubscribe` once `el` has been removed from the page (checked every few seconds), so
 * controls inside re-rendered screens don't leak listeners. A control that is never put on the
 * page is let go after a few checks too.
 */
function autoUnsubscribe(el, unsubscribe) {
  let seen = false, misses = 0;
  const timer = setInterval(() => {
    if (el.isConnected) { seen = true; return; }
    if (seen || ++misses >= 3) { clearInterval(timer); unsubscribe(); }
  }, 4000);
}

// ---- Speakable text: Chinese and pinyin inside explanations play when tapped ----

/**
 * Text whose Chinese and tone-marked pinyin (Speakable.parse) are links that play when tapped.
 * Returns a <span>; `tag` can make it a <p> or <div>.
 */
export function speakableText(app, text, { tag = "span", cls = "" } = {}) {
  const el = h(tag, { class: ["speakable", cls] });
  if (!text) return el;
  let spans;
  try { spans = Speakable.parse(text); } catch { spans = null; }
  if (!spans) { el.textContent = text; return el; }
  for (const span of spans) {
    if (isPlainSpan(span)) { el.append(span.text); continue; }
    const isZh = [...span.text].some((c) => isHan(c));
    el.append(h("button", {
      type: "button", class: "speak-link", lang: isZh ? "zh-CN" : "zh-Latn-pinyin",
      onclick: (e) => { e.stopPropagation(); speakPieces(app, [span]); },
    }, span.text));
  }
  return el;
}

const isPlainSpan = (span) => span?.kind === "plain";

let speakToken = 0;
/** Plays the speakable pieces of a text in order: recordings, else syllables, else speech. */
export async function speakPieces(app, pieces) {
  const token = ++speakToken;
  const audio = app.audio;
  const isHanziPiece = (p) => p?.kind === "hanzi";
  const needsDictionary = pieces.some((p) => isHanziPiece(p) && p.pinyin == null &&
    !audio.hasWord(p.text) && !audio.hasWord([...p.text].filter((c) => isHan(c)).join("")));
  const dictionary = needsDictionary ? await app.content.dictionary() : null;
  if (token !== speakToken) return;
  const groups = pieces.map((p) => Speakable.clips(p, dictionary, (t) => audio.hasWord(t)));
  const fallback = pieces.filter(isHanziPiece).map((p) => p.text).join("，") || null;
  audio.playGroups(groups, fallback);
}

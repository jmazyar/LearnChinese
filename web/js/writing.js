// Character writing practice: a 米字格 pad on which the learner writes a character stroke by stroke.
// Port of WritingPad / CharacterPractice (WritingScreen.kt), with animated demonstrations, strokes
// that sweep into place when accepted, wrong strokes that fade out and growing hints.
//
// Stroke data comes from Make Me a Hanzi: `strokes` are SVG outlines and `medians` the centre line
// of each stroke, in a 1024-unit box with y pointing up and the baseline at 900. Outlines are drawn
// in that system (flipped by one transform); medians are flipped once into the y-down box, where
// the learner's input is measured, and compared with StrokeMatcher.
//
// The pad is an SVG (viewBox 1024×1024), so it is crisp at any pixel density and follows its
// container's size. Input uses Pointer Events (mouse, pen, touch) with touch-action: none on the
// pad, so the page does not scroll while drawing.
//
// The pure parts (geometry, the practice state) are exported for the tests.

import { h, icon } from "./ui.js";
import { StrokeMatcher, Pt } from "./chinese.js";

export const BOX = 1024;
export const BASELINE = 900;

/** Practice rules: hints after repeated misses; very short strokes (taps) are ignored. */
export const PracticeRules = Object.freeze({
  /** Misses on one stroke before its outline turns gold with a dot where it starts. */
  HINT_AFTER: 2,
  /** Misses on one stroke before its movement is shown each time. */
  DEMO_AFTER: 3,
  /** Strokes shorter than this (box units) are taps, neither right nor wrong. */
  MIN_STROKE: 24,
});

// ---- Geometry (pure) ----

/** A Make Me a Hanzi median point [x, y] (y up) -> a y-down box point. */
export const flipPoint = ([x, y]) => Pt(x, BASELINE - y);

/** All medians as y-down box points. */
export const flipMedians = (medians) => medians.map((m) => m.map(flipPoint));

/** A client (screen) position -> a box point, given the pad's bounding rect. */
export function toBox(clientX, clientY, rect) {
  const scale = BOX / (rect.width || 1);
  return Pt((clientX - rect.left) * scale, (clientY - rect.top) * scale);
}

const round = (v) => Math.round(v * 10) / 10;

/**
 * An SVG path through `points` ({x, y}) smoothed with quadratic curves through the midpoints, so
 * a hand-drawn stroke looks fluid instead of jagged.
 */
export function smoothPath(points) {
  if (points.length === 0) return "";
  const [first] = points;
  if (points.length === 1) return `M${round(first.x)} ${round(first.y)}l0 0`;
  if (points.length === 2) return `M${round(first.x)} ${round(first.y)}L${round(points[1].x)} ${round(points[1].y)}`;
  let d = `M${round(first.x)} ${round(first.y)}`;
  for (let i = 1; i < points.length - 1; i++) {
    const p = points[i], q = points[i + 1];
    d += `Q${round(p.x)} ${round(p.y)} ${round((p.x + q.x) / 2)} ${round((p.y + q.y) / 2)}`;
  }
  const last = points[points.length - 1];
  return d + `L${round(last.x)} ${round(last.y)}`;
}

/** A straight polyline path through [x, y] pairs. */
export const polylinePath = (pairs) => pairs.map(([x, y], i) => `${i ? "L" : "M"}${round(x)} ${round(y)}`).join("");

/** The length of a polyline of [x, y] pairs. */
export function pairsLength(pairs) {
  let total = 0;
  for (let i = 1; i < pairs.length; i++) total += Math.hypot(pairs[i][0] - pairs[i - 1][0], pairs[i][1] - pairs[i - 1][1]);
  return total;
}

/**
 * The median of a stroke ([x, y] pairs) lengthened by `amount` at both ends along its direction,
 * so a thick line swept along it covers the whole outline (outlines reach past the median's ends).
 */
export function extendMedian(pairs, amount = 90) {
  if (pairs.length < 2) return pairs.map((p) => [...p]);
  const along = (a, b) => {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
  };
  const [s0, s1] = [pairs[0], pairs[1]];
  const [e0, e1] = [pairs[pairs.length - 2], pairs[pairs.length - 1]];
  const ds = along(s1, s0), de = along(e0, e1);
  return [
    [s0[0] + ds[0] * amount, s0[1] + ds[1] * amount],
    ...pairs.map((p) => [...p]),
    [e1[0] + de[0] * amount, e1[1] + de[1] * amount],
  ];
}

/** How long the demonstration of one stroke takes, from its length in box units. */
export const demoDuration = (pairs) => Math.round(Math.min(900, Math.max(320, 260 + pairsLength(pairs) * 0.75)));

/** "tap", "ok" or "miss" for a drawn stroke (box points) against the expected median (box points). */
export function judgeStroke(points, median) {
  if (points.length < 2 || StrokeMatcher.length(points) < PracticeRules.MIN_STROKE) return "tap";
  return StrokeMatcher.matches(points, median) ? "ok" : "miss";
}

/**
 * The state of one practice: how many strokes are written and how often the current one was
 * missed. `submit(points)` judges a drawn stroke (y-down box points) against the next stroke.
 */
export class PracticeState {
  /** `medians`: Make Me a Hanzi medians (y up). */
  constructor(medians) {
    this.medians = flipMedians(medians);
    this.reset();
  }

  get total() { return this.medians.length; }
  get complete() { return this.done >= this.total; }
  /** 0 = no hint, 1 = gold outline and start dot, 2 = also show the movement. */
  get hint() {
    if (this.misses >= PracticeRules.DEMO_AFTER) return 2;
    return this.misses >= PracticeRules.HINT_AFTER ? 1 : 0;
  }

  reset() {
    this.done = 0;
    this.misses = 0;
  }

  /** Returns { result: "ok" | "miss" | "tap" | "ignored", stroke: the index judged, complete }. */
  submit(points) {
    if (this.complete) return { result: "ignored", stroke: -1, complete: true };
    const stroke = this.done;
    const result = judgeStroke(points, this.medians[stroke]);
    if (result === "ok") {
      this.done++;
      this.misses = 0;
    } else if (result === "miss") {
      this.misses++;
    }
    return { result, stroke, complete: this.complete };
  }
}

// ---- Animation helper ----

const easeInOut = (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
const reducedMotion = () => globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

/** Calls `step(progress 0..1)` every frame for `ms`; resolves true when done, false if cancelled. */
function tween(ms, step, signal) {
  return new Promise((resolve) => {
    if (signal.cancelled) { resolve(false); return; }
    const start = performance.now();
    const frame = (now) => {
      if (signal.cancelled) { resolve(false); return; }
      const t = Math.min(1, (now - start) / ms);
      step(easeInOut(t));
      if (t < 1) requestAnimationFrame(frame);
      else resolve(true);
    };
    requestAnimationFrame(frame);
  });
}

const wait = (ms, signal) => new Promise((resolve) => {
  const id = setTimeout(() => { signal.timers.delete(id); resolve(!signal.cancelled); }, ms);
  signal.timers.add(id);
});

let uid = 0;
const SVG = "http://www.w3.org/2000/svg";
const svg = (tag, attrs = {}) => {
  const el = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) el.setAttribute(k, String(v));
  return el;
};

// ---- The practice pad ----

/**
 * The writing pad for `char` with "Show me", "Restart" and an outline toggle.
 * `strokeData`: { strokes: SVG path strings, medians: [[x, y], …] per stroke } (Make Me a Hanzi).
 * `onComplete()` runs once each time the whole character is written. Returns { el, dispose,
 * restart, demo }. The element carries data-done / data-total / data-complete for its users.
 */
export function characterPractice(app, char, strokeData, { onComplete = null, showOutline = true, onStroke = null } = {}) {
  if (!strokeData?.strokes?.length || strokeData.medians?.length !== strokeData.strokes.length) {
    const el = h("div", { class: "writing writing-missing" },
      h("p", { class: "muted" }, `No stroke data for ${char}.`));
    return { el, dispose() {}, restart() {}, demo() {} };
  }

  const id = "wr" + ++uid;
  const state = new PracticeState(strokeData.medians);
  const rawMedians = strokeData.medians;
  const n = state.total;
  let outlineOn = showOutline;
  let disposed = false;

  // Pending animations: cancelled together by restart / dispose.
  let signal = { cancelled: false, timers: new Set() };
  const cancelAnimations = () => {
    signal.cancelled = true;
    for (const t of signal.timers) clearTimeout(t);
    signal = { cancelled: false, timers: new Set() };
  };

  // -- SVG --
  const root = svg("svg", { viewBox: `0 0 ${BOX} ${BOX}`, class: "writing-svg", role: "img", "aria-label": `Writing pad for ${char}` });
  const grid = svg("g", { class: "writing-grid", "aria-hidden": "true" });
  const half = BOX / 2;
  for (const [x1, y1, x2, y2] of [[half, 0, half, BOX], [0, half, BOX, half], [0, 0, BOX, BOX], [BOX, 0, 0, BOX]]) {
    grid.append(svg("line", { x1, y1, x2, y2, "vector-effect": "non-scaling-stroke" }));
  }
  const defs = svg("defs");
  const glyph = svg("g", { transform: `translate(0 ${BASELINE}) scale(1 -1)` });
  const outlineLayer = svg("g", { class: "writing-outline" });
  const doneLayer = svg("g", { class: "writing-done" });
  const animLayer = svg("g", { class: "writing-anim" });
  const outlines = [], fills = [];
  strokeData.strokes.forEach((d, i) => {
    const clip = svg("clipPath", { id: `${id}-c${i}` });
    clip.append(svg("path", { d }));
    defs.append(clip);
    outlines.push(svg("path", { d, class: "writing-stroke-outline" }));
    fills.push(svg("path", { d, class: "writing-stroke-fill", hidden: "" }));
  });
  outlineLayer.append(...outlines);
  doneLayer.append(...fills);
  glyph.append(outlineLayer, doneLayer, animLayer);
  const hintDot = svg("circle", { class: "writing-hint-dot", r: 34, hidden: "" });
  const inkLayer = svg("g", { class: "writing-ink" });
  root.append(defs, grid, glyph, hintDot, inkLayer);

  const pad = h("div", { class: "writing-pad", "data-no-swipe": "" }, root);
  const status = h("p", { class: "writing-status", "aria-live": "polite" });
  const showButton = h("button", { type: "button", class: "btn btn-tonal btn-sm", onclick: () => demo() }, icon("play"), h("span", null, "Show me"));
  const restartButton = h("button", { type: "button", class: "btn btn-outline btn-sm", onclick: () => restart() }, icon("refresh"), h("span", null, "Restart"));
  const outlineChip = h("button", {
    type: "button", class: "chip", "aria-pressed": String(outlineOn),
    onclick: () => { outlineOn = !outlineOn; outlineChip.setAttribute("aria-pressed", String(outlineOn)); render(); },
  }, icon("eye", { size: 18 }), "Outline");
  const el = h("div", { class: "writing" }, pad, status,
    h("div", { class: "writing-controls" }, showButton, restartButton, outlineChip));

  // -- Rendering of the practice state --
  let demoRunning = false;
  let message = null; // a short note after a miss

  function render() {
    el.dataset.done = String(state.done);
    el.dataset.total = String(n);
    el.dataset.complete = String(state.complete);
    pad.classList.toggle("complete", state.complete);
    pad.classList.toggle("demo", demoRunning);
    const hint = demoRunning ? 0 : state.hint;
    outlines.forEach((p, i) => {
      const visible = demoRunning || outlineOn || (i === state.done && hint > 0);
      p.toggleAttribute("hidden", !visible || (!demoRunning && i < state.done));
      p.classList.toggle("next", !demoRunning && i === state.done);
      p.classList.toggle("hint", !demoRunning && i === state.done && hint > 0);
    });
    fills.forEach((p, i) => p.toggleAttribute("hidden", demoRunning || i >= state.done));
    if (hint > 0 && !state.complete) {
      const start = state.medians[state.done][0];
      hintDot.setAttribute("cx", round(start.x));
      hintDot.setAttribute("cy", round(start.y));
      hintDot.removeAttribute("hidden");
    } else {
      hintDot.setAttribute("hidden", "");
    }
    if (demoRunning) status.textContent = "Watch the stroke order…";
    else if (state.complete) status.textContent = `Well done! ${char} is written.`;
    else if (message) status.textContent = message;
    else status.textContent = `Stroke ${state.done + 1} of ${n}`;
    showButton.disabled = demoRunning;
  }

  /** Sweeps stroke `i` into view (a thick line along its median, clipped to its outline). */
  function sweep(i, cls, ms) {
    const pairs = extendMedian(rawMedians[i]);
    const len = pairsLength(pairs);
    const line = svg("path", {
      d: polylinePath(pairs), class: "writing-sweep " + cls, "clip-path": `url(#${id}-c${i})`,
      "stroke-dasharray": `${round(len)} ${round(len + 50)}`, "stroke-dashoffset": round(len),
    });
    animLayer.append(line);
    const s = signal;
    if (reducedMotion()) ms = Math.min(ms, 120);
    return tween(ms, (t) => line.setAttribute("stroke-dashoffset", round(len * (1 - t))), s).then((ok) => ({ ok, line }));
  }

  /** Animates the whole character in stroke order, then returns to the practice. */
  async function demo() {
    if (demoRunning || disposed) return;
    cancelAnimations();
    clearAnim();
    demoRunning = true;
    render();
    const s = signal;
    for (let i = 0; i < n; i++) {
      const { ok } = await sweep(i, "demo", demoDuration(rawMedians[i]));
      if (!ok || !(await wait(110, s))) return;
    }
    if (!(await wait(700, s))) return;
    stopDemo();
  }

  function stopDemo() {
    if (!demoRunning) return;
    cancelAnimations();
    demoRunning = false;
    clearAnim();
    render();
  }

  function clearAnim() {
    animLayer.replaceChildren();
  }

  /** Shows the movement of the current stroke once, in gold (after repeated misses). */
  async function hintMovement() {
    const i = state.done;
    const { ok, line } = await sweep(i, "hint", demoDuration(rawMedians[i]) + 150);
    if (!ok) return;
    if (await wait(350, signal)) line.classList.add("fade");
    setTimeout(() => line.remove(), 700);
  }

  function restart() {
    cancelAnimations();
    demoRunning = false;
    clearAnim();
    inkLayer.replaceChildren();
    state.reset();
    message = null;
    pad.classList.remove("celebrate");
    render();
  }

  // -- Input --
  let active = null; // pointer id
  let points = [];
  let live = null;
  let rect = null;
  let frame = 0;

  const draw = () => {
    frame = 0;
    if (live) live.setAttribute("d", smoothPath(points));
  };
  const addPoint = (e) => {
    const p = toBox(e.clientX, e.clientY, rect);
    const last = points[points.length - 1];
    if (!last || Math.hypot(p.x - last.x, p.y - last.y) >= 3) points.push(p);
  };

  function onDown(e) {
    if (active !== null || (e.pointerType === "mouse" && e.button !== 0)) return;
    if (demoRunning) stopDemo();
    if (state.complete) return;
    e.preventDefault();
    active = e.pointerId;
    try { pad.setPointerCapture(e.pointerId); } catch { /* not capturable */ }
    rect = root.getBoundingClientRect();
    points = [];
    addPoint(e);
    live = svg("path", { class: "writing-live", d: smoothPath(points) });
    inkLayer.append(live);
  }

  function onMove(e) {
    if (e.pointerId !== active) return;
    e.preventDefault();
    const events = e.getCoalescedEvents?.() ?? [];
    for (const ev of events.length ? events : [e]) addPoint(ev);
    if (!frame) frame = requestAnimationFrame(draw);
  }

  function onUp(e) {
    if (e.pointerId !== active) return;
    addPoint(e);
    finish(true);
  }

  function onCancel(e) {
    if (e.pointerId !== active) return;
    finish(false);
  }

  function finish(judge) {
    active = null;
    if (frame) cancelAnimationFrame(frame);
    draw();
    const path = live;
    live = null;
    if (!path) return;
    if (!judge) { path.remove(); return; }
    const { result, stroke, complete } = state.submit(points);
    if (result === "ok") {
      message = null;
      path.classList.add("accepted");
      setTimeout(() => path.remove(), 220);
      onStroke?.(stroke, true);
      render();
      fills[stroke].setAttribute("hidden", ""); // shown once its sweep below has drawn it
      sweep(stroke, "ink", 200).then(({ ok, line }) => {
        if (!ok) return;
        fills[stroke].toggleAttribute("hidden", stroke >= state.done);
        line.remove();
        if (complete) celebrate();
      });
      if (complete) completed();
    } else if (result === "miss") {
      onStroke?.(stroke, false);
      path.classList.add("wrong");
      setTimeout(() => path.remove(), 500);
      message = state.hint > 0 ? "Start at the gold dot and follow the gold stroke." : "Not quite: try that stroke again.";
      render();
      if (state.hint >= 2) hintMovement();
    } else {
      path.remove();
    }
  }

  function completed() {
    render();
    try { onComplete?.(); } catch (e) { console.error(e); }
  }

  function celebrate() {
    pad.classList.remove("celebrate");
    void pad.offsetWidth;
    pad.classList.add("celebrate");
  }

  pad.addEventListener("pointerdown", onDown);
  pad.addEventListener("pointermove", onMove);
  pad.addEventListener("pointerup", onUp);
  pad.addEventListener("pointercancel", onCancel);
  pad.addEventListener("lostpointercapture", onCancel);
  pad.addEventListener("contextmenu", (e) => e.preventDefault());

  render();

  return {
    el,
    restart,
    demo,
    dispose() {
      disposed = true;
      cancelAnimations();
      if (frame) cancelAnimationFrame(frame);
    },
  };
}

/**
 * A small static picture of `strokeData` with the first `count` strokes written and stroke
 * `count - 1` highlighted: the frames of a stroke-order strip.
 */
export function strokeFrame(strokeData, count, { size = 56 } = {}) {
  const root = svg("svg", { viewBox: `0 0 ${BOX} ${BOX}`, width: size, height: size, class: "writing-frame", "aria-hidden": "true" });
  const grid = svg("g", { class: "writing-grid" });
  grid.append(svg("line", { x1: BOX / 2, y1: 0, x2: BOX / 2, y2: BOX, "vector-effect": "non-scaling-stroke" }),
    svg("line", { x1: 0, y1: BOX / 2, x2: BOX, y2: BOX / 2, "vector-effect": "non-scaling-stroke" }));
  const glyph = svg("g", { transform: `translate(0 ${BASELINE}) scale(1 -1)` });
  strokeData.strokes.forEach((d, i) => {
    const cls = i < count - 1 ? "writing-frame-done" : i === count - 1 ? "writing-frame-current" : "writing-frame-todo";
    glyph.append(svg("path", { d, class: cls }));
  });
  root.append(grid, glyph);
  return root;
}

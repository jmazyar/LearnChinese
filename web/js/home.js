// The Learn tab: the XP level, the streak, the Review banner, saved words, and the learning path
// (levels of units with lessons that unlock one after another, drawn as a winding map of round
// lesson nodes). Port of HomeScreen.kt.

import { h, icon, button, replace, tabHeader, openDialog, spinner, unlockAllControl, toast } from "./ui.js";
import { CourseLevels, NodeState, XpLevel } from "./course.js";
import { Scheduler, REVIEW_LESSON_ID, SAVED_LESSON_ID } from "./review.js";
import { LessonMode } from "./lesson-plan.js";
import { todayEpochDay } from "./util.js";

// ---- Pure helpers (tested in tests/home.test.js) ----

/** Horizontal offsets of the path's nodes (as in the Kotlin app, in dp; 72 is the widest). */
export const ZIGZAG = Object.freeze([0, 48, 72, 48, 0, -48, -72, -48]);

/** The node's sideways shift for its index within the level, from -1 (left) to 1 (right). */
export const zigzagShift = (index) => ZIGZAG[((index % ZIGZAG.length) + ZIGZAG.length) % ZIGZAG.length] / 72;

/** A saved run's progress (0..1) as a whole percentage, rounded down like the Kotlin app. */
export const percentOf = (fraction) => Math.max(0, Math.min(100, Math.floor((Number(fraction) || 0) * 100)));

/** The Review banner's second line. */
export function reviewSubtitle(learned, due) {
  if (learned === 0) return "Finish a lesson to start reviewing its words";
  if (due === 1) return "1 word due";
  if (due > 0) return `${due} words due`;
  return "All caught up · practise your weakest words";
}

/** The XP row's accessible description. */
export function xpLabel(xp) {
  return `Level ${xp.level}, ${xp.into} of ${xp.needed} XP to the next level`;
}

/** The streak badge's text, or null without a streak. */
export const streakText = (streak) => (streak > 0 ? `🔥 ${streak} ${streak === 1 ? "day" : "days"}` : null);

/**
 * The learner's next lesson: the first unfinished lesson after the furthest finished one (or else
 * the first unfinished lesson), as in CourseLevels.defaultGroup. Null when all are finished.
 */
export function nextLessonId(groups, completed) {
  const done = completed instanceof Set ? completed : new Set(completed);
  const all = groups.flatMap((g) => g.lessons);
  let furthest = -1;
  all.forEach((l, i) => { if (done.has(l.id)) furthest = i; });
  const next = all.slice(furthest + 1).find((l) => !done.has(l.id)) ?? all.find((l) => !done.has(l.id));
  return next ? next.id : null;
}

/** The route that opens a lesson in a mode (LessonMode). */
export const lessonRoute = (id, mode = LessonMode.Resume) => `lesson/${encodeURIComponent(id)}?mode=${LessonMode.route(mode)}`;

/** A lesson node's accessible name. `saved`: the saved run's progress (0..1) or undefined. */
export function nodeLabel(title, state, saved) {
  if (state === NodeState.Locked) return `${title}, locked`;
  if (state === NodeState.Done) return saved != null ? `${title}, finished, practice ${percentOf(saved)}% done` : `${title}, finished`;
  return saved != null ? `Continue ${title}, ${percentOf(saved)}% done` : `Start ${title}`;
}

const LEVEL_KEY = "learn.level";
const COURSE_FAILED = "The course couldn't be loaded. Try reinstalling the app.";

// ---- The screen ----

export function mountHome(root, app) {
  const { store } = app;
  let course; // undefined while loading, null when it failed
  let groups = [];
  let picked = readPicked();
  let visible = false;
  let dirty = true;
  let scrolledTo; // the next lesson last scrolled into view
  let disposed = false;
  const observers = [];
  const keys = { xp: null, review: null, saved: null, path: null };

  // Header: title, XP level and streak.
  const header = tabHeader(app, "学中文", { subtitle: "Learn Chinese" });
  header.querySelector("h1")?.setAttribute("lang", "zh-CN");
  const xpLevel = h("span", { class: "home-xp-level" });
  const xpBar = h("span");
  const xpText = h("span", { class: "home-xp-text" });
  const xpRow = h("div", { class: "home-xp", role: "group" },
    h("div", { class: "home-xp-main", "aria-hidden": "true" },
      xpLevel, h("div", { class: "progress home-xp-bar" }, xpBar), xpText));
  const streak = h("span", { class: "badge gold home-streak" });
  xpRow.append(streak);

  const reviewSlot = h("div", { class: "home-review-slot" });
  const savedSlot = h("div", { class: "home-saved-slot" });
  const pathSlot = h("div", { class: "home-path-slot" }, spinner());
  const unlock = h("div", { class: "card flat home-unlock" }, unlockAllControl(app));
  unlock.hidden = true;

  const screen = h("div", { class: "screen home" }, header, xpRow, reviewSlot, savedSlot, pathSlot, unlock);
  replace(root, screen);

  const unsubscribe = store.subscribe(() => {
    dirty = true;
    if (visible) update();
  });
  update();

  app.content.course().then((c) => {
    if (disposed) return;
    course = c;
    try { groups = CourseLevels.groups(c); } catch (e) { console.error(e); groups = []; }
  }, (e) => {
    console.error(e);
    if (disposed) return;
    course = null;
    groups = [];
  }).then(() => {
    if (disposed) return;
    dirty = true;
    update();
    if (visible) requestAnimationFrame(() => scrollToNext(false));
  });

  function update() {
    if (disposed) return;
    dirty = false;
    const s = store.get();
    renderXp(s);
    renderReview(s);
    renderSaved(s);
    renderPath(s);
  }

  function renderXp(s) {
    const key = s.xp + "|" + s.streak;
    if (key === keys.xp) return;
    keys.xp = key;
    const xp = XpLevel.of(s.xp);
    xpRow.setAttribute("aria-label", xpLabel(xp));
    xpLevel.textContent = `Level ${xp.level}`;
    xpBar.style.setProperty("--value", (xp.fraction * 100).toFixed(1) + "%");
    xpText.textContent = `${xp.into} / ${xp.needed} XP`;
    const text = streakText(s.streak);
    streak.hidden = !text;
    streak.textContent = text || "";
    streak.setAttribute("aria-label", text ? `${s.streak}-day streak` : "");
    streak.title = text ? "Days in a row with practice" : "";
  }

  function renderReview(s) {
    const learned = s.deck.size;
    const due = Scheduler.dueCount(s.deck.values(), todayEpochDay());
    const key = learned + "|" + due;
    if (key === keys.review) return;
    keys.review = key;
    const active = due > 0;
    replace(reviewSlot, h("button", {
      type: "button", class: ["card", "home-review", active && "due"], disabled: learned === 0,
      onclick: () => app.navigate(lessonRoute(REVIEW_LESSON_ID)),
    },
    h("span", { class: "home-review-emoji", "aria-hidden": "true" }, "🔁"),
    h("span", { class: "home-review-text" },
      h("span", { class: "home-review-title" }, "Review"),
      h("span", { class: "home-review-sub" }, reviewSubtitle(learned, due))),
    active ? h("span", { class: "home-review-count", "aria-hidden": "true" }, due > 99 ? "99+" : String(due)) : null,
    learned > 0 ? h("span", { class: "home-review-go" }, icon("play")) : null));
  }

  function renderSaved(s) {
    const count = s.saved.size;
    const key = String(count);
    if (key === keys.saved) return;
    keys.saved = key;
    if (count === 0) { replace(savedSlot); return; }
    replace(savedSlot, h("button", {
      type: "button", class: "card flat home-saved",
      onclick: () => app.navigate(lessonRoute(SAVED_LESSON_ID, LessonMode.Fresh)),
    },
    h("span", { class: "home-saved-icon" }, icon("bookmarked")),
    h("span", { class: "home-saved-text" },
      h("span", { class: "home-saved-title" }, "Practise saved words"),
      h("span", { class: "home-saved-sub" }, `${count} saved ${count === 1 ? "word" : "words"}`)),
    icon("chevron", { cls: "icon chev" })));
  }

  function selectedIndex(completed) {
    const i = groups.findIndex((g) => g.level.id === picked);
    return i >= 0 ? i : CourseLevels.defaultGroup(groups, completed);
  }

  function renderPath(s) {
    if (course === undefined) return;
    if (course === null || groups.length === 0) {
      if (keys.path === "failed") return;
      keys.path = "failed";
      unlock.hidden = true;
      replace(pathSlot, h("div", { class: "empty" },
        h("div", { class: "empty-emoji", "aria-hidden": "true" }, "😕"),
        h("p", null, COURSE_FAILED),
        button("Reload", () => location.reload(), { kind: "tonal", icon: "refresh" })));
      return;
    }
    const selected = selectedIndex(s.completed);
    const group = groups[selected];
    const progress = group.lessons.map((l) => s.sessionProgress.get(l.id) ?? "").join(",");
    const key = [selected, s.unlockAll, [...s.completed].join(","), progress].join("|");
    if (key === keys.path) return;
    keys.path = key;

    const states = CourseLevels.lessonStates(groups, s.completed, s.unlockAll);
    const next = nextLessonId(groups, s.completed);
    const scrollTop = root.scrollTop;
    const oldLevels = pathSlot.querySelector(".home-levels");
    const levelsScroll = oldLevels ? oldLevels.scrollLeft : null;
    for (const o of observers.splice(0)) o.disconnect();

    const parts = [];
    if (groups.length > 1) parts.push(levelSelector(selected, s.completed));
    parts.push(levelInfo(group.level, s.unlockAll || CourseLevels.isReached(groups, selected, s.completed)));
    const lessons = group.lessons;
    group.units.forEach((unit, u) => {
      parts.push(unitSection(unit, u, lessons, states, s.sessionProgress, next, s.completed));
    });
    if (lessons.length > 0 && lessons.every((l) => s.completed.has(l.id))) parts.push(levelComplete(selected));
    replace(pathSlot, parts);
    unlock.hidden = false;

    const levels = pathSlot.querySelector(".home-levels");
    if (levels) {
      if (levelsScroll != null) levels.scrollLeft = levelsScroll;
      revealInline(levels, levels.querySelector("[aria-pressed='true']"));
    }
    root.scrollTop = scrollTop;
  }

  function levelSelector(selected, completed) {
    return h("div", { class: "home-levels h-scroll", role: "group", "aria-label": "Levels" },
      groups.map((group, i) => {
        const total = group.lessons.length;
        const done = group.lessons.filter((l) => completed.has(l.id)).length;
        const isSelected = i === selected;
        return h("button", {
          type: "button", class: ["home-level", isSelected && "selected", total > 0 && done === total && "complete"],
          "aria-pressed": String(isSelected),
          "aria-label": `${group.level.title}${group.level.subtitle ? ", " + group.level.subtitle : ""}, ${done} of ${total} lessons finished`,
          onclick: () => pickLevel(group.level.id),
        },
        h("span", { class: "home-level-title" }, group.level.title),
        group.level.subtitle ? h("span", { class: "home-level-sub" }, group.level.subtitle) : null,
        h("span", { class: "home-level-count" }, total > 0 && done === total ? "✓ " : "", `${done}/${total}`),
        h("span", { class: "progress home-level-bar" }, h("span", { style: { "--value": (total ? (done / total) * 100 : 0) + "%" } })));
      }));
  }

  function levelInfo(level, reached) {
    if (!level.description && reached) return null;
    return h("div", { class: "home-level-info" },
      level.description ? h("p", { class: "muted" }, level.description) : null,
      reached ? null : h("p", { class: "card warm home-level-hint" }, "Already know the basics? You can start here."));
  }

  function unitSection(unit, unitIndex, lessons, states, sessions, next, completed) {
    const done = unit.lessons.filter((l) => completed.has(l.id)).length;
    const total = unit.lessons.length;
    const complete = total > 0 && done === total;
    const banner = h("div", { class: ["home-unit", complete && "complete"] },
      h("div", { class: "home-unit-text" },
        h("h2", null, unit.title),
        unit.description ? h("p", null, unit.description) : null),
      h("span", { class: "home-unit-count", "aria-label": `${done} of ${total} lessons finished` }, complete ? icon("check") : null, `${done}/${total}`));

    const line = h("svg", { class: "home-path-line", "aria-hidden": "true" });
    const list = h("ol", { class: "home-path" });
    list.append(line);
    for (const lesson of unit.lessons) {
      const index = lessons.indexOf(lesson);
      list.append(lessonNode(lesson, index, states.get(lesson.id) ?? NodeState.Locked, sessions.get(lesson.id), lesson.id === next));
    }
    const section = h("section", { class: "home-unit-section", "aria-label": unit.title }, banner, list);
    if (typeof ResizeObserver === "function") {
      const observer = new ResizeObserver(() => drawLine(list, line));
      observer.observe(list);
      observers.push(observer);
    }
    return section;
  }

  function lessonNode(lesson, index, state, saved, isNext) {
    const hasSaved = saved != null && state !== NodeState.Locked;
    const shift = zigzagShift(index);
    const face = state === NodeState.Done ? icon("check")
      : state === NodeState.Locked ? icon("lock")
        : isNext ? icon("star")
          : h("span", { class: "home-node-number" }, String(index + 1));
    const nodeButton = h("button", {
      type: "button", class: "home-node-btn",
      "aria-label": nodeLabel(lesson.title, state, hasSaved ? saved : undefined),
      "aria-disabled": state === NodeState.Locked ? "true" : null,
      onclick: () => onNode(lesson, state, hasSaved ? saved : undefined),
    }, face);
    return h("li", {
      class: ["home-node", "is-" + state.toLowerCase(), isNext && "next", hasSaved && "has-saved"],
      dataset: { id: lesson.id, state },
      style: { "--zx": String(shift), "--zxa": String(Math.abs(shift)), "--p": hasSaved ? String(Math.max(0.02, saved)) : null },
    },
    h("div", { class: "home-node-inner" },
      isNext && state !== NodeState.Done ? h("span", { class: "home-node-bubble", "aria-hidden": "true" }, hasSaved ? "Continue" : "Start") : null,
      h("div", { class: "home-node-ring" }, nodeButton),
      h("span", { class: "home-node-title", "aria-hidden": "true" }, lesson.title),
      hasSaved ? h("span", { class: "home-node-saved", "aria-hidden": "true" }, `Continue · ${percentOf(saved)}%`) : null));
  }

  function levelComplete(selected) {
    const following = groups[selected + 1];
    return h("div", { class: "card tinted home-level-done" },
      h("div", { class: "home-level-done-emoji", "aria-hidden": "true" }, "🏆"),
      h("h2", null, "Level complete!"),
      h("p", null, `You finished every lesson of ${groups[selected].level.title}.`),
      following ? button(`Go to ${following.level.title}`, () => { pickLevel(following.level.id); root.scrollTo({ top: 0 }); }, { kind: "primary", icon: "forward" }) : null);
  }

  function onNode(lesson, state, saved) {
    if (state === NodeState.Locked) {
      toast("Locked: finish the lesson before it first, or turn on “Unlock all lessons” below.", 3000);
      return;
    }
    if (state === NodeState.Done) {
      chooser(lesson, saved);
      return;
    }
    app.navigate(lessonRoute(lesson.id, LessonMode.Resume));
  }

  function chooser(lesson, saved) {
    openDialog((close) => h("div", { class: "dialog-body home-chooser" },
      h("div", { class: "home-chooser-head" },
        h("span", { class: "home-chooser-medal", "aria-hidden": "true" }, icon("check")),
        h("div", null, h("h2", null, lesson.title), h("p", { class: "muted" }, "You finished this lesson."))),
      saved != null ? button(`Continue practice · ${percentOf(saved)}%`, () => close(LessonMode.Resume), { kind: "primary", icon: "play", cls: "btn-block" }) : null,
      button("Practise again", () => close(LessonMode.Fresh), { kind: saved != null ? "tonal" : "primary", icon: "refresh", cls: "btn-block" }),
      button("Browse lesson", () => close(LessonMode.Browse), { kind: "outline", icon: "eye", cls: "btn-block" }),
      h("div", { class: "dialog-actions" }, button("Cancel", () => close(), { kind: "text" }))),
    { sheet: true, label: lesson.title }).then(async (mode) => {
      if (!mode || disposed) return;
      await dialogHistorySettled();
      app.navigate(lessonRoute(lesson.id, mode));
    });
  }

  function pickLevel(id) {
    picked = id;
    try { sessionStorage.setItem(LEVEL_KEY, id); } catch { /* private mode */ }
    update();
  }

  /** Scrolls the learner's next lesson into view, once for each new next lesson. */
  function scrollToNext(smooth) {
    if (disposed || !visible || course == null || groups.length === 0) return;
    const next = nextLessonId(groups, store.get().completed);
    if (!next || next === scrolledTo) return;
    const node = [...pathSlot.querySelectorAll(".home-node")].find((n) => n.dataset.id === next);
    if (!node) return;
    scrolledTo = next;
    const view = root.getBoundingClientRect();
    if (view.height === 0) { scrolledTo = undefined; return; }
    const box = node.getBoundingClientRect();
    const barBottom = root.querySelector(".tab-header")?.getBoundingClientRect().bottom ?? view.top;
    if (box.top >= barBottom && box.bottom <= view.bottom) return; // already in sight
    const top = root.scrollTop + box.top - view.top - (view.height - box.height) / 2;
    const reduce = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    root.scrollTo({ top: Math.max(0, top), behavior: smooth && !reduce ? "smooth" : "auto" });
  }

  return {
    onShow() {
      const first = !visible && scrolledTo === undefined;
      visible = true;
      if (dirty) update();
      else renderReview(store.get()); // the day may have changed
      requestAnimationFrame(() => scrollToNext(!first));
    },
    onHide() {
      visible = false;
    },
    dispose() {
      disposed = true;
      unsubscribe();
      for (const o of observers.splice(0)) o.disconnect();
    },
  };
}

// ---- DOM helpers ----

function readPicked() {
  try { return sessionStorage.getItem(LEVEL_KEY); } catch { return null; }
}

/** Scrolls a horizontal scroller so `item` is fully visible (without scrolling the page). */
function revealInline(scroller, item) {
  if (!item) return;
  const s = scroller.getBoundingClientRect();
  const r = item.getBoundingClientRect();
  if (s.width === 0) return;
  if (r.left < s.left) scroller.scrollLeft -= s.left - r.left + 16;
  else if (r.right > s.right) scroller.scrollLeft += r.right - s.right + 16;
}

/** Draws the winding road between the nodes of one unit (finished stretches in gold). */
function drawLine(list, svg) {
  const box = list.getBoundingClientRect();
  if (box.width === 0) return;
  const nodes = [...list.querySelectorAll(".home-node")];
  const centers = nodes.map((n) => {
    const r = n.querySelector(".home-node-btn").getBoundingClientRect();
    return { x: r.left + r.width / 2 - box.left, y: r.top + r.height / 2 - box.top, done: n.dataset.state === NodeState.Done };
  });
  svg.setAttribute("width", String(box.width));
  svg.setAttribute("height", String(box.height));
  svg.setAttribute("viewBox", `0 0 ${box.width} ${box.height}`);
  const paths = [];
  for (let i = 1; i < centers.length; i++) {
    const a = centers[i - 1], b = centers[i];
    const dy = (b.y - a.y) / 2;
    const d = `M${a.x.toFixed(1)} ${a.y.toFixed(1)} C${a.x.toFixed(1)} ${(a.y + dy).toFixed(1)} ${b.x.toFixed(1)} ${(b.y - dy).toFixed(1)} ${b.x.toFixed(1)} ${b.y.toFixed(1)}`;
    paths.push(h("path", { d, class: a.done && b.done ? "done" : a.done ? "reached" : "" }));
  }
  svg.replaceChildren(...paths);
}

/**
 * Waits until closing a dialog has removed its history entry (ui.js goes back one entry when a
 * dialog is closed by a button), so the next navigation is not undone by that back step.
 */
function dialogHistorySettled() {
  return new Promise((resolve) => {
    if (!history.state?.dialog) { resolve(); return; }
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      window.removeEventListener("popstate", finish);
      setTimeout(resolve, 0);
    };
    window.addEventListener("popstate", finish);
    setTimeout(finish, 400);
  });
}

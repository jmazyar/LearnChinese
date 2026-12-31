// The app's entry point: the shared objects (store, content, audio), the router, the tab bar,
// the install page and the service worker.
//
// Routes are hashes (#/learn, #/lesson/greetings-1?mode=resume, …), so every screen has its own
// address and the browser's back button and back gesture work. The five tab screens stay mounted
// once opened (they keep their scroll position and state); any other screen is a page shown over
// them and removed when left.
//
// A screen module exports mount functions: `mount(root, app, params, query)` fills `root` (an
// empty, scrollable element) and may return a function (cleanup) or an object with any of
// dispose(), onShow(), onHide() (tab screens, when their tab is shown or left) and
// beforeLeave() → boolean | Promise<boolean> (false keeps the user on the page).

import { Store } from "./store.js";
import { Content } from "./content.js";
import { AudioPlayer } from "./audio.js";
import { h, icon, onSwipe, toast, handleBackForDialogs, replace } from "./ui.js";

const TABS = [
  { route: "learn", label: "Learn", icon: "home", load: () => import("./home.js"), mount: "mountHome" },
  { route: "stories", label: "Stories", icon: "book", load: () => import("./stories.js"), mount: "mountStories" },
  { route: "characters", label: "Characters", icon: "brush", load: () => import("./characters.js"), mount: "mountCharacters" },
  { route: "dictionary", label: "Dictionary", icon: "search", load: () => import("./dictionary.js"), mount: "mountDictionary" },
  { route: "translate", label: "Translate", icon: "translate", load: () => import("./camera.js"), mount: "mountCamera" },
];

/** Pages: [pattern, loader, export name]. `:name` matches one path segment. */
const PAGES = [
  ["lesson/:id", () => import("./lesson.js"), "mountLesson"],
  ["story/:id", () => import("./stories.js"), "mountStory"],
  ["pictures/:id", () => import("./stories.js"), "mountPictures"],
  ["pictures/:id/quiz", () => import("./stories.js"), "mountPictureQuiz"],
  ["write/:char", () => import("./characters.js"), "mountWriting"],
  ["pinyin", () => import("./characters.js"), "mountPinyinGuide"],
  ["pinyin-chart", () => import("./characters.js"), "mountPinyinChart"],
  ["tone-typing", () => import("./characters.js"), "mountToneTyping"],
  ["word/:hanzi", () => import("./dictionary.js"), "mountWord"],
  ["about", () => import("./about.js"), "mountAbout"],
  ["install", () => import("./about.js"), "mountInstall"],
];

const store = new Store();
const content = new Content();
const audio = new AudioPlayer();

/** What every screen gets. */
const app = {
  store,
  content,
  audio,
  /** The current route, e.g. "lesson/greetings-1?mode=resume". */
  route: "",
  /** Opens a route (no leading "#/"); `replace` swaps the current history entry. */
  navigate(path, { replace: swap = false } = {}) {
    const url = "#/" + path;
    if ("#/" + app.route === url) return;
    const depth = history.state?.depth ?? 0;
    if (swap) history.replaceState({ depth }, "", url);
    else history.pushState({ depth: depth + 1 }, "", url);
    render();
  },
  /** Goes back, or to the Learn tab when the app was opened on this screen. */
  back() {
    if ((history.state?.depth ?? 0) > 0) history.back();
    else app.navigate("learn", { replace: true });
  },
  toast,
};
globalThis.learnChinese = app; // for debugging and the smoke test

// ---- Layout ----

const root = document.getElementById("app");
const views = h("main", { class: "views", id: "views" });
const tabbar = h("nav", { class: "tabbar", "aria-label": "Main" });
const tabButtons = new Map();
for (const tab of TABS) {
  const b = h("button", { type: "button", class: "tab", onclick: () => goToTab(tab.route) },
    h("span", { class: "tab-icon" }, icon(tab.icon)), h("span", null, tab.label));
  tabButtons.set(tab.route, b);
  tabbar.append(b);
}
replace(root, views, tabbar);

/** Switches to a tab: one history entry for the tabs (switching tabs replaces it). */
function goToTab(route) {
  const current = parse(app.route).path;
  const onTab = TABS.some((t) => t.route === current);
  app.navigate(route, { replace: onTab });
}

// Swiping left or right on a tab screen moves to the next or previous tab.
onSwipe(views, {
  onLeft: () => swipeTab(1),
  onRight: () => swipeTab(-1),
  threshold: 96,
});
function swipeTab(step) {
  if (document.querySelector("dialog[open]")) return;
  const i = TABS.findIndex((t) => t.route === parse(app.route).path);
  if (i < 0) return;
  const next = TABS[i + step];
  if (next) goToTab(next.route);
}

// ---- Router ----

function parse(route) {
  const [path, queryText = ""] = route.split("?");
  return { path: path.replace(/^\/+|\/+$/g, ""), query: Object.fromEntries(new URLSearchParams(queryText)) };
}

function matchPage(path) {
  const parts = path.split("/");
  for (const [pattern, load, name] of PAGES) {
    const keys = pattern.split("/");
    if (keys.length !== parts.length) continue;
    const params = {};
    if (keys.every((k, i) => (k.startsWith(":") ? ((params[k.slice(1)] = decodeURIComponent(parts[i])), true) : k === parts[i]))) {
      return { load, name, params };
    }
  }
  return null;
}

const tabViews = new Map(); // route → { el, handle }
let page = null; // { el, handle, route }
let currentTab = null;
let renderToken = 0;

function currentRoute() {
  const hash = location.hash.replace(/^#\/?/, "");
  if (!hash && /[?&]install\b/.test(location.search)) return "install";
  if (hash === "camera" || hash.startsWith("camera?")) return "translate"; // the tab's old name
  return hash || "learn";
}

let leavingTo = null;

async function render() {
  const route = currentRoute();
  const previous = app.route;
  if (route === previous && (page || currentTab)) return;
  // popstate and hashchange both fire for one back press: ask only once.
  if (leavingTo === route) return;
  const token = ++renderToken;

  // A page may keep the user (a lesson in progress asks first).
  if (page?.handle?.beforeLeave && page.route !== route) {
    leavingTo = route;
    let ok = true;
    try { ok = await page.handle.beforeLeave(); } catch { ok = true; } finally { leavingTo = null; }
    if (token !== renderToken) return;
    if (ok === false) {
      // Back to the page's own address (app.route: the page may have rewritten it, e.g. mode=resume).
      history.pushState({ depth: (history.state?.depth ?? 0) + 1 }, "", "#/" + app.route);
      return;
    }
  }
  app.route = route;
  const { path, query } = parse(route);
  const tabIndex = TABS.findIndex((t) => t.route === path);
  const fullScreen = path === "install";
  tabbar.classList.toggle("hidden", tabIndex < 0);
  for (const [r, b] of tabButtons) {
    if (r === path) b.setAttribute("aria-current", "page");
    else b.removeAttribute("aria-current");
  }

  if (tabIndex >= 0) {
    const fromPage = !!page;
    closePage();
    await showTab(TABS[tabIndex], previous);
    // Back from a page: keyboard and screen reader focus returns to the tab (not <body>).
    if (fromPage && token === renderToken) tabViews.get(TABS[tabIndex].route)?.el.focus({ preventScroll: true });
    return;
  }
  // A page over the current tab (the tab stays mounted, hidden behind it).
  const match = matchPage(path);
  if (!match) {
    app.navigate("learn", { replace: true });
    return;
  }
  hideTab();
  closePage();
  const el = h("section", { class: ["view", "page", "enter-up"], tabindex: "-1" });
  views.append(el);
  page = { el, handle: null, route };
  try {
    const module = await match.load();
    if (token !== renderToken || page?.el !== el) return;
    page.handle = normalize(module[match.name](el, app, match.params, query));
  } catch (e) {
    console.error(e);
    replace(el, failed(e));
  }
  if (fullScreen) tabbar.classList.add("hidden");
  el.focus({ preventScroll: true });
}

function normalize(handle) {
  if (typeof handle === "function") return { dispose: handle };
  return handle || {};
}

function closePage() {
  if (!page) return;
  try { page.handle?.dispose?.(); } catch (e) { console.error(e); }
  page.el.remove();
  page = null;
}

function hideTab() {
  if (!currentTab) return;
  const entry = tabViews.get(currentTab);
  entry.el.hidden = true;
  try { entry.handle?.onHide?.(); } catch (e) { console.error(e); }
  currentTab = null;
}

async function showTab(tab, previousRoute) {
  if (currentTab === tab.route) return;
  const from = TABS.findIndex((t) => t.route === parse(previousRoute).path);
  const to = TABS.indexOf(tab);
  hideTab();
  currentTab = tab.route;
  let entry = tabViews.get(tab.route);
  if (!entry) {
    const el = h("section", { class: "view", tabindex: "-1", "aria-label": tab.label });
    views.append(el);
    entry = { el, handle: null };
    tabViews.set(tab.route, entry);
    try {
      const module = await tab.load();
      entry.handle = normalize(module[tab.mount](el, app, {}, {}));
    } catch (e) {
      console.error(e);
      replace(el, failed(e));
    }
    if (currentTab !== tab.route) { el.hidden = true; return; }
  }
  entry.el.hidden = false;
  entry.el.classList.remove("enter-left", "enter-right");
  if (from >= 0 && from !== to) {
    void entry.el.offsetWidth; // restart the animation
    entry.el.classList.add(to > from ? "enter-left" : "enter-right");
  }
  try { entry.handle?.onShow?.(); } catch (e) { console.error(e); }
}

function failed(error) {
  return h("div", { class: "screen" }, h("div", { class: "empty" },
    h("div", { class: "empty-emoji" }, "😕"),
    h("h2", null, "This screen could not open"),
    h("p", { class: "muted" }, String(error?.message || error)),
    h("button", { class: "btn btn-tonal", onclick: () => location.reload() }, "Reload")));
}

window.addEventListener("popstate", () => {
  if (handleBackForDialogs()) return;
  render();
});
window.addEventListener("hashchange", () => {
  if (currentRoute() !== app.route) render();
});

// ---- Text size: one CSS variable scales every rem ----

let lastScale = null;
function applySettings(state) {
  if (state.textScale !== lastScale) {
    lastScale = state.textScale;
    document.documentElement.style.setProperty("--text-scale", String(state.textScale));
  }
}
applySettings(store.get());
store.subscribe(applySettings);

// ---- Start ----

if (!history.state || typeof history.state.depth !== "number") history.replaceState({ depth: 0 }, "", location.href);
audio.preload();
render().finally(() => {
  const boot = document.getElementById("boot");
  if (boot) {
    boot.classList.add("done");
    setTimeout(() => boot.remove(), 400);
  }
});
// Build the dictionary while the user looks around (it takes a moment on phones), then its pinyin and
// English search indexes in short idle slices, so the first search (Translate, Dictionary) is quick.
const idle = (f, timeout) => (globalThis.requestIdleCallback
  ? requestIdleCallback((d) => f(Math.max(4, Math.min(16, d.timeRemaining()))), { timeout })
  : setTimeout(() => f(8), 50));
idle(() => content.dictionary().then((d) => {
  const step = (budget) => { if (!d.prepare(performance.now() + budget)) idle(step, 2000); };
  if (d) idle(step, 2000);
}), 5000);

// ---- Offline: the service worker saves the whole app in the background ----

if ("serviceWorker" in navigator && location.protocol !== "file:") {
  let note = null;
  let hideTimer = null;
  const showNote = (text, busy) => {
    if (!note) {
      note = h("div", { class: "offline-note", role: "status", popover: "manual" });
      document.body.append(note);
      try { note.showPopover?.(); } catch { /* shown already */ }
    }
    clearTimeout(hideTimer);
    note.style.opacity = "1";
    // While busy, screen readers do not read every progress update (twice a second).
    note.setAttribute("aria-busy", String(busy));
    note.textContent = text;
  };
  const hideNote = (delay) => {
    if (note) hideTimer = setTimeout(() => { note.style.opacity = "0"; }, delay);
  };
  /** "23 of 138 MB" (or a percentage when sizes are unknown). */
  const offlineAmount = (data) => data.total > 0
    ? `${Math.floor(data.bytes / 1048576)} of ${Math.round(data.total / 1048576)} MB`
    : Math.floor((data.done / data.count) * 100) + "%";
  app.offlineAmount = offlineAmount;
  navigator.serviceWorker.addEventListener("message", (event) => {
    const data = event.data || {};
    if (data.type === "offline-progress" && data.count > 0) {
      const share = data.total > 0 ? data.bytes / data.total : data.done / data.count;
      app.offline = { ...data, share, complete: false };
      showNote("Saving for offline use… " + offlineAmount(data), true);
      keepFilling();
    } else if (data.type === "offline-ready") {
      clearTimeout(nudgeTimer);
      nudgeTimer = null;
      app.offline = { ...data, share: data.complete ? 1 : app.offline?.share ?? 0 };
      if (!note) return;
      if (data.complete) { showNote("Ready to use offline ✓", false); hideNote(2500); } else hideNote(0);
    }
    window.dispatchEvent(new CustomEvent("offline-status", { detail: app.offline }));
  });
  const fill = () => navigator.serviceWorker.ready.then((registration) => {
    (navigator.serviceWorker.controller || registration.active)?.postMessage({ type: "fill-cache" });
  });
  app.fillCache = fill;
  // Browsers stop an idle service worker after a few minutes, also in the middle of a long download.
  // While progress messages arrive, ask again now and then: it keeps the worker alive, and a stopped
  // one starts over where it was (files already saved are skipped).
  let nudgeTimer = null;
  const keepFilling = () => {
    if (nudgeTimer) return;
    nudgeTimer = setTimeout(() => {
      nudgeTimer = null;
      if (!app.offline?.complete && document.visibilityState === "visible") fill();
    }, 20000);
  };
  window.addEventListener("load", () => {
    navigator.storage?.persist?.().catch(() => {});
    navigator.serviceWorker.register("sw.js", { scope: "./", updateViaCache: "none" }).then(fill, (e) => console.warn("Service worker not registered:", e));
  });
  window.addEventListener("online", fill);
  // A new version took over: reload once, at a quiet moment (not inside a lesson).
  // (Not on the first visit, when the first service worker takes control.)
  let reloading = false;
  let hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    // The first service worker taking control is not an update; later ones are.
    if (!hadController) { hadController = true; return; }
    if (reloading) return;
    const reload = () => { if (!reloading && !app.route.startsWith("lesson/")) { reloading = true; location.reload(); } };
    if (document.visibilityState === "hidden") reload();
    else document.addEventListener("visibilitychange", () => document.visibilityState === "hidden" && reload());
  });
}

// beforeinstallprompt is kept for the install page (about.js), which may open later.
window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  app.installPrompt = event;
  window.dispatchEvent(new CustomEvent("install-available"));
});
window.addEventListener("appinstalled", () => {
  app.installPrompt = null;
  window.dispatchEvent(new CustomEvent("app-installed"));
});

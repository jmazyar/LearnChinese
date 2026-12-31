// The About page (settings, backup, offline status, credits) and the install page (#/install).

import { h, topBar, button, textSizeControl, unlockAllControl, switchRow, toast, confirmDialog, icon } from "./ui.js";

const REPO_URL = "https://github.com/jmazyar/LearnChinese";

const CREDITS = [
  ["CC-CEDICT", "Chinese–English dictionary. CC BY-SA 4.0."],
  ["Make Me a Hanzi", "Stroke order data. Arphic Public License / LGPL."],
  ["audio-cmn", "Recordings of syllables and words by native speakers. CC BY-SA 4.0."],
  ["Piper", "Generated speech: voice zh_CN-chaowen (CC0 dataset)."],
  ["Noto Emoji", "Pictures by Google Noto Emoji. Apache License 2.0."],
  ["Noto Sans SC", "Chinese font for devices without one. SIL Open Font License 1.1."],
  ["PaddleOCR", "Text recognition models (PP-OCRv6). Apache License 2.0."],
  ["ONNX Runtime Web", "Runs the text recognition in the browser. MIT License."],
  ["Firefox Translations", "Offline Chinese → English translation (Bergamot, by Mozilla). MPL 2.0."],
];

export function mountAbout(root, app) {
  const screen = h("div", { class: "screen" });
  root.append(screen);
  let tipsReset = false;

  const offlineText = h("p", { class: "muted small" });
  const offlineBar = h("div", { class: "progress", "aria-hidden": "true" }, h("span"));
  const updateOffline = async () => {
    const status = app.offline;
    let text;
    if (!("serviceWorker" in navigator)) text = "This browser cannot keep the app for offline use.";
    else if (status?.complete) text = "Everything is saved on this device: the whole app works offline.";
    else if (status?.count) text = `Saving for offline use… ${Math.floor((status.share ?? 0) * 100)}%`;
    else text = "The app saves everything for offline use in the background after the first visit.";
    try {
      const estimate = await navigator.storage?.estimate?.();
      if (estimate?.usage) text += ` Using ${(estimate.usage / 1048576).toFixed(0)} MB.`;
    } catch { /* not supported */ }
    offlineText.textContent = text;
    offlineBar.firstChild.style.setProperty("--value", `${Math.round((status?.complete ? 1 : status?.share ?? 0) * 100)}%`);
    offlineBar.hidden = !status?.count || status.complete;
  };
  const onOffline = () => updateOffline();
  window.addEventListener("offline-status", onOffline);
  updateOffline();

  const fileInput = h("input", { type: "file", accept: "application/json,.json", hidden: true, onchange: () => restore(fileInput.files?.[0]) });

  const restore = async (file) => {
    fileInput.value = "";
    if (!file) return;
    const ok = await confirmDialog({
      title: "Restore progress?",
      text: "Your progress on this device is replaced with the backup.",
      ok: "Restore", danger: true,
    });
    if (!ok) return;
    const text = await file.text();
    toast(app.store.importText(text) ? "Progress restored ✓" : "That file is not a Learn Chinese backup.");
  };

  const backup = () => {
    const blob = new Blob([app.store.exportText()], { type: "application/json" });
    const a = h("a", { href: URL.createObjectURL(blob), download: `learn-chinese-progress-${new Date().toISOString().slice(0, 10)}.json` });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };

  const tipsButton = button("Show the “How this works” tips again", () => {
    app.store.resetTips();
    tipsReset = true;
    tipsButton.disabled = true;
    tipsButton.lastChild.textContent = "Tips will show again ✓";
  }, { kind: "outline", cls: "btn-block" });

  screen.append(
    topBar({ title: "About", back: true, app }),
    h("div", { class: "stack center", style: "padding: .5rem 0 1rem" },
      h("div", { class: "hanzi", lang: "zh-CN", style: "font-size: 4.5rem; line-height: 1; color: var(--primary)" }, "学"),
      h("h1", null, "Learn Chinese"),
      h("p", { class: "bold" }, "Built with ❤ by Javad Mazyar"),
      h("p", { class: "muted" }, "Free, open source and completely offline."),
      h("div", { class: "row-wrap center" },
        h("a", { class: "btn btn-outline btn-sm", href: REPO_URL, target: "_blank", rel: "noopener" }, "Source code"),
        h("a", { class: "btn btn-outline btn-sm", href: "https://github.com/sponsors/jmazyar", target: "_blank", rel: "noopener" }, "Sponsor"),
        h("a", { class: "btn btn-outline btn-sm", href: "https://paypal.me/JMazyar", target: "_blank", rel: "noopener" }, "PayPal"))),

    h("h2", { class: "section-title" }, "Settings"),
    h("div", { class: "card stack-sm" },
      textSizeControl(app),
      unlockAllControl(app),
      switchRow(app, {
        label: "Answer sounds",
        description: "A chime for right and wrong answers in lessons.",
        get: (s) => s.soundOn,
        set: (on) => app.store.setSoundOn(on),
      }),
      tipsButton),

    h("h2", { class: "section-title" }, "Your progress"),
    h("div", { class: "card stack" },
      h("p", { class: "muted small" }, "Progress is kept in this browser on this device. Save a backup to keep it safe or to move it to another device."),
      h("div", { class: "row-wrap" },
        button("Save backup", backup, { kind: "tonal", icon: "download" }),
        button("Restore backup", () => fileInput.click(), { kind: "outline", icon: "upload" })),
      fileInput),

    h("h2", { class: "section-title" }, "Offline"),
    h("div", { class: "card stack-sm" }, offlineText, offlineBar,
      app.installPrompt || !isStandalone() ? button("Install the app", () => app.navigate("install"), { kind: "text", icon: "download" }) : null),

    h("h2", { class: "section-title" }, "Credits"),
    h("div", { class: "list" }, CREDITS.map(([name, text]) =>
      h("div", { class: "list-item", style: "cursor: default" }, h("div", { class: "grow" }, h("div", { class: "bold" }, name), h("div", { class: "muted small" }, text))))),
    h("p", { class: "muted small center", style: "text-align:center" },
      h("a", { href: "generated/licenses.txt", target: "_blank" }, "Licences of the data and libraries")),
  );
  void tipsReset;
  return () => window.removeEventListener("offline-status", onOffline);
}

const isStandalone = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;

/**
 * The install page (the README's "Install the app" link). Browsers install only after a tap:
 * Chrome and Edge give an install prompt for the button; other browsers get their menu steps.
 */
export function mountInstall(root, app) {
  const text = h("p", { class: "muted" }, "Install the app: it gets its own icon, opens like any other app and works offline.");
  const go = button("Install the app", () => install(), { kind: "primary", cls: "btn-block btn-lg" });
  const open = button("Open in the browser", () => app.navigate("learn", { replace: true }), { kind: "outline", cls: "btn-block" });
  const wait = h("p", { class: "muted small" }, "Getting the app ready to install…");
  const help = h("div", { class: "stack-sm", hidden: true },
    h("p", { class: "small" }, "If your browser does not show an install button:"),
    h("ul", null,
      h("li", null, h("b", null, "Chrome or Edge on a computer:"), " the install icon at the right of the address bar, or the menu ⋮ → ", h("b", null, "Cast, save and share → Install page as app"), " (Edge: … → Apps → Install this site as an app)."),
      h("li", null, h("b", null, "Android (Chrome):"), " menu ⋮ → ", h("b", null, "Install app"), " or ", h("b", null, "Add to Home screen"), "."),
      h("li", null, h("b", null, "iPhone and iPad (Safari):"), " ", h("b", null, "Share → Add to Home Screen"), "."),
      h("li", null, h("b", null, "Firefox on Android:"), " menu → ", h("b", null, "Install"), ".")));

  const refresh = () => {
    const ready = !!app.installPrompt;
    go.hidden = !ready;
    if (ready) { wait.hidden = true; help.hidden = true; }
  };
  const install = async () => {
    const prompt = app.installPrompt;
    if (!prompt) return;
    app.installPrompt = null; // a prompt can be used once
    go.hidden = true;
    prompt.prompt();
    try {
      const choice = await prompt.userChoice;
      if (choice?.outcome !== "accepted") help.hidden = false;
    } catch { help.hidden = false; }
  };
  const installed = () => {
    go.hidden = true; wait.hidden = true; help.hidden = true;
    text.replaceChildren(h("b", null, "Installed ✓"), " Open Learn Chinese from your apps or home screen.");
  };

  const ua = navigator.userAgent;
  const ios = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  let timer = null;
  if (isStandalone()) {
    text.replaceChildren(h("b", null, "The app is installed ✓"));
    wait.hidden = true;
  } else if (ios) {
    text.replaceChildren("In Safari, tap ", h("b", null, "Share"), ", then ", h("b", null, "Add to Home Screen"), ". It gets its own icon and works offline.");
    wait.hidden = true;
  } else {
    // Chrome and Edge offer installing once the service worker is ready; give them a few seconds.
    timer = setTimeout(() => { wait.hidden = true; if (!app.installPrompt) help.hidden = false; }, 6000);
  }
  refresh();
  window.addEventListener("install-available", refresh);
  window.addEventListener("app-installed", installed);

  root.append(h("div", { class: "install-page" }, h("div", { class: "install-card" },
    h("img", { src: "icons/icon-192.png", alt: "" }),
    h("h1", null, "Learn Chinese"),
    text, go, open, wait, help,
    h("p", { class: "tiny muted row", style: "gap:.375rem;justify-content:center" }, icon("lock", { size: 14 }), "Free, no account, no ads. Everything stays on your device."))));
  return () => {
    clearTimeout(timer);
    window.removeEventListener("install-available", refresh);
    window.removeEventListener("app-installed", installed);
  };
}

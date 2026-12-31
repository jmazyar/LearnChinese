// A tiny headless-Chrome driver over the DevTools protocol, with no dependencies (Node 22+:
// global fetch and WebSocket). Used by tests/smoke.mjs and for checking screens by hand.
//
//   import { serve, launch } from "./browser.mjs";
//   const server = await serve("web");                 // static server with the right MIME types
//   const browser = await launch();                     // CHROME env var or google-chrome/chromium
//   const page = await browser.page(server.url + "#/learn");
//   await page.waitFor("document.querySelector('.tab')");
//   await page.click(".tab:nth-child(2)");
//   await page.screenshot("/tmp/x.png");
//   console.log(page.errors);                            // console errors and uncaught exceptions
//   await browser.close(); server.close();

import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { createReadStream, statSync, writeFileSync, mkdtempSync, rmSync, existsSync } from "node:fs";
import { extname, join, resolve, normalize, sep } from "node:path";
import { tmpdir } from "node:os";

const MIME = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".webmanifest": "application/manifest+json",
  ".png": "image/png", ".webp": "image/webp", ".svg": "image/svg+xml", ".ico": "image/x-icon",
  ".mp3": "audio/mpeg", ".wasm": "application/wasm", ".woff2": "font/woff2", ".ttf": "font/ttf",
  ".txt": "text/plain; charset=utf-8", ".tsv": "text/tab-separated-values; charset=utf-8",
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Serves `dir` on a free localhost port; resolves to { url, close() }. */
export function serve(dir) {
  const rootDir = resolve(dir);
  const server = createServer((req, res) => {
    let path;
    try { path = decodeURIComponent(new URL(req.url, "http://x").pathname); } catch { path = "/\0"; }
    if (path.endsWith("/")) path += "index.html";
    const file = normalize(join(rootDir, path));
    if (!file.startsWith(rootDir + sep) || !existsSync(file) || statSync(file).isDirectory()) {
      res.writeHead(404, { "content-type": "text/plain" });
      res.end("Not found");
      return;
    }
    res.writeHead(200, { "content-type": MIME[extname(file)] || "application/octet-stream", "cache-control": "no-cache" });
    createReadStream(file).pipe(res);
  });
  return new Promise((ok) => server.listen(0, "127.0.0.1", () => ok({
    url: `http://127.0.0.1:${server.address().port}/`,
    close: () => server.close(),
  })));
}

function chromePath() {
  if (process.env.CHROME) return process.env.CHROME;
  for (const p of ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser"]) {
    if (existsSync(p)) return p;
  }
  throw new Error("No Chrome found: set CHROME to its path");
}

/** Starts headless Chrome; resolves to { page(url, opts), close() }. */
export async function launch({ width = 412, height = 860, scale = 2 } = {}) {
  const profile = mkdtempSync(join(tmpdir(), "lc-chrome-"));
  const proc = spawn(chromePath(), [
    "--headless", "--no-sandbox", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
    "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--autoplay-policy=no-user-gesture-required",
    "--disable-background-timer-throttling", `--window-size=${width},${height}`, "about:blank",
  ], { stdio: ["ignore", "ignore", "pipe"] });
  const wsUrl = await new Promise((ok, fail) => {
    let buffer = "";
    const timer = setTimeout(() => fail(new Error("Chrome did not start: " + buffer.slice(-500))), 20000);
    proc.stderr.on("data", (d) => {
      buffer += d;
      const m = /DevTools listening on (ws:\/\/\S+)/.exec(buffer);
      if (m) { clearTimeout(timer); ok(m[1]); }
    });
    proc.on("exit", (code) => fail(new Error("Chrome exited " + code + ": " + buffer.slice(-500))));
  });
  const httpBase = wsUrl.replace(/^ws:/, "http:").replace(/\/devtools\/browser\/.*$/, "");
  return {
    async page(url, opts = {}) {
      const target = await (await fetch(`${httpBase}/json/new?about:blank`, { method: "PUT" })).json();
      const page = await Page.connect(target.webSocketDebuggerUrl, { width, height, scale, ...opts });
      if (url) await page.goto(url);
      return page;
    },
    async close() {
      proc.kill("SIGKILL");
      await sleep(200);
      try { rmSync(profile, { recursive: true, force: true }); } catch { /* still in use */ }
    },
  };
}

class Page {
  static async connect(wsUrl, { width, height, scale, mobile = true }) {
    const ws = new WebSocket(wsUrl);
    await new Promise((ok, fail) => { ws.addEventListener("open", ok); ws.addEventListener("error", fail); });
    const page = new Page(ws);
    await page.send("Runtime.enable");
    await page.send("Page.enable");
    await page.send("Log.enable");
    await page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: scale, mobile });
    await page.send("Emulation.setTouchEmulationEnabled", { enabled: mobile });
    return page;
  }

  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    this.errors = [];
    this.logs = [];
    this.loaded = null;
    // A closed connection (Chrome crashed) fails every pending call instead of hanging.
    ws.addEventListener("close", () => {
      for (const { fail } of this.pending.values()) fail(new Error("DevTools connection closed"));
      this.pending.clear();
    });
    ws.addEventListener("message", (e) => {
      const m = JSON.parse(e.data);
      if (m.id && this.pending.has(m.id)) {
        const { ok, fail } = this.pending.get(m.id);
        this.pending.delete(m.id);
        if (m.error) fail(new Error(m.error.message + (m.error.data ? ": " + m.error.data : "")));
        else ok(m.result);
        return;
      }
      if (m.method === "Runtime.consoleAPICalled") {
        const text = m.params.args.map((a) => a.value ?? a.description ?? a.type).join(" ");
        this.logs.push(`[${m.params.type}] ${text}`);
        if (m.params.type === "error" || m.params.type === "assert") this.errors.push("console.error: " + text);
      } else if (m.method === "Runtime.exceptionThrown") {
        const d = m.params.exceptionDetails;
        this.errors.push("exception: " + (d.exception?.description || d.text) + ` (${d.url || ""}:${d.lineNumber})`);
      } else if (m.method === "Log.entryAdded") {
        const { level, text, url } = m.params.entry;
        this.logs.push(`[log:${level}] ${text} ${url || ""}`);
        // Missing generated files (no content build locally) are not errors of the app.
        if (level === "error" && !/generated\//.test(url || "") && !/favicon/.test(url || "")) this.errors.push(`log: ${text} ${url || ""}`);
      } else if (m.method === "Page.loadEventFired") {
        this.loaded?.();
      }
    });
  }

  /** Sends a DevTools command; rejects when Chrome does not answer within `timeout` ms. */
  send(method, params = {}, timeout = 60000) {
    return new Promise((ok, fail) => {
      const id = ++this.id;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        fail(new Error(`${method}: no answer within ${timeout} ms`));
      }, timeout);
      const done = (f) => (v) => { clearTimeout(timer); f(v); };
      this.pending.set(id, { ok: done(ok), fail: done(fail) });
      try { this.ws.send(JSON.stringify({ id, method, params })); } catch (e) { this.pending.get(id)?.fail(e); this.pending.delete(id); }
    });
  }

  async goto(url) {
    const loaded = new Promise((ok) => { this.loaded = ok; });
    await this.send("Page.navigate", { url });
    await Promise.race([loaded, sleep(15000)]);
  }

  /** Evaluates an expression (awaits promises); returns its JSON value. */
  async eval(expression, timeout = 30000) {
    const r = await this.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, timeout, userGesture: true }, timeout + 5000);
    if (r.exceptionDetails) throw new Error("eval failed: " + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
    return r.result.value;
  }

  /** Waits until `expression` is truthy; returns its value. */
  async waitFor(expression, timeout = 10000) {
    const end = Date.now() + timeout;
    for (;;) {
      let value;
      try { value = await this.eval(expression); } catch { value = null; }
      if (value) return value;
      if (Date.now() > end) throw new Error("Timed out waiting for: " + expression);
      await sleep(100);
    }
  }

  /** A real tap (touch events) at the centre of the first element matching `selector`. */
  async click(selector) {
    const box = await this.waitFor(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null;
      el.scrollIntoView({ block: "center" }); const r = el.getBoundingClientRect(); return r.width ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null; })()`);
    for (const type of ["mousePressed", "mouseReleased"]) {
      await this.send("Input.dispatchMouseEvent", { type, x: box.x, y: box.y, button: "left", clickCount: 1, pointerType: "mouse" });
    }
    await sleep(120);
  }

  /** A horizontal swipe across the middle of the screen (dx < 0: to the left). */
  async swipe(dx, y = 400, x0 = null) {
    const start = x0 ?? (dx < 0 ? 330 : 80);
    await this.send("Input.dispatchMouseEvent", { type: "mousePressed", x: start, y, button: "left", clickCount: 1 });
    for (let i = 1; i <= 6; i++) await this.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: start + (dx * i) / 6, y, button: "left" });
    await this.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: start + dx, y, button: "left", clickCount: 1 });
    await sleep(300);
  }

  /** Types text into the focused element. */
  async type(text) {
    await this.send("Input.insertText", { text });
    await sleep(100);
  }

  async screenshot(path) {
    const r = await this.send("Page.captureScreenshot", { format: "png" });
    writeFileSync(path, Buffer.from(r.data, "base64"));
    return path;
  }

  close() { this.ws.close(); }
}

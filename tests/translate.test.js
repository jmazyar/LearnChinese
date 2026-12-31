import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import vm from "node:vm";
import { createTranslator, TranslationCancelled } from "../web/js/translate.js";

const web = new URL("../web/", import.meta.url);
const workerUrl = new URL("js/translate-worker.js", web);
const filesUrl = new URL("generated/translate/", web);

/**
 * Runs translate-worker.js in its own context, like a browser worker: `fetch` and
 * `importScripts` read files from web/; messages it posts are collected.
 */
function loadWorker() {
  const posted = [];
  const listeners = [];
  const context = {
    location: { href: workerUrl.href },
    postMessage(message) { posted.push(message); for (const l of listeners) l(message); },
    close() { context.closed = true; },
    async fetch(url) {
      const file = new URL(url);
      if (!existsSync(file)) return new Response("missing", { status: 404 });
      const type = file.pathname.endsWith(".wasm") ? "application/wasm" : "application/octet-stream";
      return new Response(readFileSync(file), { headers: { "Content-Type": type } });
    },
    importScripts(...urls) {
      for (const url of urls) vm.runInContext(readFileSync(new URL(url), "utf8"), context, { filename: url });
    },
    TextDecoder, TextEncoder, URL, Response, console, performance, crypto, setTimeout, clearTimeout,
  };
  context.self = context;
  vm.createContext(context);
  vm.runInContext(readFileSync(workerUrl, "utf8"), context, { filename: workerUrl.href });
  const request = (message) => new Promise((resolve) => {
    listeners.push(function done(m) {
      if (m.id === message.id && ("result" in m || "error" in m)) { listeners.splice(listeners.indexOf(done), 1); resolve(m); }
    });
    context.onmessage({ data: message });
  });
  return { context, posted, request };
}

// ------------------------------------------------------------ worker helpers

test("lines are split with their whitespace and Chinese detection", () => {
  const { context: w } = loadWorker();
  const seg = w.splitSegments(["出口\n  EXIT 3 \r\n\n 请勿吸烟 "]);
  assert.equal(seg.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(seg[0])), [
    { lead: "", core: "出口", trail: "", translate: true },
    { lead: "  ", core: "EXIT 3", trail: " ", translate: false },
    { lead: "", core: "", trail: "", translate: false },
    { lead: " ", core: "请勿吸烟", trail: " ", translate: true },
  ]);
  assert.deepEqual(Array.from(w.pendingLines(seg)), ["出口", "请勿吸烟"]);
});

test("translations are put back line by line, keeping line breaks and non-Chinese lines", () => {
  const { context: w } = loadWorker();
  const seg = w.splitSegments(["出口\n  EXIT 3 \n\n 请勿吸烟 ", "", "你好"]);
  const out = w.joinSegments(seg, [" Exit ", "No smoking", "Hello"]);
  assert.deepEqual(Array.from(out), ["Exit\n  EXIT 3 \n\n No smoking ", "", "Hello"]);
});

test("batches keep lines whole and stay near the size limit", () => {
  const { context: w } = loadWorker();
  const lines = ["aaaa", "bb", "cccccc", "d", "eeeeeeeeeeee"];
  const groups = Array.from(w.batches(lines, 6), (g) => Array.from(g));
  assert.deepEqual(groups, [["aaaa", "bb"], ["cccccc"], ["d"], ["eeeeeeeeeeee"]]);
  assert.deepEqual(groups.flat(), lines);
});

test("texts without Chinese are answered without loading the engine", async () => {
  const { request, posted } = loadWorker();
  const reply = await request({ id: 1, type: "translate", texts: ["123\nABC", ""] });
  assert.deepEqual(Array.from(reply.result), ["123\nABC", ""]);
  assert.ok(!posted.some((m) => m.progress), "no loading expected");
});

// ------------------------------------------------------------ main-thread queue

/** A fake worker that answers translate requests by upper-casing, when `answer()` is called. */
function fakeWorkerFactory() {
  const workers = [];
  const factory = () => {
    const w = {
      sent: [], terminated: false, onmessage: null, onerror: null,
      postMessage(m) { if (this.terminated) throw new Error("terminated"); this.sent.push(m); },
      terminate() { this.terminated = true; },
      answer(fn = (m) => ({ result: m.type === "load" ? true : m.texts.map((t) => t.toUpperCase()) })) {
        const m = this.sent.filter((x) => x.type !== "release").shift();
        this.sent.splice(this.sent.indexOf(m), 1);
        this.onmessage({ data: { id: m.id, ...fn(m) } });
      },
    };
    workers.push(w);
    return w;
  };
  return { factory, workers };
}

const tick = () => new Promise((r) => setImmediate(r));

test("requests are sent one at a time, in order", async () => {
  const { factory, workers } = fakeWorkerFactory();
  const t = createTranslator({ createWorker: factory, supported: () => true, idleMs: 0 });
  assert.equal(t.state, "idle");
  const a = t.translate("a");
  const b = t.translateLines(["b", "c"]);
  assert.equal(workers.length, 1);
  assert.equal(workers[0].sent.length, 1, "only the first request is in flight");
  assert.equal(t.state, "loading");
  workers[0].answer();
  assert.equal(await a, "A");
  assert.equal(t.state, "ready");
  await tick();
  workers[0].answer();
  assert.deepEqual(await b, ["B", "C"]);
});

test("progress is reported to the request's callback", async () => {
  const { factory, workers } = fakeWorkerFactory();
  const t = createTranslator({ createWorker: factory, supported: () => true, idleMs: 0 });
  const seen = [];
  const p = t.translate("x", { onProgress: (stage, f) => seen.push([stage, f]) });
  const id = workers[0].sent[0].id;
  workers[0].onmessage({ data: { id, progress: { stage: "download", fraction: 0.5 } } });
  workers[0].onmessage({ data: { id, progress: { stage: "init", fraction: 1 } } });
  workers[0].answer();
  await p;
  assert.deepEqual(seen, [["download", 0.5], ["init", 1]]);
});

test("a newer request on the same channel cancels the waiting one", async () => {
  const { factory, workers } = fakeWorkerFactory();
  const t = createTranslator({ createWorker: factory, supported: () => true, idleMs: 0 });
  const first = t.translate("1", { channel: "camera" }); // in flight: not cancelled
  const stale = t.translate("2", { channel: "camera" });
  const other = t.translate("3", { channel: "other" });
  const latest = t.translate("4", { channel: "camera" });
  await assert.rejects(stale, TranslationCancelled);
  workers[0].answer(); assert.equal(await first, "1");
  await tick(); workers[0].answer(); assert.equal(await other, "3");
  await tick(); workers[0].answer(); assert.equal(await latest, "4");
});

test("errors reject the request and replace the worker; so does a crash", async () => {
  const { factory, workers } = fakeWorkerFactory();
  const t = createTranslator({ createWorker: factory, supported: () => true, idleMs: 0 });
  const bad = t.translate("x");
  workers[0].answer(() => ({ error: "boom" }));
  await assert.rejects(bad, /boom/);
  assert.equal(t.state, "error");
  assert.ok(workers[0].terminated, "a failed engine may be broken: its worker is dropped");
  const crash = t.translate("y");
  const after = t.translate("z");
  assert.equal(workers.length, 2, "the next request starts a new worker");
  workers[1].onerror({ message: "out of memory" });
  await assert.rejects(crash, /out of memory/);
  assert.ok(workers[1].terminated);
  assert.equal(workers.length, 3, "waiting requests start another worker");
  workers[2].answer();
  assert.equal(await after, "Z");
});

test("a request fails when the worker stops answering, and the next one starts afresh", async () => {
  const { factory, workers } = fakeWorkerFactory();
  const t = createTranslator({ createWorker: factory, supported: () => true, idleMs: 0, stallMs: 30 });
  const slow = t.translate("a");
  const id = workers[0].sent[0].id;
  await new Promise((r) => setTimeout(r, 20));
  workers[0].onmessage({ data: { id, progress: { stage: "download", fraction: 0.1 } } }); // activity resets the watchdog
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(!workers[0].terminated);
  await assert.rejects(slow, /stopped responding/);
  assert.ok(workers[0].terminated);
  const next = t.translate("b");
  workers[1].answer();
  assert.equal(await next, "B");
  t.release();
});

test("the worker is dropped after the idle time and recreated on demand", async () => {
  const { factory, workers } = fakeWorkerFactory();
  const t = createTranslator({ createWorker: factory, supported: () => true, idleMs: 20 });
  const p = t.translate("a"); workers[0].answer(); await p;
  await new Promise((r) => setTimeout(r, 60));
  assert.ok(workers[0].terminated);
  assert.equal(t.state, "idle");
  const q = t.translate("b");
  assert.equal(workers.length, 2);
  workers[1].answer();
  assert.equal(await q, "B");
  t.release();
});

test("release cancels waiting requests", async () => {
  const { factory } = fakeWorkerFactory();
  const t = createTranslator({ createWorker: factory, supported: () => true, idleMs: 0 });
  const a = t.translate("a");
  const b = t.translate("b");
  t.release();
  await assert.rejects(a, TranslationCancelled);
  await assert.rejects(b, TranslationCancelled);
  assert.equal(t.state, "idle");
});

test("unsupported browsers get a clear error", async () => {
  const t = createTranslator({ createWorker: () => assert.fail("no worker"), supported: () => false });
  await assert.rejects(t.translate("你好"), /not supported/);
});

// ------------------------------------------------------------ real engine (needs the downloaded files)

const engineFiles = ["bergamot-translator.js", "bergamot-translator.wasm", "model.zhen.intgemm.alphas.bin",
  "lex.50.50.zhen.s2t.bin", "vocab.zhen.spm"];
const haveEngine = engineFiles.every((f) => existsSync(new URL(f, filesUrl)));

test("the real engine translates Chinese to English", { skip: !haveEngine && "web/generated/translate not present", timeout: 120000 }, async () => {
  const { request, posted } = loadWorker();
  const reply = await request({ id: 1, type: "translate", texts: ["请问火车站怎么走？", "请勿吸烟\n\n谢谢你的帮助", "OK"] });
  assert.equal(reply.error, undefined, reply.error);
  const [station, sign, ok] = Array.from(reply.result);
  assert.match(station, /train station/i);
  const lines = sign.split("\n");
  assert.equal(lines.length, 3, `line breaks kept: ${JSON.stringify(sign)}`);
  assert.match(lines[0], /smok/i);
  assert.equal(lines[1], "");
  assert.match(lines[2], /thank/i);
  assert.equal(ok, "OK");
  const stages = new Set(posted.filter((m) => m.progress).map((m) => m.progress.stage));
  assert.ok(stages.has("download") && stages.has("init"), `progress stages: ${[...stages]}`);
  const again = await request({ id: 2, type: "translate", texts: ["你好"] });
  assert.match(again.result[0], /hello|hi/i);
});

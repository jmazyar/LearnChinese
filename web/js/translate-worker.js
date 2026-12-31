/*
 * Offline Chinese -> English translation worker (classic worker, not a module).
 *
 * Runs Firefox's Bergamot engine (Marian NMT compiled to WebAssembly, MPL-2.0) with
 * Mozilla's zh-Hans -> en model. Everything is loaded lazily on the first request and
 * kept until the page terminates the worker (the only way to give wasm memory back).
 *
 * Messages in:
 *   { id, type: "load" }                       load the engine now (warm-up)
 *   { id, type: "translate", texts: string[] } translate each text; line breaks are kept
 *   { type: "release" }                        free the engine and close the worker
 * Messages out:
 *   { id, progress: { stage, fraction } }      stage: "download" | "init" | "translate"
 *   { id, result }                             result: string[] for "translate", true for "load"
 *   { id, error }                              error: message string
 */
"use strict";

// The runtime files live in <site>/generated/translate/, the worker in <site>/js/.
const FILES_BASE = new URL("../generated/translate/", self.location.href).href;
const FILES = {
  glue: "bergamot-translator.js",
  wasm: "bergamot-translator.wasm",
  model: "model.zhen.intgemm.alphas.bin",
  lex: "lex.50.50.zhen.s2t.bin",
  vocab: "vocab.zhen.spm",
};
// Expected sizes, only used for download progress when a response has no Content-Length.
const SIZES = { model: 43977787, lex: 9219192, vocab: 1359697 };

// Engine settings (same as Firefox's translations engine for the "base-memory" models).
const ENGINE_CONFIG = {
  "beam-size": "1",
  normalize: "1.0",
  "word-penalty": "0",
  "max-length-break": "128",
  "mini-batch-words": "1024",
  workspace: "128",
  "max-length-factor": "2.0",
  "skip-cost": "true",
  "cpu-threads": "0",
  quiet: "true",
  "quiet-translation": "true",
  "gemm-precision": "int8shiftAlphaAll",
  alignment: "soft",
};
// Lines sent to the engine per call, so long texts report progress between calls.
const BATCH_CHARS = 1500;

const HAN = /\p{Script=Han}/u;

/**
 * Splits texts into translatable segments. Every text becomes one entry per line;
 * a line is { lead, core, trail, translate } where lead/trail is the whitespace
 * around the line and translate says whether the line has Chinese in it (lines
 * without Han characters, such as numbers or Latin text, are passed through as is).
 */
function splitSegments(texts) {
  return texts.map((text) =>
    String(text ?? "").split(/\r\n|\r|\n/).map((line) => {
      const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(line);
      const core = m[2];
      return { lead: m[1], core, trail: m[3], translate: HAN.test(core) };
    }),
  );
}

/** The lines (strings) of the segments that need the engine, in order. */
function pendingLines(segmented) {
  const out = [];
  for (const lines of segmented) for (const l of lines) if (l.translate) out.push(l.core);
  return out;
}

/** Rebuilds one string per text from the segments and the engine output (in pendingLines order). */
function joinSegments(segmented, translated) {
  let i = 0;
  return segmented.map((lines) =>
    lines.map((l) => l.lead + (l.translate ? String(translated[i++] ?? "").trim() : l.core) + l.trail).join("\n"),
  );
}

/** Groups strings into batches of about maxChars characters (each string stays whole). */
function batches(lines, maxChars) {
  const out = [];
  let cur = [], size = 0;
  for (const line of lines) {
    if (cur.length && size + line.length > maxChars) { out.push(cur); cur = []; size = 0; }
    cur.push(line);
    size += line.length;
  }
  if (cur.length) out.push(cur);
  return out;
}

// ---------------------------------------------------------------- engine

let enginePromise = null; // Promise<{ bergamot, service, model }>

function post(message) { self.postMessage(message); }

async function fetchOk(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Could not download ${url.slice(FILES_BASE.length) || url} (HTTP ${res.status})`);
  return res;
}

/** Downloads the model files, reporting combined progress. */
async function downloadModelFiles(onFraction) {
  const keys = ["model", "lex", "vocab"];
  const total = keys.reduce((s, k) => s + SIZES[k], 0);
  const loaded = Object.fromEntries(keys.map((k) => [k, 0]));
  let reported = -1;
  const report = () => { // at most every 1%
    const fraction = Math.min(1, keys.reduce((s, k) => s + loaded[k], 0) / total);
    if (fraction - reported >= 0.01 || (fraction === 1 && reported < 1)) { reported = fraction; onFraction(fraction); }
  };
  const read = async (key) => {
    const res = await fetchOk(FILES_BASE + FILES[key]);
    const length = Number(res.headers.get("Content-Length")) || SIZES[key];
    if (!res.body || !res.body.getReader) {
      const buf = new Uint8Array(await res.arrayBuffer());
      loaded[key] = length; report();
      return buf;
    }
    const reader = res.body.getReader();
    let buf = new Uint8Array(length), size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (size + value.length > buf.length) { // more than announced: grow
        const bigger = new Uint8Array(Math.max(buf.length * 2, size + value.length));
        bigger.set(buf.subarray(0, size));
        buf = bigger;
      }
      buf.set(value, size);
      size += value.length;
      loaded[key] = Math.min(size, length); report();
    }
    return size === buf.length ? buf : buf.slice(0, size);
  };
  const [model, lex, vocab] = await Promise.all(keys.map(read));
  return { model, lex, vocab };
}

/** Starts the Bergamot wasm runtime. */
function startRuntime() {
  if (typeof self.loadBergamot !== "function") importScripts(FILES_BASE + FILES.glue);
  return new Promise((resolve, reject) => {
    const wasmUrl = FILES_BASE + FILES.wasm;
    const Module = {
      INITIAL_MEMORY: 41943040,
      print() {},
      printErr() {},
      onAbort(what) { reject(new Error("Translation engine aborted: " + what)); },
      onRuntimeInitialized() { resolve(Module); },
      instantiateWasm(imports, receive) {
        (async () => {
          let result;
          const res = await fetchOk(wasmUrl);
          const streaming = typeof WebAssembly.instantiateStreaming === "function" &&
            (res.headers.get("Content-Type") || "").startsWith("application/wasm");
          if (streaming) result = await WebAssembly.instantiateStreaming(res, imports);
          else result = await WebAssembly.instantiate(await res.arrayBuffer(), imports);
          receive(result.instance, result.module);
        })().catch(reject);
        return {}; // async instantiation
      },
    };
    self.loadBergamot(Module);
  });
}

async function loadEngine(id) {
  const progress = (stage, fraction) => post({ id, progress: { stage, fraction } });
  progress("download", 0);
  const [bergamot, files] = await Promise.all([startRuntime(), downloadModelFiles((f) => progress("download", f))]);
  progress("init", 0);

  const aligned = (bytes, alignment) => {
    const mem = new bergamot.AlignedMemory(bytes.byteLength, alignment);
    mem.getByteArrayView().set(bytes);
    return mem;
  };
  const config = "\n" + Object.entries(ENGINE_CONFIG).map(([k, v]) => `${k}: ${v}\n`).join("");
  const vocabs = new bergamot.AlignedMemoryList();
  vocabs.push_back(aligned(files.vocab, 64));
  const model = new bergamot.TranslationModel(
    "zh", "en", config, aligned(files.model, 256), aligned(files.lex, 64), vocabs, null,
  );
  const service = new bergamot.BlockingService({ cacheSize: 0 });
  progress("init", 1);
  return { bergamot, service, model };
}

function engine(id) {
  if (!enginePromise) {
    enginePromise = loadEngine(id);
    enginePromise.catch(() => { enginePromise = null; }); // allow a retry
  }
  return enginePromise;
}

function translateBatch({ bergamot, service, model }, lines) {
  const messages = new bergamot.VectorString();
  const options = new bergamot.VectorResponseOptions();
  let responses = null;
  try {
    for (const line of lines) {
      messages.push_back(line);
      options.push_back({ qualityScores: false, alignment: true, html: false });
    }
    responses = service.translate(model, messages, options);
    const out = [];
    for (let i = 0; i < lines.length; i++) out.push(responses.get(i).getTranslatedText());
    return out;
  } finally {
    messages.delete();
    options.delete();
    if (responses) responses.delete();
  }
}

async function translateTexts(id, texts) {
  const segmented = splitSegments(texts);
  const lines = pendingLines(segmented);
  if (!lines.length) return joinSegments(segmented, []);
  const eng = await engine(id);
  const groups = batches(lines, BATCH_CHARS);
  const translated = [];
  for (let g = 0; g < groups.length; g++) {
    if (groups.length > 1) post({ id, progress: { stage: "translate", fraction: g / groups.length } });
    translated.push(...translateBatch(eng, groups[g]));
  }
  return joinSegments(segmented, translated);
}

// Requests are handled one at a time, in order.
let chain = Promise.resolve();

self.onmessage = (event) => {
  const msg = event.data || {};
  if (msg.type === "release") {
    chain = chain.then(async () => {
      try {
        const eng = await enginePromise;
        if (eng) { eng.model.delete(); eng.service.delete(); }
      } catch { /* nothing to free */ }
      enginePromise = null;
      self.close();
    });
    return;
  }
  chain = chain.then(async () => {
    try {
      if (msg.type === "load") { await engine(msg.id); post({ id: msg.id, result: true }); }
      else if (msg.type === "translate") post({ id: msg.id, result: await translateTexts(msg.id, msg.texts || []) });
      else post({ id: msg.id, error: `Unknown request type: ${msg.type}` });
    } catch (e) {
      post({ id: msg.id, error: String((e && e.message) || e) });
    }
  });
};

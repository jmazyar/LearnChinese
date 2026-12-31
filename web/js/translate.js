// Offline Chinese -> English translation (main-thread API).
//
// The engine (Firefox's Bergamot, WebAssembly) runs in web/js/translate-worker.js and
// loads ~60 MB of files from generated/translate/ on first use. The worker is created on
// demand and terminated after a few idle minutes, because wasm memory can only be given
// back by dropping the whole worker (phones, iPhones above all, are tight on memory).

/** Idle time after which the worker (and its ~300 MB of memory) is dropped. */
export const IDLE_MS = 3 * 60 * 1000;
/**
 * A request fails when the worker has sent nothing for this long: on iPhones a worker that runs
 * out of memory can disappear without an error event, which would leave the request waiting.
 */
export const STALL_MS = 2 * 60 * 1000;

// Smallest module using a SIMD instruction (from wasm-feature-detect).
const SIMD_PROBE = new Uint8Array([
  0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11,
]);

/** Whether this browser can run the engine: workers, WebAssembly SIMD and Intl.Segmenter. */
export function isSupported() {
  try {
    return typeof Worker === "function" &&
      typeof WebAssembly === "object" && WebAssembly.validate(SIMD_PROBE) &&
      typeof Intl === "object" && typeof Intl.Segmenter === "function";
  } catch {
    return false;
  }
}

/** Error used to reject a request that was replaced by a newer one on the same channel. */
export class TranslationCancelled extends Error {
  constructor() {
    super("Translation replaced by a newer request");
    this.name = "AbortError";
  }
}

/**
 * Creates a translator. `createWorker` makes the worker (tests pass a fake); requests
 * are queued and sent to it one at a time.
 */
export function createTranslator({
  createWorker = () => new Worker(new URL("./translate-worker.js", import.meta.url)),
  idleMs = IDLE_MS,
  stallMs = STALL_MS,
  supported = isSupported,
} = {}) {
  let worker = null;
  let state = "idle"; // "idle" | "loading" | "ready" | "error"
  let loaded = false; // the current worker has the engine in memory
  let nextId = 1;
  let current = null; // the request the worker is working on
  const queue = []; // requests waiting for the worker
  let idleTimer = null;
  let stallTimer = null;

  /** (Re)starts the watchdog of the request in flight; stops it when there is none. */
  function watch() {
    if (stallTimer !== null) { clearTimeout(stallTimer); stallTimer = null; }
    if (current && stallMs > 0 && Number.isFinite(stallMs)) {
      stallTimer = setTimeout(() => { stallTimer = null; onCrash({ message: "it stopped responding" }); }, stallMs);
    }
  }

  function stopIdleTimer() {
    if (idleTimer !== null) { clearTimeout(idleTimer); idleTimer = null; }
  }

  function startIdleTimer() {
    stopIdleTimer();
    if (idleMs > 0 && Number.isFinite(idleMs)) idleTimer = setTimeout(() => { idleTimer = null; release(); }, idleMs);
  }

  function dropWorker() {
    if (!worker) return;
    const w = worker;
    worker = null;
    loaded = false;
    w.onmessage = w.onerror = w.onmessageerror = null;
    try { w.terminate(); } catch { /* already gone */ }
  }

  function fail(request, error) {
    request.reject(error instanceof Error ? error : new Error(String(error)));
  }

  function onMessage(event) {
    const msg = event.data || {};
    const request = current;
    if (!request || msg.id !== request.id) return;
    watch();
    if (msg.progress) {
      if (msg.progress.stage !== "translate") state = "loading";
      try { request.onProgress?.(msg.progress.stage, msg.progress.fraction); } catch { /* caller's bug */ }
      return;
    }
    current = null;
    watch();
    if ("error" in msg) {
      // After a failure the engine may be unusable (a wasm abort or out of memory leaves it
      // broken): drop the worker, so the next request starts over with a fresh one.
      dropWorker();
      state = "error";
      fail(request, new Error(msg.error));
    } else {
      loaded = true;
      state = "ready";
      request.resolve(msg.result);
    }
    pump();
  }

  function onCrash(event) {
    event?.preventDefault?.();
    const error = new Error("Translation engine stopped: " + (event?.message || "worker error (out of memory?)"));
    dropWorker();
    state = "error";
    const request = current;
    current = null;
    watch();
    if (request) fail(request, error);
    pump(); // waiting requests start a fresh worker
  }

  function ensureWorker() {
    if (worker) return worker;
    worker = createWorker();
    loaded = false;
    worker.onmessage = onMessage;
    worker.onerror = onCrash;
    worker.onmessageerror = onCrash;
    return worker;
  }

  function pump() {
    if (current) return;
    const request = queue.shift();
    if (!request) { startIdleTimer(); return; }
    stopIdleTimer();
    current = request;
    if (!loaded) state = "loading";
    try {
      ensureWorker().postMessage(request.message);
      watch();
    } catch (e) {
      current = null;
      watch();
      dropWorker();
      state = "error";
      fail(request, e);
      pump();
    }
  }

  function enqueue(message, { onProgress, channel } = {}) {
    if (!supported()) return Promise.reject(new Error("Offline translation is not supported in this browser"));
    if (channel !== undefined) {
      // A newer request replaces the waiting (not yet started) ones on the same channel.
      for (let i = queue.length - 1; i >= 0; i--) {
        if (queue[i].channel === channel) queue.splice(i, 1)[0].reject(new TranslationCancelled());
      }
    }
    return new Promise((resolve, reject) => {
      const id = nextId++;
      queue.push({ id, message: { ...message, id }, onProgress, channel, resolve, reject });
      pump();
    });
  }

  function release() {
    stopIdleTimer();
    const error = new TranslationCancelled();
    for (const request of queue.splice(0)) request.reject(error);
    if (current) { const request = current; current = null; request.reject(error); }
    watch();
    dropWorker();
    state = "idle";
  }

  return {
    isSupported: () => supported(),

    /** Translates a text; line breaks are kept (each line is translated on its own). */
    async translate(text, options = {}) {
      const [out] = await enqueue({ type: "translate", texts: [String(text ?? "")] }, options);
      return out;
    },

    /** Translates each string of `lines`; returns the translations in the same order. */
    async translateLines(lines, options = {}) {
      if (!lines.length) return [];
      return enqueue({ type: "translate", texts: lines.map((l) => String(l ?? "")) }, options);
    },

    /** Loads the engine now, so the first translation is fast. */
    async warmUp(options = {}) {
      await enqueue({ type: "load" }, options);
    },

    /** Cancels everything and frees the engine's memory; it is reloaded on the next request. */
    release,

    get state() { return state; },
  };
}

/** The app's translator. */
export const Translator = createTranslator();

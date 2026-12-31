// Main-thread API of the offline Chinese text recognition (see ocr-worker.js).
// No DOM access at module top level, so node --test can import ocrLinesToText.
//
//   if (Ocr.isSupported()) {
//     const { width, height, lines } = await Ocr.recognize(file, { onProgress: (stage, f) => ... });
//     // lines: [{ text, score, box: [[x, y] x4] }] in the coordinates of a width x height image
//   }

/** The long side images are scaled down to before recognition. */
export const OCR_MAX_SIDE = 2000;

// A tiny module using a SIMD instruction (from wasm-feature-detect).
const SIMD_PROBE = [0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11];

/** The worker (and its models' memory) is dropped after this long without requests. */
export const OCR_IDLE_MS = 3 * 60 * 1000;
/** A request fails when the worker has sent nothing for this long (on iPhones a worker that runs
 * out of memory can die without an error event). */
export const OCR_STALL_MS = 60 * 1000;

let worker = null;
let nextId = 1;
const pending = new Map(); // id -> {resolve, reject, onProgress}
let idleTimer = null;
let stallTimer = null;

/** Restarts the idle or stall timer after any activity. */
function touch() {
  clearTimeout(idleTimer);
  clearTimeout(stallTimer);
  idleTimer = stallTimer = null;
  if (!worker) return;
  if (pending.size) {
    stallTimer = setTimeout(() => dropWorker(new Error("Text recognition stopped responding.")), OCR_STALL_MS);
  } else {
    idleTimer = setTimeout(() => dropWorker(null), OCR_IDLE_MS);
  }
}

/**
 * Terminates the worker (the only way to give its wasm memory back, and to recover from a wasm
 * abort or out-of-memory) and rejects the waiting requests with `error`. The next request starts
 * a fresh worker.
 */
function dropWorker(error) {
  if (worker) {
    worker.onmessage = worker.onerror = worker.onmessageerror = null;
    worker.terminate();
    worker = null;
  }
  const waiting = [...pending.values()];
  pending.clear();
  touch();
  for (const p of waiting) p.reject(error ?? new Error("Text recognition was stopped."));
}

function getWorker() {
  if (worker) return worker;
  worker = new Worker(new URL("./ocr-worker.js", import.meta.url), { type: "module" });
  worker.onmessage = (event) => {
    const msg = event.data ?? {};
    touch();
    if (msg.type === "progress") {
      for (const p of pending.values()) {
        try {
          p.onProgress?.(msg.stage, msg.fraction);
        } catch (error) {
          console.error(error);
        }
      }
      return;
    }
    const p = pending.get(msg.id);
    if (!p) return;
    pending.delete(msg.id);
    if (msg.error) {
      // The engine may be broken (wasm abort, out of memory): start over on the next request.
      const error = new Error(msg.error);
      p.reject(error);
      dropWorker(error);
    } else {
      p.resolve(msg.result);
      touch();
    }
  };
  worker.onerror = worker.onmessageerror = (event) => {
    event?.preventDefault?.();
    dropWorker(new Error(event?.message || "The text recognition worker failed to start."));
  };
  return worker;
}

function request(message, transfer = [], onProgress) {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject, onProgress });
    try {
      getWorker().postMessage({ id, ...message }, transfer);
    } catch (error) {
      pending.delete(id);
      reject(error);
    }
    touch();
  });
}

let offscreen2d = null;
const canOffscreen2d = () => {
  if (offscreen2d === null) {
    try {
      offscreen2d = typeof OffscreenCanvas !== "undefined" && !!new OffscreenCanvas(1, 1).getContext("2d");
    } catch {
      offscreen2d = false;
    }
  }
  return offscreen2d;
};

/** Frees a canvas's pixels now (iOS Safari limits the total canvas memory, and collects late). */
const freeCanvas = (canvas) => { canvas.width = canvas.height = 0; };

function sourceSize(source) {
  if (typeof HTMLVideoElement !== "undefined" && source instanceof HTMLVideoElement) return [source.videoWidth, source.videoHeight];
  if (typeof HTMLImageElement !== "undefined" && source instanceof HTMLImageElement) return [source.naturalWidth, source.naturalHeight];
  return [source.width, source.height];
}

/** Decodes any supported source to an ImageBitmap that the caller owns (and may transfer). */
async function toBitmap(source) {
  if (typeof Blob !== "undefined" && source instanceof Blob) {
    try {
      return await createImageBitmap(source, { imageOrientation: "from-image" });
    } catch (error) {
      // Older engines reject the option value; their default already follows EXIF.
      if (!(error instanceof TypeError)) throw error;
      return createImageBitmap(source);
    }
  }
  if (typeof HTMLImageElement !== "undefined" && source instanceof HTMLImageElement && !source.complete) await source.decode();
  return createImageBitmap(source); // a copy, also for an ImageBitmap the caller keeps
}

/** Scales `bitmap` down so its long side is at most `maxSide`; closes it when a new one is made. */
async function downscale(bitmap, maxSide) {
  const w = bitmap.width, h = bitmap.height;
  const scale = Math.min(1, maxSide / Math.max(w, h));
  if (scale >= 1) return bitmap;
  const tw = Math.max(1, Math.round(w * scale)), th = Math.max(1, Math.round(h * scale));
  try {
    const small = await createImageBitmap(bitmap, { resizeWidth: tw, resizeHeight: th, resizeQuality: "high" });
    if (small.width === tw && small.height === th) {
      bitmap.close();
      return small;
    }
    small.close(); // resize options ignored
  } catch {
    // Not supported: draw it smaller below.
  }
  const canvas = makeCanvas(tw, th);
  const ctx = canvas.getContext("2d");
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bitmap, 0, 0, tw, th);
  bitmap.close();
  try {
    return await createImageBitmap(canvas);
  } finally {
    freeCanvas(canvas);
  }
}

function makeCanvas(w, h) {
  if (canOffscreen2d()) return new OffscreenCanvas(w, h);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  return canvas;
}

/** RGBA pixels of a bitmap, read on this thread (for workers without OffscreenCanvas). */
function bitmapPixels(bitmap) {
  const canvas = makeCanvas(bitmap.width, bitmap.height);
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(bitmap, 0, 0);
  const { data } = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
  const out = { width: bitmap.width, height: bitmap.height, data };
  bitmap.close();
  freeCanvas(canvas);
  return out;
}

export const Ocr = Object.freeze({
  /** Whether this browser can run the recognizer (module workers, WebAssembly with SIMD). */
  isSupported() {
    try {
      return typeof Worker !== "undefined" && typeof WebAssembly === "object" &&
        typeof createImageBitmap === "function" && WebAssembly.validate(new Uint8Array(SIMD_PROBE));
    } catch {
      return false;
    }
  },

  /**
   * Recognizes the text in an image. The image is scaled down to at most `maxSide` px on its
   * long side (EXIF orientation applied); boxes are in the coordinates of the returned
   * `width` x `height`. `onProgress(stage, fraction)`: "download" and "init" (first use only),
   * then "detect" and "recognize".
   * @returns {Promise<{width: number, height: number, lines: {text: string, score: number, box: number[][]}[], timings: {detMs: number, recMs: number}}>}
   */
  async recognize(source, { onProgress, maxSide = OCR_MAX_SIDE } = {}) {
    if (!source) throw new Error("No image to read.");
    const [sw, sh] = sourceSize(source);
    if (!(typeof Blob !== "undefined" && source instanceof Blob) && (!sw || !sh)) throw new Error("The image has no pixels yet.");
    const bitmap = await downscale(await toBitmap(source), maxSide);
    if (canOffscreen2d()) {
      try {
        return await request({ type: "recognize", bitmap }, [bitmap], onProgress);
      } finally {
        bitmap.close(); // no-op once transferred; frees it if posting failed
      }
    }
    const pixels = bitmapPixels(bitmap);
    return request({ type: "recognize", bitmap: pixels }, [pixels.data.buffer], onProgress);
  },

  /** Downloads and initializes the models in the background, so the first recognize() is quick. */
  async warmUp({ onProgress } = {}) {
    await request({ type: "warmup" }, [], onProgress);
  },

  /** Frees the models and the worker (the next request loads them again). */
  release() {
    dropWorker(new Error("Text recognition was stopped."));
  },
});

const HAN_EDGE = /[\u2e80-\u9fff\uf900-\ufaff\u3000-\u303f\uff00-\uffef]/u;

/**
 * Joins recognized lines (already in reading order) into text: boxes that share a row are
 * joined on one line (with a space between non-Chinese neighbours), rows by newlines.
 */
export function ocrLinesToText(lines) {
  let text = "";
  let prev = null;
  for (const line of lines ?? []) {
    const t = String(line.text ?? "").trim();
    if (!t) continue;
    if (prev && !(prev.box && line.box)) text += "\n";
    else if (prev) {
      const ys = (b) => b.map((p) => p[1]);
      const pTop = Math.min(...ys(prev.box)), pBottom = Math.max(...ys(prev.box));
      const top = Math.min(...ys(line.box)), bottom = Math.max(...ys(line.box));
      const pc = (pTop + pBottom) / 2, c = (top + bottom) / 2;
      const sameRow = c > pTop && c < pBottom && pc > top && pc < bottom;
      if (!sameRow) text += "\n";
      else if (!(HAN_EDGE.test(text.at(-1)) && HAN_EDGE.test(t[0]))) text += " ";
    }
    text += t;
    prev = line;
  }
  return text;
}

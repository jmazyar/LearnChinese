// Offline Chinese text recognition (PaddleOCR PP-OCRv6 tiny, ONNX) in a module worker.
//
// Pipeline: detection (DB text-region map) -> boxes -> upright crops -> recognition (CTC).
// The models and onnxruntime-web (plain WASM, one thread: GitHub Pages cannot enable
// SharedArrayBuffer) are loaded lazily on the first request and kept for reuse.
//
// Messages in:  {id, type: "recognize", bitmap: ImageBitmap | {width, height, data: Uint8ClampedArray}}
//               {id, type: "warmup"}   loads everything, answers {id, result: true}
//               (to free the memory the page terminates the worker: wasm memory can't shrink)
// Messages out: {id, result} | {id, error} | {type: "progress", stage, fraction}
//               stages: "download" (fraction of bytes), "init", "detect", "recognize" (fraction of lines)
//
// Everything above the "Worker" section is pure (no DOM, no worker globals) and exported,
// so node --test can import this file: the message handler is only installed inside a worker.

// ---------------------------------------------------------------------------------------------
// Parameters
// ---------------------------------------------------------------------------------------------

export const OcrParams = Object.freeze({
  detLimitSide: 960, // the longest side of the detection input
  detMean: [0.485, 0.456, 0.406], // applied to the B, G, R planes in this order
  detStd: [0.229, 0.224, 0.225],
  thresh: 0.2, // a pixel is text when its probability is above this
  boxThresh: 0.4, // a region is kept when its mean probability is at least this
  unclipRatio: 1.4,
  maxCandidates: 3000,
  minSize: 3,
  useDilation: false,
  recHeight: 48,
  recMinWidth: 320,
  recBatch: 8,
  recScoreThresh: 0.5,
  lineYThreshold: 10, // boxes whose tops differ less than this (px) are on the same line
});

// ---------------------------------------------------------------------------------------------
// Resize math
// ---------------------------------------------------------------------------------------------

/** Detection input size: the longest side at most `limit`, each side a multiple of 32 (min 32). */
export function detInputSize(width, height, limit = OcrParams.detLimitSide) {
  const ratio = Math.max(width, height) > limit ? limit / Math.max(width, height) : 1;
  const round32 = (v) => Math.max(32, Math.round(Math.trunc(v * ratio) / 32) * 32);
  return { width: round32(width), height: round32(height) };
}

/**
 * Recognition input width for a batch whose widest crop has aspect ratio `maxWhRatio`
 * (at least 320/48), and the width one crop of `cropW` x `cropH` is resized to (rest is padding).
 */
export function recInputWidth(cropW, cropH, maxWhRatio, imgH = OcrParams.recHeight) {
  const imgW = Math.trunc(imgH * Math.max(maxWhRatio, OcrParams.recMinWidth / imgH));
  const ratio = cropW / Math.max(cropH, 1);
  const resizedW = Math.max(1, Math.min(Math.ceil(imgH * ratio), imgW));
  return { imgW, resizedW };
}

/** The size an image is scaled to so that its longest side is at most `maxSide`. */
export function fitSize(width, height, maxSide) {
  const scale = Math.min(1, maxSide / Math.max(width, height, 1));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)), scale };
}

// ---------------------------------------------------------------------------------------------
// Pixels: RGBA -> normalized BGR planes, bilinear resize, perspective crop
// ---------------------------------------------------------------------------------------------

/**
 * Writes an RGBA image (w x h) into `out` (Float32Array, CHW) as B, G, R planes, normalized
 * (v/255 - mean[c]) / std[c]. `out` may be wider than the image (`outW`); `offset` is where
 * the planes of this image start (for batches).
 */
export function rgbaToBgrPlanes(rgba, w, h, mean, std, out, offset = 0, outW = w, outH = h) {
  const plane = outW * outH;
  const s0 = 1 / (255 * std[0]), s1 = 1 / (255 * std[1]), s2 = 1 / (255 * std[2]);
  const m0 = mean[0] / std[0], m1 = mean[1] / std[1], m2 = mean[2] / std[2];
  for (let y = 0; y < h; y++) {
    let src = y * w * 4;
    let dst = offset + y * outW;
    for (let x = 0; x < w; x++, src += 4, dst++) {
      out[dst] = rgba[src + 2] * s0 - m0; // B
      out[dst + plane] = rgba[src + 1] * s1 - m1; // G
      out[dst + 2 * plane] = rgba[src] * s2 - m2; // R
    }
  }
  return out;
}

/** Bilinear resize of an RGBA image (half-pixel centers, like OpenCV INTER_LINEAR). */
export function resizeRgba(src, sw, sh, dw, dh) {
  const out = new Uint8ClampedArray(dw * dh * 4);
  const fx = sw / dw, fy = sh / dh;
  for (let y = 0; y < dh; y++) {
    const sy = Math.min(Math.max((y + 0.5) * fy - 0.5, 0), sh - 1);
    const y0 = Math.floor(sy), y1 = Math.min(y0 + 1, sh - 1), wy = sy - y0;
    for (let x = 0; x < dw; x++) {
      const sx = Math.min(Math.max((x + 0.5) * fx - 0.5, 0), sw - 1);
      const x0 = Math.floor(sx), x1 = Math.min(x0 + 1, sw - 1), wx = sx - x0;
      const a = (y0 * sw + x0) * 4, b = (y0 * sw + x1) * 4, c = (y1 * sw + x0) * 4, d = (y1 * sw + x1) * 4;
      const o = (y * dw + x) * 4;
      for (let k = 0; k < 4; k++) {
        const top = src[a + k] + (src[b + k] - src[a + k]) * wx;
        const bottom = src[c + k] + (src[d + k] - src[c + k]) * wx;
        out[o + k] = top + (bottom - top) * wy;
      }
    }
  }
  return out;
}

/**
 * The coefficients [a, b, c, d, e, f, g, h] of the projective map from the unit square to the
 * quadrilateral `quad` ((0,0)->q0, (1,0)->q1, (1,1)->q2, (0,1)->q3):
 * x = (a s + b t + c) / (g s + h t + 1), y = (d s + e t + f) / (g s + h t + 1).
 */
export function quadCoefficients(quad) {
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = quad;
  const dx1 = x1 - x2, dx2 = x3 - x2, dx3 = x0 - x1 + x2 - x3;
  const dy1 = y1 - y2, dy2 = y3 - y2, dy3 = y0 - y1 + y2 - y3;
  let g = 0, h = 0;
  const den = dx1 * dy2 - dx2 * dy1;
  if ((Math.abs(dx3) > 1e-9 || Math.abs(dy3) > 1e-9) && Math.abs(den) > 1e-12) {
    g = (dx3 * dy2 - dx2 * dy3) / den;
    h = (dx1 * dy3 - dx3 * dy1) / den;
  }
  return [x1 - x0 + g * x1, x3 - x0 + h * x3, x0, y1 - y0 + g * y1, y3 - y0 + h * y3, y0, g, h];
}

/** The projective map from the unit square to `quad` (see quadCoefficients). Returns (s, t) => [x, y]. */
export function squareToQuad(quad) {
  const [a, b, c, d, e, f, g, h] = quadCoefficients(quad);
  return (s, t) => {
    const w = g * s + h * t + 1;
    return [(a * s + b * t + c) / w, (d * s + e * t + f) / w];
  };
}

const dist = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);

/** The upright size of a box crop (like PaddleOCR's get_rotate_crop_image) and whether it is vertical text. */
export function cropGeometry(quad) {
  const cw = Math.max(1, Math.trunc(Math.max(dist(quad[0], quad[1]), dist(quad[2], quad[3]))));
  const ch = Math.max(1, Math.trunc(Math.max(dist(quad[0], quad[3]), dist(quad[1], quad[2]))));
  const rotate = ch / cw >= 1.5;
  return { cw, ch, rotate, patchW: rotate ? ch : cw, patchH: rotate ? cw : ch };
}

/**
 * Samples the box `quad` of an RGBA image straight into a `dw` x `dh` RGBA patch: perspective
 * warp to an upright crop, a 90° counter-clockwise turn for vertical text (`geo.rotate`) and the
 * resize to the recognition height, in one bilinear pass (border pixels repeated).
 */
export function cropQuad(src, sw, sh, quad, geo, dw, dh) {
  const out = new Uint8ClampedArray(dw * dh * 4);
  const [a0, b0, c0, d0, e0, f0, g0, h0] = quadCoefficients(quad);
  const { cw, ch, rotate, patchW, patchH } = geo;
  const fx = patchW / dw, fy = patchH / dh;
  for (let y = 0; y < dh; y++) {
    const v = (y + 0.5) * fy - 0.5;
    for (let x = 0; x < dw; x++) {
      const u = (x + 0.5) * fx - 0.5;
      // Patch pixel -> crop pixel (rot90: out[i][j] = in[j][cw-1-i]) -> source pixel (inlined
      // squareToQuad: no allocation per pixel).
      const s = (rotate ? cw - 1 - v : u) / cw;
      const t = (rotate ? u : v) / ch;
      const wq = g0 * s + h0 * t + 1;
      const sx = Math.min(Math.max((a0 * s + b0 * t + c0) / wq, 0), sw - 1);
      const sy = Math.min(Math.max((d0 * s + e0 * t + f0) / wq, 0), sh - 1);
      const x0 = Math.floor(sx), y0 = Math.floor(sy);
      const x1 = Math.min(x0 + 1, sw - 1), y1 = Math.min(y0 + 1, sh - 1);
      const wx = sx - x0, wy = sy - y0;
      const a = (y0 * sw + x0) * 4, b = (y0 * sw + x1) * 4, c = (y1 * sw + x0) * 4, d = (y1 * sw + x1) * 4;
      const o = (y * dw + x) * 4;
      for (let k = 0; k < 3; k++) {
        const top = src[a + k] + (src[b + k] - src[a + k]) * wx;
        const bottom = src[c + k] + (src[d + k] - src[c + k]) * wx;
        out[o + k] = top + (bottom - top) * wy;
      }
      out[o + 3] = 255;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Geometry: convex hull, minimum-area rectangle, unclip, point order
// ---------------------------------------------------------------------------------------------

/** Convex hull (Andrew's monotone chain) of points [[x, y], ...], counter-clockwise, no duplicates. */
export function convexHull(points) {
  const pts = points.slice().sort((p, q) => p[0] - q[0] || p[1] - q[1]);
  if (pts.length <= 2) return pts.filter((p, i) => i === 0 || p[0] !== pts[0][0] || p[1] !== pts[0][1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

/**
 * Minimum-area enclosing rectangle (rotating calipers over the hull edges).
 * Returns {corners: [[x, y] x4], width, height} where width runs along corners[0]->corners[1].
 */
export function minAreaRect(points) {
  const hull = convexHull(points);
  if (hull.length === 0) return { corners: [[0, 0], [0, 0], [0, 0], [0, 0]], width: 0, height: 0 };
  if (hull.length === 1) {
    const p = hull[0];
    return { corners: [p, p, p, p].map((q) => [q[0], q[1]]), width: 0, height: 0 };
  }
  let best = null;
  for (let i = 0; i < hull.length; i++) {
    const p = hull[i], q = hull[(i + 1) % hull.length];
    const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (len === 0) continue;
    const ux = (q[0] - p[0]) / len, uy = (q[1] - p[1]) / len; // along the edge
    const vx = -uy, vy = ux; // normal
    let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
    for (const r of hull) {
      const du = (r[0] - p[0]) * ux + (r[1] - p[1]) * uy;
      const dv = (r[0] - p[0]) * vx + (r[1] - p[1]) * vy;
      if (du < minU) minU = du;
      if (du > maxU) maxU = du;
      if (dv < minV) minV = dv;
      if (dv > maxV) maxV = dv;
    }
    const area = (maxU - minU) * (maxV - minV);
    if (!best || area < best.area - 1e-9) best = { area, p, ux, uy, vx, vy, minU, maxU, minV, maxV };
  }
  const { p, ux, uy, vx, vy, minU, maxU, minV, maxV } = best;
  const at = (u, v) => [p[0] + ux * u + vx * v, p[1] + uy * u + vy * v];
  return {
    corners: [at(minU, minV), at(maxU, minV), at(maxU, maxV), at(minU, maxV)],
    width: maxU - minU,
    height: maxV - minV,
  };
}

/**
 * The box of a point set as DB post-processing uses it (PaddleOCR get_mini_boxes):
 * the minimum-area rectangle with its corners ordered top-left, top-right, bottom-right,
 * bottom-left, and its short side.
 */
export function miniBox(points) {
  const rect = minAreaRect(points);
  const pts = rect.corners.slice().sort((a, b) => a[0] - b[0]);
  const [i1, i4] = pts[1][1] > pts[0][1] ? [0, 1] : [1, 0];
  const [i2, i3] = pts[3][1] > pts[2][1] ? [2, 3] : [3, 2];
  return { box: [pts[i1], pts[i2], pts[i3], pts[i4]], sside: Math.min(rect.width, rect.height) };
}

/** Area (absolute) and perimeter of a polygon. */
export function polygonAreaPerimeter(poly) {
  let area = 0, perimeter = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length];
    area += p[0] * q[1] - q[0] * p[1];
    perimeter += Math.hypot(q[0] - p[0], q[1] - p[1]);
  }
  return { area: Math.abs(area) / 2, perimeter };
}

/**
 * Grows a rectangle (4 corners in order) outward by d = area * ratio / perimeter on every side.
 * This equals the minimum-area rectangle of PaddleOCR's rounded polygon offset (pyclipper).
 */
export function unclipRect(box, ratio = OcrParams.unclipRatio) {
  const { area, perimeter } = polygonAreaPerimeter(box);
  if (perimeter === 0) return box.map((p) => [p[0], p[1]]);
  const d = (area * ratio) / perimeter;
  const cx = (box[0][0] + box[1][0] + box[2][0] + box[3][0]) / 4;
  const cy = (box[0][1] + box[1][1] + box[2][1] + box[3][1]) / 4;
  const w = dist(box[0], box[1]), h = dist(box[0], box[3]);
  const ux = w > 0 ? (box[1][0] - box[0][0]) / w : 1, uy = w > 0 ? (box[1][1] - box[0][1]) / w : 0;
  let vx = h > 0 ? (box[3][0] - box[0][0]) / h : -uy, vy = h > 0 ? (box[3][1] - box[0][1]) / h : ux;
  const hw = w / 2 + d, hh = h / 2 + d;
  return [
    [cx - ux * hw - vx * hh, cy - uy * hw - vy * hh],
    [cx + ux * hw - vx * hh, cy + uy * hw - vy * hh],
    [cx + ux * hw + vx * hh, cy + uy * hw + vy * hh],
    [cx - ux * hw + vx * hh, cy - uy * hw + vy * hh],
  ];
}

/** Orders 4 points top-left, top-right, bottom-right, bottom-left (clockwise on screen). */
export function orderPointsClockwise(pts) {
  const xs = pts.slice().sort((a, b) => a[0] - b[0]);
  const left = xs.slice(0, 2).sort((a, b) => a[1] - b[1]);
  const right = xs.slice(2).sort((a, b) => a[1] - b[1]);
  return [left[0], right[0], right[1], left[1]];
}

/** Reading order: top to bottom, and left to right among boxes whose tops are within `yThreshold`. */
export function sortBoxes(items, getBox = (b) => b, yThreshold = OcrParams.lineYThreshold) {
  const byY = items.map((item, i) => ({ item, i, box: getBox(item) }))
    .sort((a, b) => a.box[0][1] - b.box[0][1] || a.i - b.i);
  let line = 0;
  byY.forEach((e, k) => {
    if (k > 0 && e.box[0][1] - byY[k - 1].box[0][1] >= yThreshold) line++;
    e.line = line;
  });
  return byY.sort((a, b) => a.line - b.line || a.box[0][0] - b.box[0][0] || a.i - b.i).map((e) => e.item);
}

const scratchBuffers = new Map();

/**
 * A reusable typed array of `length` elements (contents undefined): the buffer named `name` is
 * kept and only reallocated when a bigger one is needed, so repeated reads make little garbage.
 */
function scratch(name, Ctor, length) {
  let buf = scratchBuffers.get(name);
  if (!buf || buf.length < length) {
    buf = new Ctor(length);
    scratchBuffers.set(name, buf);
  }
  return buf.length === length ? buf : buf.subarray(0, length);
}

// ---------------------------------------------------------------------------------------------
// DB post-processing: probability map -> text boxes
// ---------------------------------------------------------------------------------------------

/** Binary mask of `prob > thresh`, optionally dilated with a 2x2 kernel. */
export function binarize(prob, w, h, thresh, dilate = false) {
  const mask = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) mask[i] = prob[i] > thresh ? 1 : 0;
  if (!dilate) return mask;
  // OpenCV's 2x2 kernel with the anchor at (1, 1) reaches one pixel up and left.
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      out[i] = mask[i] | (x > 0 ? mask[i - 1] : 0) | (y > 0 ? mask[i - w] : 0) | (x > 0 && y > 0 ? mask[i - w - 1] : 0);
    }
  }
  return out;
}

/**
 * 8-connected regions of a binary mask. For each region returns its outline points: the
 * leftmost and rightmost pixel of every row, enough for the convex hull.
 */
export function connectedRegions(mask, w, h, maxRegions = Infinity) {
  // Work buffers are kept between calls (the live camera reads a frame every second).
  const seen = scratch("seen", Uint8Array, w * h).fill(0);
  const stack = scratch("stack", Int32Array, w * h);
  const rowMin = scratch("rowMin", Int32Array, h).fill(w), rowMax = scratch("rowMax", Int32Array, h).fill(-1);
  const regions = [];
  for (let start = 0; start < w * h && regions.length < maxRegions; start++) {
    if (!mask[start] || seen[start]) continue;
    let top = 0;
    stack[top++] = start;
    seen[start] = 1;
    let ylo = h, yhi = -1;
    while (top > 0) {
      const i = stack[--top];
      const x = i % w, y = (i - x) / w;
      if (x < rowMin[y]) rowMin[y] = x;
      if (x > rowMax[y]) rowMax[y] = x;
      if (y < ylo) ylo = y;
      if (y > yhi) yhi = y;
      for (let dy = -1; dy <= 1; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          if (nx < 0 || nx >= w || (dx === 0 && dy === 0)) continue;
          const j = ny * w + nx;
          if (mask[j] && !seen[j]) {
            seen[j] = 1;
            stack[top++] = j;
          }
        }
      }
    }
    const points = [];
    for (let y = ylo; y <= yhi; y++) {
      if (rowMax[y] < 0) continue;
      points.push([rowMin[y], y]);
      if (rowMax[y] !== rowMin[y]) points.push([rowMax[y], y]);
      rowMin[y] = w;
      rowMax[y] = -1;
    }
    regions.push(points);
  }
  return regions;
}

/** Mean of `prob` over the pixels inside the convex quadrilateral `box` (PaddleOCR box_score_fast). */
export function boxScore(prob, w, h, box) {
  const clampI = (v, hi) => Math.min(Math.max(v, 0), hi);
  const ymin = clampI(Math.floor(Math.min(...box.map((p) => p[1]))), h - 1);
  const ymax = clampI(Math.ceil(Math.max(...box.map((p) => p[1]))), h - 1);
  const xminB = clampI(Math.floor(Math.min(...box.map((p) => p[0]))), w - 1);
  const xmaxB = clampI(Math.ceil(Math.max(...box.map((p) => p[0]))), w - 1);
  let sum = 0, count = 0;
  for (let y = ymin; y <= ymax; y++) {
    // Span of the polygon on this row.
    let lo = Infinity, hi = -Infinity;
    for (let k = 0; k < 4; k++) {
      const p = box[k], q = box[(k + 1) % 4];
      if ((p[1] <= y && q[1] >= y) || (q[1] <= y && p[1] >= y)) {
        if (p[1] === q[1]) {
          lo = Math.min(lo, p[0], q[0]);
          hi = Math.max(hi, p[0], q[0]);
        } else {
          const x = p[0] + ((y - p[1]) * (q[0] - p[0])) / (q[1] - p[1]);
          lo = Math.min(lo, x);
          hi = Math.max(hi, x);
        }
      }
    }
    if (lo > hi) continue;
    const x0 = Math.max(xminB, Math.round(lo)), x1 = Math.min(xmaxB, Math.round(hi));
    for (let x = x0, i = y * w + x0; x <= x1; x++, i++) {
      sum += prob[i];
      count++;
    }
  }
  return count ? sum / count : 0;
}

/**
 * DB post-processing: the probability map (mapW x mapH) to text boxes in the coordinates of a
 * destW x destH image, ordered clockwise from the top-left, in reading order.
 * Returns [{box: [[x, y] x4], score}].
 */
export function boxesFromProbMap(prob, mapW, mapH, destW, destH, params = OcrParams) {
  const mask = binarize(prob, mapW, mapH, params.thresh, params.useDilation);
  const regions = connectedRegions(mask, mapW, mapH, params.maxCandidates);
  const out = [];
  for (const points of regions) {
    const first = miniBox(points);
    if (first.sside < params.minSize) continue;
    const score = boxScore(prob, mapW, mapH, first.box);
    if (score < params.boxThresh) continue;
    const grown = miniBox(unclipRect(first.box, params.unclipRatio));
    if (grown.sside < params.minSize + 2) continue;
    let box = grown.box.map(([x, y]) => [
      Math.min(Math.max(Math.round((x / mapW) * destW), 0), destW),
      Math.min(Math.max(Math.round((y / mapH) * destH), 0), destH),
    ]);
    box = orderPointsClockwise(box).map(([x, y]) => [Math.min(Math.max(x, 0), destW - 1), Math.min(Math.max(y, 0), destH - 1)]);
    if (Math.trunc(dist(box[0], box[1])) <= 3 || Math.trunc(dist(box[0], box[3])) <= 3) continue;
    out.push({ box, score });
  }
  return sortBoxes(out, (b) => b.box);
}

// ---------------------------------------------------------------------------------------------
// Recognition decoding
// ---------------------------------------------------------------------------------------------

/** The recognition classes: blank, the dictionary lines, and a space. */
export function parseDict(text) {
  const lines = text.split(/\r?\n/);
  if (lines.length && lines[lines.length - 1] === "") lines.pop();
  return ["blank", ...lines, " "];
}

/**
 * Greedy CTC decoding of softmax output `data` ([n, t, c], Float32Array): argmax per step,
 * collapse repeats, drop the blank (0). Returns [{text, score}] with score the mean of the kept
 * maximum probabilities (0 without characters).
 */
export function ctcDecode(data, n, t, c, classes) {
  const out = [];
  for (let b = 0; b < n; b++) {
    let text = "", sum = 0, kept = 0, prev = -1;
    for (let s = 0; s < t; s++) {
      const base = (b * t + s) * c;
      let best = 0, bestP = data[base];
      for (let k = 1; k < c; k++) {
        const p = data[base + k];
        if (p > bestP) {
          bestP = p;
          best = k;
        }
      }
      if (best !== 0 && best !== prev) {
        text += classes[best] ?? "";
        sum += bestP;
        kept++;
      }
      prev = best;
    }
    out.push({ text, score: kept ? sum / kept : 0 });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Worker
// ---------------------------------------------------------------------------------------------

const ORT_DIR = new URL("../generated/ort/", import.meta.url);
const OCR_DIR = new URL("../generated/ocr/", import.meta.url);
const WASM_FILE = "ort-wasm-simd-threaded.wasm";

let engine = null; // Promise<{ort, det, rec, classes}>, kept until the worker is terminated

function post(message, transfer) {
  self.postMessage(message, transfer ?? []);
}

/** Downloads several files, reporting the combined progress. */
async function fetchAll(urls) {
  const loaded = new Array(urls.length).fill(0);
  const totals = new Array(urls.length).fill(0);
  let lastReport = 0;
  const report = (force) => {
    const now = Date.now();
    if (!force && now - lastReport < 100) return;
    lastReport = now;
    const total = totals.reduce((a, b) => a + b, 0);
    const done = loaded.reduce((a, b) => a + b, 0);
    post({ type: "progress", stage: "download", fraction: total ? Math.min(1, done / total) : 0 });
  };
  return Promise.all(urls.map(async (url, i) => {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Could not load ${url} (${response.status})`);
    totals[i] = Number(response.headers.get("content-length")) || 0;
    if (!response.body || !totals[i]) {
      const buffer = await response.arrayBuffer();
      totals[i] = loaded[i] = buffer.byteLength;
      report(true);
      return buffer;
    }
    const reader = response.body.getReader();
    const chunks = [];
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      loaded[i] += value.byteLength;
      report(false);
    }
    const bytes = new Uint8Array(loaded[i]);
    let at = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, at);
      at += chunk.byteLength;
    }
    report(true);
    return bytes.buffer;
  }));
}

function loadEngine() {
  engine ??= (async () => {
    post({ type: "progress", stage: "download", fraction: 0 });
    const [ort, [wasm, det, rec, dict]] = await Promise.all([
      import(new URL("ort.wasm.min.mjs", ORT_DIR).href),
      fetchAll([new URL(WASM_FILE, ORT_DIR), new URL("det.onnx", OCR_DIR), new URL("rec.onnx", OCR_DIR), new URL("dict.txt", OCR_DIR)]),
    ]);
    post({ type: "progress", stage: "init", fraction: 0 });
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.proxy = false;
    ort.env.wasm.wasmPaths = ORT_DIR.href;
    ort.env.wasm.wasmBinary = wasm;
    const options = { executionProviders: ["wasm"], graphOptimizationLevel: "all" };
    const detSession = await ort.InferenceSession.create(new Uint8Array(det), options);
    post({ type: "progress", stage: "init", fraction: 0.5 });
    const recSession = await ort.InferenceSession.create(new Uint8Array(rec), options);
    post({ type: "progress", stage: "init", fraction: 1 });
    return { ort, det: detSession, rec: recSession, classes: parseDict(new TextDecoder().decode(dict)) };
  })();
  engine.catch(() => { engine = null; }); // let the next request try again
  return engine;
}

const hasOffscreen2d = (() => {
  try {
    return typeof OffscreenCanvas !== "undefined" && !!new OffscreenCanvas(1, 1).getContext("2d");
  } catch {
    return false;
  }
})();

// Two canvases kept between requests (a new canvas per live frame is slow and, on iPhones,
// counts against a small canvas memory budget until it is collected).
let readCanvas = null, sizeCanvas = null;
function canvas2d(canvas, w, h) {
  if (!canvas) canvas = new OffscreenCanvas(w, h);
  else if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  return canvas;
}

/** RGBA pixels of the input, and a function giving them resized to w x h. */
function readInput(input) {
  if (input && input.data && input.width && input.height) {
    const { width, height, data } = input;
    return { width, height, data, resized: (w, h) => (w === width && h === height ? data : resizeRgba(data, width, height, w, h)) };
  }
  if (!hasOffscreen2d) throw new Error("This browser cannot read images in a worker; send RGBA pixels.");
  const bitmap = input;
  try {
    const { width, height } = bitmap;
    readCanvas = canvas2d(readCanvas, width, height);
    const ctx = readCanvas.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(bitmap, 0, 0);
    const data = ctx.getImageData(0, 0, width, height).data;
    const resized = (w, h) => {
      if (w === width && h === height) return data;
      sizeCanvas = canvas2d(sizeCanvas, w, h);
      const sctx = sizeCanvas.getContext("2d", { willReadFrequently: true });
      sctx.imageSmoothingEnabled = true;
      sctx.imageSmoothingQuality = "high";
      sctx.drawImage(bitmap, 0, 0, w, h);
      return sctx.getImageData(0, 0, w, h).data;
    };
    return { width, height, data, resized, close: () => bitmap.close?.() };
  } catch (error) {
    bitmap.close?.();
    throw error;
  }
}

async function recognize(input) {
  const { ort, det, rec, classes } = await loadEngine();
  const image = readInput(input);
  try {
    const { width, height, data } = image;

    // Detection.
    const t0 = performance.now();
    post({ type: "progress", stage: "detect", fraction: 0 });
    const size = detInputSize(width, height);
    const detPixels = image.resized(size.width, size.height);
    const detInput = rgbaToBgrPlanes(detPixels, size.width, size.height, OcrParams.detMean, OcrParams.detStd,
      scratch("detInput", Float32Array, 3 * size.width * size.height));
    const detOut = await det.run({ [det.inputNames[0]]: new ort.Tensor("float32", detInput, [1, 3, size.height, size.width]) });
    const probTensor = detOut[det.outputNames[0]];
    const [mapH, mapW] = probTensor.dims.slice(-2);
    const boxes = boxesFromProbMap(probTensor.data, mapW, mapH, width, height);
    probTensor.dispose?.();
    const t1 = performance.now();

    // Recognition, in batches of crops with similar aspect ratios.
    post({ type: "progress", stage: "recognize", fraction: 0 });
    const crops = boxes.map((b, i) => {
      const geo = cropGeometry(b.box);
      return { i, geo, ratio: geo.patchW / geo.patchH };
    });
    const order = crops.slice().sort((a, b) => a.ratio - b.ratio);
    const texts = new Array(boxes.length);
    const H = OcrParams.recHeight;
    for (let start = 0; start < order.length; start += OcrParams.recBatch) {
      const batch = order.slice(start, start + OcrParams.recBatch);
      const maxRatio = Math.max(OcrParams.recMinWidth / H, ...batch.map((c) => c.ratio));
      const imgW = recInputWidth(1, 1, maxRatio).imgW;
      const tensor = new Float32Array(batch.length * 3 * H * imgW); // zero = padding
      batch.forEach((c, k) => {
        const { resizedW } = recInputWidth(c.geo.patchW, c.geo.patchH, maxRatio);
        const patch = cropQuad(data, width, height, boxes[c.i].box, c.geo, resizedW, H);
        rgbaToBgrPlanes(patch, resizedW, H, [0.5, 0.5, 0.5], [0.5, 0.5, 0.5], tensor, k * 3 * H * imgW, imgW, H);
      });
      const recOut = await rec.run({ [rec.inputNames[0]]: new ort.Tensor("float32", tensor, [batch.length, 3, H, imgW]) });
      const out = recOut[rec.outputNames[0]];
      const [n, t, c] = out.dims;
      ctcDecode(out.data, n, t, c, classes).forEach((r, k) => { texts[batch[k].i] = r; });
      out.dispose?.();
      post({ type: "progress", stage: "recognize", fraction: Math.min(1, (start + batch.length) / order.length) });
    }
    const t2 = performance.now();

    const lines = [];
    boxes.forEach((b, i) => {
      const r = texts[i];
      const text = r.text.trim();
      if (text && r.score >= OcrParams.recScoreThresh) lines.push({ text, score: r.score, box: b.box });
    });
    return { width, height, lines, timings: { detMs: Math.round(t1 - t0), recMs: Math.round(t2 - t1) } };
  } finally {
    image.close?.();
  }
}

if (typeof WorkerGlobalScope !== "undefined" && typeof self !== "undefined" && self instanceof WorkerGlobalScope) {
  let queue = Promise.resolve(); // one request at a time: the sessions are not re-entrant
  self.onmessage = (event) => {
    const msg = event.data ?? {};
    queue = queue.then(async () => {
      try {
        let result;
        if (msg.type === "recognize") result = await recognize(msg.bitmap);
        else if (msg.type === "warmup") result = !!(await loadEngine());
        else throw new Error(`Unknown request: ${msg.type}`);
        post({ id: msg.id, result });
      } catch (error) {
        post({ id: msg.id, error: String(error?.message ?? error) });
      }
    });
  };
}

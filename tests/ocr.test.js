import { test } from "node:test";
import assert from "node:assert/strict";
import {
  OcrParams, binarize, boxScore, boxesFromProbMap, connectedRegions, convexHull, cropGeometry, cropQuad, ctcDecode,
  detInputSize, fitSize, miniBox, minAreaRect, orderPointsClockwise, parseDict, polygonAreaPerimeter, recInputWidth,
  resizeRgba, rgbaToBgrPlanes, sortBoxes, squareToQuad, unclipRect, quadCoefficients,
} from "../web/js/ocr-worker.js";
import { ocrLinesToText } from "../web/js/ocr.js";

const close = (a, b, eps = 1e-6, msg) => assert.ok(Math.abs(a - b) <= eps, msg ?? `${a} != ${b}`);
const rect = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

test("detInputSize keeps the long side at most 960 and both sides multiples of 32", () => {
  assert.deepEqual(detInputSize(2000, 1500), { width: 960, height: 736 }); // 720 / 32 = 22.5 rounds up
  assert.deepEqual(detInputSize(1500, 2000), { width: 736, height: 960 });
  assert.deepEqual(detInputSize(900, 520), { width: 896, height: 512 });
  assert.deepEqual(detInputSize(10, 10), { width: 32, height: 32 });
  for (const [w, h] of [[4000, 3000], [123, 4567], [961, 17]]) {
    const s = detInputSize(w, h);
    assert.equal(s.width % 32, 0);
    assert.equal(s.height % 32, 0);
    assert.ok(Math.max(s.width, s.height) <= 960);
  }
});

test("recInputWidth: at least 320 wide, grows with the widest crop, never wider than the batch", () => {
  assert.deepEqual(recInputWidth(100, 48, 320 / 48), { imgW: 320, resizedW: 100 });
  assert.deepEqual(recInputWidth(96, 24, 320 / 48), { imgW: 320, resizedW: 192 });
  assert.deepEqual(recInputWidth(1000, 50, 20), { imgW: 960, resizedW: 960 });
  assert.equal(recInputWidth(1000, 50, 2).imgW, 320); // the minimum ratio applies
  assert.equal(recInputWidth(2000, 50, 20).resizedW, 960); // clamped to the batch width
});

test("fitSize scales the long side down only", () => {
  assert.deepEqual(fitSize(4000, 3000, 2000), { width: 2000, height: 1500, scale: 0.5 });
  assert.deepEqual(fitSize(800, 600, 2000), { width: 800, height: 600, scale: 1 });
});

test("ctcDecode collapses repeats, drops blanks and averages the kept probabilities", () => {
  const classes = parseDict("你\n好\n");
  assert.deepEqual(classes, ["blank", "你", "好", " "]);
  const steps = [[0.1, 0.8, 0.05, 0.05], [0.1, 0.6, 0.2, 0.1], [0.9, 0.05, 0.05, 0], [0.1, 0.7, 0.1, 0.1], [0, 0.1, 0.9, 0]];
  const empty = [[1, 0, 0, 0], [1, 0, 0, 0], [1, 0, 0, 0], [1, 0, 0, 0], [1, 0, 0, 0]];
  const data = new Float32Array([...steps.flat(), ...empty.flat()]);
  const [a, b] = ctcDecode(data, 2, 5, 4, classes);
  assert.equal(a.text, "你你好"); // repeat merged, blank separates the second 你
  close(a.score, (0.8 + 0.7 + 0.9) / 3, 1e-6);
  assert.deepEqual(b, { text: "", score: 0 });
});

test("convexHull and minAreaRect of an axis-aligned block", () => {
  const pts = [];
  for (let y = 10; y <= 20; y++) for (let x = 5; x <= 45; x++) pts.push([x, y]);
  assert.equal(convexHull(pts).length, 4);
  const r = minAreaRect(pts);
  close(r.width * r.height, 40 * 10, 1e-6);
  const { box, sside } = miniBox(pts);
  close(sside, 10);
  assert.deepEqual(box.map((p) => p.map(Math.round)), rect(5, 10, 45, 20));
});

test("minAreaRect finds a rotated rectangle", () => {
  const angle = (25 * Math.PI) / 180, c = Math.cos(angle), s = Math.sin(angle);
  const pts = [];
  for (let u = 0; u <= 100; u += 2) for (let v = 0; v <= 20; v += 2) pts.push([50 + u * c - v * s, 60 + u * s + v * c]);
  const r = minAreaRect(pts);
  close(Math.max(r.width, r.height), 100, 1e-6);
  close(Math.min(r.width, r.height), 20, 1e-6);
});

test("minAreaRect degenerates gracefully", () => {
  assert.equal(minAreaRect([[3, 4]]).width, 0);
  const line = minAreaRect([[0, 0], [10, 0], [5, 0]]);
  close(Math.max(line.width, line.height), 10);
  close(Math.min(line.width, line.height), 0);
});

test("unclipRect grows each side by area * ratio / perimeter", () => {
  const box = rect(10, 10, 110, 30); // 100 x 20: d = 2000 * 1.5 / 240 = 12.5
  const { area, perimeter } = polygonAreaPerimeter(box);
  assert.equal(area, 2000);
  assert.equal(perimeter, 240);
  const grown = unclipRect(box, 1.5);
  assert.deepEqual(grown.map((p) => p.map((v) => +v.toFixed(6))), rect(-2.5, -2.5, 122.5, 42.5));
});

test("orderPointsClockwise and sortBoxes give reading order", () => {
  assert.deepEqual(orderPointsClockwise([[10, 10], [0, 10], [0, 0], [10, 0]]), rect(0, 0, 10, 10));
  const a = rect(200, 12, 300, 40), b = rect(10, 8, 100, 40), c = rect(10, 60, 100, 90), d = rect(150, 63, 250, 90);
  assert.deepEqual(sortBoxes([d, a, c, b]), [b, a, c, d]);
});

test("binarize, dilation and connected regions (8-connected)", () => {
  const w = 6, h = 4;
  const prob = new Float32Array(w * h);
  prob[0] = 0.9; prob[7] = 0.9; // diagonal neighbours: one region
  prob[4] = 0.5; prob[5] = 0.1;
  const mask = binarize(prob, w, h, 0.2);
  assert.deepEqual([...mask].filter(Boolean).length, 3);
  const regions = connectedRegions(mask, w, h);
  assert.equal(regions.length, 2);
  assert.equal(binarize(prob, w, h, 0.2, true).filter(Boolean).length, 11); // each pixel grows to 2 x 2 (right and down)
});

test("boxScore averages the probability inside the box", () => {
  const w = 20, h = 10, prob = new Float32Array(w * h);
  for (let y = 2; y <= 5; y++) for (let x = 3; x <= 12; x++) prob[y * w + x] = 0.8;
  close(boxScore(prob, w, h, rect(3, 2, 12, 5)), 0.8, 1e-6);
  assert.ok(boxScore(prob, w, h, rect(0, 0, 19, 9)) < 0.4);
});

test("boxesFromProbMap: a synthetic probability map gives scaled, ordered boxes", () => {
  const mapW = 128, mapH = 64, prob = new Float32Array(mapW * mapH);
  const paint = (x0, y0, x1, y1, p) => {
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) prob[y * mapW + x] = p;
  };
  paint(70, 10, 120, 19, 0.9); // second word on the first line
  paint(10, 11, 60, 20, 0.95); // first word
  paint(10, 40, 90, 50, 0.85); // second line
  paint(100, 45, 101, 46, 0.9); // speck: too small
  paint(10, 58, 60, 62, 0.25); // faint: mean below box_thresh
  const boxes = boxesFromProbMap(prob, mapW, mapH, 256, 128);
  assert.equal(boxes.length, 3);
  const [first, second, third] = boxes.map((b) => b.box);
  assert.ok(first[0][0] < second[0][0], "left word first");
  assert.ok(third[0][1] > first[3][1], "second line below");
  // Grown by d = area * 1.4 / perimeter on each side (50 x 9 region: ~2.66), then scaled x2.
  const d = (50 * 9 * 1.4) / (2 * (50 + 9));
  close(first[0][0], Math.round((10 - d) * 2), 1);
  close(first[2][0], Math.round((60 + d) * 2), 1);
  for (const b of boxes) assert.ok(b.score >= OcrParams.boxThresh);
});

test("squareToQuad maps corners, and cropQuad straightens and turns vertical text", () => {
  const quad = [[10, 5], [50, 8], [48, 30], [12, 28]];
  const map = squareToQuad(quad);
  [[0, 0], [1, 0], [1, 1], [0, 1]].forEach(([s, t], i) => {
    const [x, y] = map(s, t);
    close(x, quad[i][0], 1e-9);
    close(y, quad[i][1], 1e-9);
  });
  // A 4 x 12 image: left column red, rest white. Vertical crop -> turned so the top is on the left.
  const sw = 4, sh = 12, src = new Uint8ClampedArray(sw * sh * 4).fill(255);
  for (let y = 0; y < sh; y++) src.set([255, 0, 0, 255], y * sw * 4);
  for (let x = 0; x < sw; x++) src.set([0, 0, 255, 255], x * 4); // top row blue
  const box = rect(0, 0, 4, 12);
  const geo = cropGeometry(box);
  assert.equal(geo.rotate, true);
  assert.deepEqual([geo.patchW, geo.patchH], [12, 4]);
  const out = cropQuad(src, sw, sh, box, geo, 12, 4);
  const px = (x, y) => [...out.slice((y * 12 + x) * 4, (y * 12 + x) * 4 + 3)];
  assert.deepEqual(px(0, 1), [0, 0, 255]); // the top row is now the left column
  assert.deepEqual(px(6, 3), [255, 0, 0]); // the left column is now the bottom row
  // Upright crop is the identity.
  const flat = cropQuad(src, sw, sh, rect(0, 0, 3, 11), cropGeometry(rect(0, 0, 4, 4)), 4, 4);
  assert.equal(flat.length, 64);
});

test("rgbaToBgrPlanes normalizes into B, G, R planes with padding", () => {
  const rgba = new Uint8ClampedArray([255, 0, 0, 255, 0, 0, 255, 255]); // red, blue
  const out = rgbaToBgrPlanes(rgba, 2, 1, [0.5, 0.5, 0.5], [0.5, 0.5, 0.5], new Float32Array(3 * 3), 0, 3, 1);
  assert.deepEqual([...out], [-1, 1, 0, -1, -1, 0, 1, -1, 0]);
});

test("resizeRgba keeps flat colours", () => {
  const src = new Uint8ClampedArray(8 * 8 * 4).fill(100);
  const out = resizeRgba(src, 8, 8, 3, 5);
  assert.equal(out.length, 60);
  assert.ok(out.every((v) => v === 100));
});

test("ocrLinesToText joins boxes on a row and separates rows", () => {
  const lines = [
    { text: "火车站", box: rect(0, 0, 100, 30) },
    { text: "在哪里", box: rect(120, 2, 220, 31) },
    { text: "EXIT", box: rect(240, 0, 300, 30) },
    { text: "出口", box: rect(0, 50, 60, 80) },
  ];
  assert.equal(ocrLinesToText(lines), "火车站在哪里 EXIT\n出口");
  assert.equal(ocrLinesToText([]), "");
});

test("connectedRegions gives the same answer when its work buffers are reused at other sizes", () => {
  const make = (w, h, blocks) => {
    const mask = new Uint8Array(w * h);
    for (const [x0, y0, x1, y1] of blocks) for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) mask[y * w + x] = 1;
    return mask;
  };
  const big = make(40, 30, [[1, 1, 10, 5], [20, 10, 30, 20]]);
  const small = make(12, 8, [[0, 0, 3, 3], [6, 4, 11, 7]]);
  const first = connectedRegions(big, 40, 30);
  const smallOnce = connectedRegions(small, 12, 8);
  assert.deepEqual(connectedRegions(big, 40, 30), first);
  assert.deepEqual(connectedRegions(small, 12, 8), smallOnce);
  assert.equal(smallOnce.length, 2);
  assert.deepEqual(smallOnce[0], [[0, 0], [3, 0], [0, 1], [3, 1], [0, 2], [3, 2], [0, 3], [3, 3]]);
});

test("quadCoefficients describe the same map as squareToQuad", () => {
  const quad = [[3, 4], [90, 10], [85, 40], [6, 33]];
  const [a, b, c, d, e, f, g, h] = quadCoefficients(quad);
  const map = squareToQuad(quad);
  for (const [s, t] of [[0.2, 0.7], [0.9, 0.1], [0.5, 0.5]]) {
    const w = g * s + h * t + 1;
    const [x, y] = map(s, t);
    close((a * s + b * t + c) / w, x, 1e-9);
    close((d * s + e * t + f) / w, y, 1e-9);
  }
});

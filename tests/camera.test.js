import { test } from "node:test";
import assert from "node:assert/strict";
import {
  hasChinese, gloss, liveDelay, labelPlacement, boxRect, rectFromPoints, isUsableRect, cropPlan, mapLines, joinParagraph, ocrProgress, translateProgress, cameraErrorInfo,
  cacheSet, ocrErrorText,
} from "../web/js/camera.js";

test("hasChinese finds Han characters only", () => {
  assert.equal(hasChinese("你好"), true);
  assert.equal(hasChinese("ABC 123"), false);
  assert.equal(hasChinese("Exit 出口"), true);
  assert.equal(hasChinese("，。！"), false);
  assert.equal(hasChinese(null), false);
});

test("boxRect is the bounding rectangle of a quad", () => {
  assert.deepEqual(boxRect([[10, 20], [110, 25], [108, 60], [8, 55]]), { x: 8, y: 20, w: 102, h: 40 });
});

test("rectFromPoints orders and clamps the corners", () => {
  assert.deepEqual(rectFromPoints({ x: 50, y: 80 }, { x: 10, y: 20 }, 100, 100), { x: 10, y: 20, w: 40, h: 60 });
  assert.deepEqual(rectFromPoints({ x: -10, y: 50 }, { x: 150, y: 120 }, 100, 100), { x: 0, y: 50, w: 100, h: 50 });
});

test("isUsableRect rejects taps and slivers", () => {
  assert.equal(isUsableRect({ x: 0, y: 0, w: 3, h: 3 }, 1000, 800), false);
  assert.equal(isUsableRect({ x: 0, y: 0, w: 200, h: 10 }, 1000, 800), false);
  assert.equal(isUsableRect({ x: 0, y: 0, w: 200, h: 60 }, 1000, 800), true);
});

test("cropPlan pads, clamps and scales small areas up", () => {
  const p = cropPlan({ x: 100, y: 100, w: 300, h: 40 }, 1000, 800);
  assert.deepEqual([p.x, p.y, p.w, p.h], [90, 90, 320, 60]); // padded by 10 px (a quarter of the height)
  assert.equal(p.scale, 3);
  assert.equal(p.outW, 960);
  assert.equal(p.outH, 180);
  // Clamped to the photo, never scaled down, at most 4x.
  const edge = cropPlan({ x: 0, y: 0, w: 1000, h: 800 }, 1000, 800);
  assert.deepEqual([edge.x, edge.y, edge.w, edge.h, edge.scale], [0, 0, 1000, 800, 1]);
  const tiny = cropPlan({ x: 10, y: 10, w: 20, h: 8 }, 1000, 800);
  assert.equal(tiny.scale, 4);
});

test("mapLines maps crop coordinates back to the photo", () => {
  const lines = [{ text: "出口", score: 0.9, box: [[0, 0], [96, 0], [96, 24], [0, 24]] }];
  const [l] = mapLines(lines, { sx: 0.5, sy: 0.25, dx: 100, dy: 200 });
  assert.deepEqual(l.box, [[100, 200], [148, 200], [148, 206], [100, 206]]);
  assert.equal(l.text, "出口");
  assert.deepEqual(lines[0].box[1], [96, 0], "the input is not changed");
  assert.deepEqual(mapLines(lines)[0].box, lines[0].box);
});

test("joinParagraph joins rows that wrap and keeps short rows apart", () => {
  // Wrapped book text: full-width rows are joined (Chinese without a space).
  assert.equal(joinParagraph("今天天气很好，我们\n一起去公园散步吧。\n好"), "今天天气很好，我们一起去公园散步吧。\n好");
  // A row that ends a sentence is not joined.
  assert.equal(joinParagraph("今天天气很好。\n我们去公园"), "今天天气很好。\n我们去公园");
  // Sign-like rows of different lengths stay apart.
  assert.equal(joinParagraph("出口\n地铁站在左边"), "出口\n地铁站在左边");
  assert.equal(joinParagraph("Hello there\nworld again"), "Hello there world again");
  assert.equal(joinParagraph("\n  \n出口\n"), "出口");
});

test("progress texts", () => {
  assert.match(ocrProgress("download", 0.5).text, /Preparing text recognition… 43%/);
  assert.equal(ocrProgress("init", 1).value, 1);
  assert.equal(ocrProgress("detect").value, null);
  assert.equal(ocrProgress("recognize", 0.25).text, "Reading the text… 25%");
  assert.equal(translateProgress("download", 0.4), "Loading the translator… 40%");
  assert.equal(translateProgress("translate", 0.4), "Translating…");
});

test("cameraErrorInfo explains each failure", () => {
  assert.match(cameraErrorInfo(null, { secure: false }).title, /secure/);
  assert.match(cameraErrorInfo(null, { available: false }).title, /No camera access/);
  assert.match(cameraErrorInfo({ name: "NotAllowedError" }).title, /denied/);
  assert.match(cameraErrorInfo({ name: "NotFoundError" }).title, /No camera/);
  assert.match(cameraErrorInfo({ name: "NotReadableError" }).title, /busy/);
  const other = cameraErrorInfo({ name: "Weird", message: "Boom" });
  assert.match(other.text, /Boom\. You can still choose a photo/);
});

test("gloss keeps the first definition without bracketed notes", () => {
  const e = (defs) => ({ definitions: defs });
  assert.equal(gloss(e(["Welcome! (used by staff to greet customers)", "welcome"])), "Welcome!");
  assert.equal(gloss(e(["CL:個|个[ge4]", "exit"])), "exit");
  assert.equal(gloss(e(["to have (unclosed"])), "to have");
  assert.equal(gloss(e([])), "");
});

test("liveDelay keeps about one reading per cadence, with a short minimum pause", () => {
  assert.equal(liveDelay(200), 800);
  assert.equal(liveDelay(950), 120);
  assert.equal(liveDelay(3000), 120);
  assert.equal(liveDelay(100, 500, 50), 400);
});

test("labelPlacement puts the label below the box, or above it at the bottom edge, inside the view", () => {
  const below = labelPlacement([[100, 100], [400, 100], [400, 160], [100, 160]], 1280, 720);
  assert.equal(below.below, true);
  assert.equal(below.size, 27); // 60 * 0.45
  assert.ok(below.y > 160 && below.y < 220);
  assert.equal(below.x, 100);
  const above = labelPlacement([[100, 660], [400, 660], [400, 715], [100, 715]], 1280, 720);
  assert.equal(above.below, false);
  assert.ok(above.y < 660);
  // Tiny boxes still get a readable size; huge ones are capped.
  assert.equal(labelPlacement([[0, 0], [10, 0], [10, 4], [0, 4]], 1280, 720).size, 18);
  assert.equal(labelPlacement([[0, 0], [10, 0], [10, 500], [0, 500]], 1280, 720).size, Math.round(720 / 22));
  // Only the middle 405 px of a 1280 px wide frame are visible: the label moves into view.
  const view = { x: 437.5, y: 0, w: 405, h: 720 };
  const inView = labelPlacement([[300, 100], [900, 100], [900, 160], [300, 160]], 1280, 720, "Exit here.", view);
  assert.ok(inView.x >= view.x + 4);
  assert.ok(inView.x + 10 * inView.size * 0.55 <= view.x + view.w);
});

test("cacheSet keeps the newest entries within the limit", () => {
  const m = new Map();
  for (const k of ["a", "b", "c"]) cacheSet(m, k, k.toUpperCase(), 2);
  assert.deepEqual([...m], [["b", "B"], ["c", "C"]]);
  cacheSet(m, "b", "B2", 2); // set again: becomes the newest
  cacheSet(m, "d", "D", 2);
  assert.deepEqual([...m], [["b", "B2"], ["d", "D"]]);
});

test("ocrErrorText explains memory, loading and stall failures", () => {
  assert.match(ocrErrorText("failed to call OrtRun(): std::bad_alloc"), /ran out of memory/);
  assert.match(ocrErrorText("Aborted(OOM)"), /ran out of memory/);
  assert.match(ocrErrorText("Could not load det.onnx (404)"), /could not be loaded/);
  assert.match(ocrErrorText("Failed to fetch"), /could not be loaded/);
  assert.match(ocrErrorText("Text recognition stopped responding."), /stopped responding/);
  assert.equal(ocrErrorText("Odd"), "Odd");
  assert.match(ocrErrorText(""), /Please try again/);
});

test("lineColors takes the sign colour around the text and a readable text colour", async () => {
  const { lineColors } = await import("../web/js/camera.js");
  const w = 40, h = 20, data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) data.set([200, 30, 30, 255], i * 4); // a red sign
  for (let y = 7; y < 13; y++) for (let x = 10; x < 30; x++) data.set([255, 255, 255, 255], (y * w + x) * 4); // white characters
  assert.deepEqual(lineColors(data, w, h, { x: 2, y: 2, w: 36, h: 16 }), { bg: "rgb(200,30,30)", fg: "#fff" });
  for (let i = 0; i < w * h; i++) data.set([250, 240, 200, 255], i * 4);
  assert.equal(lineColors(data, w, h, { x: 0, y: 0, w: 40, h: 20 }).fg, "#000");
});

test("fitOverlayText fits the English inside the box, or grows the box", async () => {
  const { fitOverlayText } = await import("../web/js/camera.js");
  const wide = fitOverlayText("Exit here.", { x: 0, y: 0, w: 600, h: 100 });
  assert.equal(wide.lines.length, 1);
  assert.ok(wide.size > 40 && wide.size <= 80);
  assert.deepEqual(wide.rect, { x: 0, y: 0, w: 600, h: 100 });
  const tall = fitOverlayText("Caution, wet floor", { x: 0, y: 0, w: 200, h: 200 });
  assert.ok(tall.lines.length >= 2);
  const tiny = fitOverlayText("Please do not smoke in this area", { x: 100, y: 100, w: 40, h: 12 }, { minSize: 14, maxWidth: 300 });
  assert.equal(tiny.size, 14);
  assert.ok(tiny.rect.w > 40 && tiny.rect.w <= 300 + 1);
  assert.ok(tiny.rect.h >= 12);
});

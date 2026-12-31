import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import {
  BASELINE, PracticeRules, PracticeState, demoDuration, extendMedian, flipMedians, flipPoint, judgeStroke,
  pairsLength, polylinePath, smoothPath, toBox,
} from "../web/js/writing.js";

// A two-stroke "character": a horizontal then a vertical stroke (Make Me a Hanzi coordinates, y up).
const medians = [
  [[200, 500], [500, 500], [800, 500]],
  [[500, 800], [500, 500], [500, 100]],
];
const drawn = (median, dx = 0, dy = 0) => flipMedians([median])[0].map((p) => ({ x: p.x + dx, y: p.y + dy }));

test("medians are flipped into the y-down box around the baseline", () => {
  assert.deepEqual(flipPoint([100, 900]), { x: 100, y: 0 });
  assert.deepEqual(flipPoint([100, 0]), { x: 100, y: BASELINE });
  assert.deepEqual(flipMedians(medians)[1][0], { x: 500, y: 100 });
});

test("client positions map to the 1024 box whatever the pad size", () => {
  const rect = { left: 10, top: 20, width: 256, height: 256 };
  assert.deepEqual(toBox(10, 20, rect), { x: 0, y: 0 });
  assert.deepEqual(toBox(138, 148, rect), { x: 512, y: 512 });
  assert.deepEqual(toBox(266, 276, rect), { x: 1024, y: 1024 });
});

test("smoothPath draws through the points with quadratic curves", () => {
  assert.equal(smoothPath([]), "");
  assert.equal(smoothPath([{ x: 1, y: 2 }]), "M1 2l0 0");
  assert.equal(smoothPath([{ x: 0, y: 0 }, { x: 10, y: 0 }]), "M0 0L10 0");
  assert.equal(smoothPath([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }]), "M0 0Q10 0 10 5L10 10");
  assert.equal(polylinePath([[0, 0], [1.25, 2]]), "M0 0L1.3 2");
});

test("extendMedian lengthens both ends along the stroke", () => {
  const ext = extendMedian([[100, 100], [200, 100]], 50);
  assert.deepEqual(ext[0], [50, 100]);
  assert.deepEqual(ext[ext.length - 1], [250, 100]);
  assert.equal(pairsLength(ext), 200);
  assert.deepEqual(extendMedian([[1, 1]]), [[1, 1]]);
});

test("demo duration grows with the stroke length within bounds", () => {
  assert.equal(demoDuration([[0, 0], [1, 0]]), 320);
  assert.equal(demoDuration([[0, 0], [5000, 0]]), 900);
  assert.ok(demoDuration([[0, 0], [600, 0]]) > demoDuration([[0, 0], [200, 0]]));
});

test("judgeStroke: taps are ignored, right strokes match, wrong ones miss", () => {
  const median = flipMedians(medians)[0];
  assert.equal(judgeStroke([{ x: 500, y: 400 }], median), "tap");
  assert.equal(judgeStroke([{ x: 500, y: 400 }, { x: 505, y: 400 }], median), "tap");
  assert.equal(judgeStroke(drawn(medians[0], 20, 30), median), "ok");
  assert.equal(judgeStroke(drawn(medians[0]).reverse(), median), "miss");
  assert.equal(judgeStroke(drawn(medians[1]), median), "miss");
});

test("PracticeState counts strokes, misses and hints and completes", () => {
  const s = new PracticeState(medians);
  assert.equal(s.total, 2);
  assert.equal(s.submit(drawn(medians[1])).result, "miss");
  assert.equal(s.hint, 0);
  for (let i = 1; i < PracticeRules.HINT_AFTER; i++) s.submit(drawn(medians[1]));
  assert.equal(s.hint, 1);
  for (let i = PracticeRules.HINT_AFTER; i < PracticeRules.DEMO_AFTER; i++) s.submit(drawn(medians[1]));
  assert.equal(s.hint, 2);
  assert.equal(s.submit([{ x: 1, y: 1 }]).result, "tap");
  assert.equal(s.hint, 2, "a tap is not a miss");
  assert.deepEqual(s.submit(drawn(medians[0])), { result: "ok", stroke: 0, complete: false });
  assert.equal(s.hint, 0, "misses reset with each stroke");
  assert.deepEqual(s.submit(drawn(medians[1])), { result: "ok", stroke: 1, complete: true });
  assert.equal(s.complete, true);
  assert.equal(s.submit(drawn(medians[1])).result, "ignored");
  s.reset();
  assert.equal(s.done, 0);
  assert.equal(s.complete, false);
});

test("every stroke of real characters is accepted when traced along its median", { skip: !existsSync("web/generated/strokes.json") }, () => {
  const data = JSON.parse(readFileSync("web/generated/strokes.json", "utf8"));
  for (const char of "你好中国谢学写永") {
    const s = new PracticeState(data[char].medians);
    for (const m of data[char].medians) assert.equal(s.submit(drawn(m, 15, -10)).result, "ok", char);
    assert.ok(s.complete, char);
  }
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { FASTEST, FURTHEST, NOISE, currentSheet, distanceTo, fillOutlines, findCurrent, isInside, noiseSheet } from "../scripts/flow.mjs";

const box = (x, y, w, h) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
const at = (current, x, y) => {
  const i = (Math.floor(y * current.cells) * current.cols) + Math.floor(x * current.cells);
  return { across: current.across[i], down: current.down[i], bank: current.bank[i] };
};

test("an outline inside another one is a hole", () => {
  const outlines = [box(0, 0, 4, 4), box(1, 1, 2, 2)];
  assert.equal(isInside(outlines, 0.5, 0.5), true);
  assert.equal(isInside(outlines, 2, 2), false);
  const filled = fillOutlines(outlines, 8, 8, 2);
  for ( let i = 0; i < 64; i++ ) assert.equal(!!filled[i], isInside(outlines, ((i % 8) + 0.5) / 2, (Math.floor(i / 8) + 0.5) / 2));
});

test("distances are those to the nearest cell that counts", () => {
  const counts = new Uint8Array(20 * 13), spots = [[3, 2], [15, 11], [16, 0]];
  for ( const [x, y] of spots ) counts[(y * 20) + x] = 1;
  distanceTo(counts, 20, 13).forEach((value, i) => {
    const nearest = Math.min(...spots.map(([x, y]) => Math.hypot((i % 20) - x, Math.floor(i / 20) - y)));
    assert.ok(Math.abs(value - nearest) < 1e-4);
  });
});

test("a straight river flows evenly along its line, and slower water has no way out through a bank", () => {
  const current = findCurrent({ size: [10, 4], outline: [box(-1, 1, 12, 2)], flow: [[[0, 2], [10, 2]]] });
  for ( const x of [0.2, 3, 5, 9.8] ) {
    assert.ok(Math.abs(at(current, x, 2).across - 1) < 0.02, `at ${x}: ${at(current, x, 2).across}`);
    assert.ok(Math.abs(at(current, x, 2).down) < 0.02);
  }
  assert.ok(Math.abs(at(current, 5, 2).bank - 1) < 0.15);
  assert.equal(at(current, 5, 0.1).across, 0);
});

test("a direction is enough for a river with a bend, because the banks lead the water", () => {
  const river = [[0, 1], [8, 1], [8, 9], [6, 9], [6, 3], [0, 3]];
  const current = findCurrent({ size: [9, 9], outline: [river], flow: 135 });
  const along = at(current, 3, 2), past = at(current, 7, 6);
  assert.ok((along.across > 0.7) && (Math.abs(along.down) < 0.15), JSON.stringify(along));
  assert.ok((past.down > 0.7) && (Math.abs(past.across) < 0.15), JSON.stringify(past));
});

test("a narrow part is faster than a wide one", () => {
  const river = [[0, 0], [4, 0], [5, 1.5], [7, 1.5], [8, 0], [12, 0], [12, 4], [8, 4], [7, 2.5], [5, 2.5], [4, 4], [0, 4]];
  const current = findCurrent({ size: [12, 4], outline: [river], flow: 90, open: [false, true, false, true] });
  assert.ok(at(current, 6, 2).across > 1.5 * at(current, 1.5, 2).across);
});

test("the water parts around a rock", () => {
  const current = findCurrent({ size: [10, 4], outline: [box(0, 0, 10, 4)], flow: 90, rocks: [[5, 2, 0.8]] });
  assert.equal(at(current, 5, 2).bank, 0);
  assert.ok(at(current, 4.2, 1.3).down < -0.1);
  assert.ok(at(current, 4.2, 2.7).down > 0.1);
  assert.ok(at(current, 5, 0.6).across > at(current, 1, 0.6).across);
  assert.ok(at(current, 4.0, 2).across < 0.7);
});

test("a river that starts and ends in the middle of the map flows too", () => {
  const current = findCurrent({ size: [10, 3], outline: [box(1, 1, 8, 1)], flow: [[[1.2, 1.5], [8.8, 1.5]]], open: [false, false, false, false] });
  assert.ok(Math.abs(at(current, 5, 1.5).across - 1) < 0.05);
});

test("a brook that ends in a river doesn't take its water away", () => {
  const river = [[0, 4], [5, 4], [5, 0], [6, 0], [6, 4], [12, 4], [12, 6], [0, 6]];
  const current = findCurrent({ size: [12, 6], outline: [river], flow: [[[0, 5], [12, 5]], [[5.5, 0], [5.5, 5]]] });
  assert.ok(at(current, 5.5, 2).down > 0.3);
  assert.ok(at(current, 10, 5).across > at(current, 2, 5).across);
});

test("without a flow the water is still", () => {
  const current = findCurrent({ size: [5, 5], outline: [box(1, 1, 3, 3)] });
  assert.ok(current.across.every(value => value === 0) && current.down.every(value => value === 0));
  assert.ok(at(current, 2.5, 2.5).bank > 1.2);
});

test("a map-sized sea is worked out quickly and stays within the sheet", () => {
  const start = performance.now();
  const current = findCurrent({ size: [40, 30], outline: [box(0, 0, 40, 30)], flow: 45, rocks: [[20, 15, 3]] });
  assert.ok(performance.now() - start < 3000);
  assert.ok(current.cols * current.rows < 62_000);
  const sheet = currentSheet(current);
  assert.equal(sheet.length, 4 * current.cols * current.rows);
  assert.ok(Math.max(...current.across.map(Math.abs)) <= FASTEST);
  assert.ok(Math.max(...current.bank) <= FURTHEST);
});

test("the noise is the same every time, and every shade is as common", () => {
  const noise = noiseSheet();
  assert.deepEqual(noise, noiseSheet());
  const counts = new Uint32Array(256);
  for ( let i = 0; i < noise.length; i += 4 ) counts[noise[i]]++;
  assert.ok(counts.every(count => count === (NOISE * NOISE) / 256));
});

test("water that leaves a pool gets faster bit by bit", () => {
  const water = { size: [14, 8], outline: [[[0.5, 0.5], [13.5, 0.5], [13.5, 7.5], [0.5, 7.5]]], flow: [[[6, 4], [13.4, 4]]], open: [false, false, false, false] };
  const { cols, cells, across, down } = findCurrent(water), row = Math.floor(4 * cells);
  const speeds = Array.from({ length: Math.floor(10 * cells) }, (_, i) => { const at = (row * cols) + Math.floor(cells) + i; return Math.hypot(across[at], down[at]); });
  const jump = Math.max(...speeds.slice(1).map((speed, i) => Math.abs(speed - speeds[i])));
  assert.ok(jump < 0.2, `it jumps by ${jump}`);
  assert.ok(Math.max(...speeds) > 0.6);
});

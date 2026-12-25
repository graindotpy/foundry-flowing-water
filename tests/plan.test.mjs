import assert from "node:assert/strict";
import { test } from "node:test";
import { PlanError, changeEntry, fillIn, layPlan, layWater, readWater, sameCut, writeWater } from "../scripts/plan.mjs";

const river = { name: "River", outline: [[-1, 4], [12, 4], [12, 6], [-1, 6]], flow: [[0, 5], [10, 5]], speed: 1.5 };

test("the picture of some water goes a little past its banks, but not past the map", () => {
  const { at, water } = layWater(river, [10, 8]);
  assert.deepEqual(at, [0, 3.7, 10, 2.6]);
  assert.deepEqual(water.open, [false, true, false, true]);
  assert.deepEqual(water.flow, [[[0, 1.3], [10, 1.3]]]);
  assert.deepEqual([water.speed, water.shine, water.foam], [1.5, 1, 1]);
});

test("a path becomes a band that flows along it", () => {
  const { water } = layWater({ name: "Brook", path: [[2, 1], [2, 7]], width: 2 }, [10, 8]);
  assert.deepEqual(water.outline, [[[0.3, 0.3], [0.3, 6.3], [2.3, 6.3], [2.3, 0.3]]].map(outline => outline.map(([x, y]) => [x, y])));
  assert.deepEqual(water.flow, [[[1.3, 0.3], [1.3, 6.3]]]);
});

test("what is saved can be read back and gives the same again", () => {
  for ( const entry of [river, { name: "Pond", circle: [5, 4, 2], rocks: [5, 4, 0.5], over: [[4, 4], [5, 4], [5, 5]], pick: false }, { name: "Sea", box: [0, 0, 10, 8], flow: 90 }] ) {
    const { water } = layWater(entry, [10, 8]);
    assert.deepEqual(layWater(writeWater(water), [10, 8]).water, water);
  }
});

test("a plan with mistakes lists all of them", () => {
  const wrong = [{ name: "A" }, { name: "B", box: [0, 0, -1, 2] }, { name: "C", box: [1, 1, 2, 2], speed: 9, flow: "down", colour: "red" }, { name: "C", box: [50, 1, 2, 2] }, {}];
  assert.throws(() => layPlan({ size: [10, 8], water: wrong }), error => {
    assert.ok(error instanceof PlanError);
    assert.equal(error.problems.length, 8, error.message);
    return true;
  });
  assert.throws(() => layPlan({ water: [] }), PlanError);
  assert.throws(() => layPlan({ size: [10, 8] }), PlanError);
  assert.throws(() => layPlan({ size: [10, 8], water: [] }, [30, 20]), /for a map of 10 by 8/);
});

test("a change only touches what it mentions", () => {
  const old = writeWater(layWater(river, [10, 8]).water);
  const faster = layWater(changeEntry(old, { name: "River", speed: 2 }), [10, 8]).water, was = layWater(river, [10, 8]).water;
  assert.equal(faster.speed, 2);
  assert.ok(sameCut(faster, was));
  const moved = changeEntry(old, { name: "River", path: [[0, 2], [10, 2]] });
  assert.equal(moved.outline, undefined);
  assert.equal(moved.flow, undefined);
  assert.equal(changeEntry(old, { name: "River", flow: null }).flow, undefined);
  assert.ok(!sameCut(layWater(moved, [10, 8]).water, was));
});

test("what a scene had before can be put back, also without what was added since", () => {
  const pond = { name: "P", box: [1, 1, 5, 5] }, was = layWater(pond, [10, 8]).water, before = [writeWater(was)];
  const [changed] = fillIn([{ name: "P", flow: 90, rocks: [3, 3, 0.5], over: [[2, 2], [3, 2], [3, 3]] }], new Map([["P", was]]));
  const now = layWater(changed, [10, 8]).water;
  assert.deepEqual([now.flow, now.rocks.length, now.over.length], [90, 1, 1]);
  assert.deepEqual(layWater(fillIn(before, new Map([["P", now]]), true)[0], [10, 8]).water, was);
  // Foundry keeps what was taken away as null.
  assert.ok(sameCut(was, { ...was, over: null, pick: null }));
  assert.deepEqual(writeWater({ ...was, over: null, pick: null }), before[0]);
});

test("flags that make no sense are left alone or put right", () => {
  for ( const saved of [undefined, null, {}, { size: [1, 0], outline: [[[0, 0], [1, 0], [1, 1]]] }, { size: [2, 2], outline: [] }, { size: [2, 2], outline: "x" }] ) assert.equal(readWater(saved), null);
  const water = readWater({ size: [2, 2], outline: [[[0, 0], [1, 0], [1, 1]]], speed: 99, foam: "x", flow: "x", rocks: [[1]], open: 3 });
  assert.deepEqual([water.speed, water.foam, water.flow, water.rocks, water.open], [4, 1, null, [], [true, true, true, true]]);
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { cutWater } from "../scripts/cut.mjs";

const SIZE = 80, PIXELS = 20;
/** A picture of 4 by 4 squares, painted by a function that gives the colour of a spot. */
function paint(colourAt) {
  const data = new Uint8ClampedArray(4 * SIZE * SIZE);
  for ( let y = 0, i = 0; y < SIZE; y++ ) for ( let x = 0; x < SIZE; x++, i += 4 ) data.set([...colourAt(x / PIXELS, y / PIXELS), 255], i);
  return data;
}
const alphaAt = (data, x, y) => data[(4 * ((Math.round(y * PIXELS) * SIZE) + Math.round(x * PIXELS))) + 3];
const WATER = [47, 107, 120], SHALLOW = [127, 176, 168], WOOD = [125, 97, 68], STONE = [150, 145, 135], INK = [25, 22, 20], LEAF = [120, 150, 60];
const outline = [[[0.5, 0.5], [3.5, 0.5], [3.5, 3.5], [0.5, 3.5]]];

test("only the water inside the outline stays, without what lies over it", () => {
  const data = paint((x, y) => {
    if ( (y > 1.5) && (y < 2) ) return WOOD;
    if ( Math.hypot(x - 1, y - 3) < 0.3 ) return STONE;
    if ( Math.hypot(x - 3, y - 3) < 0.3 ) return LEAF;
    return (x < 2) ? WATER : SHALLOW;
  });
  const share = cutWater(data, SIZE, SIZE, { outline }, PIXELS);
  for ( const [x, y] of [[1, 1], [3, 1], [1, 2.4], [2.3, 3]] ) assert.ok(alphaAt(data, x, y) > 250, `${x}, ${y}`);
  for ( const [x, y] of [[0.2, 1], [3.8, 3.8], [2, 1.75], [1, 3], [3, 3]] ) assert.equal(alphaAt(data, x, y), 0, `${x}, ${y}`);
  assert.ok((share > 0.65) && (share < 0.8), String(share));
});

test("pale strokes count as water, but thin leaves and ink don't", () => {
  const data = paint((x, y) => (Math.abs(x - 2) < 0.04) ? [58, 96, 104] : (Math.abs(y - 1) < 0.04) ? [225, 240, 235] : (Math.abs(x - 3) < 0.04) ? LEAF : (Math.abs(x - 2.5) < 0.04) ? INK : WATER);
  cutWater(data, SIZE, SIZE, { outline }, PIXELS);
  assert.ok(alphaAt(data, 2, 2.5) > 240);
  assert.ok(alphaAt(data, 1, 1) > 240);
  assert.ok(alphaAt(data, 3, 2.5) < 130, String(alphaAt(data, 3, 2.5)));
  assert.ok(alphaAt(data, 2.5, 2.5) < 130);
});

test("things can be named, and their colour can be left out of it", () => {
  const data = paint((x, y) => (y > 2) ? WOOD : WATER);
  cutWater(data, SIZE, SIZE, { outline, over: [[[1, 1], [2, 1], [2, 1.5], [1, 1.5]]], pick: false }, PIXELS);
  assert.equal(alphaAt(data, 1.5, 1.25), 0);
  assert.equal(alphaAt(data, 2, 3), 255);
});

test("grey water has no colour to go by, so the outline counts", () => {
  const data = paint(() => [90, 91, 92]);
  assert.ok(cutWater(data, SIZE, SIZE, { outline }, PIXELS) > 0.9);
});

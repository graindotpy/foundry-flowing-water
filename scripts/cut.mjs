/**
 * Cuts the water out of the picture of a map: everything else becomes see-through. There are no Foundry globals here.
 *
 * The outline says where the water is. What was painted over it, such as a bridge, a boulder or reeds, is found by its colour.
 */
import { fillOutlines } from "./flow.mjs";

/** The colour of a pixel: how red rather than green, how yellow rather than blue, and how bright it is (CIE Lab). */
const LINEAR = Float32Array.from({ length: 256 }, (_, i) => (i / 255) ** 2.2);
const CURVE = Float32Array.from({ length: 4097 }, (_, i) => (i / 4096 > 0.008856) ? Math.cbrt(i / 4096) : (7.787 * (i / 4096)) + (16 / 116));
function hue(data, i) {
  const r = LINEAR[data[i]], g = LINEAR[data[i + 1]], b = LINEAR[data[i + 2]];
  const x = CURVE[Math.min(4096, Math.round(4096 * (((0.4124 * r) + (0.3576 * g) + (0.1805 * b)) / 0.9505)))];
  const y = CURVE[Math.min(4096, Math.round(4096 * ((0.2126 * r) + (0.7152 * g) + (0.0722 * b))))];
  const z = CURVE[Math.min(4096, Math.round(4096 * (((0.0193 * r) + (0.1192 * g) + (0.9505 * b)) / 1.089)))];
  return [500 * (x - y), 200 * (y - z), (116 * y) - 16];
}

/** The colour that most of the water has: the fullest spot of a map of all hues, where strong colours count for more. */
export function findWaterColour(data, inside) {
  const SIZE = 64, counts = new Float32Array(SIZE * SIZE), step = Math.max(1, Math.floor(inside.length / 200_000));
  for ( let i = 0; i < inside.length; i += step ) {
    if ( !inside[i] ) continue;
    const [a, b] = hue(data, 4 * i), col = Math.round((a / 2) + 32), row = Math.round((b / 2) + 32);
    if ( (col > 0) && (row > 0) && (col < SIZE - 1) && (row < SIZE - 1) ) counts[(row * SIZE) + col] += Math.min(12, Math.hypot(a, b));
  }
  let best = 0, most = 0;
  for ( let i = SIZE + 1; i < counts.length - SIZE - 1; i++ ) {
    const sum = counts[i] + (0.5 * (counts[i - 1] + counts[i + 1] + counts[i - SIZE] + counts[i + SIZE]));
    if ( sum > most ) { most = sum; best = i; }
  }
  return [2 * ((best % SIZE) - 32), 2 * (Math.floor(best / SIZE) - 32)];
}

const smoothstep = (from, to, value) => { const t = Math.max(0, Math.min(1, (value - from) / (to - from))); return t * t * (3 - (2 * t)); };

/** The highest (or lowest) value within some pixels, across and then down. */
function reach(values, width, height, radius, highest) {
  const out = new Uint8Array(values.length), pick = highest ? Math.max : Math.min;
  const pass = (from, to, count, length, start, step) => {
    for ( let line = 0; line < count; line++ ) {
      const first = start(line);
      for ( let i = 0; i < length; i++ ) {
        let value = from[first + (i * step)];
        for ( let j = Math.max(0, i - radius); j <= Math.min(length - 1, i + radius); j++ ) value = pick(value, from[first + (j * step)]);
        to[first + (i * step)] = value;
      }
    }
  };
  const half = new Uint8Array(values.length);
  pass(values, half, height, width, line => line * width, 1);
  pass(half, out, width, height, line => line, width);
  return out;
}

/** Soften a mask by one pixel. */
function soften(values, width, height) {
  const out = new Uint8Array(values.length);
  for ( let y = 0, i = 0; y < height; y++ ) {
    const up = y ? width : 0, dn = (y < height - 1) ? width : 0;
    for ( let x = 0; x < width; x++, i++ ) {
      const l = x ? 1 : 0, r = (x < width - 1) ? 1 : 0;
      out[i] = ((4 * values[i]) + (2 * (values[i - l] + values[i + r] + values[i - up] + values[i + dn]))
        + values[i - l - up] + values[i + r - up] + values[i - l + dn] + values[i + r + dn]) >> 4;
    }
  }
  return out;
}

/**
 * Make everything in a picture see-through that isn't water.
 * @param {Uint8ClampedArray} data    The picture's pixels, which are changed: red, green, blue and how solid they are
 * @param {number} width
 * @param {number} height
 * @param {object} water
 * @param {[number, number][][]} water.outline    In squares from the picture's corner
 * @param {[number, number][][]} [water.over]     Outlines of what lies over the water
 * @param {boolean} [water.pick=true]             Look for other things over the water by their colour?
 * @param {number} pixels                         How many pixels a square has
 * @returns {number}    How much of the outline turned out to be water, 0 to 1
 */
export function cutWater(data, width, height, { outline, over = [], pick = true }, pixels) {
  const inside = fillOutlines(outline, width, height, pixels), total = inside.reduce((sum, value) => sum + value, 0);
  for ( const one of over ) fillOutlines([one], width, height, pixels).forEach((value, i) => { if ( value ) inside[i] = 0; });
  let mask = inside.map(value => 255 * value);
  const [a0, b0] = pick ? findWaterColour(data, inside) : [0, 0], strong = Math.hypot(a0, b0);
  if ( strong >= 5 ) {
    const x = a0 / strong, y = b0 / strong, other = new Uint8Array(inside.length);
    for ( let i = 0; i < inside.length; i++ ) {
      if ( !inside[i] ) continue;
      const [a, b, bright] = hue(data, 4 * i), along = ((a * x) + (b * y)) / strong, aside = Math.abs((a * y) - (b * x)) / strong;
      mask[i] = 255 * smoothstep(0.18, 0.4, along) * (1 - smoothstep(0.75, 1.15, aside / Math.max(0.6, along)));
      // Surely something else, however thin it is: ink, or another colour, such as that of a leaf.
      const off = strong * Math.max(aside, -along);
      other[i] = (255 - mask[i]) * Math.max(smoothstep(4, 9, off), 1 - smoothstep(12, 22, bright));
    }
    // Other thin lines count as water: strokes on it are too pale to tell, and so are the lines of what lies under it. After
    // that small specks go: they are shiny spots on something else.
    const thin = Math.max(1, Math.round(0.035 * pixels));
    mask = reach(reach(mask, width, height, thin, true), width, height, thin, false);
    mask = reach(reach(mask, width, height, thin, false), width, height, thin, true);
    for ( let i = 0; i < mask.length; i++ ) mask[i] *= inside[i] * (1 - (other[i] / 255));
  }
  mask = soften(mask, width, height);
  let water = 0;
  for ( let i = 0; i < mask.length; i++ ) {
    data[(4 * i) + 3] = Math.round((data[(4 * i) + 3] * mask[i]) / 255);
    water += mask[i];
  }
  return total ? water / (255 * total) : 0;
}

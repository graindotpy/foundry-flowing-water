/**
 * Makes the test pictures: plain colours in simple shapes, which the live test looks for on the screen afterwards.
 */
import { deflateSync } from "node:zlib";

/** The colours of a simple map. */
export const COLOURS = {
  sand: [214, 196, 160], water: [47, 107, 120], wood: [125, 97, 68], red: [255, 0, 0], clear: [0, 0, 0, 0]
};

const CRC = Uint32Array.from({ length: 256 }, (_, n) => {
  for ( let k = 0; k < 8; k++ ) n = (n & 1) ? (0xedb88320 ^ (n >>> 1)) : (n >>> 1);
  return n;
});
const crc = bytes => (bytes.reduce((c, byte) => CRC[(c ^ byte) & 255] ^ (c >>> 8), 0xffffffff) ^ 0xffffffff) >>> 0;

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), data]), ends = Buffer.alloc(8);
  ends.writeUInt32BE(data.length, 0);
  ends.writeUInt32BE(crc(body), 4);
  return Buffer.concat([ends.subarray(0, 4), body, ends.subarray(4)]);
}

/**
 * Paint a picture.
 * @param {number} across     Its size in squares
 * @param {number} down
 * @param {string} ground     The colour everywhere else
 * @param {[string, "box"|"disc", number, number, number, number?][]} shapes    From the bottom up: a colour, then a box
 *   (left, top, width, height) or a disc (its middle and radius), in squares
 * @param {number} [size=100] Pixels per square
 * @returns {Buffer}          A PNG file
 */
export function paint(across, down, ground, shapes = [], size = 100) {
  const width = Math.round(across * size), height = Math.round(down * size), row = (width * 4) + 1;
  const raw = Buffer.alloc(row * height);
  const inside = { box: (x, y, [l, t, w, h]) => (x >= l) && (x < l + w) && (y >= t) && (y < t + h), disc: (x, y, [cx, cy, r]) => Math.hypot(x - cx, y - cy) < r };
  for ( let j = 0; j < height; j++ ) {
    for ( let i = 0; i < width; i++ ) {
      const x = (i + 0.5) / size, y = (j + 0.5) / size;
      const top = shapes.findLast(([, kind, ...at]) => inside[kind](x, y, at));
      const [r, g, b, a = 255] = COLOURS[top?.[0] ?? ground];
      raw.set([r, g, b, a], (j * row) + 1 + (4 * i));
    }
  }
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}


/**
 * Works out how water moves between its banks. There are no Foundry globals here, so it can be unit tested and used by the
 * preview tool.
 *
 * A map only says where the water is and roughly which way it goes: a line drawn down the river, or just a direction. From
 * that this finds a current that goes the same way, that no bank or rock lets through, and that keeps as much water as it
 * gets. So it bends with the river, parts around rocks and speeds up where the banks are close.
 *
 * Positions and lengths are in grid squares from the top left corner of the picture of the water.
 */

/** @typedef {[number, number]} Point */

/**
 * @typedef {object} Water
 * @property {[number, number]} size             How large its picture is
 * @property {Point[][]} outline                 Its banks. An outline inside another one is an island.
 * @property {Point[][]|number|null} [flow]      Lines that the current follows, or one direction for all of it: 0 is up, 90 is
 *                                               right. Without it the water is still.
 * @property {[number, number, number][]} [rocks]    What the current has to go around: [across, down, radius]
 * @property {boolean[]} [open]                  Does the water go on past the top, right, bottom and left of its picture?
 */

/** The sheet with the current has this many cells along a square, or fewer to stay under MOST_CELLS. */
const FINEST = 8;
const MOST_CELLS = 60_000;

/** The highest speed that fits in the sheet, where 1 is the usual speed of this water. */
export const FASTEST = 2.5;

/** Water below this speed counts as still, and this much faster can it be for every square further away from there. */
const CALM = 0.08, GAINS = 0.5;

/** The furthest distance from a bank that fits in the sheet, in squares. */
export const FURTHEST = 2;

/** Is a spot inside these outlines? One inside another is a hole. */
export function isInside(outlines, x, y) {
  let inside = false;
  for ( const outline of outlines ) {
    for ( let i = 0, j = outline.length - 1; i < outline.length; j = i++ ) {
      const [ax, ay] = outline[i], [bx, by] = outline[j];
      if ( ((ay > y) !== (by > y)) && (x < (((bx - ax) * (y - ay)) / (by - ay)) + ax) ) inside = !inside;
    }
  }
  return inside;
}

/**
 * Which cells have their middle inside these outlines?
 * @param {Point[][]} outlines
 * @param {number} cols
 * @param {number} rows
 * @param {number} cells    How many cells lie along a square
 * @returns {Uint8Array}
 */
export function fillOutlines(outlines, cols, rows, cells) {
  const filled = new Uint8Array(cols * rows);
  for ( let row = 0; row < rows; row++ ) {
    const y = (row + 0.5) / cells, crossings = [];
    for ( const outline of outlines ) {
      for ( let i = 0, j = outline.length - 1; i < outline.length; j = i++ ) {
        const [ax, ay] = outline[i], [bx, by] = outline[j];
        if ( (ay > y) !== (by > y) ) crossings.push((((bx - ax) * (y - ay)) / (by - ay)) + ax);
      }
    }
    crossings.sort((one, other) => one - other);
    for ( let i = 0; i + 1 < crossings.length; i += 2 ) {
      const from = Math.max(0, Math.ceil((crossings[i] * cells) - 0.5)), to = Math.min(cols, Math.ceil((crossings[i + 1] * cells) - 0.5));
      if ( to > from ) filled.fill(1, (row * cols) + from, (row * cols) + to);
    }
  }
  return filled;
}

/** For each cell, how many cells it is from the nearest one that counts (Felzenszwalb and Huttenlocher's distance transform). */
export function distanceTo(counts, cols, rows) {
  const FAR = 1e12, squared = Float64Array.from(counts, value => value ? 0 : FAR), most = Math.max(cols, rows);
  const line = new Float64Array(most), found = new Float64Array(most), spots = new Int32Array(most), ends = new Float64Array(most + 1);
  const pass = (start, step, length) => {
    for ( let i = 0; i < length; i++ ) line[i] = squared[start + (i * step)];
    let last = 0;
    spots[0] = 0;
    ends[0] = -Infinity;
    ends[1] = Infinity;
    for ( let i = 1; i < length; i++ ) {
      const meets = () => ((line[i] + (i * i)) - (line[spots[last]] + (spots[last] ** 2))) / (2 * (i - spots[last]));
      let at = meets();
      while ( at <= ends[last] ) { last--; at = meets(); }
      spots[++last] = i;
      ends[last] = at;
      ends[last + 1] = Infinity;
    }
    for ( let i = 0, k = 0; i < length; i++ ) {
      while ( ends[k + 1] < i ) k++;
      found[i] = ((i - spots[k]) ** 2) + line[spots[k]];
    }
    for ( let i = 0; i < length; i++ ) squared[start + (i * step)] = found[i];
  };
  for ( let col = 0; col < cols; col++ ) pass(col, cols, rows);
  for ( let row = 0; row < rows; row++ ) pass(row * cols, 1, cols);
  return Float32Array.from(squared, value => Math.sqrt(Math.min(value, FAR)));
}

/** Where on a line the nearest spot to another one is: how far along the line, and how far away. */
function nearestOn(line, px, py) {
  let best = { along: 0, away: Infinity }, passed = 0;
  for ( let i = 1; i < line.length; i++ ) {
    const [ax, ay] = line[i - 1], [bx, by] = line[i], length = Math.hypot(bx - ax, by - ay);
    const part = length ? Math.max(0, Math.min(length, (((px - ax) * (bx - ax)) + ((py - ay) * (by - ay))) / length)) : 0, share = length ? part / length : 0;
    const away = Math.hypot(px - ax - (share * (bx - ax)), py - ay - (share * (by - ay)));
    if ( away < best.away ) best = { along: passed + part, away };
    passed += length;
  }
  return { ...best, length: passed };
}

/** How close to another line a line has to end to belong to it: a brook that joins a river, or a branch that leaves it. */
const JOINS = 0.6;

/**
 * How far down the river each spot is, in squares: along the nearest line of the guide, or in its direction. A brook's line
 * counts up to where it joins the river, and that of a branch on from where it leaves.
 */
function makeGuide(flow) {
  if ( typeof flow === "number" ) {
    const turn = (flow * Math.PI) / 180, x = Math.sin(turn), y = -Math.cos(turn);
    return (px, py) => (px * x) + (py * y);
  }
  const starts = flow.map(() => null), join = (line, spot) => flow.findIndex((other, i) => (other !== line) && (starts[i] !== null) && (nearestOn(other, ...spot).away < JOINS));
  // The longest line is the river. The others follow from the ones that are known.
  const order = flow.map((line, i) => ({ line, i, length: nearestOn(line, 0, 0).length })).sort((one, other) => other.length - one.length);
  for ( let round = 0; round < flow.length; round++ ) {
    const next = order.find(({ line, i }) => (starts[i] === null) && (join(line, line.at(-1)) + join(line, line[0]) > -2)) ?? order.find(({ i }) => starts[i] === null);
    const { line, i, length } = next, into = join(line, line.at(-1)), from = join(line, line[0]);
    starts[i] = (into >= 0) ? starts[into] + nearestOn(flow[into], ...line.at(-1)).along - length : (from >= 0) ? starts[from] + nearestOn(flow[from], ...line[0]).along : 0;
  }
  return (px, py) => {
    let best = Infinity, down = 0;
    flow.forEach((line, i) => {
      const { along, away } = nearestOn(line, px, py);
      if ( away < best ) { best = away; down = starts[i] + along; }
    });
    return down;
  };
}

/**
 * Where the water comes in and goes out: past the edges of the map, and at the ends of the guide when those are in the middle
 * of the map, such as a spring, a waterfall or a river that disappears into the dark.
 */
function findOpenings(water, wet, guide, bank, { cols, rows, cells }) {
  const open = new Uint8Array(cols * rows), [top, right, bottom, left] = water.open ?? [true, true, true, true];
  for ( let col = 0; col < cols; col++ ) {
    if ( top ) open[col] = 1;
    if ( bottom ) open[((rows - 1) * cols) + col] = 1;
  }
  for ( let row = 0; row < rows; row++ ) {
    if ( left ) open[row * cols] = 1;
    if ( right ) open[(row * cols) + cols - 1] = 1;
  }
  if ( typeof water.flow === "number" ) {
    let first = Infinity, last = -Infinity;
    wet.forEach((value, i) => { if ( value ) { first = Math.min(first, guide[i]); last = Math.max(last, guide[i]); } });
    wet.forEach((value, i) => { if ( value && ((guide[i] < first + 0.4) || (guide[i] > last - 0.4)) ) open[i] = 1; });
    return open;
  }
  const isOnEdge = i => open[i] === 1;
  for ( const line of water.flow ) {
    for ( const [x, y] of [line[0], line.at(-1)] ) {
      if ( water.flow.some(other => (other !== line) && (nearestOn(other, x, y).away < JOINS)) ) continue;
      const away = i => Math.hypot((((i % cols) + 0.5) / cells) - x, ((Math.floor(i / cols) + 0.5) / cells) - y);
      let nearest = -1;
      wet.forEach((value, i) => { if ( value && ((nearest < 0) || (away(i) < away(nearest))) ) nearest = i; });
      // From bank to bank, or there would be a jet in the middle. The end can also be drawn past the bank, such as down a fall.
      const radius = away(nearest) + Math.max(0.3, Math.min(1.2, bank[nearest]));
      if ( (away(nearest) > 0.2) && isOnEdge(nearest) ) continue;
      wet.forEach((value, i) => { if ( value && (away(i) <= radius) ) open[i] = 1; });
    }
  }
  return open;
}

/**
 * Work out the current.
 * @param {Water} water
 * @returns {{cols: number, rows: number, cells: number, across: Float32Array, down: Float32Array, bank: Float32Array}}
 *   For each cell the speed across and down, where 1 is the usual speed of this water, and how many squares it is from the
 *   nearest bank or rock.
 */
export function findCurrent(water) {
  const [width, height] = water.size;
  const cells = Math.min(FINEST, Math.sqrt(MOST_CELLS / (width * height)));
  const cols = Math.max(4, Math.ceil(width * cells)), rows = Math.max(4, Math.ceil(height * cells)), count = cols * rows;
  const wet = fillOutlines(water.outline, cols, rows, cells);
  for ( const [x, y, radius] of water.rocks ?? [] ) {
    for ( let row = Math.max(0, Math.floor((y - radius) * cells)); row < Math.min(rows, (y + radius) * cells); row++ ) {
      for ( let col = Math.max(0, Math.floor((x - radius) * cells)); col < Math.min(cols, (x + radius) * cells); col++ ) {
        if ( Math.hypot(((col + 0.5) / cells) - x, ((row + 0.5) / cells) - y) < radius ) wet[(row * cols) + col] = 0;
      }
    }
  }
  const across = new Float32Array(count), down = new Float32Array(count);
  const bank = distanceTo(wet.map(value => 1 - value), cols, rows).map(value => Math.min(FURTHEST, Math.max(0, value - 0.5) / cells));
  const still = (water.flow === null) || (water.flow === undefined) || (Array.isArray(water.flow) && !water.flow.length);
  const current = { cols, rows, cells, across, down, bank };
  if ( still || !wet.includes(1) ) return current;

  // Like water that seeps through the ground, it goes from high to low pressure, and evenly wherever nothing is in its way. In
  // the openings the pressure follows from how far down the river they are. Everywhere else it is the middle of that around it,
  // which successive over-relaxation finds.
  const wayDown = makeGuide(water.flow), p = new Float32Array(count), free = [[], []];
  for ( let i = 0; i < count; i++ ) if ( wet[i] ) p[i] = wayDown(((i % cols) + 0.5) / cells, (Math.floor(i / cols) + 0.5) / cells);
  const open = findOpenings(water, wet, p, bank, current);
  for ( let i = 0; i < count; i++ ) if ( wet[i] && !open[i] ) free[((i % cols) + Math.floor(i / cols)) % 2].push(i);
  const relax = 2 / (1 + Math.sin(Math.PI / Math.max(cols, rows)));
  for ( let round = 0; round < 2000; round++ ) {
    let worst = 0;
    for ( const colour of free ) {
      for ( const i of colour ) {
        const col = i % cols;
        let sum = 0, sides = 0;
        if ( (col > 0) && wet[i - 1] ) { sum += p[i - 1]; sides++; }
        if ( (col < cols - 1) && wet[i + 1] ) { sum += p[i + 1]; sides++; }
        if ( (i >= cols) && wet[i - cols] ) { sum += p[i - cols]; sides++; }
        if ( (i < count - cols) && wet[i + cols] ) { sum += p[i + cols]; sides++; }
        if ( !sides ) continue;
        const change = (sum / sides) - p[i];
        p[i] += relax * change;
        worst = Math.max(worst, Math.abs(change));
      }
    }
    if ( worst < 0.0002 ) break;
  }

  // The speed through each side of a cell, and from both of them that in its middle.
  let sum = 0, squares = 0;
  for ( let row = 0, i = 0; row < rows; row++ ) {
    for ( let col = 0; col < cols; col++, i++ ) {
      if ( !wet[i] ) continue;
      const through = (ok, j) => (ok && wet[j]) ? Math.sign(j - i) * (p[j] - p[i]) * cells : 0;
      const [l, r, t, b] = [through(col > 0, i - 1), through(col < cols - 1, i + 1), through(row > 0, i - cols), through(row < rows - 1, i + cols)];
      // At the edge of the picture the water just goes on.
      across[i] = ((col === 0 ? r : l) + (col === cols - 1 ? l : r)) / 2;
      down[i] = ((row === 0 ? b : t) + (row === rows - 1 ? t : b)) / 2;
      const speed = Math.hypot(across[i], down[i]);
      sum += speed;
      squares += speed * speed;
    }
  }
  // Make the usual speed 1: that where most of the water goes along, so that a big pool beside a brook doesn't count. In truth
  // a narrow part can be ten times as fast as a wide one, which would look odd on a map, so the differences get smaller.
  const usual = sum ? squares / sum : 1;
  for ( let i = 0; i < count; i++ ) {
    const speed = Math.hypot(across[i], down[i]) / usual;
    if ( !speed ) continue;
    const factor = Math.min(FASTEST, speed ** 0.6) / speed / usual;
    across[i] *= factor;
    down[i] *= factor;
  }
  // Where a line starts in the middle of a pool, water that stands still would turn into a river from one spot to the next. So
  // it gets faster bit by bit from there.
  const calm = distanceTo(wet.map((value, i) => (value && (Math.hypot(across[i], down[i]) < CALM)) ? 1 : 0), cols, rows);
  for ( let i = 0; i < count; i++ ) {
    const speed = Math.hypot(across[i], down[i]), most = CALM + (GAINS * calm[i] / cells);
    if ( speed <= most ) continue;
    across[i] *= most / speed;
    down[i] *= most / speed;
  }
  spread(current, wet);
  return current;
}

/**
 * How much of a guide's lines the water really follows, 0 to 1. It is low if the lines are beside the water, or if the outline
 * has a gap in it, such as under a bridge.
 */
export function followed({ flow, outline }, { cols, rows, cells, across, down }) {
  if ( !Array.isArray(flow) ) return across.some((value, i) => Math.hypot(value, down[i]) > 0.1) ? 1 : 0;
  let spots = 0, found = 0;
  for ( const line of flow ) {
    for ( let i = 1; i < line.length; i++ ) {
      const [ax, ay] = line[i - 1], [bx, by] = line[i], length = Math.hypot(bx - ax, by - ay) || 1;
      for ( let part = 0.1; part < length; part += 0.2 ) {
        const x = ax + ((part / length) * (bx - ax)), y = ay + ((part / length) * (by - ay)), col = Math.floor(x * cells), row = Math.floor(y * cells);
        if ( (col < 0) || (row < 0) || (col >= cols) || (row >= rows) ) continue;
        const cell = (row * cols) + col, speed = Math.hypot(across[cell], down[cell]);
        spots++;
        if ( isInside(outline, x, y) && (speed > 0.1) && ((across[cell] * (bx - ax)) + (down[cell] * (by - ay)) > 0.5 * speed * length) ) found++;
      }
    }
  }
  return spots ? found / spots : 0;
}

/** Let the current go on for a few cells into the banks, so that it doesn't slow down to nothing in the cells between. */
function spread({ cols, rows, across, down }, wet) {
  const known = wet.slice();
  for ( let round = 0; round < 3; round++ ) {
    const found = [];
    for ( let i = 0; i < known.length; i++ ) {
      if ( known[i] ) continue;
      const col = i % cols, row = Math.floor(i / cols);
      let x = 0, y = 0, number = 0;
      for ( const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, -1], [-1, 1], [1, 1]] ) {
        if ( (col + dx < 0) || (col + dx >= cols) || (row + dy < 0) || (row + dy >= rows) ) continue;
        const j = i + dx + (dy * cols);
        if ( !known[j] ) continue;
        x += across[j];
        y += down[j];
        number++;
      }
      if ( number ) found.push([i, x / number, y / number]);
    }
    for ( const [i, x, y] of found ) {
      across[i] = x;
      down[i] = y;
      known[i] = 1;
    }
  }
}

/** The current as colours for the graphics card: red and green for the speed across and down, blue for how far the bank is. */
export function currentSheet({ cols, rows, across, down, bank }) {
  const colours = new Uint8Array(4 * cols * rows);
  const speed = value => Math.round(127.5 + (127.5 * Math.max(-1, Math.min(1, value / FASTEST))));
  for ( let i = 0; i < cols * rows; i++ ) colours.set([speed(across[i]), speed(down[i]), Math.round((255 * bank[i]) / FURTHEST), 255], 4 * i);
  return colours;
}

/** How many pixels the sheet with the ripples has across and down. It repeats without a seam. */
export const NOISE = 256;

/** Ripples: four pictures of soft, even noise, one for each colour. They are always the same, so all players see the same water. */
export function noiseSheet() {
  let seed = 20261225;
  const random = () => {
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const colours = new Uint8Array(4 * NOISE * NOISE), smooth = t => t * t * t * ((t * ((t * 6) - 15)) + 10);
  for ( let channel = 0; channel < 4; channel++ ) {
    const sum = new Float32Array(NOISE * NOISE);
    for ( const [grid, share] of [[64, 1], [32, 0.5]] ) {
      const ways = Array.from({ length: grid * grid }, () => { const a = 2 * Math.PI * random(); return [Math.cos(a), Math.sin(a)]; });
      const cell = NOISE / grid;
      for ( let y = 0, i = 0; y < NOISE; y++ ) {
        for ( let x = 0; x < NOISE; x++, i++ ) {
          const u = (x + 0.5) / cell, v = (y + 0.5) / cell, col = Math.floor(u), row = Math.floor(v), fx = u - col, fy = v - row;
          const corner = (dx, dy) => { const [wx, wy] = ways[(((row + dy) % grid) * grid) + ((col + dx) % grid)]; return ((fx - dx) * wx) + ((fy - dy) * wy); };
          const [sx, sy] = [smooth(fx), smooth(fy)];
          const top = corner(0, 0) + (sx * (corner(1, 0) - corner(0, 0))), bottom = corner(0, 1) + (sx * (corner(1, 1) - corner(0, 1)));
          sum[i] += share * (top + (sy * (bottom - top)));
        }
      }
    }
    // Every shade of grey is as common as the others. So "the brightest tenth" is always a tenth of the water.
    const order = Uint32Array.from(sum.keys()).sort((one, other) => sum[one] - sum[other]);
    order.forEach((i, rank) => { colours[(4 * i) + channel] = Math.floor((256 * rank) / order.length); });
  }
  return colours;
}

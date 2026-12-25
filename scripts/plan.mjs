/**
 * The list of a map's water, as people and scripts write it, and what is saved of it. There are no Foundry globals here.
 */
export const MOD = "grainserver-flowing-water";

/** How far the picture of some water goes on past its banks, in squares. */
const AROUND = 0.3;

/** What an entry can say about how the water looks: the least, the most and what it is when left out. */
export const LOOKS = Object.freeze({ speed: [0, 4, 1], shine: [0, 3, 1], foam: [0, 3, 1] });

const KEYS = ["name", "outline", "box", "circle", "path", "width", "flow", "rocks", "over", "pick", "remove", ...Object.keys(LOOKS)];

/** Everything that is wrong with a plan. */
export class PlanError extends Error {
  constructor(problems) {
    super(problems.join("\n"));
    this.name = "PlanError";
    this.problems = problems;
  }
}

const round = value => Math.round(value * 100) / 100;
const isNumber = value => (typeof value === "number") && Number.isFinite(value);
const isNumbers = (value, length) => Array.isArray(value) && (value.length === length) && value.every(isNumber);
const isLine = (value, least) => Array.isArray(value) && (value.length >= least) && value.every(point => isNumbers(point, 2));

/** One thing or a list of several, as a list. */
const several = (value, isOne) => isOne(value) ? [value] : (Array.isArray(value) && value.length && value.every(isOne)) ? value : null;

/** The outline of a band along a line, a square wide or whatever it says. */
function band(line, width) {
  const half = i => (Array.isArray(width) ? width[Math.min(i, width.length - 1)] : width) / 2;
  const sides = [[], []];
  line.forEach(([x, y], i) => {
    const [ax, ay] = line[Math.max(0, i - 1)], [bx, by] = line[Math.min(line.length - 1, i + 1)], size = Math.hypot(bx - ax, by - ay) || 1;
    const nx = -(by - ay) / size, ny = (bx - ax) / size;
    sides[0].push([x + (half(i) * nx), y + (half(i) * ny)]);
    sides[1].unshift([x - (half(i) * nx), y - (half(i) * ny)]);
  });
  return [...sides[0], ...sides[1]];
}

/** Round off a line, so that a river needs only a few points. */
export function curve(line, steps = 6) {
  if ( line.length < 3 ) return line;
  const at = i => line[Math.max(0, Math.min(line.length - 1, i))];
  return line.slice(1).flatMap((_, i) => Array.from({ length: steps }, (_, k) => {
    const t = k / steps, [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    return [0, 1].map(j => 0.5 * ((2 * b[j]) + ((c[j] - a[j]) * t) + (((2 * a[j]) - (5 * b[j]) + (4 * c[j]) - d[j]) * t * t)
      + (((3 * b[j]) - a[j] - (3 * c[j]) + d[j]) * t * t * t)));
  })).concat([line.at(-1)]);
}

const circleLine = ([x, y, radius]) => Array.from({ length: 48 }, (_, i) => [x + (radius * Math.cos((i * Math.PI) / 24)), y + (radius * Math.sin((i * Math.PI) / 24))]);
const boxLine = ([x, y, width, height]) => [[x, y], [x + width, y], [x + width, y + height], [x, y + height]];

/**
 * Check one entry and work out where its picture goes and what is saved with it.
 * @param {object} entry                  See README.md
 * @param {[number, number]} mapSize      The size of the map in squares
 * @returns {{name: string, at: number[], water: object, cut: object}}
 *   The place of its picture on the map, what is saved, and what cutWater needs. Both are measured from the picture's corner.
 * @throws {PlanError}
 */
export function layWater(entry, mapSize) {
  const problems = [], name = entry?.name, called = (typeof name === "string") && name.trim() ? `"${name}"` : "One of the entries";
  const problem = text => problems.push(`${called}: ${text}`);
  if ( !(entry && (typeof entry === "object")) || (called === "One of the entries") ) throw new PlanError(["Every entry needs a name of its own."]);
  for ( const key of Object.keys(entry) ) if ( !KEYS.includes(key) ) problem(`there is no "${key}".`);

  const shapes = ["outline", "box", "circle", "path"].filter(key => entry[key] !== undefined);
  let outline = null;
  if ( shapes.length !== 1 ) problem("give it one of outline, box, circle or path.");
  else if ( shapes[0] === "outline" ) outline = several(entry.outline, value => isLine(value, 3));
  else if ( shapes[0] === "box" ) outline = several(entry.box, value => isNumbers(value, 4) && (value[2] > 0) && (value[3] > 0))?.map(boxLine);
  else if ( shapes[0] === "circle" ) outline = several(entry.circle, value => isNumbers(value, 3) && (value[2] > 0))?.map(circleLine);
  else if ( isLine(entry.path, 2) ) {
    const width = entry.width ?? 1, widths = Array.isArray(width) ? width : [width];
    if ( !widths.length || !widths.every(value => isNumber(value) && (value > 0)) ) problem("the width has to be more than 0, or a list of such numbers.");
    else {
      const smooth = Array.isArray(width) ? curve(entry.path.map((_, i) => [width[Math.min(i, width.length - 1)], 0])).map(([value]) => Math.max(0.05, value)) : width;
      outline = [band(curve(entry.path), smooth)];
    }
  }
  if ( (shapes.length === 1) && !outline && !problems.length ) problem(`the ${shapes[0]} isn't right. Positions are numbers of squares, [across, down].`);

  let flow = entry.flow ?? ((shapes[0] === "path") && outline ? curve(entry.path) : null);
  if ( (flow !== null) && !isNumber(flow) ) {
    const lines = several(flow, value => isLine(value, 2));
    if ( !lines ) problem("the flow has to be a line of positions, a list of lines, or a direction such as 90 for right.");
    flow = lines;
  }
  const rocks = (entry.rocks === undefined) ? [] : several(entry.rocks, value => isNumbers(value, 3) && (value[2] > 0));
  if ( !rocks ) problem("rocks are [across, down, radius].");
  const over = (entry.over === undefined) ? [] : several(entry.over, value => isLine(value, 3));
  if ( !over ) problem("over has to be an outline, or a list of them.");
  if ( (entry.pick !== undefined) && (typeof entry.pick !== "boolean") ) problem("pick is true or false.");
  const looks = {};
  for ( const [key, [least, most, usual]] of Object.entries(LOOKS) ) {
    const value = entry[key] ?? usual;
    if ( !isNumber(value) || (value < least) || (value > most) ) problem(`${key} goes from ${least} to ${most}.`);
    looks[key] = value;
  }
  if ( problems.length ) throw new PlanError(problems);

  // The picture is as big as the water and a little around it, but not bigger than the map.
  const all = outline.flat(), low = [0, 1].map(j => Math.max(0, Math.min(...all.map(point => point[j])) - AROUND));
  const high = [0, 1].map(j => Math.min(mapSize[j], Math.max(...all.map(point => point[j])) + AROUND));
  if ( (high[0] - low[0] <= AROUND) || (high[1] - low[1] <= AROUND) ) throw new PlanError([`${called}: it isn't on the map.`]);
  const at = [low[0], low[1], high[0] - low[0], high[1] - low[1]].map(round);
  const place = line => line.map(([x, y]) => [round(x - at[0]), round(y - at[1])]);
  const placed = outline.map(place);
  const water = {
    name, size: [at[2], at[3]], at: [at[0], at[1]], outline: placed, flow: Array.isArray(flow) ? flow.map(place) : flow,
    rocks: rocks.map(([x, y, radius]) => [...place([[x, y]])[0], radius]),
    open: [low[1] === 0, high[0] === mapSize[0], high[1] === mapSize[1], low[0] === 0], ...looks,
    ...(over.length ? { over: over.map(place) } : {}), ...(entry.pick === false ? { pick: false } : {})
  };
  return { name, at, water, cut: { outline: placed, over: water.over ?? [], pick: entry.pick ?? true } };
}

/**
 * What a tile's flags say about its water, or null if that is nothing that can be drawn. They can come from another world or
 * another version, so nothing in them is taken for granted.
 */
export function readWater(saved) {
  if ( !saved || !isNumbers(saved.size, 2) || !saved.size.every(value => value > 0) ) return null;
  if ( !Array.isArray(saved.outline) || !saved.outline.length || !saved.outline.every(line => isLine(line, 3)) ) return null;
  const { size, outline } = saved, looks = {};
  for ( const [key, [least, most, usual]] of Object.entries(LOOKS) ) looks[key] = isNumber(saved[key]) ? Math.max(least, Math.min(most, saved[key])) : usual;
  const lines = Array.isArray(saved.flow) ? saved.flow.filter(line => isLine(line, 2)) : [];
  return {
    size, outline, flow: isNumber(saved.flow) ? saved.flow : lines.length ? lines : null,
    rocks: Array.isArray(saved.rocks) ? saved.rocks.filter(rock => isNumbers(rock, 3)) : [],
    open: (Array.isArray(saved.open) && (saved.open.length === 4)) ? saved.open.map(Boolean) : [true, true, true, true], ...looks
  };
}

/** Turn what is saved back into an entry for a plan, or null if it isn't water. */
export function writeWater(saved) {
  const water = readWater(saved);
  if ( !water ) return null;
  const [x0, y0] = isNumbers(saved.at, 2) ? saved.at : [0, 0], place = line => line.map(([x, y]) => [round(x + x0), round(y + y0)]);
  const { speed, shine, foam, rocks } = water, over = Array.isArray(saved.over) ? saved.over.filter(line => isLine(line, 3)) : [];
  return {
    name: String(saved.name ?? ""), outline: water.outline.map(place), ...(water.flow === null ? {} : { flow: Array.isArray(water.flow) ? water.flow.map(place) : water.flow }),
    ...(rocks.length ? { rocks: rocks.map(([x, y, radius]) => [...place([[x, y]])[0], radius]) } : {}),
    ...(over.length ? { over: over.map(place) } : {}), ...(saved.pick === false ? { pick: false } : {}), speed, shine, foam
  };
}

/** Do two pieces of water need the same picture? Foundry can keep a flag that was taken away as null. */
export const sameCut = (one, other) => ["at", "size", "outline", "over", "pick"].every(key => JSON.stringify(one?.[key] ?? null) === JSON.stringify(other?.[key] ?? null));

/**
 * The entries of a plan, filled in with what is on the scene already. With replace the plan is all there is, so nothing is.
 * @param {object[]} entries
 * @param {Map<string, object>} there    What is saved of the water on the scene, by its name
 */
export function fillIn(entries, there, replace = false) {
  return entries.map(entry => {
    const old = (replace || entry?.remove) ? null : writeWater(there.get(entry?.name));
    return old ? changeEntry(old, entry) : entry;
  });
}

/** Put the changes of a plan into an entry that is there already. A new shape takes the place of the old one, and null takes a setting away. */
export function changeEntry(old, change) {
  const entry = { ...old, ...change };
  if ( ["box", "circle", "path"].some(key => change[key] !== undefined) && (change.outline === undefined) ) delete entry.outline;
  if ( (change.path !== undefined) && (change.flow === undefined) ) delete entry.flow;
  for ( const key of Object.keys(entry) ) if ( entry[key] === null ) delete entry[key];
  return entry;
}

/** Check a whole plan, and lay out every entry. */
export function layPlan(plan, mapSize = plan?.size) {
  if ( !isNumbers(mapSize, 2) ) throw new PlanError(['The plan needs the size of the map in squares, such as "size": [30, 20].']);
  if ( !Array.isArray(plan?.water) ) throw new PlanError(['The plan needs a list of "water".']);
  const problems = [], laid = [], names = new Set();
  if ( isNumbers(plan.size, 2) && plan.size.some((value, j) => Math.abs(value - mapSize[j]) > 0.51) ) {
    problems.push(`The plan is for a map of ${plan.size.join(" by ")} squares, and this one is ${mapSize.map(round).join(" by ")}.`);
  }
  for ( const entry of plan.water ) {
    if ( names.has(entry?.name) ) problems.push(`"${entry.name}" is there twice.`);
    names.add(entry?.name);
    try { laid.push(entry?.remove ? { name: entry.name, remove: true } : layWater(entry, mapSize)); }
    catch ( error ) {
      if ( !(error instanceof PlanError) ) throw error;
      problems.push(...error.problems);
    }
  }
  if ( problems.length ) throw new PlanError(problems);
  return laid;
}

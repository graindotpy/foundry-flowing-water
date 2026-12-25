/**
 * Draws the moving water on the canvas.
 *
 * A piece of water is an ordinary tile. Only its picture is swapped, for one that this draws anew many times a second. So
 * light, darkness, sight, fading and other modules that draw tiles, such as Parallax, work on it as on any other tile.
 */
import { NOISE, currentSheet, findCurrent, noiseSheet } from "./flow.mjs";
import { MOD, readWater } from "./plan.mjs";
import { FRAGMENT, VERTEX, blurFor } from "./shader.mjs";

/** How often a second the water is drawn, and at most how many pixels it gets for one on the screen. */
const MOTIONS = { light: { rate: 20, detail: 0.5 }, normal: { rate: 30, detail: 1 }, smooth: { rate: Infinity, detail: 1 } };

/** The most pixels that one picture of water can have. */
const MOST_PIXELS = 12_000_000;

/** This many squares past the edges of the screen are drawn too, because Parallax can show them there. */
const BEYOND = 3;

/**
 * @typedef {object} Water
 * @property {Tile} tile
 * @property {PIXI.Texture} art               The still picture
 * @property {PIXI.RenderTexture} moving      The one that takes its place
 * @property {PIXI.Mesh} drawing              What is drawn on that
 * @property {PIXI.Texture} current
 * @property {string} source                  What the current was worked out from
 * @property {number} drawn                   When it was drawn last, in milliseconds
 */

/** @type {Map<Tile, Water>} */
const waters = new Map();

let motion = MOTIONS.normal;
let noise = null;

/** Keep colours on the graphics card. */
function coloursTexture(colours, width, height, options) {
  return PIXI.Texture.fromBuffer(colours, width, height, {
    format: PIXI.FORMATS.RGBA, type: PIXI.TYPES.UNSIGNED_BYTE, alphaMode: PIXI.ALPHA_MODES.NPM, scaleMode: PIXI.SCALE_MODES.LINEAR,
    mipmap: PIXI.MIPMAP_MODES.OFF, ...options
  });
}

/** Set how smoothly water moves on this screen: "off", "light", "normal" or "smooth". */
export function setMotion(value) {
  motion = MOTIONS[value] ?? null;
  if ( !canvas?.ready ) return;
  for ( const tile of canvas.tiles.placeables ) showWater(tile);
}

/** Make the water in a tile move, or leave the tile to Foundry if it has none. This can be called again at any time. */
export function showWater(tile) {
  const settings = motion ? readWater(tile.document.flags[MOD]) : null, art = tile.texture;
  let water = waters.get(tile);
  const isVideo = art?.baseTexture?.resource?.source instanceof HTMLVideoElement;
  if ( !settings || !tile.mesh || tile.mesh.destroyed || !art?.valid || isVideo ) return hideWater(tile);
  if ( water && (water.art !== art) ) {
    hideWater(tile);
    water = null;
  }
  water ??= startWater(tile, art);
  const { speed, shine, foam, ...shape } = settings, source = JSON.stringify(shape);
  if ( water.source !== source ) {
    const current = findCurrent(shape);
    water.current?.destroy(true);
    water.current = coloursTexture(currentSheet(current), current.cols, current.rows);
    water.source = source;
  }
  art.updateUvs();
  const { x0, y0, x2: x1, y2: y1 } = art._uvs;
  Object.assign(water.drawing.shader.uniforms, {
    waterCurrent: water.current, waterSize: shape.size, waterFrame: [x0, y0, x1 - x0, y1 - y0], waterSpeed: speed, waterShine: shine, waterFoam: foam,
    waterBlur: blurFor(art.baseTexture.realWidth * (x1 - x0) / shape.size[0])
  });
  water.squares = shape.size;
  if ( tile.mesh.texture !== water.moving ) {
    // Draw all of it first: Foundry and other modules can look at the picture as soon as the tile has it.
    draw(water, performance.now(), true);
    tile.mesh.texture = water.moving;
  }
}

function startWater(tile, art) {
  // The small copies of the picture are needed to tell what is painted on the water, whatever Foundry's settings say.
  const { baseTexture } = art;
  if ( baseTexture.mipmap !== PIXI.MIPMAP_MODES.ON ) {
    baseTexture.mipmap = PIXI.MIPMAP_MODES.ON;
    baseTexture.update();
  }
  noise ??= coloursTexture(noiseSheet(), NOISE, NOISE, { wrapMode: PIXI.WRAP_MODES.REPEAT, mipmap: PIXI.MIPMAP_MODES.ON });
  const program = PIXI.Program.from(VERTEX, FRAGMENT, "grainserver-flowing-water");
  const shader = new PIXI.Shader(program, {
    waterArt: art, waterCurrent: PIXI.Texture.EMPTY, waterNoise: noise, waterSize: [1, 1], waterFrame: [0, 0, 1, 1], waterTime: 0, waterSpeed: 1,
    waterShine: 1, waterFoam: 1, waterBlur: 0
  });
  const geometry = new PIXI.Geometry().addAttribute("aVertexPosition", new PIXI.Buffer(new Float32Array(8), false), 2);
  const drawing = new PIXI.Mesh(geometry, shader, new PIXI.State(), PIXI.DRAW_MODES.TRIANGLE_STRIP); // A new State doesn't blend.
  drawing.scale.set(art.width, art.height);
  const moving = PIXI.RenderTexture.create({ width: art.width, height: art.height, resolution: 1, scaleMode: PIXI.SCALE_MODES.LINEAR, mipmap: PIXI.MIPMAP_MODES.OFF });
  const water = { tile, art, moving, drawing, current: null, source: "", drawn: 0, squares: [1, 1] };
  waters.set(tile, water);
  return water;
}

/** Give a tile its own picture back. */
export function hideWater(tile) {
  const water = waters.get(tile);
  if ( !water ) return;
  waters.delete(tile);
  const { mesh } = tile;
  if ( mesh && !mesh.destroyed && (mesh.texture === water.moving) ) mesh.texture = water.art?.valid ? water.art : PIXI.Texture.EMPTY;
  water.current?.destroy(true);
  const { shader, geometry } = water.drawing;
  water.drawing.destroy();
  shader.destroy();
  geometry.dispose();
  // Foundry's renderer can still be set up to draw on it.
  const { renderTexture } = canvas.app.renderer;
  if ( renderTexture.current === water.moving ) renderTexture.bind(null);
  water.moving.destroy(true);
}

/** Take away everything, before another scene is drawn. */
export function clearWater() {
  for ( const tile of [...waters.keys()] ) hideWater(tile);
}

/** The part of a tile's picture that the screen shows, from 0 to 1: left, top, right, bottom. Null if it is somewhere else. */
function shownPart({ tile, art, squares }) {
  const { mesh } = tile, [width, height] = canvas.screenDimensions;
  const across = [], down = [];
  for ( const [x, y] of [[0, 0], [width, 0], [0, height], [width, height]] ) {
    const spot = mesh.worldTransform.applyInverse({ x, y });
    across.push((spot.x / art.width) + mesh.anchor.x);
    down.push((spot.y / art.height) + mesh.anchor.y);
  }
  const most = (values, size) => [Math.max(0, Math.min(...values) - (BEYOND / size)), Math.min(1, Math.max(...values) + (BEYOND / size))];
  const [left, right] = most(across, squares[0]), [top, bottom] = most(down, squares[1]);
  return ((left < right) && (top < bottom)) ? [left, top, right, bottom] : null;
}

/** How many pixels the moving picture needs for one of the still one: 1, a half, a quarter or an eighth. */
function detailFor({ tile, art, moving }) {
  const { a, b } = tile.mesh.worldTransform, own = art.baseTexture.resolution;
  const wanted = Math.hypot(a, b) * canvas.app.renderer.resolution * motion.detail / own;
  // Only change it when it is well past the point, or a slow zoom would go back and forth.
  let detail = moving.resolution / own;
  while ( (detail < 1) && (wanted > 1.1 * detail) ) detail *= 2;
  while ( (detail > 0.125) && (wanted < 0.45 * detail) ) detail /= 2;
  while ( art.width * art.height * ((detail * own) ** 2) > MOST_PIXELS ) detail /= 2;
  return detail * own;
}

function draw(water, now, whole = false) {
  const { tile, moving, drawing } = water, resolution = detailFor(water);
  if ( resolution !== moving.resolution ) {
    moving.setResolution(resolution);
    moving.resize(water.art.width, water.art.height, true);
    whole = true;
  }
  const part = whole ? [0, 0, 1, 1] : shownPart(water);
  if ( !part ) return;
  const [left, top, right, bottom] = part, buffer = drawing.geometry.getBuffer("aVertexPosition");
  buffer.data.set([left, top, right, top, left, bottom, right, bottom]);
  buffer.update();
  drawing.shader.uniforms.waterTime = (now / 1000) % 36_000;
  canvas.app.renderer.render(drawing, { renderTexture: moving, clear: whole });
  water.drawn = now;
}

/** Draw all water that can be seen, if it is time to. This runs before Foundry draws the canvas. */
export function drawWaters() {
  if ( !motion || !canvas.ready ) return;
  const now = performance.now();
  for ( const water of waters.values() ) {
    const { mesh } = water.tile;
    if ( !mesh || mesh.destroyed || !mesh.visible || !mesh.renderable || !(mesh.worldAlpha > 0) ) continue;
    if ( now - water.drawn < (1000 / motion.rate) - 2 ) continue;
    draw(water, now);
  }
}

/** For tests: what is drawn at the moment. */
export const countWaters = () => Array.from(waters.values(), ({ tile, moving, drawn }) => ({ tile: tile.id, width: moving.baseTexture.realWidth, height: moving.baseTexture.realHeight, drawn }));

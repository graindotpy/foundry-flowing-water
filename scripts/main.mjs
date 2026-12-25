/**
 * [Grainserver] Flowing Water
 * Makes the water that is painted on a map move.
 *
 * The water of a map is one short, readable list, the plan (see README.md), which scripts read and write through the module's
 * API. Each entry becomes a tile with the water cut out of the map's own picture, and water.mjs makes that move.
 */
import { cutWater } from "./cut.mjs";
import { findCurrent, followed } from "./flow.mjs";
import { LOOKS, MOD, fillIn, layPlan, readWater, sameCut, writeWater } from "./plan.mjs";
import { clearWater, countWaters, drawWaters, hideWater, setMotion, showWater } from "./water.mjs";

const say = (key, data) => game.i18n.format(`GSFW.${key}`, data);

Hooks.once("init", () => {
  const choices = Object.fromEntries(["off", "light", "normal", "smooth"].map(key => [key, `GSFW.Settings.Motion.${key}`]));
  game.settings.register(MOD, "motion", {
    name: "GSFW.Settings.Motion.Name", hint: "GSFW.Settings.Motion.Hint", scope: "client", config: true, type: String, choices, default: "normal", onChange: setMotion
  });
  setMotion(game.settings.get(MOD, "motion"));
  const mod = game.modules.get(MOD);
  if ( mod ) mod.api = { help, read, apply, look, waters: countWaters };
});

/* -------------------------------------------- */
/*  Keeping up with the scene on screen         */
/* -------------------------------------------- */

let ticker = null;

Hooks.on("canvasReady", () => {
  if ( ticker !== canvas.app.ticker ) {
    ticker = canvas.app.ticker;
    ticker.add(drawWaters);
  }
  for ( const tile of canvas.tiles.placeables ) showWater(tile);
});
Hooks.on("canvasTearDown", clearWater);
Hooks.on("refreshTile", showWater);
Hooks.on("destroyTile", hideWater);
Hooks.on("updateTile", (tile, changes) => {
  if ( ("flags" in changes) && tile.object ) showWater(tile.object);
});

/* -------------------------------------------- */
/*  A tile's settings                           */
/* -------------------------------------------- */

Hooks.on("renderTileConfig", (app, root) => {
  const tile = app._preview ?? app.document, water = readWater(tile.flags[MOD]);
  root.querySelector(".gsfw-water")?.remove();
  const place = root.querySelector('.tab[data-tab="appearance"]');
  if ( !water || !place ) return;
  const { NumberField } = foundry.data.fields, set = document.createElement("fieldset");
  set.className = "gsfw-water";
  set.append(Object.assign(document.createElement("legend"), { textContent: say("Tile.Title") }));
  set.append(Object.assign(document.createElement("p"), { className: "hint", textContent: say("Tile.Hint") }));
  for ( const [key, [min, max]] of Object.entries(LOOKS) ) {
    const field = new NumberField({ min, max, step: 0.05, nullable: false, label: say(`Tile.${key}`) });
    set.append(field.toFormGroup({ rootId: app.id }, { name: `flags.${MOD}.${key}`, value: water[key] }));
  }
  place.append(set);
});

/* -------------------------------------------- */
/*  API                                         */
/* -------------------------------------------- */

/** Find a scene by its id or name. */
function findScene(wanted) {
  if ( wanted instanceof foundry.documents.Scene ) return wanted;
  const found = game.scenes.filter(scene => [scene.id, scene.name].includes(wanted));
  if ( found.length === 1 ) return found[0];
  throw new Error(say(`Problem.${found.length ? "SameScene" : "NoSuchScene"}`, { scene: String(wanted), ids: found.map(scene => scene.id).join(", ") }));
}

/** How large the map of a scene is in squares, where it is in pixels, and how large a square is. */
function mapOf(scene) {
  const { sceneX: x, sceneY: y, sceneWidth: width, sceneHeight: height, size } = scene.getDimensions();
  return { x, y, width, height, pixels: size, size: [width / size, height / size] };
}

const waterTiles = scene => scene.tiles.filter(tile => readWater(tile.flags[MOD]));

/** How to use all this: the README of the installed version, as text. */
async function help() {
  const response = await fetch(foundry.utils.getRoute(`modules/${MOD}/README.md`));
  return response.text();
}

/**
 * Read the plan of a scene. The scene doesn't have to be on screen.
 * @param {Scene|string} scene    A scene, or its id or name
 */
function read(scene) {
  scene = findScene(scene);
  return { scene: scene.name, id: scene.id, size: mapOf(scene).size, water: waterTiles(scene).map(tile => writeWater(tile.flags[MOD])) };
}

/** Load the picture of a scene's map, stretched to the size of the map in its own pixels. */
async function loadMap(scene) {
  const { src } = (scene.firstLevel ?? scene).background ?? {}; // From Foundry v14 on, a scene has levels.
  if ( !src || foundry.helpers.media.VideoHelper.hasVideoExtension(src) ) throw new Error(say("Problem.NoPicture", { scene: scene.name }));
  const image = new Image();
  image.crossOrigin = "anonymous";
  image.src = foundry.utils.getRoute(src);
  try { await image.decode(); }
  catch { throw new Error(say("Problem.NoPicture", { scene: scene.name })); }
  return image;
}

/** Cut one piece of water out of the map. */
async function cut(image, { name, at, cut }, size) {
  const across = image.naturalWidth / size[0], down = image.naturalHeight / size[1], [left, top, width, height] = at;
  const canvas = Object.assign(document.createElement("canvas"), { width: Math.round(width * across), height: Math.round(height * across) });
  const drawing = canvas.getContext("2d", { willReadFrequently: true });
  drawing.drawImage(image, left * across, top * down, width * across, height * down, 0, 0, canvas.width, canvas.height);
  const cutout = drawing.getImageData(0, 0, canvas.width, canvas.height), share = cutWater(cutout.data, canvas.width, canvas.height, cut, across);
  drawing.putImageData(cutout, 0, 0);
  const blob = await new Promise(done => canvas.toBlob(done, "image/webp", 0.92));
  return { name, share, blob };
}

/** Save a picture in the world's own folder. */
async function upload(scene, { name, blob }) {
  const Picker = foundry.applications.apps.FilePicker.implementation, folder = `worlds/${game.world.id}/flowing-water`;
  try { await Picker.createDirectory("data", folder, {}); }
  catch { /* It is there already, or the upload fails. */ }
  // A new name each time, because browsers hold on to pictures that they know. The scene's id isn't in it: a tool that copies
  // scenes with their files can replace that everywhere, also in the name.
  const file = new File([blob], `${scene.name.slugify({ strict: true }) || "scene"}-${name.slugify({ strict: true }) || "water"}-${foundry.utils.randomID(6)}.webp`, { type: "image/webp" });
  const { path } = (await Picker.upload("data", folder, file, {}, { notify: false })) || {};
  if ( !path ) throw new Error(say("Problem.NoUpload", { name }));
  return path;
}

/**
 * Check a plan and use it on a scene. The scene doesn't have to be on screen.
 * @param {Scene|string} scene
 * @param {object} plan                       See README.md. It only has to hold what should change.
 * @param {object} [options]
 * @param {boolean} [options.replace=false]   Is the plan all there is? Then what it doesn't mention goes, water and settings.
 * @param {boolean} [options.dryRun=false]    Only check it and say what would change?
 * @returns {Promise<object>}    { scene, saved, added, changed, removed, warnings, before }
 */
async function apply(scene, plan, { replace = false, dryRun = false } = {}) {
  scene = findScene(scene);
  if ( !Array.isArray(plan?.water) ) layPlan(plan); // It says what is wrong.
  if ( !dryRun && !(game.user.isGM && game.user.can("FILES_UPLOAD") && scene.canUserModify(game.user, "update")) ) throw new Error(say("Problem.NotAllowed"));
  const map = mapOf(scene), there = new Map(waterTiles(scene).map(tile => [tile.flags[MOD].name, tile]));
  const water = fillIn(plan.water, new Map([...there].map(([name, tile]) => [name, tile.flags[MOD]])), replace);
  const laid = layPlan({ ...plan, water }, map.size), named = new Set(laid.map(({ name }) => name));
  const report = { scene: scene.name, saved: !dryRun, added: [], changed: [], removed: [], warnings: [], before: read(scene) };
  const gone = [...there].filter(([name]) => laid.some(one => one.remove && (one.name === name)) || (replace && !named.has(name)));
  report.removed = gone.map(([name]) => name);

  // Everything that can go wrong comes first, so that a scene is never left half done.
  const image = laid.some(one => !one.remove && !sameCut(one.water, there.get(one.name)?.flags[MOD])) ? await loadMap(scene) : null;
  const make = [], change = [];
  for ( const one of laid ) {
    if ( one.remove ) continue;
    const tile = there.get(one.name), old = tile?.flags[MOD];
    const flags = { [MOD]: one.water }, follows = (one.water.flow === null) ? 1 : followed(one.water, findCurrent(one.water));
    if ( follows < 0.3 ) report.warnings.push(say("Warning.Dry", { name: one.name, share: Math.round(100 * follows) }));
    if ( sameCut(one.water, old) ) {
      if ( JSON.stringify(readWater(old)) === JSON.stringify(readWater(one.water)) ) continue;
      report.changed.push(one.name);
      change.push({ _id: tile.id, flags });
      continue;
    }
    const picture = await cut(image, one, map.size);
    if ( picture.share < 0.3 ) report.warnings.push(say("Warning.Little", { name: one.name, share: Math.round(100 * picture.share) }));
    report[tile ? "changed" : "added"].push(one.name);
    if ( dryRun ) continue;
    const src = await upload(scene, picture), [left, top, width, height] = one.at.map(value => value * map.pixels);
    const box = { x: map.x + left, y: map.y + top, width, height, rotation: 0 };
    // From Foundry v14 on, the place of a tile is that of its middle.
    const place = (game.release.generation >= 14) ? { ...box, x: box.x + (width / 2), y: box.y + (height / 2) } : box;
    const data = { ...place, texture: { src, anchorX: 0.5, anchorY: 0.5, scaleX: 1, scaleY: 1 }, flags };
    if ( tile ) change.push({ _id: tile.id, ...data });
    else {
      const { bottom, top: ceiling } = scene.firstLevel?.elevation ?? {}, floor = Number.isFinite(bottom) ? bottom : Number.isFinite(ceiling) ? Math.min(0, ceiling) : 0;
      // Under everything else that lies on the floor. In a scene with several levels, only on that of the map.
      make.push({ ...data, elevation: floor, sort: Math.min(0, ...scene.tiles.map(({ sort }) => sort)) - 1, locked: true, ...((scene.levels?.size > 1) ? { levels: [scene.firstLevel.id] } : {}) });
    }
  }
  if ( dryRun ) return report;
  if ( make.length ) await scene.createEmbeddedDocuments("Tile", make);
  if ( change.length ) await scene.updateEmbeddedDocuments("Tile", change.map(({ flags, ...data }) => ({ ...data, flags: { [MOD]: replaced(flags[MOD], scene.tiles.get(data._id).flags[MOD]) } })));
  if ( gone.length ) await scene.deleteEmbeddedDocuments("Tile", gone.map(([, tile]) => tile.id));
  return report;
}

/** New flags that also take away the ones they don't have. */
const replaced = (flags, old) => ({ ...Object.fromEntries(Object.keys(old).filter(key => !(key in flags)).map(key => [key, null])), ...flags });

/** Put a spot in the middle of the screen, with this many squares from side to side. */
function look(x, y, across = 12) {
  const { sceneX, sceneY, size } = canvas.dimensions;
  return canvas.pan({ x: sceneX + (x * size), y: sceneY + (y * size), scale: canvas.screenDimensions[0] / (across * size) });
}

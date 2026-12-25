/**
 * Live test of [Grainserver] Flowing Water on a private Foundry instance managed by FoundryKeeper's fk-live tool
 * (Adam-PC: ~/Documents/FoundryKeeper/live-test). Needs no LegendKeeper access.
 *
 *   node tests/live/run-live.mjs [instance=fw1]
 *
 * Creates the instance on first use (a copy of the test world, with the FoundryKeeper module removed so nothing talks to
 * LegendKeeper), links this checkout in, holds the instance's test lock, runs the checks in a headless Chrome on the graphics
 * card as GM user claude2, then stops the server again. It runs on Foundry v13 and v14: FK_LIVE_HOME says which test home to use.
 *
 * Parallax and Scene Bundle are used too where their checkouts are found. For each plan in tests/live/maps with a map of the
 * same name in MAPS (scene.json, plan.json and art, as the map kit makes them), that map is tried with all its scenery.
 *
 * Env: FK_LIVE_HOME, FOUNDRY_USER (default claude2), HEADED=1, KEEP_UP=1 (leave the server running and the scenes there),
 *      SHOTS (screenshot folder, default <FK_LIVE_HOME>/flowing-water-shots), PARALLAX and BUNDLE (their checkouts), MAPS,
 *      ONLY (a regular expression for the names of the groups to run, to try those again).
 */
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { paint } from "./pictures.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const MODULE_DIR = resolve(HERE, "../..");
const FIRST_HOME = join(homedir(), "Documents/FoundryKeeper/live-test");
const HOME = resolve(process.env.FK_LIVE_HOME ?? FIRST_HOME);
const FK = join(HOME, "repo/tools/live/fk-live.mjs");
const NAME = process.argv[2] ?? "fw1";
const INST = join(HOME, "instances", NAME);
const SHOTS = resolve(process.env.SHOTS ?? join(HOME, "flowing-water-shots"));
const MAPS = resolve(process.env.MAPS ?? join(FIRST_HOME, "encounter-scenes/maps"));
const USER = process.env.FOUNDRY_USER ?? "claude2";
const MOD = "grainserver-flowing-water", PAR = "grainserver-parallax", GSB = "grainserver-scene-bundle";
const FILES = "gsfw-test";
const MODES = ["low", "medium", "high", "maximum"];
const win = process.platform === "win32";

const fk = (...args) => {
  const r = spawnSync(process.execPath, [FK, ...args], { stdio: "inherit", env: process.env });
  if ( r.status !== 0 ) throw new Error(`fk-live ${args.join(" ")} failed (${r.status})`);
};
const unlink = at => { try { if ( lstatSync(at) ) rmSync(at, { recursive: false, force: true }); } catch {} };
const link = (target, at) => { unlink(at); symlinkSync(resolve(target), at, win ? "junction" : "dir"); };

// 1. Instance: create once, swap FoundryKeeper out for this module and those that it is tried with.
if ( !existsSync(join(INST, "instance.json")) ) fk("init", NAME);
const modules = join(INST, "Data/modules");
unlink(join(modules, "foundrykeeper"));
link(MODULE_DIR, join(modules, MOD));
const others = [[PAR, process.env.PARALLAX, "parallax-git"], [GSB, process.env.BUNDLE, "scene-bundle-git"]].filter(([id, given, folder]) => {
  const found = [given, join(HOME, folder), join(FIRST_HOME, folder)].find(path => path && existsSync(join(path, "module.json")));
  if ( found ) link(found, join(modules, id));
  else unlink(join(modules, id));
  return found;
}).map(([id]) => id);
const URL_ = `http://127.0.0.1:${JSON.parse(readFileSync(join(INST, "instance.json"), "utf8")).port}`;

// 2. Lock (same format as fk-live, so fk-live and the idle timer respect it).
const lockFile = join(INST, "test.lock");
const lockText = () => `flowing water live test pid ${process.pid} ${new Date().toISOString()}\n`;
try { writeFileSync(lockFile, lockText(), { flag: "wx" }); }
catch ( e ) {
  if ( e.code !== "EEXIST" ) throw e;
  const pid = Number(/pid (\d+)/.exec(readFileSync(lockFile, "utf8"))?.[1]);
  let alive = false; try { process.kill(pid, 0); alive = true; } catch {}
  if ( alive ) { console.error(`instance ${NAME} is in use: ${readFileSync(lockFile, "utf8")}`); process.exit(1); }
  writeFileSync(lockFile, lockText());
}
const DATA = join(INST, "Data", FILES);
let cleaned = false;
const cleanUp = () => {
  if ( cleaned ) return; cleaned = true;
  rmSync(lockFile, { force: true });
  if ( process.env.KEEP_UP ) { console.log(`KEEP_UP set: server left running (stop with fk-live stop ${NAME})`); return; }
  rmSync(DATA, { recursive: true, force: true });
  try { fk("stop", NAME); } catch ( e ) { console.error(e.message); }
};
process.on("exit", cleanUp);
process.on("SIGINT", () => process.exit(130));

// 3. The test map: 20 x 15 squares of 100 pixels, with a river from top to bottom, a bridge across it and a pond.
rmSync(DATA, { recursive: true, force: true });
mkdirSync(DATA, { recursive: true });
const picture = (name, ...painting) => { writeFileSync(join(DATA, `${name}.png`), paint(...painting)); return `${FILES}/${name}.png`; };
const MAP = picture("river", 20, 15, "sand", [["water", "box", 8, 0, 4, 15], ["wood", "box", 7, 7, 6, 1.5], ["water", "disc", 4, 11, 2]]);
const CRATE = picture("crate", 1, 1, "red");
const RIVER = { name: "River", box: [8, 0, 4, 15], flow: 180 }, POND = { name: "Pond", circle: [4, 11, 2] };
/** Parts of that map: left, top, width, height. */
const SPOTS = { river: [8.5, 2, 3, 4], bridge: [8.2, 7.2, 3.6, 1.1], bank: [14, 2, 4, 8], pond: [3, 10, 2, 2] };

const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok: !!ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);
};

let browser;
try {
  fk("start", NAME);
  mkdirSync(SHOTS, { recursive: true });
  const { chromium } = await import(pathToFileURL(join(HOME, "node_modules/playwright-core/index.mjs")).href);
  browser = await chromium.launch({ channel: "chrome", headless: !process.env.HEADED, args: ["--enable-gpu", "--ignore-gpu-blocklist"] });
  const errors = [];
  let phase = "login";
  const page = await (await browser.newContext({ viewport: { width: 1600, height: 1000 } })).newPage();
  page.on("pageerror", e => errors.push(`[${phase}] ${e.stack ?? e}`));
  page.on("console", m => {
    if ( (m.type() === "error") && /grainserver|flowing|gsfw|shader|webgl|uniform/i.test(m.text()) ) errors.push(`[${phase}] ${m.text()}`);
    // Foundry warns when something uses a part of it that is on its way out, with where that was. Chrome warns about WebGL.
    if ( (m.type() === "warning") && (m.text().includes(`modules/${MOD}/`) || /GL_INVALID|INVALID_/.test(m.text())) ) errors.push(`[${phase}] ${m.text()}`);
  });
  const enter = async () => {
    await page.goto(`${URL_}/join`);
    await page.selectOption('select[name="userid"], select[name="userId"]', { label: USER }); // v13, v14
    await page.click('button[name="join"]');
    await page.waitForFunction(() => window.game?.ready === true, null, { timeout: 120000 });
    await page.addStyleTag({ content: ".gsfw-bare * { visibility: hidden !important } .gsfw-bare #board { visibility: visible !important }" });
    await page.evaluate(() => {
      const read = async png => {
        const picture = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob());
        const pen = new OffscreenCanvas(picture.width, picture.height).getContext("2d");
        pen.drawImage(picture, 0, 0);
        return pen.getImageData(0, 0, picture.width, picture.height);
      };
      /** For each part of the map: how much of it differs between two screenshots, from 0 to 1. */
      window.gsfwChanges = async (one, other, spots) => {
        const [a, b] = await Promise.all([read(one), read(other)]), { sceneX, sceneY, size } = canvas.dimensions;
        return Object.fromEntries(Object.entries(spots).map(([name, [x, y, w, h]]) => {
          const from = canvas.stage.worldTransform.apply({ x: sceneX + (x * size), y: sceneY + (y * size) }), to = canvas.stage.worldTransform.apply({ x: sceneX + ((x + w) * size), y: sceneY + ((y + h) * size) });
          let all = 0, changed = 0;
          for ( let j = Math.max(0, Math.round(from.y)); j < Math.min(a.height, to.y); j++ ) for ( let i = Math.max(0, Math.round(from.x)); i < Math.min(a.width, to.x); i++ ) {
            const at = 4 * ((j * a.width) + i);
            all++;
            if ( [0, 1, 2].some(c => Math.abs(a.data[at + c] - b.data[at + c]) > 3) ) changed++;
          }
          return [name, all ? changed / all : -1];
        }));
      };
    });
  };
  await enter();
  const wanted = [MOD, ...others];
  const needsReload = await page.evaluate(async wanted => {
    const conf = foundry.utils.deepClone(game.settings.get("core", "moduleConfiguration"));
    if ( wanted.every(id => conf[id]) && !conf.foundrykeeper ) return false;
    await game.settings.set("core", "moduleConfiguration", { ...conf, ...Object.fromEntries(wanted.map(id => [id, true])), foundrykeeper: false });
    return true;
  }, wanted);
  if ( needsReload ) { await page.waitForTimeout(1000); await enter(); }

  const about = await page.evaluate(MOD => {
    const { gl } = canvas.app.renderer, info = gl.getExtension("WEBGL_debug_renderer_info"), mod = game.modules.get(MOD);
    return { graphics: gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER), foundry: game.version, mode: canvas.performance.mode, active: mod?.active,
      api: Object.keys(mod?.api ?? {}), title: mod?.title, modules: game.modules.filter(m => m.active).map(m => `${m.id} ${m.version}`) };
  }, MOD);
  console.log(`graphics: ${about.graphics}\nFoundry ${about.foundry}, ${MODES[about.mode]} performance, modules: ${about.modules.join(", ")}`);
  check("Chrome draws on the graphics card", !/SwiftShader|llvmpipe|Basic Render/i.test(about.graphics), about.graphics);
  check("module active with API", about.active && ["help", "read", "apply", "look"].every(name => about.api.includes(name)), about.api.join());
  check("title has the [Grainserver] prefix", about.title === "[Grainserver] Flowing Water", about.title);

  /** Do a group of checks. If one breaks, the others still run. */
  const group = async (name, run) => {
    if ( process.env.ONLY && !new RegExp(process.env.ONLY).test(name) ) return;
    phase = name;
    try { await run(); }
    catch ( e ) { check(`${name}: ran to the end`, false, e.message); await page.screenshot({ path: join(SHOTS, `broken - ${name.replace(/[^\w ,-]/g, "")}.png`) }).catch(() => {}); }
  };
  const api = (name, ...args) => page.evaluate(([MOD, name, args]) => game.modules.get(MOD).api[name](...args), [MOD, name, args]);
  const show = async id => {
    await page.evaluate(async id => { if ( canvas.scene?.id !== id ) await game.scenes.get(id).view(); }, id);
    await page.waitForFunction(id => canvas.ready && (canvas.scene?.id === id), id, { timeout: 60000 });
    await page.waitForTimeout(500);
  };
  const look = async (...view) => { await page.evaluate(([MOD, view]) => { game.modules.get(MOD).api.look(...view); }, [MOD, view]); await page.waitForTimeout(200); };
  const shoot = async save => {
    await page.evaluate(() => { document.body.classList.add("gsfw-bare"); });
    await page.waitForTimeout(100);
    const png = await page.screenshot();
    await page.evaluate(() => document.body.classList.remove("gsfw-bare"));
    if ( save ) writeFileSync(join(SHOTS, `${save}.png`), png);
    return png.toString("base64");
  };
  /** How much of each part of the map changes in most of a second. */
  const moves = async (spots, save) => {
    const one = await shoot(save);
    await page.waitForTimeout(700);
    return page.evaluate(([one, other, spots]) => gsfwChanges(one, other, spots), [one, await shoot(), spots]);
  };
  const words = shares => Object.entries(shares).map(([name, share]) => `${name} ${Math.round(100 * share)}%`).join(", ");
  const setMotion = async value => { await page.evaluate(([MOD, value]) => game.settings.set(MOD, "motion", value), [MOD, value]); await page.waitForTimeout(150); };
  const waterTiles = id => page.evaluate(([MOD, id]) => game.scenes.get(id).tiles.filter(tile => tile.flags[MOD]).map(tile => tile.toObject()), [MOD, id]);
  const refused = (...args) => api("apply", ...args).then(() => "nothing was refused", e => e.message);

  const makeScene = (name, { src = MAP, across = 20, down = 15, size = 100, tiles = [], more = {} } = {}) => page.evaluate(async ([name, src, across, down, size, tiles, more]) => {
    const levels = !!foundry.documents.Level; // Foundry v14 or later
    const made = await Scene.create(foundry.utils.mergeObject({
      name: `GSFW ${name}`, width: across * size, height: down * size, padding: 0.25, tokenVision: false, thumb: null,
      ...(levels ? { levels: [{ _id: "defaultLevel0000", name: "Map", background: { src } }] } : { background: { src } }),
      grid: { size, distance: 5, units: "ft", alpha: 0 }, environment: { globalLight: { enabled: true } }
    }, more));
    const { sceneX, sceneY } = made.getDimensions();
    await made.createEmbeddedDocuments("Tile", tiles.map(({ at: [x, y, w, h], src, over, ...data }) => ({
      ...data, texture: { src, anchorX: 0.5, anchorY: 0.5 }, width: Math.round(w * size), height: Math.round(h * size),
      x: Math.round(sceneX + ((x + (levels ? w / 2 : 0)) * size)), y: Math.round(sceneY + ((y + (levels ? h / 2 : 0)) * size)),
      ...(over ? { occlusion: levels ? { modes: [1], alpha: 0.15 } : { mode: 1, alpha: 0.15 } } : {})
    })), { keepId: true });
    return made.id;
  }, [name, src, across, down, size, tiles, more]);

  phase = "getting ready";
  const before = await page.evaluate(async MOD => {
    if ( game.paused ) await game.togglePause(false, { broadcast: true });
    for ( const scene of game.scenes.filter(s => s.name.startsWith("GSFW ")) ) await scene.delete();
    await game.settings.set(MOD, "motion", "normal");
    return { active: game.scenes.active?.id ?? null, mode: game.settings.get("core", "performanceMode") };
  }, MOD);

  let river;
  const WHOLE = [10, 7.5, 24];
  await group("water on a map", async () => {
    river = await makeScene("River", { tiles: [{ at: [9, 3, 1, 1], src: CRATE, sort: 5 }] });
    await show(river);
    const plan = { water: [RIVER, POND] };
    const dry = await api("apply", river, plan, { dryRun: true });
    check("a dry run says what would change and changes nothing", (dry.added.join() === "River,Pond") && !dry.saved && !dry.warnings.length && ((await waterTiles(river)).length === 0), JSON.stringify([dry.added, dry.warnings]));
    const done = await api("apply", river, plan);
    const made = await waterTiles(river);
    check("each piece of water becomes a locked tile under the other tiles", (done.added.join() === "River,Pond") && (made.length === 2) && made.every(tile => tile.locked && (tile.sort < 5) && !tile.elevation), JSON.stringify(made.map(({ x, y, width, height, sort }) => ({ x, y, width, height, sort }))));
    await page.waitForTimeout(700);
    await look(...WHOLE);
    const shares = await moves(SPOTS, "1 river");
    check("the river moves, and the bridge and the banks stay as they are", (shares.river > 0.15) && (shares.bridge === 0) && (shares.bank === 0), words(shares));
    check("still water moves a little", shares.pond > 0.02, words(shares));
    // The picture lies exactly on the map: with the water still, nothing but the edges can differ from the map without it.
    await setMotion("off");
    const still = await moves(SPOTS), covered = await shoot("1 river, off");
    check("Off keeps all of it still, with the tile's own picture", !Object.values(still).some(Boolean) && ((await api("waters")).length === 0), words(still));
    await page.evaluate(async ([MOD, id]) => game.scenes.get(id).updateEmbeddedDocuments("Tile", game.scenes.get(id).tiles.filter(t => t.flags[MOD]).map(t => ({ _id: t.id, hidden: true, alpha: 0 }))), [MOD, river]);
    await page.waitForTimeout(500);
    const seams = await page.evaluate(([a, b]) => gsfwChanges(a, b, { all: [0, 0, 20, 15] }), [covered, await shoot()]);
    check("the water lies exactly on the water of the map", seams.all < 0.01, words(seams));
    await page.evaluate(async ([MOD, id]) => game.scenes.get(id).updateEmbeddedDocuments("Tile", game.scenes.get(id).tiles.filter(t => t.flags[MOD]).map(t => ({ _id: t.id, hidden: false, alpha: 1 }))), [MOD, river]);
    for ( const motion of ["light", "smooth", "normal"] ) {
      await setMotion(motion);
      const { river } = await moves({ river: SPOTS.river });
      check(`${motion}: the river moves`, river > 0.1, `${Math.round(100 * river)}%, ${JSON.stringify(await api("waters"))}`);
    }
  });

  await group("changing it", async () => {
    const [was] = await waterTiles(river);
    const same = await api("apply", river, { water: [RIVER] });
    check("the same plan again changes nothing", !same.added.length && !same.changed.length && !same.removed.length, JSON.stringify([same.added, same.changed, same.removed]));
    await api("apply", river, { water: [{ name: "River", speed: 2 }] });
    let [now] = await waterTiles(river);
    check("a new speed keeps the picture", (now.flags[MOD].speed === 2) && (now.texture.src === was.texture.src) && (now.flags[MOD].flow === 180), now.texture.src);
    await api("apply", river, { water: [{ name: "River", box: [8, 0, 4, 7] }] });
    [now] = await waterTiles(river);
    check("a new shape gets a new picture and place", (now._id === was._id) && (now.texture.src !== was.texture.src) && (now.height < was.height), `${now.height} high`);
    await page.waitForTimeout(700);
    const shares = await moves({ above: SPOTS.river, below: [8.5, 9, 3, 5] }, "2 half a river");
    check("only what is left of it moves", (shares.above > 0.15) && (shares.below === 0), words(shares));
    const report = await api("apply", river, { water: [RIVER] }, { replace: true });
    check("replace takes the rest away", (report.removed.join() === "Pond") && ((await waterTiles(river)).length === 1), report.removed.join());
    await api("apply", river, report.before, { replace: true });
    check("and what it was before can be put back", (await waterTiles(river)).length === 2);
    await api("apply", river, { water: [{ name: "Pond", flow: 90, over: [[3, 10], [4, 10], [4, 11]] }] });
    const added = (await waterTiles(river)).find(tile => tile.flags[MOD].name === "Pond").flags[MOD];
    await api("apply", river, report.before, { replace: true });
    const undone = (await waterTiles(river)).find(tile => tile.flags[MOD].name === "Pond").flags[MOD], quiet = await api("apply", river, report.before);
    check("also settings that were added since", (added.flow === 90) && (added.over?.length === 1) && (undone.flow === null) && !undone.over && !quiet.changed.length, JSON.stringify([undone.flow, undone.over, quiet.changed]));
    const wrong = [await refused(river, { water: [{ name: "River", speed: 50 }] }), await refused("GSFW nowhere", { water: [] }), await refused(river, {})];
    check("mistakes are refused in plain words", /speed goes from/.test(wrong[0]) && /no scene called/.test(wrong[1]) && !wrong.includes("nothing was refused"), wrong.join(" | "));
    const { warnings } = await api("apply", river, { water: [{ name: "Beach", box: [14, 2, 3, 3], flow: 90 }, { name: "Bridge", box: [7, 6, 6, 3], flow: 180 }] }, { dryRun: true });
    console.log(`warnings: ${JSON.stringify(warnings)}`);
    await api("apply", river, { water: [RIVER, POND] });
  });

  await group("a tile's settings", async () => {
    const read = () => page.evaluate(([MOD, id]) => game.scenes.get(id).tiles.find(t => t.flags[MOD]?.name === "River").flags[MOD], [MOD, river]);
    const opened = await page.evaluate(async ([MOD, id]) => {
      const tile = game.scenes.get(id).tiles.find(t => t.flags[MOD]?.name === "River"), { sheet } = tile;
      await sheet.render({ force: true });
      await new Promise(done => setTimeout(done, 500));
      const fields = [...sheet.element.querySelectorAll(".gsfw-water [name]")].map(field => [field.name.split(".").at(-1), field.value]);
      const field = sheet.element.querySelector(`[name="flags.${MOD}.speed"]`);
      sheet.changeTab?.("appearance", "sheet");
      field.value = 0.5;
      field.dispatchEvent(new Event("change", { bubbles: true }));
      return fields;
    }, [MOD, river]);
    await page.waitForTimeout(400);
    await page.screenshot({ path: join(SHOTS, "3 settings.png") });
    check("they show the speed, streaks and foam", opened.map(([name]) => name).join() === "speed,shine,foam", JSON.stringify(opened));
    await page.evaluate(async ([MOD, id]) => {
      const { sheet } = game.scenes.get(id).tiles.find(t => t.flags[MOD]?.name === "River");
      await sheet.submit();
      await sheet.close();
    }, [MOD, river]);
    await page.waitForTimeout(400);
    const flags = await read();
    check("and saving changes only that", (flags.speed === 0.5) && (flags.flow === 180) && (flags.outline?.[0]?.length === 4), JSON.stringify(flags));
    const plain = await page.evaluate(async ([MOD, id]) => {
      const { sheet } = game.scenes.get(id).tiles.find(t => !t.flags[MOD]);
      await sheet.render({ force: true });
      const found = sheet.element.querySelectorAll(".gsfw-water").length;
      await sheet.close();
      return found;
    }, [MOD, river]);
    check("other tiles have none of them", plain === 0);
    const { shares, count } = { shares: await moves(SPOTS), count: (await api("waters")).length };
    check("the water still moves after its settings were open", (shares.river > 0.05) && (count === 2), `${words(shares)}, ${count} in all`);
  });

  await group("near and far", async () => {
    await look(10, 4, 5);
    await page.waitForTimeout(300);
    const near = await api("waters");
    const close = await moves({ river: [8.5, 3, 3, 2] }, "4 near");
    await look(10, 7.5, 80);
    await page.waitForTimeout(300);
    const far = await api("waters");
    check("water far away is drawn with fewer pixels", far.every(one => near.find(({ tile }) => tile === one.tile).height >= one.height * 2) && (close.river > 0.15), `${near.map(one => one.height)} and ${far.map(one => one.height)} pixels high, ${words(close)}`);
    await look(-60, -60, 10);
    const [one] = await api("waters");
    await page.waitForTimeout(300);
    const [other] = await api("waters");
    check("water off the screen isn't drawn", one.drawn === other.drawn, `${one.drawn} and ${other.drawn}`);
    await look(...WHOLE);
    const back = await moves(SPOTS);
    check("and it moves again when it comes back", back.river > 0.05, words(back));
  });

  await group("it is still a tile", async () => {
    const picked = await page.evaluate(async ([MOD, id]) => {
      const doc = game.scenes.get(id).tiles.find(t => t.flags[MOD]?.name === "River");
      await doc.update({ locked: false });
      canvas.tiles.activate();
      await new Promise(done => setTimeout(done, 500)); // Foundry draws its buttons for the layer.
      const { x, y } = doc.object.center;
      const hits = doc.object.mesh.containsCanvasPoint?.({ x, y: y - 300 }) ?? "not there";
      doc.object.control();
      const controlled = canvas.tiles.controlled.length;
      canvas.tiles.releaseAll();
      canvas.tokens.activate();
      await new Promise(done => setTimeout(done, 500));
      await doc.update({ locked: true });
      return { hits, controlled };
    }, [MOD, river]);
    check("a GM can pick it", (picked.controlled === 1) && (picked.hits !== false), JSON.stringify(picked));
    const night = await page.evaluate(async () => {
      await canvas.scene.update({ "environment.darknessLevel": 1, "environment.globalLight.enabled": false }, { animateDarkness: false });
      await new Promise(done => setTimeout(done, 1200));
    }).then(() => shoot("5 night"));
    const bright = await page.evaluate(async png => {
      const picture = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob()), pen = new OffscreenCanvas(1, 1).getContext("2d");
      const { sceneX, sceneY, size } = canvas.dimensions, { x, y } = canvas.stage.worldTransform.apply({ x: sceneX + (10 * size), y: sceneY + (5 * size) });
      pen.drawImage(picture, x, y, 40, 40, 0, 0, 1, 1);
      return [...pen.getImageData(0, 0, 1, 1).data.slice(0, 3)];
    }, night);
    check("the dark of night lies on it", Math.max(...bright) < 100, bright.join());
    await page.evaluate(() => canvas.scene.update({ "environment.darknessLevel": 0, "environment.globalLight.enabled": true }, { animateDarkness: false }));
    const copy = await page.evaluate(async id => (await game.scenes.get(id).clone({ name: "GSFW Copy" }, { save: true })).id, river);
    await show(copy);
    await look(...WHOLE);
    const shares = await moves(SPOTS);
    check("a copy of the scene has the same moving water", shares.river > 0.05, words(shares));
  });

  if ( others.includes(GSB) ) await group("a scene bundle", async () => {
    const back = await page.evaluate(async ([GSB, id]) => {
      const { api } = game.modules.get(GSB), { blob } = await api.exportScenes([id]), had = new Set(game.scenes.map(s => s.id));
      await api.importBundle(blob);
      const made = game.scenes.find(s => !had.has(s.id));
      await made?.update({ name: "GSFW Bundle" });
      return made?.id;
    }, [GSB, river]);
    await show(back);
    await look(...WHOLE);
    const shares = await moves(SPOTS);
    const tiles = await waterTiles(back), old = await waterTiles(river);
    check("the water goes along in a scene bundle", (shares.river > 0.05) && (shares.bridge === 0) && (tiles.length === 2) && tiles.every(tile => !tile.texture.src.startsWith("files/")) && (tiles[0].texture.src !== old[0].texture.src), `${words(shares)}, ${tiles[0]?.texture.src}`);
    const plan = await api("read", back);
    check("and its plan can be read there", plan.water.map(({ name }) => name).join() === "River,Pond", JSON.stringify(plan).slice(0, 300));
  });

  const setMode = async mode => {
    await page.evaluate(mode => game.settings.set("core", "performanceMode", mode), mode);
    await page.waitForTimeout(1200);
    await page.waitForFunction(() => canvas.ready, null, { timeout: 60000 });
  };
  for ( const [mode, name] of MODES.entries() ) await group(`scenes at ${name} performance`, async () => {
    const other = await makeScene(`At ${name}`);
    await setMode(mode);
    await api("apply", other, { water: [RIVER] });
    for ( const id of [other, river, other] ) await show(id);
    await look(...WHOLE);
    const shares = await moves(SPOTS);
    check(`${name}: the water moves after going from scene to scene`, (shares.river > 0.1) && (shares.bank === 0) && ((await api("waters")).length === 1), words(shares));
  });
  await page.evaluate(mode => game.settings.set("core", "performanceMode", mode), before.mode);
  await page.waitForTimeout(1200);

  /** What a frame takes with the water off and with all of it drawn for every frame, and how many there are a second while the view moves. */
  const speed = (points, across) => page.evaluate(async ([MOD, points, across]) => {
    const { api } = game.modules.get(MOD), { gl } = canvas.app.renderer, { ticker } = canvas.app, { maxFPS } = ticker, pixel = new Uint8Array(4), count = 100;
    ticker.maxFPS = 0;
    const at = i => { const t = (i / count) * points.length, [a, b] = [points[Math.floor(t) % points.length], points[(Math.floor(t) + 1) % points.length]]; return a.map((v, k) => v + ((b[k] - v) * (t % 1))); };
    const time = async motion => {
      await game.settings.set(MOD, "motion", motion);
      const go = i => { api.look(...at(i), across); ticker.update(performance.now()); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel); };
      for ( let i = 0; i < 20; i++ ) go(i);
      const start = performance.now();
      for ( let i = 0; i < count; i++ ) go(i);
      return Number(((performance.now() - start) / count).toFixed(2));
    };
    const [off, smooth] = [await time("off"), await time("smooth")];
    ticker.maxFPS = maxFPS;
    await game.settings.set(MOD, "motion", "normal");
    let frames = 0, last = performance.now(), longest = 0;
    const start = last;
    while ( last - start < 2000 ) { api.look(...at(frames++ % count), across); await new Promise(requestAnimationFrame); const now = performance.now(); longest = Math.max(longest, now - last); last = now; }
    return { off, smooth, fps: Math.round((frames * 1000) / (last - start)), longest: Math.round(longest) };
  }, [MOD, points, across]);

  const plans = readdirSync(join(HERE, "maps")).map(file => file.replace(".json", "")).filter(name => existsSync(join(MAPS, name, "scene.json")));
  console.log(`maps: ${plans.join(", ") || `none found in ${MAPS}`}`);
  for ( const name of plans ) await group(`the map ${name}`, async () => {
    const from = join(MAPS, name), json = file => JSON.parse(readFileSync(file, "utf8"));
    const { water } = json(join(HERE, "maps", `${name}.json`)), S = json(join(from, "scene.json")), plan = json(join(from, "plan.json")), [across, down] = S.size;
    mkdirSync(join(DATA, name), { recursive: true });
    for ( const file of readdirSync(join(from, "art")) ) copyFileSync(join(from, "art", file), join(DATA, name, file));
    const src = file => `${FILES}/${name}/${file}`;
    const id = await makeScene(name, { src: src(S.floor), across, down, size: 128, tiles: S.tiles.map(({ parallax, ...tile }) => ({ ...tile, src: src(tile.src) })) });
    if ( others.includes(PAR) ) await page.evaluate(([PAR, id, plan]) => game.modules.get(PAR).api.apply(id, plan), [PAR, id, { ...plan, map: src(plan.map), tiles: plan.tiles.map(tile => ({ ...tile, picture: src(tile.picture) })) }]);
    const start = Date.now(), report = await api("apply", id, { water }), took = Date.now() - start;
    check(`${name}: its water is cut out without warnings`, (report.added.length === water.length) && !report.warnings.length, `${took} ms ${report.warnings.join(" ")}`);
    await show(id);
    const [{ x, y, width, height, flags }] = await waterTiles(id);
    const { at: [left, top], size: [w, h], flow } = flags[MOD], middle = [left + (w / 2), top + (h / 2)], line = Array.isArray(flow) ? flow[0] : null;
    const spot = line ? line[Math.floor(line.length / 2)].map((v, i) => v + [left, top][i]) : middle;
    await look(across / 2, down / 2, Math.max(across, down * 1.6) * 1.02);
    const shares = await moves({ water: [left, top, w, h] }, `6 ${name}, whole`);
    await look(...spot, 10);
    await shoot(`6 ${name}, close`);
    // From a corner, where Parallax leans most.
    await look(spot[0] - 6, spot[1] - 4, 18);
    await shoot(`6 ${name}, from a corner`);
    const leans = others.includes(PAR) ? await page.evaluate(([MOD]) => canvas.tiles.placeables.find(t => t.document.flags[MOD]).mesh.shader.constructor.name, [MOD]) : "";
    check(`${name}: it moves`, shares.water > 0.02, `${words(shares)}, drawn with ${leans || "Foundry's own shader"}, tile ${[x, y, width, height].map(Math.round)}`);
    const points = [[0.25, 0.5], [0.5, 0.25], [0.75, 0.5], [0.5, 0.75]].map(([a, b]) => [a * across, b * down]), text = ({ off, smooth, fps, longest }) => `${off} ms a frame without, ${smooth} ms with, ${fps} frames a second, longest ${longest} ms`;
    const small = await speed(points, 22);
    await page.setViewportSize({ width: 2560, height: 1440 });
    await page.waitForTimeout(700);
    const large = await speed(points, 28);
    await page.setViewportSize({ width: 1600, height: 1000 });
    await page.waitForTimeout(700);
    check(`${name}: the view moves smoothly`, (small.fps >= 50) && (large.fps >= 50), `1600 x 1000: ${text(small)}; 2560 x 1440: ${text(large)}`);
  });

  phase = "at the end";
  check("no page errors", errors.length === 0, [...new Set(errors)].slice(0, 12).join("\n"));

  if ( !process.env.KEEP_UP ) {
    await page.evaluate(async ([MOD, active]) => {
      await game.settings.set(MOD, "motion", "normal");
      if ( game.scenes.get(active) ) await game.scenes.get(active).view();
      for ( const scene of game.scenes.filter(s => s.name.startsWith("GSFW ")) ) await scene.delete();
    }, [MOD, before.active]);
  }
  await page.evaluate(() => game.logOut()).catch(() => {});
}
catch ( e ) {
  console.error(e);
  check("run completed", false, e.message);
}
finally {
  await browser?.close();
}

const failed = results.filter(r => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed. Screenshots: ${SHOTS}`);
process.exitCode = failed.length ? 1 : 0;

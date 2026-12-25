/**
 * Makes the pictures of a map's water without Foundry, and shows how it will move:
 *
 *   node tools/water.mjs plan.json [--map floor.webp] [--out folder] [--prefix name] [--shot left,top,width]... [--check]
 *                                  [--film left,top,width] [--seconds 8]
 *
 * It uses the module's own code in the Chrome on this computer. README.md says more.
 */
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { MOD, layPlan } from "../scripts/plan.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const TYPES = { ".webp": "image/webp", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".avif": "image/avif", ".mjs": "text/javascript", ".html": "text/html" };
const CHROMES = ["google-chrome", "chromium", "chromium-browser", "chrome", "/opt/pw-browsers/chromium", "C:/Program Files/Google/Chrome/Application/chrome.exe"];

/** A name as a part of a file name. */
export const slug = name => name.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "water";

/** Open a page with Chrome. */
function openChrome(address, profile) {
  const flags = ["--headless=new", "--no-first-run", "--disable-background-networking", "--disable-component-update", "--no-sandbox", "--ignore-gpu-blocklist", "--enable-unsafe-swiftshader", `--user-data-dir=${profile}`, address];
  const found = process.env.CHROME ?? CHROMES.find(name => {
    if ( name.includes("/") ) return existsSync(name);
    try { execFileSync(name, ["--version"], { stdio: "pipe" }); return true; }
    catch { return false; }
  });
  if ( !found ) throw new Error("This needs Chrome. Put its path in the environment variable CHROME.");
  return spawn(found, flags, { stdio: "ignore" });
}

/** Let the page do a job. Results come in one by one. */
async function run(job, map, onResult) {
  const profile = mkdtempSync(path.join(tmpdir(), "water-"));
  let chrome, server;
  try {
    await new Promise((done, fail) => {
      server = createServer(async (request, response) => {
        const name = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
        const give = (type, body) => { response.writeHead(200, { "Content-Type": type }); response.end(body); };
        try {
          if ( name === "/job" ) return give("application/json", JSON.stringify(job));
          if ( name === "/map" ) return give(TYPES[path.extname(map).toLowerCase()] ?? "image/png", readFileSync(map));
          if ( !name.startsWith("/result/") ) {
            const file = path.join(ROOT, name);
            if ( !/^\/(scripts|tools\/preview)\/[\w.]+$/.test(name) || !existsSync(file) ) { response.writeHead(404); return response.end(); }
            return give(TYPES[path.extname(file)], readFileSync(file));
          }
          const parts = [];
          for await ( const part of request ) parts.push(part);
          const what = name.slice("/result/".length), body = Buffer.concat(parts);
          if ( what === "error" ) fail(new Error(body.toString()));
          else if ( what === "done" ) done();
          else onResult(what, body);
          give("text/plain", "");
        }
        catch ( error ) { response.writeHead(500); response.end(); fail(error); }
      }).listen(0, "127.0.0.1", () => {
        try {
          chrome = openChrome(`http://127.0.0.1:${server.address().port}/tools/preview/page.html`, profile);
          chrome.on("error", fail);
          chrome.on("exit", () => fail(new Error("Chrome stopped before it was done.")));
        }
        catch ( error ) { fail(error); }
      });
    });
  }
  finally {
    server?.closeAllConnections();
    server?.close();
    if ( chrome && (chrome.exitCode === null) ) await new Promise(done => { chrome.removeAllListeners("exit"); chrome.on("exit", done); chrome.kill(); });
    // Chrome can still be writing there for a moment, and it is only a temporary folder.
    try { rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
    catch { /* The system clears it up some day. */ }
  }
}

/**
 * Cut the water out of a map, and take pictures of it.
 * @returns {Promise<object[]>}   For each entry a tile: its picture, its place in squares and its flags
 */
export async function makeWater(plan, { map, out, prefix = "", shots = [], check = false, film, seconds = 8, rate = 25, log = console.log }) {
  layPlan(plan);
  mkdirSync(out, { recursive: true });
  const file = (name, end) => path.join(out, `${prefix}${name}${end}`), tiles = [], at = view => view.join("-");
  const job = { plan: { size: plan.size, water: plan.water }, rate, size: [1500, 1000], start: 20, still: check };
  const views = shots.length ? shots : [];
  await run({ ...job, views, frames: 0 }, map, (what, body) => {
    const [kind, ...rest] = what.split(":"), name = rest.join(":");
    if ( kind === "cut" ) writeFileSync(file(slug(name), ".webp"), body);
    else if ( kind === "info" ) {
      const { at, water, share, follows } = JSON.parse(body), picture = `${prefix}${slug(name)}.webp`;
      tiles.push({ picture, at, flags: { [MOD]: water } });
      log(`${picture}: ${at[2]} by ${at[3]} squares, ${Math.round(100 * share)}% of the outline is water`);
      if ( follows < 0.3 ) log(`  LOOK AT THE CURRENT (--check): only ${Math.round(100 * follows)}% of its line lies in water that moves.`);
    }
    else {
      const picture = file(`${kind}-${at(views[Number(name)])}`, ".png");
      writeFileSync(picture, body);
      log(picture);
    }
  });
  if ( film ) {
    const folder = mkdtempSync(path.join(tmpdir(), "film-"));
    try {
      await run({ ...job, views: [film], frames: Math.round(seconds * rate) }, map, (what, body) => {
        if ( what.startsWith("frame:") ) writeFileSync(path.join(folder, `${what.split(":")[2].padStart(5, "0")}.jpg`), body);
      });
      const video = file(`film-${at(film)}`, ".mp4");
      execFileSync(process.env.FFMPEG ?? "ffmpeg", ["-y", "-loglevel", "error", "-framerate", String(rate), "-i", path.join(folder, "%05d.jpg"),
        "-c:v", "libx264", "-crf", "18", "-pix_fmt", "yuv420p", "-movflags", "+faststart", video]);
      log(video);
    }
    finally { rmSync(folder, { recursive: true, force: true }); }
  }
  return tiles;
}

async function main() {
  const { values, positionals: [file] } = parseArgs({ allowPositionals: true, options: {
    map: { type: "string" }, out: { type: "string" }, prefix: { type: "string" }, check: { type: "boolean" }, film: { type: "string" },
    seconds: { type: "string" }, shot: { type: "string", multiple: true, default: [] }
  } });
  if ( !file ) throw new Error("Which plan? node tools/water.mjs plan.json [--map picture] [--out folder] [--shot left,top,width]... [--check] [--film left,top,width]");
  const plan = JSON.parse(readFileSync(file, "utf8")), out = values.out ?? path.dirname(file);
  const map = values.map ?? path.join(path.dirname(file), plan.map ?? "");
  if ( !(values.map || plan.map) || !existsSync(map) ) throw new Error("Where is the picture of the map? Name it in the plan as \"map\", or use --map.");
  const view = text => {
    const numbers = text.split(",").map(Number);
    if ( (numbers.length !== 3) || !numbers.every(Number.isFinite) || (numbers[2] <= 0) ) throw new Error(`"${text}" isn't a view: left,top,width in squares.`);
    return numbers;
  };
  const tiles = await makeWater(plan, { map, out, prefix: values.prefix ?? "", shots: values.shot.map(view), check: values.check,
    film: values.film && view(values.film), seconds: Number(values.seconds ?? 8) });
  const list = path.join(out, `${values.prefix ?? ""}water.json`);
  writeFileSync(list, JSON.stringify({ scene: plan.scene, size: plan.size, tiles }, null, 1));
  console.log(list);
}

if ( process.argv[1] && (path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) ) {
  main().catch(error => { console.error(error.problems?.join("\n") ?? error.message); process.exitCode = 1; });
}

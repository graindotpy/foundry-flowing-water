import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { LOOKS } from "../scripts/plan.mjs";

const read = name => readFileSync(new URL(`../${name}`, import.meta.url), "utf8");
const { GSFW } = JSON.parse(read("lang/en.json"));
const find = key => key.split(".").reduce((at, part) => at?.[part], GSFW);

test("every text that the module shows is there", () => {
  const code = readdirSync(new URL("../scripts", import.meta.url)).map(name => read(`scripts/${name}`)).join("\n");
  const keys = [...code.matchAll(/say\("([\w.]+)"/g), ...code.matchAll(/"GSFW\.([\w.]+)"/g)].map(([, key]) => key);
  keys.push(...Object.keys(LOOKS).map(key => `Tile.${key}`), "Problem.SameScene", "Problem.NoSuchScene", ...["off", "light", "normal", "smooth"].map(key => `Settings.Motion.${key}`));
  assert.ok(keys.length > 15);
  for ( const key of keys ) assert.equal(typeof find(key), "string", key);
});

test("the manifest names files that are there", () => {
  const { esmodules, languages, title, id } = JSON.parse(read("module.json"));
  assert.match(title, /^\[Grainserver\] /);
  assert.equal(id, "grainserver-flowing-water");
  for ( const name of [...esmodules, ...languages.map(({ path }) => path)] ) assert.ok(read(name));
});

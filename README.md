# [Grainserver] Flowing Water

A Foundry VTT module that makes the water painted on a map move. Rivers flow round their bends and rocks, and ponds and
harbours glitter. It takes one short entry for each piece of water, its **plan**, which people and scripts can write,
check, preview and change.

- Foundry VTT v13 or v14, any game system
- GM-facing guide: [GUIDE.md](GUIDE.md) (shown on the Grainserver module docs site)
- In a world, `await game.modules.get("grainserver-flowing-water").api.help()` returns this page for the installed version.

## Install

Paste this manifest URL into Foundry's **Install Module** dialog:

```
https://github.com/graindotpy/foundry-flowing-water/releases/latest/download/module.json
```

## Give a map moving water

```js
const { api } = game.modules.get("grainserver-flowing-water");
const plan = { water: [{ name: "River", path: [[12, 0], [13, 8], [10, 16], [11, 24]], width: 6 }] };
await api.apply("River Crossing", plan, { dryRun: true }); // only says what would change, with warnings
const { before } = await api.apply("River Crossing", plan);
await api.apply("River Crossing", before, { replace: true }); // undo
```

That is all. The module cuts the water out of the map's own picture, leaves out what lies over it (bridges, rocks, reeds,
boats), saves the cut-out in the world's `flowing-water` folder and puts it on the map as a locked tile. The scene doesn't
have to be on screen. Outlines can be generous on dry land, because the colour decides what is water. They should go **under**
bridges and boats, so that the current goes on there.

### The plan

`{ "scene": "River Crossing", "size": [34, 24], "map": "floor.webp", "water": [ … ] }`. In Foundry only `water` is needed.
Everything is in squares from the map's top left corner, `[across, down]`.

| Key | Meaning |
|---|---|
| `name` | Has to be there. A plan that names it again changes it. |
| `outline` | A list of positions, or several such lists. One inside another is a hole, so an island is just one more. |
| `box`, `circle` | In place of an outline: `[left, top, width, height]`, `[across, down, radius]`, or a list of them. |
| `path`, `width` | Or a line down the middle of a river, from its source on, and how wide it is: a number, or one for each position. It is rounded off, so a few positions will do. |
| `flow` | Where the water goes: a line along the river, several for its arms, or a direction in degrees (0 up, 90 right, 180 down). A `path` flows along itself. Without any of these the water is still, as in a pond. |
| `rocks` | `[across, down, radius]`, or a list: the current goes round them. Rocks that are holes in the outline do that by themselves. |
| `over` | Outlines of things over the water that have its colour, to leave out as well. |
| `pick` | `false`: everything in the outline is water, whatever its colour. For grey or many-coloured water. |
| `speed` | 0 to 4, normally 1. A lazy river 0.5, rapids 2. |
| `shine` | 0 to 3, normally 1: the streaks of light on it. |
| `foam` | 0 to 3, normally 1: the foam along its banks. |
| `remove` | `true` takes it away. |

A line of flow only has to give the way; it doesn't have to be exact. Water comes in and goes out where the outline meets the
edge of the map or where the line ends, keeps to its banks, and runs faster where it is narrow.

### API

| | |
|---|---|
| `help()` | This page. |
| `read(scene)` | `{ scene, id, size, water }`, the plan of a scene, which `apply` takes back. |
| `apply(scene, plan, { dryRun, replace })` | A plan only has to hold what should change. `null` takes a setting away. With `replace` the plan is all there is: water and settings that it doesn't mention go. Gives `{ added, changed, removed, warnings, before }`. |
| `look(across, down, squares)` | Moves the view: a spot, and how many squares from side to side. |

`apply` lists everything that is wrong with a plan at once and then changes nothing.

### Without Foundry

`tools/water.mjs` does the same for map pictures on disk, with the module's own code, and shows how it will move. It needs
Node 22 and Chrome, and ffmpeg for films.

```
node tools/water.mjs plan.json --shot 8,6,10 --check          # pictures, also of the current and of what counts as water
node tools/water.mjs plan.json --film 8,6,10 --seconds 6      # a film: left, top and width of the view
node tools/water.mjs plan.json --map floor.webp --out art --prefix river-crossing-
```

It writes a `.webp` for each piece of water and `water.json`: `{ size, tiles: [{ picture, at: [left, top, width, height],
flags }] }`. A script that builds scenes can create the tiles from that: the picture over that box, elevation 0, under
the other tiles, with those `flags`. Nothing else is needed.

Look at the `--check` pictures once for a new map: arrows should follow the river, and only water should be coloured.

## How it works

- **A piece of water is an ordinary tile.** Its flag `grainserver-flowing-water` holds the entry, measured from the tile's
  corner. The module only swaps the picture that the tile's mesh shows for one that it draws anew. So light, darkness, sight
  and fog work as on any tile. Parallax makes it follow the heights of the map, so water in a gorge lies at the bottom of it.
  Scene Bundle and compendiums carry it along. Without the module the map looks as it was painted.
- **The current** (`scripts/flow.mjs`) is worked out once when a scene opens: the flow of water between its banks from where it
  comes in to where it goes out.
- **The picture** (`scripts/shader.mjs`): streaks of light drift along the current, painted ripples shimmer in place, still
  water gets a slow net of light, and banks get foam. What is painted stays where it is.
- **What it costs** (`scripts/water.mjs`): only the water on screen is drawn, 30 times a second, with no more pixels than the
  screen shows. On the Light setting it is 20 times and half the detail.

## Development

```
npm test                              # rules, no Foundry needed
node tests/live/run-live.mjs fw1      # on Adam-PC, on v13; with FK_LIVE_HOME on v14
```

The live test also tries Parallax and Scene Bundle where it finds them, and the maps in `tests/live/maps`.

## Releases

Every push to `main` publishes a release. The version is MAJOR.MINOR from `module.json` and the number of the workflow's run.

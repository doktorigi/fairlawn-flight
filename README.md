# Fair Lawn Flight

A browser flight simulator (three.js, no build step) over Fair Lawn, Paterson and the Passaic River, New Jersey.

**[Fly it in your browser](https://doktorigi.github.io/fairlawn-flight/)** (desktop with a keyboard; the start downloads tens of MB, and more loads as you fly)

![Flying up the Passaic River](docs/river.jpg)

**Run it locally:** double-click `start.cmd`. It needs Node.js, serves this folder on localhost only and opens the browser. It works offline.

**Controls:** press H in flight, or "Controls" in the menu. Arrows fly, W/S throttle, A/D rudder, F/V flaps, B brakes, C camera, Esc menu.

| Path | What it is |
| --- | --- |
| `src/fdm.js` | Flight model, 120 Hz fixed step, SI units |
| `src/geo.js` | Coordinates and height sampling |
| `src/sky.js` | Atmosphere, clouds, haze and the shader patch shared by all materials |
| `src/world.js`, `src/worker.js` | Terrain, imagery streaming, water, trees, buildings |
| `src/scenery.js`, `src/falls.js` | Runways, lights, bridges, traffic, labels, Great Falls |
| `src/aircraft.js`, `src/sound.js` | Aircraft, cockpit, synthesised sound |
| `src/main.js` | Loop, input, cameras, HUD, menu |
| `data/`, `tools/` | Baked map data and the scripts that bake it |

## On foot: `walk.html`

Walk the same town as Krumple, an original horned, moustached grump with a lantern. Streets have moving and parked cars and pedestrians, and a lacrosse game is always on at the Fair Lawn High School field. Open it from the simulator menu. W A S D walks, Shift runs, Space jumps, G grumbles, E waves, drag to look.

`src/krumple.js` is the character, `src/people.js` the people, `src/town.js` streets, traffic and the field, `src/lacrosse.js` the game logic, `src/walk.js` the page. `tools/bake_walk.py` makes `data/walk_roads.json` (OpenStreetMap, ODbL). Tests: `node --test test/lacrosse.test.mjs` and `node test/walk.mjs <folder>`.

**Tests:** `node --test test/sim.test.mjs` checks the flight model and height sampling. `node test/browser.mjs <folder>` drives the real page in Chrome, prints frame times and saves screenshots; it needs `puppeteer-core` (set `PUPPETEER` to a folder that has it in `node_modules`). `python test/fixtures/make.py` makes a synthetic data set for `?data=test/fixtures/out/`.

A missing or damaged data file shows an error naming the file.

## Map data and credits

- © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors. The files in `data/` that contain OpenStreetMap data are available under the [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/).
- Building footprints: also USA Structures, FEMA / Oak Ridge National Laboratory (CC BY 4.0), adapted.
- Aerial photos: NJ Office of GIS 2020, and USGS The National Map.
- Elevation, building heights and trees: USGS 3DEP. Runways: FAA.
- [three.js](https://threejs.org) is under the MIT licence (`vendor/three-LICENSE`).

Building walls and windows are invented. For entertainment only, not for navigation or flight training.

# Painterly pixel 3D starter

A three.js renderer for painterly pixel-art environments at 640×360, one finished scene, a viewer and the checks.
Needs Node 22 or newer, a Chrome or Chromium for the pictures, and Python 3 for the measurements: through `uv` where it
exists, otherwise `python3` with Pillow and NumPy.

```sh
npm ci
npm start                                             # http://127.0.0.1:4180/?scene=rainy-alley
node scripts/check.mjs rainy-alley                    # all a tool can judge, and two sheets for your eyes
node scripts/palette.mjs my-scene                     # fits the colours of a scene and writes its palette file
node scripts/shot.mjs rainy-alley --t 3,20 --zoom 3   # single frames in shots/, plus an enlarged copy
node scripts/shot.mjs rainy-alley --turn=-30,0,30 --view final,lighting,ids
node scripts/shot.mjs rainy-alley --bench             # milliseconds per frame
node scripts/catalogue.mjs                            # labelled pictures of the parts a scene is built from
node scripts/audit.mjs                                # every scene: who walks into what, without a browser
node scripts/page.mjs rainy-alley --size 390x844 --ratio 3   # the viewer as a visitor sees it
node scripts/page.mjs rainy-alley --no-webgl          # the same in a browser that cannot draw the scene
```

`CHROME_PATH` names the browser when it is not found. `--software` renders without a GPU, slower and with slightly
different pixels.

| Folder     | Holds                                                                                                           |
| ---------- | --------------------------------------------------------------------------------------------------------------- |
| `scenes/`  | one recipe per scene, its palette, and a saved frame for browsers without WebGL 2                               |
| `engine/`  | `renderer.js` and `shaders.glsl` draw; `stage.js` is what a recipe works with; the rest is its library of parts |
| `scripts/` | the check, the palette fit, screenshots, the catalogue, the path audit and the local server                     |
| `viewer.*` | the page: drag or slide to turn, layers, play and pause, whole-pixel enlargement at any size and pixel ratio    |

To add a scene, write `scenes/<name>.js` and open `/?scene=<name>`. Nothing else needs a change. When it is done, run
`node scripts/shot.mjs <name> --size 704x360 --out shots/still` and copy `shots/still/<name>-t3.png` to `scenes/<name>.png`:
the viewer shows it where the scene cannot run. The keys, calls, materials and sprites are in the skill's
`references/scene-recipe.md`.

To put a scene on your own page, keep `engine/` and the scene, load `three` by import map or bundler, and follow
`viewer.js`: one `await createEngine()` per page, one `new View(engine, recipe)` per scene, `view.render(seconds, { turn,
w, h })` twelve times a second, and `fitPicture()` for the size. The engine fetches `engine/shaders.glsl` from beside its
code. Draw only while the picture is on screen.

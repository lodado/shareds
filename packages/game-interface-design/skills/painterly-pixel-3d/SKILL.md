---
name: painterly-pixel-3d
description: 'Art-direct, build or review a 3D environment rendered as painterly, high-detail pixel art (미형 도트, 3D 도트 배경, 쿼터뷰·아이소메트릭 도트): measured reference breakdown, art bible, blockout, look-dev, kits and foliage at one texel density, low-resolution deferred rendering, practical lights, weather, reflections, people who walk and act, palette LUT and a measured QA sign-off, with a three.js starter that already renders a finished scene. Use to match a reference screenshot, to build quarter-view streets, farms, interiors, weather or night scenes, or to fix a pixel-art 3D scene that looks noisy, flat or just downscaled, or whose people slide. Not for box-built dioramas with outlines (pixel-art-diorama), frame-by-frame sprites (pixel-sprite-animation) or one rotating object (sprite-stacking).'
allowed-tools:
  - Bash
metadata:
  short-description: Painterly low-resolution 3D environments, from measured art direction to QA sign-off
---

# Painterly Pixel 3D

Produce 3D environments that read as hand-painted pixel art: clean clusters, readable characters, rich light,
no shimmer. The look comes from four decisions made together: a fixed low internal resolution, one texel
density for every asset, light that is quantised into painted steps, and a palette locked at the end of
look-dev. Work through the eight production stages in order. Each stage ends in a gate with numbers; do not
start the next stage on a failed gate. Write reports in the user's language.

## Brief

Fill gaps with the defaults below, label them as defaults, and record them in the art bible. Ask only when
there is no subject.

| Field          | Meaning                                                                    | Default                                                     |
| -------------- | -------------------------------------------------------------------------- | ----------------------------------------------------------- |
| `REFERENCES`   | 1–5 stills or clips of the target look; one is the calibration frame       | none: the art bible's worked frame with the closest light   |
| `SUBJECT`      | place, time of day, weather, and the action the viewer should notice first | required                                                    |
| `RUNTIME`      | engine and the slowest target device                                       | the project's engine; three.js for a web page               |
| `DELIVERY`     | `realtime` scene, `baked` layers, or `stills`                              | `realtime`                                                  |
| `INTERNAL_RES` | render resolution before upscale                                           | 640×360                                                     |
| `CAMERA`       | projection, pitch, yaw, pixels per metre                                   | orthographic, 30° pitch (2:1 dimetric), 45° yaw, 33.94 px/m |

At the default camera one metre along a ground axis spans 24 px across and 12 px down, one metre of height
spans 29.4 px, and a 1.7 m adult stands 48–53 px tall.

## Starter

On three.js do not write a renderer: [starter/](starter/README.md) holds the whole pipeline of this skill, a
library of props, plants, figures and effects, a finished rain scene, a viewer and the checks. Copy it into
the project, run `npm ci`, and prove the machine with `node scripts/check.mjs rainy-alley`. A new scene is one
file of settings, a painted ground and a build function. Read [scene recipe](references/scene-recipe.md)
before writing it; it lists every key, call, material, sprite, pose and limit. Then work in rounds: change the
recipe, run the check, look at both of its sheets.

| Command in the copied starter             | Answers                                                                                |
| ----------------------------------------- | -------------------------------------------------------------------------------------- |
| `node scripts/check.mjs <scene>`          | Does it pass? Contacts, silhouettes, values, noise, colours, and two sheets to look at |
| `node scripts/palette.mjs <scene>`        | Which colours? Fits them to the scene and writes its palette file                      |
| `node scripts/shot.mjs <scene>`           | One frame: any second, yaw, render layer and zoom; time per frame                      |
| `node scripts/catalogue.mjs`              | How do the materials, sprites, props, poses and tools look?                            |
| `node scripts/page.mjs <scene> --ratio 2` | What does a visitor see? Prints the arguments for the upscale check                    |

The first two run Python for the measurements: through `uv` where it exists, otherwise `python3` with Pillow and
NumPy. `scripts/` in this skill always means the folder in the starter.

On another engine, rebuild the passes from [rendering pipeline](references/rendering-pipeline.md), use the
starter as the picture to compare with, and measure its frames with `measure.py` and `fit_palette.py`.

## Production route

Choose one route in pre-production and write it in the art bible. Compare them on the number of images one new
character action costs at 8 directions × 8 frames.

| Route                                                                        | Images per action | Camera       | Choose it when                                         |
| ---------------------------------------------------------------------------- | ----------------- | ------------ | ------------------------------------------------------ |
| Real-time 3D at low resolution                                               | 0                 | free yaw     | default; dynamic light, weather, day cycle             |
| Pre-rendered layers (albedo, normal, depth, emissive) from the same 3D scene | 64 per layer      | fixed angles | very large maps, weak GPUs, an existing 2D tile engine |
| Hand-pixelled sprites                                                        | 64 drawn          | fixed        | a few hero assets, or paint-over of rendered sprites   |

The second route reuses every stage here. Render each layer at the same internal resolution, depth-test
characters against the baked depth layer, and keep lights dynamic by shading albedo with the normal layer.

## Stage 1 — Pre-production

1. Build a reference board: the calibration frame plus stills for architecture, props, foliage, costume and
   light. Note what each one is for. Take style and structure from references, never a copyrighted character,
   logo or map.
2. Break the calibration frame down with `measure.py --width 640`: luma percentiles, saturation
   percentiles, local contrast, calm blocks, orphan pixels, colour count, character height, silhouette step.
   Estimate the camera from a circular object or a square tile.
3. Write the art bible: one-sentence concept, focal hierarchy (first, second, third read), value structure,
   colour script per time of day, shape language, material list, scale chart, and the measured targets.
4. Write one to three risks as `step → wrong result → why likely`, and how each will be checked.

**Gate:** every target has a number and the command that measures it. An adjective without a number is not a
target. Procedure, formulas and a filled example: [art bible](references/art-bible.md).

## Stage 2 — Blockout

1. Lock camera, internal resolution and pixels per metre. Place a 1.7 m mannequin in every area. Keep each
   scene as one recipe file (seed, camera, light preset, fog, palette, placement) and draw every random number
   from that seed, so the same recipe renders the same frame, pixel for pixel.
2. Block the scene in grey: terrain, road and path splines, building masses, landmark, then actors on their
   paths. Keep the shadow-casting key light on from the first frame.
3. Compose for the locked frame: focal point off centre, leading lines from roads, fences or rooflines,
   foreground framing in one or two corners, and quiet areas covering at least a quarter of the frame.
4. Cheat proportions for the camera. At 30° pitch and 45° yaw an eave, awning or sign hides `0.82 m` of wall
   per metre of overhang, so shorten overhangs, raise openings, and cut near walls down to a 0.3 m stub on
   interiors.
5. Shoot the grey scene at the final resolution and check every actor and every sign.

**Gate:** `check.mjs` finds no contact. On its sheets adults are 40–56 px tall, no hero, sign or doorway is
covered by another object at any second, and the 160 px thumbnail still shows the intended first read.

## Stage 3 — Look-dev

Finish one benchmark corner (about a quarter of the frame, holding ground, foliage, one building face, one
prop cluster and one character) before producing anything else.

1. Match value first, then saturation, then hue, then texture frequency, always against the measured targets
   and side by side with the calibration frame at the same pixel scale.
2. Tune brush scale: strokes 1–2 px wide and 6–12 px tall for grass, patches of 20–60 px for ground hue, and
   flat rest areas with no strokes at all between them.
3. Fix noise at the source (scatter density, sprite contrast, specular, sub-pixel geometry). Do not blur it
   and do not hide it under an outline.

**Gate:** luma p5–p95 within ±12 of the targets, median saturation within ±0.05, mean horizontal contrast at
most 1.3× the reference, orphan pixels ≤ 1%, calm blocks ≥ 25% of the frame.

## Stage 4 — Asset production

1. Build modular kits on a 0.5 m grid: walls, roofs, openings, fences, kerbs, furniture. Author props as
   low-poly meshes with flat-shaded planes, and bevel only edges that stay wider than 2 px.
2. Hold one texel density everywhere: one texel equals one screen pixel. Paint materials in object space on
   the texel grid, by procedural shader or nearest-filtered texture, with no mipmaps on gameplay surfaces.
3. Build foliage from sprite cards, lit once per card with the normal of the crown or the terrain: 15–17 px
   leaf clusters over a dark inner volume, 16 px grass tufts at 6–8 per metre, tinted from a tint map that is
   separate from the ground albedo.
4. Rig characters from rigid parts. Exaggerate head, hands, hats and tools by 10–25% until the silhouette
   reads.
5. Animate at 12 poses a second, hips and feet on whole pixels. Plan a walk from its footprints and lock each
   stance foot to its print; solve legs and arms backwards from feet and hands. Give everybody on the spot a moving
   hold: one thing moves at a time, then rests. The starter does all of this from a path, a speed and a pose name.
6. Draw lettering by hand on a 20-texel grid with 3-texel strokes, mapped to the sign's plane.
7. Dress the set in passes: structure, use (who was here, doing what), wear, then living things.

**Gate:** texel density is constant on every asset; nothing that must read is under 2 px; each prop has a user
or a cause; a planted foot stays on its print and nobody turns by more than 15° between two pictures. Recipes,
motion values and budgets: [asset production](references/asset-production.md).

## Stage 5 — Lighting and atmosphere

1. Light in this order and check each layer alone: ambient (sky over ground colour), key with shadow map,
   ambient occlusion, practicals (lamps, windows, screens, fire), character fill, fog, reflection, effects.
2. Quantise diffuse light into 3–4 key steps and 8–12 practical steps, and fog into about 14, spaced in the
   square root of the amount. Break the edges of the steps with low-frequency noise so they look brushed, not
   ringed around a lamp or ruled across level ground.
3. Keep colour contrast between key and ambient (warm against cool). Give every practical a visible source, a
   radius, and a bounding box that stops it leaking through walls.
4. Keep emissive surfaces below about 2× albedo so they hold their hue, and let bloom do the rest.
5. Link a weak fill light to characters only, at night and in backlight.
6. Reflect with a mirrored render pass for wet ground and water. Smear it along the screen vertical in
   proportion to roughness and height. Model the ceilings and undersides the reflection will show.

**Gate:** median silhouette step at least that of the calibration frame, and no actor below 18/255; every
light has a source and every character a shadow; the lighting layer alone still explains the time of day.
Presets for overcast and clear noon, night interior, neon rain, dawn mist, snowy dusk and a hall without windows:
[lighting and grading](references/lighting-and-grading.md).

## Stage 6 — Grading and palette lock

1. Grade in one place: exposure shoulder, lift and gain, saturation, gamma.
2. Fit the palette to approved frames at three yaws and two times, drawn without one: k-means in OKLab, with
   pixel counts compressed so small accents keep a slot, 72–96 colours for a painterly look. Fits of the same
   error differ by several steps of luma, so make a dozen and keep the one that moves the values least;
   `palette.mjs` does all of it. A trial fit right after look-dev shows early which colours merge.
3. Map colours through a 32³ LUT with nearest filtering. Weight hue differences more than lightness, or greys
   borrow a neighbouring blue. Leave ordered dithering off unless banding shows on large gradients.
4. Outline characters only, by darkening the pixel outside the silhouette by about a third. Leave scenery
   without outlines.

**Gate:** colour count within budget; no visible hue shift between the graded and the quantised frame
(`shot.mjs --view raw,final`, one over the other at 100%); every team, faction or interactive colour still has
its own entry.

## Stage 7 — Optimization

1. Capture a frame on the slowest target device. Record CPU and GPU time, draw calls, triangles, overdraw and
   texture memory before changing anything. `shot.mjs --bench` prints the starter's time per frame, draw calls,
   triangles and textures; the GPU profiler of the browser or the engine shows the rest.
2. Merge static geometry per material, instance cards and crowds, bake the ground painting once into a
   texture, update shadows at the animation rate, and render only what is on screen.
3. Run animation and rendering at 12 fps when the style allows it, and the input at full rate.

**Gate:** frame time within the budget of the target device (16.6 ms for 60 fps), measured after warm-up.

## Stage 8 — QA and sign-off

Run the whole checklist on the delivered build, not on an editor preview: `check.mjs`, integer upscale on every
pixel ratio (`check_upscale.py`), turntable, full animation loop, each render layer alone, all supported aspect
ratios, reduced motion, device without the required GPU features, zero console errors. Then give two separate
verdicts. `LOOK` compares the build with the art bible and the calibration frame. `FUNCTION` covers
correctness and performance. Report each check as `PASS`, `FAIL`, `NOT_RUN` or `N/A` with its command and
value. Fix and re-run every failure before delivery. Checklist and the failure table:
[QA](references/qa-checklist.md).

## Deliverables

- Art bible with measured targets and the filled scale chart.
- Benchmark corner beside the calibration frame at the same scale.
- The scene or its baked layers, with the palette file and the lighting preset per time of day.
- Render-layer captures: geometry, albedo, lighting, depth, final.
- QA report with both verdicts, the measured table and the remaining risks.

## Review

A review request covers an existing scene, screenshot or clip and stays read-only. Measure the frame, capture
the render layers when the scene runs, and go through the self-review passes and the failure table of
[QA](references/qa-checklist.md). Report findings ordered P0–P3 (symptom with its place in the frame, cause,
smallest fix, the gate it breaks) without editing until asked. State what a screenshot alone cannot show, such
as shimmer, clipping along a loop and frame time, as `NOT_RUN`.

## Scope

- Style and structure come from references; characters, logos, maps and names do not.
- The starter's rendering has run on desktop Chrome, on a GPU and on a software renderer. A real phone, Firefox,
  Safari and play sessions above half an hour have not been tried, and the Unity, Godot and Unreal mappings are
  untested. Say so in the report, and test the target device first.

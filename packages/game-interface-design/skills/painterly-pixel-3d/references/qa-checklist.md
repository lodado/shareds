# QA checklist and failure table

Run every check on the delivered build. Save the capture or the command output that proves each row. Two GPUs, or
a GPU and a software renderer, draw a few per cent of the pixels differently; compare frames of one machine only.

## Checklist

`node scripts/check.mjs <scene>` judges the first seven rows and draws the sheets for the next four. For a frame of another
engine, `measure.py frame.png --ids ids.png --check` judges rows three to seven.

| Check            | Method                                                                                                                            | Pass                                              |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| Contacts         | every path for one round and every standing figure against walls, glass and plants, every pair for an hour                        | 0 problems                                        |
| Same picture     | the same second drawn twice, and drawn by a recipe built twice, on the same GPU                                                   | 0 different pixels                                |
| Silhouette step  | every character in the hero frame                                                                                                 | ≥ 18, median ≥ 30 or the reference's              |
| Dark pixels      | share under luma 45                                                                                                               | ≤ 30%                                             |
| Calm blocks      | share of 16 × 16 px blocks with little contrast                                                                                   | ≥ 25%, ≥ 20% if tiled roofs fill the frame        |
| Orphan pixels    | share that differs from all eight neighbours                                                                                      | ≤ 1%                                              |
| Colour count     | unique colours in the final frame                                                                                                 | ≤ 96                                              |
| Character height | figures sheet and the printed heights: standing adults that nothing covers and that hold nothing above the head or below the feet | 40–56 px                                          |
| Animation loop   | the four seconds on the sheet; a long round with `shot.mjs --t 0,2,4,6,8,10`                                                      | no covered hero                                   |
| Character motion | a walker and a figure on the spot in the viewer, half a minute each; doubtful pictures with `shot.mjs --t 3,3.08,3.17 --zoom 5`   | feet planted, no spin, who waits is mostly still  |
| Render layers    | the layers on the sheet; judge `lighting` on dry ground, water and fog distort it                                                 | each reads by itself, every figure casts a shadow |
| Turntable        | the four angles on the sheet, then `shot.mjs --turn=-30,-20,-10,0,10,20,30`                                                       | no gaps, no holes, no swimming texture            |
| Palette          | `shot.mjs --view raw,final`, one over the other at 100%                                                                           | no visible hue shift                              |
| Value match      | luma percentiles against the calibration frame, benchmark scene only                                                              | ±12 for p5–p95                                    |
| Side by side     | crops of the same size at 4–5×, build beside reference                                                                            | reviewed: grass, hard surface, character, edge    |
| Integer upscale  | `page.mjs`, then `check_upscale.py`, once per supported pixel ratio, at the real scale factor                                     | 100% of blocks uniform                            |
| Aspect ratios    | narrowest and widest supported frame                                                                                              | no empty terrain, focal point inside              |
| Frame time       | `shot.mjs --bench` or the engine profiler: average of at least 40 frames after warm-up on the target device                       | within budget                                     |
| Errors           | console and GPU validation output                                                                                                 | 0                                                 |
| Fallback         | `page.mjs --no-webgl`; then lose the context by hand with the `WEBGL_lose_context` extension                                      | saved frame and the reason shown, page usable     |
| Reduced motion   | `page.mjs --calm`; then the controls by hand with the system setting on                                                           | static frame, controls still work                 |

## Self-review passes

Look at the frame at 100%, as a 160 px thumbnail (`shot.mjs --zoom .25`), and at 5× (`--zoom 5 --crop x,y,w,h`). In
this order:

1. **Read.** First, second and third read match the art bible.
2. **Occlusion.** No head, hand, face, sign or door is cut by an eave, post, wire or tree.
3. **Contact.** Everything touches what it stands on. Look for floating characters, sunken props, missing
   contact shadows.
4. **Light logic.** Each pool of light has a source, and each source lights something.
5. **Clusters.** No lone pixels, no ladder patterns, no dotted seams.
6. **Edges.** Nothing important is tangent to the frame or cropped at a joint.
7. **Story.** Each character does something specific to this place.

## Failure table

| Symptom                                              | Likely cause                                                                  | Fix                                                                                                                |
| ---------------------------------------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Salt-and-pepper grass                                | density above 10 per metre, blade contrast too high                           | 6–8 per metre, narrower blade range, rest areas                                                                    |
| Looks like a downscaled 3D render                    | specular highlights, smooth gradients, antialiasing                           | remove specular, quantise light, disable AA                                                                        |
| Plastic surfaces                                     | one flat tone per face                                                        | vary tone per board, brick or tile, and add occlusion                                                              |
| Muddy night scene                                    | ambient too dark, no character fill                                           | raise cool ambient, add linked fill, add a practical                                                               |
| Calm blocks under 25%                                | joints, cracks, stains or weeds spread over the whole ground, seams on roofs  | slabs of 3.4 m and more, joints and stains within 10% of the slab's tone, weeds in drifts, roofs without seams     |
| The thumbnail reads a roof before the hero           | the largest plane is also the brightest or the most saturated                 | give the hero the strongest hue and a calm ground, take both from the roof                                         |
| Lamp burns to white                                  | emissive above 2× albedo                                                      | lower emissive, let bloom add the glow                                                                             |
| Perfect rings around lamps                           | uniform light steps                                                           | noise of half a step before quantising                                                                             |
| Straight bands across level ground                   | fog quantised from the distance alone                                         | noise on the distance before quantising                                                                            |
| Grey picks up a blue tint                            | palette metric ignores hue                                                    | give the grey a clearer hue, or raise `HUE_WEIGHT` in `fit_palette.py` and its square `HUE` in `engine/palette.js` |
| Dotted line along a seam                             | coplanar faces                                                                | separate them by 3 cm, one pixel                                                                                   |
| Dashed line along a ledge, sill or rail              | its top is less than a pixel deep on screen                                   | make it at least 5 cm deep, or flush with the wall                                                                 |
| Brown blades beside a path                           | grass tinted from ground albedo                                               | use a separate tint map                                                                                            |
| Conifer looks scaly                                  | one repeated arch-shaped bough                                                | fans with left, right and front variants                                                                           |
| Doors hidden under the roof                          | overhang × 0.82 m per metre at 30° pitch                                      | shorten the eave, raise the wall                                                                                   |
| Reflection is noisy or missing                       | screen-space reflection                                                       | mirrored render pass                                                                                               |
| Ripples lie diagonally after turning                 | noise aligned to world axes                                                   | align it to the camera's right axis                                                                                |
| Texture swims while the camera moves                 | camera not snapped to the pixel grid                                          | snap the target on the screen axes                                                                                 |
| A character walks through a car or another character | only a few frames were looked at                                              | audit the whole path, separate the lanes                                                                           |
| Feet slide                                           | the legs follow a clock, or the root moves without them                       | lock the stance foot to its footprint and solve the leg to it                                                      |
| Everybody fidgets, or moves in step                  | sine waves on every part, one period for all                                  | moving holds: one thing moves, then rests for 3–11 s; a seed per figure                                            |
| A figure creeps on bent knees                        | hips too low, or steps too long for the speed                                 | hips as high as the straighter leg allows, step length from the speed                                              |
| Uneven pixel sizes                                   | fractional upscale                                                            | integer factor, change the visible width                                                                           |
| One column of pixels is narrower than the rest       | the frame's size is fractional in CSS pixels, or the pixel ratio was emulated | choose a visible width that keeps the size whole; shoot at a real scale factor                                     |

## Report

State the two verdicts first (`LOOK`, `FUNCTION`), then the measured table with reference, target and value
per scene, then checks that were not run and why, then remaining risks. Say whether the review was
independent.

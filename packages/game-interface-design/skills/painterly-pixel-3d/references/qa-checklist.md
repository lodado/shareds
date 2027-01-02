# QA checklist and failure table

Run every check on the delivered build. Save the capture or the command output that proves each row. Two GPUs, or
a GPU and a software renderer, draw a few per cent of the pixels differently; compare frames of one machine only.

## Checklist

| Check            | Method                                                                                                          | Pass                                           |
| ---------------- | --------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| Integer upscale  | `starter/scripts/page.mjs`, then `check_upscale.py`, once per supported pixel ratio, at the real scale factor   | 100% of blocks uniform                         |
| Character height | `measure.py --ids`, standing adults that nothing covers and that hold nothing above the head                    | 40–56 px                                       |
| Silhouette step  | `measure.py --ids`, every character in the hero frame                                                           | ≥ 18, median ≥ reference                       |
| Calm blocks      | `measure.py`                                                                                                    | ≥ 25%, or 20% under tiled roofs                |
| Orphan pixels    | `measure.py`                                                                                                    | ≤ 1%                                           |
| Colour count     | `measure.py`, unique colours in the final frame                                                                 | ≤ 96                                           |
| Value match      | luma percentiles against the calibration frame, benchmark scene only                                            | ±12 for p5–p95                                 |
| Side by side     | crops of the same size at 4–5×, build beside reference                                                          | reviewed: grass, hard surface, character, edge |
| Turntable        | `shot.mjs --turn=-30,-20,-10,0,10,20,30`                                                                        | no gaps, no holes, no swimming texture         |
| Animation loop   | one full loop at the shipping frame rate, or `shot.mjs --t 0,5,10,15`                                           | no clipping, sliding or covered heroes         |
| Clipping         | `starter/scripts/audit.mjs`: samples every path over the whole loop against walls, foliage and other characters | 0 contacts, loop ends out of frame             |
| Render layers    | `shot.mjs --view geometry,albedo,lighting,depth`; judge `lighting` on dry ground, water and fog distort it      | each layer reads by itself                     |
| Aspect ratios    | narrowest and widest supported frame                                                                            | no empty terrain, focal point inside           |
| Reproducibility  | render the same recipe in two fresh sessions on the same GPU and compare                                        | 0 different pixels                             |
| Frame time       | `shot.mjs --bench` or the engine profiler: average of at least 40 frames after warm-up on the target device     | within budget                                  |
| Errors           | console and GPU validation output                                                                               | 0                                              |
| Fallback         | `page.mjs --no-webgl`; then lose the context by hand with the `WEBGL_lose_context` extension                    | saved frame and the reason shown, page usable  |
| Reduced motion   | `page.mjs --calm`; then the controls by hand with the system setting on                                         | static frame, controls still work              |

## Self-review passes

Look at the frame at 100%, as a 160 px thumbnail, and at 5× zoom. In this order:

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
| Lamp burns to white                                  | emissive above 2× albedo                                                      | lower emissive, let bloom add the glow                                                                             |
| Perfect rings around lamps                           | uniform light steps                                                           | noise of half a step before quantising                                                                             |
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
| Uneven pixel sizes                                   | fractional upscale                                                            | integer factor, change the visible width                                                                           |
| One column of pixels is narrower than the rest       | the frame's size is fractional in CSS pixels, or the pixel ratio was emulated | choose a visible width that keeps the size whole; shoot at a real scale factor                                     |

## Report

State the two verdicts first (`LOOK`, `FUNCTION`), then the measured table with reference, target and value
per scene, then checks that were not run and why, then remaining risks. Say whether the review was
independent.

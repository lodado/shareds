# Rendering pipeline

A deferred renderer at the internal resolution, enlarged by whole pixels. Everything below runs at 640×360, so
screen-space passes cost a few hundred thousand fragments and a large number of lights stays affordable. The
three.js version is in `starter/engine/`: `renderer.js` holds the frame graph, `shaders.glsl` a section per pass.

## Frame graph

| #   | Pass                           | Input                                          | Output                                                                         |
| --- | ------------------------------ | ---------------------------------------------- | ------------------------------------------------------------------------------ |
| 1   | Shadow                         | static mesh, rigs, cards, shadow-only blockers | 2048² depth, orthographic along the key light                                  |
| 2   | G-buffer                       | terrain, static mesh, rigs, cards, grass       | albedo + emissive · normal + class · sun visibility, cavity, gloss, id · depth |
| 3   | Lighting                       | G-buffer, lights, fog                          | HDR colour (RGBA16F)                                                           |
| 4   | Reflection (wet ground, water) | scene mirrored about the plane, lit by pass 3  | composited over glossy pixels                                                  |
| 5   | Forward effects                | particles, glass, light shafts                 | blended over HDR, depth-tested against pass 2                                  |
| 6   | Bloom                          | HDR above a threshold                          | two-pass Gaussian                                                              |
| 7   | Grade                          | HDR, bloom, LUT, normal + class                | tone curve, lift and gain, outline, palette lookup                             |
| 8   | Present                        | 640×360 image                                  | nearest-neighbour upscale by an integer factor                                 |

Filter every buffer with nearest sampling. Turn off MSAA, TAA, FXAA and engine upscalers: they create
in-between colours that the palette then quantises into noise. The class channel separates solid, foliage and
character pixels, which the lighting and outline passes treat differently.

## Camera and pixel snapping

Build the view basis from yaw `a` and pitch `p`, and snap the target to the pixel grid before projecting.

```glsl
R = ( cos a,          0,      -sin a        )   // screen right
U = (-sin a · sin p,  cos p,  -cos a · sin p)   // screen up
D = (-sin a · cos p, -sin p,  -cos a · cos p)   // view direction
target += R · (round(dot(target, R) · ppm) / ppm - dot(target, R))
target += U · (round(dot(target, U) · ppm) / ppm - dot(target, U))
```

- Snap the camera on `R` and `U` only. Snapping depth moves shadows.
- Snap the hips and the planted soles of a character the same way, not its root: the body moves in whole pixels over a
  foot that keeps its own.
- Snap card and particle anchors in clip space: `floor((clip.xy · 0.5 + 0.5) · resolution)`, then add the
  sprite offset in whole pixels. One texel then always lands on one pixel.
- For smooth scrolling, render one extra pixel per side and shift the upscaled image by the sub-pixel
  remainder.

## Ground

Author the ground as a control map of signed distances (road edge, path edge, field edge, shoreline), then
paint it once in a shader into 1536² targets: albedo with grass density, height with gloss, and a separate
grass tint. Sharp borders come from the distance field plus two octaves of noise, not from texture resolution.
Painting the tint separately prevents brown blades next to a path.

## Lighting

```glsl
band = nl > .62 ? 1. : nl > .32 ? .78 : nl > .08 ? .45 : 0.;            // key light, toon steps
L    = mix(groundColour, skyColour, N.y * .5 + .5) * ao + key * band * shadow;
fall = 1. - dist / radius;  fall *= fall;
q    = floor(sqrt(fall * ndl) * 11. + .3 + tornNoise) / 11.;            // practicals, steps in sqrt space
L   += practical * q * q;
```

- `tornNoise` is two octaves of world-space value noise with an amplitude of about half a step. Without it the
  steps form perfect rings around each lamp.
- Evaluate shadows once per card, with four wide taps, and quantise the result. Per-pixel shadows on foliage
  shimmer.
- Give each light an axis-aligned box. It replaces per-light shadow maps for interiors and shop fronts.
- Offset shadow lookups by about 3 shadow texels along the normal and 2 toward the light (0.07 m and 0.05 m
  here).

## Planar reflection

Reflect the vertex shader's world height about the plane (`y' = 2·h − y`) with the same camera, so the
reflected pixel sits at the same screen position and no extra matrix is needed. Mirroring reverses the
triangle winding, so swap the culled side or draw both. Discard geometry below the plane. Render, light and
then composite where the surface is glossy and within a few centimetres of the plane:

- blur only along the screen vertical, with a span that grows with roughness and with the height of the
  reflected point;
- offset horizontally by whole pixels from noise aligned with the camera's right axis, so ripples stay level
  at any yaw;
- leave grass and terrain out of the mirrored pass unless a bank must show in the water.

Screen-space reflections fail here: undersides and everything behind a foreground object are missing from the
buffer, and a camera that looks down needs both.

## Grade and present

Tone curve `c / (1 + max(c − 0.75, 0) · 0.55)`, then sRGB, `c · gain + lift · (1 − c)`, gamma and saturation,
then the 32³ LUT. Draw the character outline before the tone curve by multiplying the outside pixel by
0.65–0.7.

Present at `k = max(1, round(device pixels / 640))`. Keep `k` an integer and change the visible width instead
of the scale: crop on a narrow screen, extend to 704 px on a wide one. In a browser, size the canvas to
`width · k / devicePixelRatio` CSS pixels with `image-rendering: pixelated`, and pick a visible width that
makes this size a whole number, because a browser that lays out in CSS pixels rounds a fractional one.

Prove it with `scripts/check_upscale.py`; one column that is a pixel too wide is hard to see. Take the screenshot
from a browser started at that scale factor (`--force-device-scale-factor`, which `scripts/page.mjs`
does). An emulated pixel ratio is laid out differently and shows seams that no device has: at 2.625 the same
page measured 65% emulated and 100% at the real scale factor.

## Engine equivalents

Only the three.js column has been run. In another engine, prove the camera snap, the G-buffer read, the
palette LUT and the integer upscale in an empty test scene before production starts, and confirm names in the
documentation of the installed version.

| Need                    | three.js                             | Unity (URP)                       | Godot 4                              | Unreal                                  |
| ----------------------- | ------------------------------------ | --------------------------------- | ------------------------------------ | --------------------------------------- |
| Low internal resolution | `WebGLRenderTarget`                  | render texture on the camera      | `SubViewport` with a fixed size      | scene capture or screen percentage      |
| G-buffer                | MRT with `RawShaderMaterial` (GLSL3) | deferred rendering path           | compositor effect or extra viewports | deferred by default                     |
| Grade, LUT, outline     | full-screen quad                     | full-screen pass renderer feature | `CompositorEffect` or canvas shader  | post-process material with custom depth |
| Cards and grass         | instanced buffer geometry            | GPU instancing or VFX graph       | `MultiMeshInstance3D`                | instanced static mesh, Niagara          |
| Integer upscale         | CSS size plus `pixelated`            | nearest blit to screen            | integer stretch scale mode           | nearest sampling in the final material  |

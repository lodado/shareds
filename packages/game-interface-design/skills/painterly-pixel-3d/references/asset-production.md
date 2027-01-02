# Asset production

One texel density, modular kits, and silhouettes checked at final resolution. Sizes assume 33.94 px/m; scale
them with pixels per metre.

## Scale chart

| Asset          | Metres     | Note                                                                    |
| -------------- | ---------- | ----------------------------------------------------------------------- |
| Adult          | 1.55–1.70  | head 15–17% of the height; the smallest figure that reads is 36 px tall |
| Door           | 0.9 × 2.1  | trim at least 0.08 m, so it stays 2 px wide                             |
| Interior wall  | 2.4        | near walls cut to a 0.34 m stub with a light cap                        |
| Shop front     | 2.8        | raised from 2.5 so heads stay visible behind glass                      |
| Table, counter | 0.75, 0.92 | tops lighter than sides by one value step                               |
| Kerb, step     | 0.12–0.15  | 4 px: enough to catch the key light                                     |
| Crop row pitch | 0.8        | match the reference in px before choosing metres                        |

Objects thinner than 0.06 m disappear or flicker. Thicken cables, rails, antlers and tool handles to 1–2 px
and accept the exaggeration.

## Modular kit

- Grid 0.5 m in plan, 0.1 m in height. Openings replace wall modules; they are never cut with booleans at
  runtime.
- Model planes, not noise: one bevel on large masses, flat shading elsewhere. Use sweeps along splines for
  guardrails, kerbs, fences, eaves and cables so joints stay continuous.
- Build curved roofs as patches with an explicit profile. Concave slope and lifted corners need at least 8
  segments down the slope and 24 along the eave.
- Keep coplanar faces at least 3 cm apart, which is one pixel. At this resolution z-fighting shows up as
  dotted lines.
- Put a shadow-only blocker where a cutaway removed the roof, otherwise the key light floods the interior.

## Materials

Write each material as a function of object-space coordinates in texels, with three to five tones.

| Material           | Pattern in px                                                     | Tones             |
| ------------------ | ----------------------------------------------------------------- | ----------------- |
| Lap siding, planks | boards 6 wide, butt joints at 40–50, one tone per board           | 4, ±10%           |
| Brick              | 10 × 5 including a 1 px mortar line, random tone per brick        | 4                 |
| Shingle, roof tile | 7–8 wide, courses 5–6, random value per tile, dark lower edge     | 4                 |
| Plaster            | patches of 20–60, no pattern                                      | 2–3               |
| Asphalt            | long patches along the road direction, 1% specks at ±10%          | 3, close in value |
| Snow cover         | noise-driven coverage that thins toward the eave, shaded rim 1 px | 3                 |
| Glass              | tint, two diagonal streaks, interior visible behind               | additive          |

Vary value by board, brick or tile. Per-pixel noise is the main cause of an unpleasant, grainy look.

## Foliage

- **Grass.** GPU-scattered tufts, 16 px cells, eight variants in four height rows, one jittered point per
  cell, 6–8 tufts per metre. Twelve per metre turns into noise. Shade each blade from 0.44 at the base to 0.52
  at the tip, brighten 20% of the blades, and drive density and height from the baked ground map.
- **Rest areas.** Cut density to about 3% over noise-shaped patches that cover 15–25% of a meadow.
- **Broadleaf crown.** 15 px clusters of 5–6 pointed leaves with a 1 px dark under-layer, placed on an
  ellipsoid shell over a dark inner volume. Tint brightens with height; the normal points out of the crown.
- **Conifer.** Tiers of small drooping fans with left, right and front variants chosen by the facing
  direction. A single arch-shaped bough repeated on every tier reads as fish scales.
- **Crops.** One sprite per plant with a clear silhouette and a visible gap of soil between rows.
- **Wind.** Whole-pixel shear from a travelling noise field, updated at the animation rate.

## Characters

- Rigid parts on a small rig; 13 bones are enough (hips, torso, head, two-part arms and legs, two tool
  sockets). Separate silhouettes by costume: hat, pack, apron, skirt, hood, tool.
- Light shells over dark joints for robots; for people, a top, legs and hair that differ by at least 30 luma.
- Eight steps per walk cycle with a cycle length of 1.25 m, so feet do not slide. Idle moves one part only.
- Pose for the camera: arms away from the torso, tools crossing open ground, faces turned within 60° of the
  camera.
- Animals need one identifying exaggeration, such as antlers, ear size or neck length, and legs at least 2 px
  wide.

## Signs and lettering

Draw glyphs on a 20-texel grid with 3-texel strokes and map them to the sign plane, one texel per pixel
across. Check the text at 100% scale with someone who did not write it. Rasterised fonts lose strokes at this
size.

## Set dressing

Work in passes and shoot after each one: structure → use → wear → life. Every prop answers who put it there.
Group props in clusters of three to five with one dominant item, and leave clear ground around characters.
Keep the densest cluster next to the focal point and stop adding when the thumbnail's first read changes.

## Budget for one 640×360 frame

| Item                | Worked range                                        |
| ------------------- | --------------------------------------------------- |
| Static triangles    | 12,000–38,000                                       |
| Cards               | 45–4,700                                            |
| Grass instances     | 36,000–58,000, mostly rejected in the vertex shader |
| Animated characters | 3–13 rigs of 13 bones                               |
| Practical lights    | 0–17                                                |
| Palette             | 80–92 colours                                       |

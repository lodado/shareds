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

- Rigid parts on a small rig; 15 bones are enough (hips, torso, head, two-part arms, two-part legs with a foot,
  two tool sockets). Separate silhouettes by costume: hat, pack, apron, skirt, hood, tool.
- Light shells over dark joints for robots; for people, a top, legs and hair that differ by at least 30 luma.
- Pose for the camera: arms away from the torso, tools crossing open ground, faces turned within 60° of the
  camera.
- Animals need one identifying exaggeration, such as antlers, ear size or neck length, and legs at least 2 px
  wide.

## Character animation

The starter holds these values; on another engine they are the targets to set up and to check against.

- **Timing.** Twelve poses a second, on twos at 24 fps, with body and legs on the same tick. Every pose is a function of
  the second and of a seed per figure, so a frame can be drawn again exactly.
- **Foot planting.** Lay the footprints along the path first, 6 cm beside the middle line. A stance foot is locked to its
  print, the swing foot travels to the next one, and a two-bone IK solves the leg. Step length is
  `√(0.39 · speed)` m for an adult: 0.44 at 0.5 m/s, 0.56 at 0.8, 0.74 at 1.4. Both feet are down for 24% of a step.
- **Foot roll.** At 0.8 m/s: heel strike with the toes up by 16°, foot flat after a fifth of a step, heel off, toe-off with
  the heel up by 50°, a lift of 8 cm right after it and 5 cm in passing. The knee is bent by 10–25° at heel strike, more
  at a faster pace, and by 55–65° in the swing. Bent further at heel strike, the hips are too low or the steps too long.
- **Hips and shoulders.** The hips are as high as the straighter leg allows: they drop after heel strike and rise by 2 cm at
  0.8 m/s and 6 cm at 1.4. They swing 3 cm over the stance foot and drop by 3° on the other side. Shoulders turn
  against the hips, arms swing against the legs, and the forearm drags behind the elbow.
- **Turns.** Round a corner from 0.8 m before the point. The head leads by 0.4 s, then the shoulders, then the feet.
  Somebody who turns back stops, looks round and takes four steps on the spot. No turn is faster than 15° from one picture
  to the next: a right angle holds that up to 1.6 m/s, a corner of 120° up to 0.8. A right angle needs 1 m to the next one,
  or to the end of the path, at 0.8 m/s and 1.6 m at 1.6.
- **Moving hold.** People who wait are still in 55–85% of the pictures, least with a mug, most on a seat. What moves, moves
  alone and eases in and out: the weight goes to the other leg every 6 s (hip up on that side, shoulders against it), a
  look is held for 3 s and turned in 0.3 s, the arms take another posture every 11 s, a breath lifts the chest by one
  pixel.
- **Eyes.** The head follows a point as far as 77° to either side and lets go of it when it gets behind the shoulder, over
  125°. Without that it whips from one side to the other.
- **Tools.** The tool decides the grip and both hands stay on a long handle, clear of the chest. A stroke is anticipation,
  strike, a hold at the contact, recovery: 2.5 s for a hoe, 2 s for a broom. The edge of a hoe looks at the ground ahead and
  then at the feet; the strike ends on the ground, 0.7–0.9 m ahead. At rest the long tool is fixed to the ground and the
  hand is solved onto its handle: a tool that follows the hand moves with every breath.
- **Conversation.** One after the other speaks for 4–5 s with the hands between belt and chin, a new gesture each second;
  the others turn their heads to the speaker up to half a second late, and nod. Nobody speaks twice in a row.
- **Variety.** Seed sway, arm swing, foot roll and lean per figure, by up to a quarter, and the moment at which each rhythm
  begins. Two figures in step look copied.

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
| Animated characters | 3–13 rigs of 15 bones                               |
| Practical lights    | 0–17                                                |
| Palette             | 80–96 colours                                       |

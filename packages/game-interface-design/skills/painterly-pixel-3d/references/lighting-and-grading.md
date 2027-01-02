# Lighting and grading

Light each scene in layers and capture every layer alone. A scene that reads in the lighting layer needs
little help from texture.

## Order of work

1. **Ambient.** Hemisphere light: sky colour from above, bounce colour from below. Set the shadow value here.
2. **Key.** One directional light with a shadow map. Choose its azimuth so roofs and walls facing the camera
   land on different steps and shadows fall across open ground.
3. **Ambient occlusion.** Radius 0.9 m, five steps, strength 0.5–0.6. It anchors props; it is not an outline.
4. **Practicals.** Lamps, windows, screens, signs, headlights, fire. Each has a source mesh, colour, radius,
   intensity and bounding box.
5. **Character fill.** Light linked to characters only, 0.14–0.36, from the upper left of the screen.
6. **Atmosphere.** Height fog for ground mist, distance fog for aerial perspective, shafts from the shadow
   map.
7. **Reflection.** Wet ground or water.
8. **Effects.** Rain, snow, splashes, smoke, sparks, insects. They should change a few per cent of the pixels:
   0.3% for snow and smoke, 4% for rain, glass and light shafts together in the worked frames.

## Presets

Colours are sRGB, intensities multiply linear colour, directions point toward the light (x right-down, y up, z
left-down on screen at 45° yaw; the overcast noon was lit at 0° yaw, where x is right and z points at
the viewer).

|                   | Overcast noon          | Clear noon                            | Night, lit interior                                      | Neon rain                                                   | Dawn mist                         | Snowy dusk                      | Hall without windows                       |
| ----------------- | ---------------------- | ------------------------------------- | -------------------------------------------------------- | ----------------------------------------------------------- | --------------------------------- | ------------------------------- | ------------------------------------------ |
| Key               | `#fff2d8` 0.50         | `#fff0cc` 1.04                        | `#9fbcf0` 0.50                                           | `#7f9fd0` 0.16                                              | `#ffbd85` 1.00                    | `#ffab6a` 0.95                  | `#e4f4e8` 0.32                             |
| Key direction     | −.44 .86 .36           | −.40 .84 .38                          | −.62 .72 .20                                             | .20 .95 .25                                                 | .50 .52 −.62                      | −.78 .50 .28                    | 0 .80 .60                                  |
| Sky ambient       | `#c9d4de` 0.86         | `#8aa6f2` 0.52                        | `#5b76b4` 0.56                                           | `#4d6e98` 0.50                                              | `#8ea2d2` 0.62                    | `#7c98d8` 0.66                  | `#8492bc` 0.66                             |
| Bounce            | `#8f8a72` 0.60         | `#c2a283` 0.50                        | `#2e3a62` 0.60                                           | `#2a3350` 0.60                                              | `#77627c` 0.50                    | `#8d9ac8` 0.52                  | `#4e5878` 0.55                             |
| Practicals        | none                   | none                                  | tungsten `#ffc67c`, fire `#ff8236`, television `#84b4ff` | white-green `#e6fbf4`, sign `#ff6f8c`, food stall `#ffb45c` | fire `#ff8f45`, lantern `#ffc878` | paper doors `#ffae58`           | tubes `#e2f8e2`, vending machine `#c4ecff` |
| Character fill    | none                   | `#ffe9c8` 0.22                        | `#8fa6d8` 0.30                                           | `#a9bede` 0.36                                              | `#c9b2c4` 0.14                    | `#b9bfe6` 0.16                  | `#c4d2ea` 0.20                             |
| Fog               | none                   | `#e6ecc8` aerial 0.62                 | `#4d6088` 0.42                                           | `#5d7ea4` 0.22                                              | `#f8cdb0` 0.62 plus aerial 0.62   | `#b7a8cf` 0.18 plus aerial 0.30 | `#171c2c` aerial 0.40                      |
| Bloom (threshold) | 0                      | 0.42 (0.86)                           | 0.55 (0.85)                                              | 0.60 (0.80)                                                 | 0.32 (0.90)                       | 0.42 (0.95)                     | 0.45 (0.90)                                |
| Grade             | lift 0.078, gain 0.915 | lift 0.02, gain 0.95, saturation 1.20 | gain 1.04                                                | gain 1.03                                                   | gain 1.07, gamma 1.09             | gain 1.00                       | lift 0.02, gain 0.96, saturation 0.86      |
| Palette           | 80                     | 96                                    | 88                                                       | 92                                                          | 84                                | 80                              | 96                                         |

Treat a preset as a starting point and re-balance it against the art bible targets.

**Under a ceiling** the key stands for the row of lamps as a whole. Aim it steeply and along the row, at about
0.3: switched off, nobody casts a shadow and people look pasted on. A roof that only casts (`stage.hidden` in
the starter) keeps it off whatever it must not reach, flush with the edge above it. Aim it exactly along a wall or
well away from its plane, because a few degrees off the shadow map draws a saw-tooth on it.

## Composition through light

- Put the widest value range and the strongest hue contrast at the focal point, and nowhere else.
- Separate each character from its background by at least 18 luma on average along the silhouette. Move the
  character, change the costume value, or add a practical behind it before raising the fill.
- Backlit scenes: let the open sky reflect in a calm part of the water and place silhouettes against it.
- Night scenes: keep pixels under luma 45 to 30% of the frame at most; `measure.py` prints the share, 14–24% in
  the three worked frames without daylight. The rest must carry readable shape.
- Snow: shade is blue-violet and light is warm. Pure white appears only in lamps.

## Palette fit

In the starter `node scripts/palette.mjs <name> --colours 88` does steps 1 to 4 in a few seconds. On another engine
capture the frames of step 1 and run `fit_palette.py` on them.

1. Turn the LUT off and capture approved frames at three yaws (−30°, 0°, +30°) and two times.
2. Quantise to 6 bits per channel, count, and raise counts to the power 0.45 so accents survive.
3. Run k-means in OKLab with the a and b axes multiplied by 2.3. Seed by distance so rare hues get a cluster.
4. Do that a dozen times with other seeds. The error hardly differs between fits, 0.016–0.041 in seven worked
   scenes, but the luma percentiles move by 1 to 8 and the dark share by up to 9 points: keep the fit that
   moves them least.
5. Build the LUT with the same weighting (squared: 5.3) and nearest lookup.
6. Run the check again: leave 3 to 5 luma of room to every limit before the fit. Compare the graded and the
   quantised frame at 5×. Typical faults: two greys merging with a blue (raise the hue weight), skin borrowing
   wood tones (add colours), rings in gradients (add noise to the light, not dithering).

## Outline

Darken the background pixel that touches a character by 30–35% and only where the character is in front. Never
outline foliage, ground or architecture; value and hue contrast separate those.

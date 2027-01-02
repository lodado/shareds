# Art bible: reference breakdown and visual targets

The art bible turns a look into numbers the build can be checked against. Fill it before the blockout and
update it only through a gate decision, never silently during production. For one scene on the starter it is the
comment at the head of `scenes/<name>.js`; several scenes that belong together share one document.

## 1. Prepare the calibration frame

1. Take the frame from the highest-quality source available. Note resolution, compression and capture method;
   a video frame understates contrast and overstates colour count.
2. Crop letterboxing, interface and text overlays.
3. Resample to the internal width (640) with an area or Lanczos filter for measuring. Keep the original for
   visual comparison.
4. Write down what cannot be measured, such as the original internal resolution of a compressed video, and
   mark the value you assume as an assumption.

## 2. Measure

`scripts/measure.py reference.png --width 640` prints these rows, the two about characters with `--ids`, and
`scripts/fit_palette.py --colours 8` the palette shares. Run them with
`uv run --no-project --with pillow --with numpy python`, or with any Python 3 that has Pillow and NumPy. Record the
reference value, the target and the tolerance. For your own scene `check.mjs` prints the same rows, and `measure.py
frame.png --ref reference.png` puts both side by side.

| Metric                 | How it is computed                                                                                  | What it controls                       | Default target                             |
| ---------------------- | --------------------------------------------------------------------------------------------------- | -------------------------------------- | ------------------------------------------ |
| Luma percentiles       | p5, p25, p50, p75, p95 of Rec. 601 luma, 0–255                                                      | value structure, exposure, contrast    | reference ±12 for p5–p95                   |
| Dark pixels            | share of pixels under luma 45                                                                       | readable shadows at night              | ≤ 30%                                      |
| Saturation percentiles | p5, p50, p95 of HSV saturation                                                                      | colour intensity budget                | median ±0.05                               |
| Local contrast         | mean of summed RGB difference between horizontal neighbours                                         | texture frequency, noise               | ≤ 1.3× reference                           |
| Calm blocks            | share of 16 × 16 px blocks whose luma deviates by less than 12 (standard deviation)                 | rest areas, readability                | ≥ 25%, ≥ 20% if tiled roofs fill the frame |
| Orphan pixels          | share of pixels that differ by more than 48 (RGB sum) from all eight neighbours                     | salt-and-pepper noise                  | ≤ 1%                                       |
| Palette shares         | k-means in OKLab, share per cluster                                                                 | material colours and their proportions | top 8 clusters named                       |
| Character height       | bounding-box height of standing adults in pixels                                                    | scale, readability                     | 40–56 px at 360 px frame height            |
| Silhouette step        | mean absolute luma difference between a silhouette's border pixel and the background two pixels out | figure–ground separation               | ≥ 18, and ≥ the reference median           |

Scale pixel targets with frame height: an adult takes 13–15% of it.

`shot.mjs --view ids` draws the image for `--ids` from a scene. For a reference, paint it: black on a layer over the
resampled frame, every standing figure filled in a flat colour of its own, saved as PNG without antialiasing. Where that
is not worth it, measure three figures with a ruler and take 18 as the only silhouette target.

**Without a reference**, the worked frame with the closest light stands in for it: luma, saturation and local contrast keep
their tolerances, and the silhouette step has to reach a median of 30, just under the lowest of the seven. Luma follows the
value structure: when your scene holds much more sky, snow or darkness than the worked frame, write the shifted percentiles
and the reason in the sheet of section 4 before look-dev starts, never after a failed gate.

| Light, subject                      | Luma p5 / p25 / p50 / p75 / p95 | Saturation p5 / p50 / p95 | Local contrast | Calm blocks | Silhouette step, median |
| ----------------------------------- | ------------------------------- | ------------------------- | -------------- | ----------- | ----------------------- |
| Overcast noon, farm road            | 78 / 102 / 120 / 137 / 157      | .11 / .34 / .39           | 29             | 37%         | 42                      |
| Clear noon, petrol station          | 56 / 99 / 138 / 192 / 214       | .06 / .25 / .70           | 22             | 25%         | 69                      |
| Night, lit interior                 | 29 / 49 / 69 / 88 / 129         | .11 / .33 / .65           | 26             | 30%         | 33                      |
| Neon rain, shop street              | 32 / 47 / 58 / 100 / 188        | .08 / .48 / .69           | 23             | 36%         | 72                      |
| Dawn mist, lake camp                | 66 / 108 / 124 / 145 / 194      | .17 / .31 / .62           | 22             | 40%         | 33                      |
| Snowy dusk, courtyard of old houses | 26 / 62 / 111 / 171 / 184       | .19 / .33 / .70           | 37             | 20%         | 55                      |
| Hall without windows, night station | 25 / 48 / 74 / 110 / 181        | .06 / .36 / .58           | 20             | 33%         | 72                      |

The starter draws the neon rain: `node scripts/check.mjs rainy-alley` gives its sheets to lay beside yours.

## 3. Estimate the camera

- **Pitch.** A horizontal circle (hat brim, wheel cover, well, round table) projects to an ellipse:
  `sin(pitch) = minor axis / major axis`. A ratio of 0.5 is 30°, the 2:1 dimetric angle.
- **Yaw.** Measure the on-screen slope of two perpendicular ground lines such as a wall base and a kerb.
  Slopes of ±1:2 mean 45° yaw at 30° pitch.
- **Projection.** Measure the same object near the top and the bottom of the frame. Equal size means
  orthographic.
- **Pixels per metre.** `ppm = character height in px / (1.7 · cos(pitch))`. Round so that one metre along a
  ground axis gives whole pixels: `ppm = 24·√2` at 30°/45° gives 24 px across and 12 px down.

## 4. Write the sheet

One line per row. Each line holds a number, a named colour or a rule that a screenshot can confirm.

| Row             | Content                                                                                        |
| --------------- | ---------------------------------------------------------------------------------------------- |
| Concept         | One sentence: place, time, weather, what is happening                                          |
| Focal hierarchy | First, second and third read, and the means for each (light, colour, contrast, motion)         |
| Value structure | Three to five value masses with their luma range; the focal mass has the widest range          |
| Colour script   | Key, ambient, practical and accent colour for each time of day; what alone may wear the accent |
| Shape language  | Dominant shapes for architecture, foliage, characters and props; edge softness in px           |
| Brushwork       | Stroke width, length and direction per material; where the rest areas are                      |
| Materials       | List with base colour, step count, pattern and pattern size in px                              |
| Scale chart     | Adult, child, door, window, table, car, fence and tree in metres and in px                     |
| Motion          | What never stops moving, its rate in steps per second, and what must stay still                |
| Targets         | The metric table of section 2 with reference value, target and command                         |
| Exclusions      | What the project will not copy from the references                                             |

## 5. Filled example: overcast farm road

| Row             | Value                                                                                                    |
| --------------- | -------------------------------------------------------------------------------------------------------- |
| Concept         | Robots in straw hats tend two crop plots beside a cracked country road at overcast noon                  |
| Focal hierarchy | 1 white robots (value contrast), 2 cabbage rows (pattern), 3 giant robotic hand (mass, scale)            |
| Value structure | grass 78–157, road about 100, bare soil 90–105, robots 47–203                                            |
| Colour script   | key `#fff2d8` at 0.5, sky `#c9d4de` at 0.86, ground bounce `#8f8a72`; accents lupin violet, coral, straw |
| Brushwork       | vertical grass strokes 1–2 × 6–12 px; mown patches without strokes cover 26% of the meadow               |
| Scale chart     | adult 1.68 m = 48–53 px, crop row pitch 0.8 m = 16.6 px, guardrail 0.78 m = 23 px                        |
| Targets         | luma p5/p50/p95 88/124/151, saturation p50 0.37, local contrast 24, silhouette step 23                   |
| Result          | luma 78/120/157, saturation 0.34, local contrast 29, silhouette step 42, orphan pixels 0.7%              |

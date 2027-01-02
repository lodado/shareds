# Art bible: reference breakdown and visual targets

The art bible turns a look into numbers the build can be checked against. Fill it before the blockout and
update it only through a gate decision, never silently during production.

## 1. Prepare the calibration frame

1. Take the frame from the highest-quality source available. Note resolution, compression and capture method;
   a video frame understates contrast and overstates colour count.
2. Crop letterboxing, interface and text overlays.
3. Resample to the internal width (640) with an area or Lanczos filter for measuring. Keep the original for
   visual comparison.
4. Write down what cannot be measured, such as the original internal resolution of a compressed video, and
   mark the value you assume as an assumption.

## 2. Measure

`scripts/measure.py` prints every row below for any frame. Record the reference value, the target and the
tolerance.

| Metric                 | How it is computed                                                                                  | What it controls                       | Default target                   |
| ---------------------- | --------------------------------------------------------------------------------------------------- | -------------------------------------- | -------------------------------- |
| Luma percentiles       | p1, p5, p25, p50, p75, p95, p99 of Rec. 601 luma, 0–255                                             | value structure, exposure, contrast    | reference ±12 for p5–p95         |
| Saturation percentiles | p5, p50, p95 of HSV saturation                                                                      | colour intensity budget                | median ±0.05                     |
| Local contrast         | mean of summed RGB difference between horizontal neighbours                                         | texture frequency, noise               | ≤ 1.3× reference                 |
| Orphan pixels          | share of pixels that differ by more than 48 (RGB sum) from all eight neighbours                     | salt-and-pepper noise                  | ≤ 1%                             |
| Palette shares         | k-means in OKLab, share per cluster                                                                 | material colours and their proportions | top 8 clusters named             |
| Character height       | bounding-box height of standing adults in pixels                                                    | scale, readability                     | 40–56 px at 360 px frame height  |
| Silhouette step        | mean absolute luma difference between a silhouette's border pixel and the background two pixels out | figure–ground separation               | ≥ 18, and ≥ the reference median |

Scale pixel targets with frame height: an adult takes 13–15% of it.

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
| Result          | luma 79/120/156, saturation 0.35, local contrast 29, silhouette step 40, orphan pixels 0.7%              |

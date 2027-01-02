# Scene recipe: building a scene on the starter

The starter in `starter/` is the whole renderer of this skill plus one finished scene. A scene is one file,
`scenes/<name>.js`, that exports a recipe: settings, a painted ground and a `build` function. The engine needs
no change for a new scene, except new letters in `engine/glyphs.js`. Copy the starter out of the skill and work in the copy.

```sh
cp -R <skill>/starter my-scene && cd my-scene && npm ci
node scripts/check.mjs rainy-alley   # proves that this machine renders and measures; PNGs land in shots/
node scripts/catalogue.mjs           # five sheets: materials, sprites, props, big, figures
npm start                            # viewer at http://127.0.0.1:4180/?scene=rainy-alley
```

This page holds the names, `shots/catalogue-*.png` the looks: every material on a 1.4 m cube, every sprite with its size in
pixels, every prop, pose and tool, enlarged twice. Open the sheets before choosing any of them.

## Smallest recipe that renders

```js
import { bush, tree } from '../engine/flora.js'
import { rectSdf, rng } from '../engine/math.js'
import { crate, picket } from '../engine/props.js'

const lane = rectSdf(-1.6, 1.6, -30, 30) // signed distance in metres, negative inside

export default {
  title: 'Lane at noon',
  sun: {
    dir: [-0.5, 0.8, 0.3],
    color: '#fff2d8',
    k: 0.62,
    sky: '#c9d4de',
    skyK: 0.8,
    ground: '#8f8a72',
    groundK: 0.6,
  },
  post: { gain: [0.94, 0.94, 0.95], lift: [0.06, 0.06, 0.055] },
  grass: { cells: 210, spread: 16 },
  control: (x, z) => [lane(x, z), 0, 0, 0],
  surface: /* glsl */ `
    float n = fbm(p * .4 + 3.) * .6 + fbm(p * .13) * .4;
    s.c = P4(n * 1.6 - .3, vec3(.40, .47, .30), vec3(.44, .51, .33), vec3(.49, .56, .35), vec3(.55, .60, .38));
    s.g = s.c;                                             // tufts keep the meadow's colour beside the path
    s.grass = fbm(p * .5 + 70.) > .6 ? .03 : .95;          // rest areas without tufts
    s.tall = .25 + .5 * n;
    float edge = k.r + (vn(p * 2.3) - .5) * .4;            // torn border
    if (edge < 0.) {
      s.c = dirt(p, vec2(0., 1.), vec3(.46, .38, .32), vec3(.50, .42, .35), vec3(.55, .46, .38));
      s.grass = edge > -.15 ? .5 : 0.;
    }`,
  build(stage) {
    const { kit, cards } = stage
    const r = rng(7)
    tree(cards, kit, -4.2, stage.ground(-4.2, -2.5), -2.5, { h: 5.2, w: 1.9, color: '#8fa653' })
    for (let i = 0; i < 5; i++)
      bush(cards, kit, 2.7 + r.range(-0.3, 0.3), 0, -7 + i * 1.5, r.range(0.4, 0.6), { color: '#7d9450' })
    for (let i = 0; i < 26; i++) {
      const [x, z] = [-5.4 + r.range(-1, 1) * r.range(0.4, 1.6), 3.4 + r.range(-1.6, 1.6)]
      stage.card('spike', x, z, { tint: r.pick(['#8577c4', '#7568b8', '#9a8fd0']), sway: 1.4 })
    }
    picket(kit, [2.1, 9], [2.1, 1.2])
    crate(kit, 2.5, 0, 0.6, 0.55, 0.3)
    stage.actor({
      pose: 'carry',
      toolR: 'basket',
      top: '#c96a4a',
      legs: '#3d4658',
      path: [
        [0.5, 19],
        [0.5, -19],
      ],
      start: 15,
    })
  },
}
```

## Space and placement

Metres, radians, y up. The default camera looks along −x −z at 30° pitch and 45° yaw.

| One metre along | On screen               | Faces the camera      |
| --------------- | ----------------------- | --------------------- |
| +x              | 24 px right, 12 px down | walls that look to +x |
| +z              | 24 px left, 12 px down  | walls that look to +z |
| +y              | 29.4 px up              | roofs and table tops  |

- `stage.at(sx, sy)` returns the ground point `[x, z]` under a screen offset in pixels from the frame centre
  (`sy` up). Compose in pixels with it, then build in metres.
- 640×360 px show about 19 m across and 21 m of ground in depth around `cam.target`. The turntable of ±30°
  shows the corners too, so dress the set out to 14 m and let fog, walls or trees close the rest.
- The painted ground reaches `cam.half` = 21.3 m from the world origin. Keep the scene centred there and move
  `cam.target`, not the set.
- Walls that look to −x or −z are never seen. Leave them out, or cut them to a stub on interiors.
- A free-standing roof `h` metres up hides the ground from `1.22 · h` behind its front edge on. An adult under it stays in
  sight while closer to that edge than `1.22 · (h − 1.7)`: 3.2 m under a canopy of 4.3 m.
- Kit and props take absolute heights: on a slope add `stage.ground(x, z)` to y. `stage.card` and figures do it themselves.

## Recipe keys

`sun`, `surface` and `build` are required. An unknown key stops the build with the list of known ones. Defaults stand
in brackets, and the ranges are those of the worked scenes.

- `title`: shown by the viewer. `seed` (5): random numbers of the cards. `back` (`#101418`): colour where nothing is drawn.
- `cam`: `target` [x, y, z] (origin), and `ppm` (33.94), `pitch` (30), `yaw` (45), `half` (21.3, half size of the painted
  ground in metres), `range` (60, half the depth range). Change `target` only: every sprite and sign is drawn for the
  other values.
- `sun`: `dir` points to the light, at any length. `color` and `k` (.16–1) set the key, `sky` and `skyK` (.5–.86) the ambient
  from above, `ground` and `groundK` (.5–.6) the bounce from below. `ao` (.55) is the occlusion, `wrap` (.35) the softness on
  foliage. `fill` and `fillK` (0–.36) light characters only.
- `fog`: `color` and its brightness `k` (1, used .4–.98). `density` (0, used .18–.62) is mist that lies under `height` metres (0)
  and thins above it; it begins `start` metres (6) in front of the target and is full 26 m further back. `air` (0, used
  .3–.82) is aerial perspective, from 1 m to 9.5 m behind the target, its steps torn by up to 1.5 m so that they do not run
  straight across level ground. To shift `air` under a locked frame, move `target` along
  the line of sight, x and z by the same amount d and y by .816 d. Mist that stays behind the hero: `start` 0 and `density` 3–5.
- `wet`: reflection on glossy ground. `k` strength (1), `blur` (0), `ripple` (0), `sky` (colour where nothing is mirrored), `plane` (0, height
  in metres), `bank: true` mirrors the terrain too. Rain on asphalt 1, 1, .8. Calm lake .96, .3, 1.2. Standing water shows half
  the lit colour of the ground plus `k` times the mirror image: paint the bed dark and choose `sky` a value step darker than
  the sky that should appear in it. `sky` takes no fog, so where fog lies over water fade `s.gloss` to .1 and paint the
  water in the colour of the fog. Behind a quay or bank, only what rises more than .82 m per metre of distance from the edge
  shows in the water.
- `rays`: sun shafts. `k` (.1), `len` (10 m), `top` (8 m), `color`. They need shade to stand out from, such as trees or a roof;
  in the open they only lift the shadows, so start at .03 there.
- `post`: `bloom` (0, used .3–.6) above `threshold` (.9), `gain` and `lift`, a number or [r, g, b] (1 and 0; used .92–1.07 and 0–.08), `sat` (1),
  `gamma` (1), `outline` round characters (.35), `dither` (0, keep it).
- `grass`: `cells` per side, always given, over `spread` metres (`cam.half`) to either side of the origin. Tufts per metre =
  cells / (2 · spread): 190–240 cells over 15–17 m give 6–8.
- `wind` (1): sway of grass and cards.
- `height`: `(x, z) => y` in metres, flat without it. Keep it flat under roads and houses. The ground has a vertex every 28 cm,
  so a step turns into a slope of that width: for a quay, platform or pit put the drop 0.2 m inside the edge and cover it with
  a wall and kerb of `kit.box` at least 0.3 m wide. `terrain: false` draws no ground.
- `control`, `surface`, `glsl`: the painted ground, next section.
- `palette`: the list that `palette.mjs` writes to `scenes/<name>.palette.js`. Leave it out until look-dev is done.
- `build(stage)` runs once. `update(stage, t)` runs before every frame: flicker a light, turn a figure's `yaw`, change its
  `tweak`. Scenery is one mesh and does not move. `fx(stage, t)` runs every frame and calls `stage.emitFx`, at most `fxMax`
  (512) times. Both must depend on `t` alone.

Presets for six kinds of weather and hour and for a hall without windows: [lighting and grading](lighting-and-grading.md).

## Painting the ground

`control` marks where things are, `surface` decides how they look. `control` is sampled every 17 cm and
smoothed, so borders stay clean; the noise in `surface` tears them. Build the distances from
`rectSdf(x0, x1, z0, z1)` (returns a function), `polySdf(points, x, z)`, `nearest(line, x, z).d - halfWidth`
and `spline(points)`, all from `engine/math.js` like `rng(seed)`, `lerp` and `smooth(a, b, x)`, which rises from 0 at a to 1 at b.
Join two shapes with `Math.min(a, b)` and let them overlap: where they only touch, a gap stays open.

Inside `surface`, `p` is the position in world metres (`p.x` = x, `p.y` = z), `k.r k.g k.b k.a` are the four
distances, and `s` is the result:

| Field     | Meaning                                                                 | Default |
| --------- | ----------------------------------------------------------------------- | ------- |
| `s.c`     | albedo, sRGB 0–1                                                        | grey    |
| `s.grass` | share of grass cells that grow a tuft, 0–1                              | 0       |
| `s.tall`  | tuft height, 0 short – 1 tall                                           | 0.5     |
| `s.g`     | tint of the tufts; set it when tufts must not take the ground colour    | `s.c`   |
| `s.kind`  | above 0.5 broad-leaved weeds instead of blades                          | 0       |
| `s.gloss` | mirror strength with `wet`: 0.3 damp, 0.5 wet asphalt, 1 standing water | 0       |
| `s.cav`   | occlusion, 1 open – 0 dark; darken under eaves and along walls          | 1       |

Helpers: `vn(p)` value noise, `fbm(p)` four octaves, `h21(p)` one random value per whole-number cell,
`stroke(p, dir, length, width)` one random value per brush stroke, `P3(t, a, b, c)` and `P4(t, a, b, c, d)`
posterise `t`, and the finished surfaces `asphalt(p, dir, a, b, c)`, `dirt(p, dir, a, b, c)`, `snowy(p, a, b, c)`
with tones from dark to light. Write noise as `fbm(p * .4)`: a feature is then about 2.5 m wide. Keep neighbouring
tones within 0.05 of each other, or the ground turns into camouflage. A painted line stays closed from 4 cm of width along x
or z, and from 6 cm when it runs level across the screen. Paint does not glow: lay a `kit.quad` with `e: 0.12` over a
marking that has to stay bright in dim light.

## Solid geometry: `stage.kit`

Colours are `#rrggbb`. Every call takes an options object last.

| Call                                        | Shape                                                                                         |
| ------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `box(x, y, z, w, h, d, color, o)`           | centre x, z and **bottom** y                                                                  |
| `rbox(x, y, z, w, h, d, r, color, o)`       | rounded box, **centre** y                                                                     |
| `cyl(x, y, z, r0, r1, h, color, o)`         | bottom and top radius; a top radius of 0.02 makes a cone                                      |
| `sphere(x, y, z, r, color, o)`              | `r` may be [rx, ry, rz]; `from`, `to` keep a band of it, 0 top – 1 bottom                     |
| `limb(a, b, r0, r1, color, o)`              | tapered capsule between two points: pipes, rails, branches, cables                            |
| `extrude(points, depth, color, o)`          | polygon in xy pushed along z, centred; `edge`: `(p, q) => ({ color, m, e, g })` for one side  |
| `sweep(path, section, color, o)`            | `[[sideways, up], …]` along `[[x, y, z], …]`: kerbs, rails; `colors` has one per section edge |
| `patch(fn, nu, nv, color, o)`               | surface `fn(u, v) → [x, y, z]`: curved roofs, hulls; `size` [w, h] in metres for the pattern  |
| `rock(x, y, z, r, color, o)`                | boulder; `squash`, `sx`, `sz`, `moss` colour on top                                           |
| `quad(a, b, c, d, color, o)`                | one face, counter-clockwise; `n` its normal, `uv` its corners on the pattern, in metres       |
| `sign(rows, corner, right, up, colours, o)` | pixel picture or lettering on a wall, one character per texel                                 |
| `at(x, y, z, ry, fn, rx, rz, scale)`        | runs `fn` in a local frame                                                                    |

An option that the call does not take stops the build.

| Option           | Taken by               | Meaning                                                                                |
| ---------------- | ---------------------- | -------------------------------------------------------------------------------------- |
| `m`              | all but `sign`         | material pattern                                                                       |
| `e`              | all                    | emissive, 0–1: 0.15 backlit poster, 0.35 sign box, 0.75 lettering, 1 lamp              |
| `g`              | all but `sign`         | gloss 0–1, mirrors with `wet` on floors within 13 cm of the reflection plane           |
| `s`              | all but `sign`         | pattern seed, when two neighbours came out alike                                       |
| `top`            | `box cyl`              | colour of the top face; one value step lighter than the sides                          |
| `topM`, `skip`   | `box`                  | pattern of the top; faces left out, letters of `t b n s e w` (`'b'`; n is −z, e is +x) |
| `seg`            | `cyl sphere limb rbox` | subdivisions round the axis                                                            |
| `rings`          | `sphere rbox`          | subdivisions along it                                                                  |
| `facet`          | `cyl sphere limb`      | flat shading                                                                           |
| `phase`          | `cyl`                  | radians that turn the segments: `seg: 4, phase: Math.PI / 4` is a square post          |
| `open`, `bottom` | `cyl`                  | without caps, or with the lower cap                                                    |
| `flat`           | `limb`                 | without round ends                                                                     |

Both sides of a face are drawn. One built the wrong way round looks right from the front and goes dark when the view turns
to a grazing angle, so shoot `--turn=-30,30` after building with these calls. A `patch` looks to u × v: with u along +x and
v up it looks to +z. In a `sweep`, sideways counts to the right of the direction of travel, and the section runs from its
foot on the right over the top to its foot on the left.

Materials: `flat siding shingle brick plank floor sheet plaster glass checker bark rock cloth tile hazard snow`,
`goods thatch walltile screen snowtile rubble`. `goods` is a stocked shelf, `screen` an animated display, `glass`
turns into lit curtains when `e` is above 0.02, `sheet` is corrugated metal, `snowtile` is a tiled roof under
snow with the eave at v = 0.

A sign needs the top-left corner and two unit vectors: `[1, 0, 0], [0, 1, 0]` on a wall that looks to +z,
`[0, 0, -1], [0, 1, 0]` on one that looks to +x. `colours` is `{ '#': '#ffe9a8', o: '#c9302c' }`, one entry for each
character in `rows`, or one colour for `#` alone; `.` stays empty. Its options are `e`, `texel` [w, h] in metres (one pixel
of the picture) and `lift` off the wall (.02 m). `lettering('편의점')` from `engine/glyphs.js` returns the rows,
20 texels (0.68 m) tall, and knows only the characters drawn in that file: 편 의 점 분 식 달 빛 2 4. Add the strokes
of any other character there, or pass your own rows of `#` and `.`. A sign band for it is about 0.95 m high.

`stage.hidden` is a second kit that casts a shadow and is never drawn: put the missing roof of a cutaway in it.

## Plants and cards

- `tree(cards, kit, x, y, z, { h, w, trunk, blobs, bark })`: height (5 m), crown radius (1.7), the trunk's share of the
  height (.42), lobes of the crown (6).
- `bush(cards, kit, x, y, z, radius, o)`, and `crown(cards, kit, [{ c: [x, y, z], r }], o)` for hedges, ivy and hanging
  plants of any shape.
- These three take the same leaves: `color`, `accent` and its share `accentP` (.25), `jitter` from leaf to leaf (.06), `sprite`,
  `density` in leaves per square metre of surface (5.6, on bushes 11), `sway`, `inner` the colour of the dark volume under
  them, and `hollow: true` to leave that volume out.
- `pine(cards, kit, x, y, z, { h, w, color, inner, bark, sprite: 'snowpine' })`.
- `stage.card(name, x, z, { tint, y, sway, v, pivot, n, cls, e })` stands one sprite on the ground; `cards.add`
  takes x, y, z instead. `tint` colours the plant, `v` fixes the variant, `cls: 0` lights it as a solid object.

Sprites: `leaf leafS pine pineL pineR snowpine snowpineL snowpineR spike daisy cabbage pepper weed fern reed`,
`twig fruit pad` for plants, `puff0 puff1 puff2 puff3 rain splash dot flake dash glint flame leaflet` for effects.
Scatter flowers and crops in drifts or rows from `rng(seed)`, never evenly.

## Props

Each is at real size, stands on y and turns by `ry` radians; at 0 its front looks to +z. They take `stage.kit`, the street
lamp alone takes the `stage`.

`crate(kit, x, y, z, size, ry, color)` · `jerry(kit, x, y, z, ry, color)` · `jug(kit, x, y, z, color)` ·
`chair(kit, x, y, z, ry, color, seat)` · `table(kit, x, y, z, w, d, h, color, ry)` ·
`sofa(kit, x, y, z, ry, length, color, hi, low)` · `bed(kit, x, y, z, ry, w, l, sheet, cover, wood)` ·
`dog(kit, x, y, z, ry, color, lying)` · `campfire(kit, x, z, y)` · `logSeat(kit, a, b, y, r)` ·
`wheel(kit, x, y, z, r, width, hub)` · `picket(kit, [x, z], [x, z], { h, color, rail, gaps })` ·
`windowUnit(kit, x, y, w, h, { frame, glass, e, curtain, planks })` inside a `kit.at` on the wall ·
`streetLamp(stage, x, z, ry, { h, reach, color, k, radius, spread, shaft })` brings its light and its cone.

Vehicles stand at the origin: `kit.at(x, 0, z, ry, () => sedan(kit, { paint, hi, low, stripe, lights, lamp }))`, and
`pickup(kit, { paint, hi, low, lights })`, `camper(kit, { low, up, lit })`. `profile(kit, points, width, color)`
pushes a side view across its width and is how a boat, bus or machine starts.

## Light, glass, cones

- `stage.light([x, y, z], radius, color, k, [corner, corner])` is a practical. `k` runs from 0.9 (sign glow) to 2.7
  (shop ceiling), and up to 3.4 for a lamp that has to show by dawn or dusk light. Two opposite corners [x, y, z] box
  it in, so that light does not pass through walls; one light inside and one outside the window do the work of a lit shop.
  24 at most. Keep the returned light and change its `k` from `base` in `update` to make it flicker. The glass of the lamp
  does not follow: build it dark (`e: 0.03`) and draw its glow in `fx` with `flake` sprites, from the same function of `t`.
- `stage.cone([x, y, z], r0, r1, h, color, strength)` is a visible shaft; 0.03–0.08.
- `stage.glass.push({ q: [a, b, c, d], color, a })` lays a pane over the picture; `a` 0.1–0.25.

## Figures

`stage.actor({ … })` with `pos: [x, z]` and `yaw` (0 looks to +z), or with `path: [[x, z], …]`. 63 at most. The engine does
the animation: a path and a speed make a walk with planted feet, a pose name makes somebody who shifts weight, breathes,
looks round and changes the posture of the arms. Never write joint angles. Pictures change twelve times a second.

- **Walking:** `speed` in m/s: 0.5 strolls, 0.8 (default) walks, 1.4 hurries; above 2, at another size 2 · √`scale`, people
  run, which is refused. The figure rounds off a corner from 0.8 m before the point: leave 0.3 m free on its inner side and
  1.6 m to the next corner or to an end of the path, otherwise it spins round and the check says so. No corner may turn by
  more than 120°: cut it with a second point. `start` is metres already walked.
- **Ends of a path:** without `loop` the figure starts over at the first point, so both ends must lie out of the frame, or
  the last point must equal the first. On the ground and at the default `ppm`, 18 m from `cam.target` is out of the frame at
  every angle of the viewer; the check names an end that shows. With `loop: 'bounce'` the figure stops at each end, looks
  round, turns on the spot and walks back; `wait` is the seconds it stands there (2.4–5.6 by chance, at most 600). Two whose
  paths cross meet sooner or later unless one round takes both the same time.
- **Chance:** `phase` seeds the gait, the posture and the moment of every move: try another number when nobody sips at the
  second of the still. Each figure has its own; give the same number to two who act in unison. `rate` is the tempo of
  `work eat crouch hoeing sweep` (1).
- **Height:** `y` metres above the ground; with `flat: true` above y = 0, for floors and stools. `scale` (1).
- **Poses:** `pose` is one of `walk idle hold carry umbrella shamble`, which walk on a path and stand without one (`walk` on
  a path, else `idle`), or of `sit crouch work eat hoeing water sweep aim`, which stay on the spot: on a path they are
  carried along without a step, for somebody who rides. `sit` puts the hips 0.45 m above `y`: 0 on a chair, 0.42 on a bar
  stool. `crouch` picks things from the ground half a metre ahead and drops them 0.33 m ahead: stand a basket there. `work`
  is two hands busy on a counter, a stove or a keyboard; `eat` is from bowl to mouth. Both take `desk`, the height of the
  surface in metres above `y` (0.95 standing, 0.72 seated), and `seated: true` for the same on a chair.
- **Attention:** `look: [x, z]` or `[x, y, z]` is a point of the scene that the figure comes back to between other looks, as
  long as it is not behind its back: a shop window, a float, a pot. `stage.talk(a, b, …)` starts a conversation: one after
  the other speaks with the hands for 4.6 s while the rest look over and nod. Name everybody in one call, and put them
  0.8–1.2 m apart with `yaw` towards each other.
- **Tools:** `toolR`, `toolL`: `hoe can basket lantern bat broom umbrella rod mug bag phone`. The tool decides the grip, in
  every pose above except the working ones: `mug` is sipped from, `phone` read, `basket` takes both hands. Pair `hoeing`
  with `toolR: 'hoe'`, `water` with `toolR: 'can'`, `sweep` with `toolR: 'broom'`. In any other pose a `hoe` or `broom`
  stands on the ground beside the foot and its hand stays on it; on a path it is carried above the ground.
- **Human:** colours for `skin top legs hair shoes eye` and, when worn, `hood cap beanie scarf gloves skirt`,
  `open` (shirt front), `pack packTrim`. Set to true: `long`, `bun` (hair), `coat`, `bare` (forearms). `eye` in the
  colour of the skin closes the eyes.
- **Robot** (`kind: 'robot'`): `shell trim boots glow cuff pack` colours, `box` square head, `hat` true, `band`,
  `towel`.
- **Adjusting a pose:** `tweak: { left: [0.3, 1.05, 0.35], head: [0.2, 0, 0] }`. `left` and `right` put a hand on a place,
  a rail or a handlebar, in metres from the feet: x to the figure's left, y up, z ahead; an arm reaches 0.5 m from the
  shoulder, which is 1.3 m up. `head` and `torso` add radians to the motion: x forward, y to the left, z to the right side.
- **Own costume or tool:** `parts: { torso: (k) => k.rbox(0, 0.16, 0.12, 0.3, 0.4, 0.03, 0.01, '#d9cba8') }` ties an apron on.
  Each bone takes a function that draws with the calls of `stage.kit`:
  `hips torso head armL foreL armR foreR thighL shinL footL thighR shinR footR toolR toolL`. The origin is the joint, +z
  the front, +x the figure's left. The torso rises 0.47 m from it, 0.37 m wide and 0.23 m deep; the head is a ball of
  0.13 m round y 0.14; arms and legs hang to −y, a foot is a shoe round y −0.035. The hand is the origin of `toolR` and
  `toolL`; the pose says how a tool of your own is held: `hold` in front, `carry` in both hands, `umbrella` upright, any
  other hanging. Name a tool as well to get its grip: with `toolR: 'mug'` a bottle drawn round the mug is sipped from. In
  the `sweep` pose a mop or rake that ends at y −0.95 stays on the floor.
- **Things that follow a figure:** `stage.where(actor, t)` is `[x, y, z]` of its feet, for a light in `update` or flies in `fx`.

Give every figure a top, legs and hair at least 30 luma apart, and one thing the background does not have.

## Effects

`fx(stage, t)` runs every frame and must depend on `t` and an index only, never on `Math.random()`, so that any
second can be drawn again exactly.

```js
fx(stage, t) {
  for (let i = 0; i < 40; i++) {
    const a = (t * 0.25 + i / 40) % 1 // age 0–1
    stage.emitFx(`puff${Math.min(3, Math.floor(a * 3.6))}`, 2 + Math.sin(i * 2.4) * 0.3, 1 + a * 1.6, -3, {
      color: '#cfd6e0', k: 0.9, a: 0.3 * (1 - a), v: i,
    })
  }
}
```

Options: `color`, `k` brightness, `a` opacity, `add` 0–1 from covering to glowing, `v` variant, `pivot` 0 foot – 1
top, `s` scale in whole steps.

Puffs are for smoke and steam, 5–40 of them at `a` .1–.4. Hundreds of faint ones turn into speckle under the palette; mist
comes from `fog`.

## Order that works

Every round is the same and takes seconds: change the recipe, run `node scripts/check.mjs <name>`, read its verdicts, look
at `shots/<name>-sheet.png` and `shots/<name>-figures.png`.

1. `node scripts/catalogue.mjs` and its sheets, then settings, `control`, `surface`, and grey boxes for the masses.
2. Figures and their paths. A contact is repaired now, not at the end. The check names figures that are out of the picture,
   not those that a post or a roof half hides: look at a long round with `node scripts/shot.mjs <name> --t 0,2,4,6,8,10`.
3. Light, one layer at a time, on the lighting picture. A figure without a shadow looks pasted on.
4. One corner to final quality, with a trial palette (step 6): it shows early which colours merge and which noise turns into
   speckle. Then the rest, props by use, with the trial palette out again.
5. Signs, contact points and everything else a visitor will look at closely, four times enlarged:
   `node scripts/shot.mjs <name> --zoom 4 --crop x,y,160,90`. Numbers do not find a pole in front of a face.
6. `node scripts/palette.mjs <name>`. Import the file it writes and set `palette`; fit again after any change of light or
   colour. A lamp that changes needs one second of `--t` for each of its states.
7. Save the approved frame for browsers that cannot draw it: `node scripts/shot.mjs <name> --size 704x360 --out shots/still`,
   then copy `shots/still/<name>-t3.png` to `scenes/<name>.png`. `node scripts/page.mjs <name> --no-webgl` shows the viewer
   with it.

## What usually goes wrong

| Symptom                             | Cause                                                                    |
| ----------------------------------- | ------------------------------------------------------------------------ |
| A wall or sign does not show        | it looks to −x or −z, or the sign's `right` vector points the wrong way  |
| The room is dark behind the glass   | the light's box ends before the wall, or a roof without `stage.hidden`   |
| Whole floor lit through the walls   | a light without a box                                                    |
| Dotted lines on a surface           | two faces closer than 3 cm                                               |
| Dashed line along a ledge or frame  | its top is under one pixel deep: 5 cm or more, or flush with the wall    |
| The audit reports foliage on a path | a bush, or a plant above the hip, within 20 cm of the line: move either  |
| A figure vanishes in mid-frame      | a path end inside the frame at some yaw: extend it, close it or `bounce` |
| Nothing but noise at a distance     | grass above 8 tufts per metre, or flowers without drifts                 |
| Colours shift after the palette     | the palette was fitted before the last light change                      |
| `GL_INVALID` or a shader error      | `surface` is GLSL: floats need a point (`2.`), and every statement a `;` |
| A `SyntaxError` without a line      | a browser does not tell: `check.mjs` and `audit.mjs <name>` name it      |
| Too few calm blocks                 | see where on the sheet: covered blocks are calm, what shows is busy      |

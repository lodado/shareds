// Side street after midnight in the rain: a convenience store, a snack bar, and everything again in the wet asphalt.
import { lettering } from '../engine/glyphs.js'
import { rectSdf, rng } from '../engine/math.js'
import { chair, crate, sedan, wheel, windowUnit } from '../engine/props.js'
import palette from './rainy-alley.palette.js'

const PI = Math.PI
// Footprints in metres, named once and used by the ground masks, the walls and the lights.
const STORE = { x0: -7.6, x1: 0.5, z0: -7.6, z1: -2, h: 2.8 }
const SNACK = { x0: 3.9, x1: 12.5, z0: -9, z1: -2.7, h: 2.85 }
const road = rectSdf(-40, 40, -0.6, 5)
const lane = rectSdf(STORE.x1, SNACK.x0, -40, -2.3)
const store = rectSdf(STORE.x0, STORE.x1, STORE.z0, STORE.z1)
const snack = rectSdf(SNACK.x0, SNACK.x1, SNACK.z0, SNACK.z1)
// The two boxes a shop's lamps are kept in: its room up to `right` and `top`, and the street before its open front.
const indoors = ({ x0, z0, z1 }, right, top) => [
  [x0, 0, z0],
  [right, top, z1 + 0.04],
]
const street = ({ z1 }) => [
  [-20, -1, z1 + 0.02],
  [20, 9, 20],
]
const RIGHT = [1, 0, 0]
const UP = [0, 1, 0]

// The painted ground. k holds the four distances of control() below: k.r road, k.g buildings, k.b lane.
const surface = /* glsl */ `
float n = fbm(p * .8 + 4.);
float puddle = fbm(p * vec2(.34, .46) + 21.) * .72 + fbm(p * 1.3 + 2.) * .28;
s.grass = 0.;

// pavement: staggered 1:2 pavers in four tones, joints, a tactile strip along the kerb
vec2 q = vec2(p.x / .5, p.y / .25);
q.x += mod(floor(q.y), 2.) * .5;
vec2 joint = fract(q);
float tone = h21(floor(q));
s.c = tone < .22 ? vec3(.400, .396, .431) : tone < .55 ? vec3(.435, .431, .463)
    : tone < .85 ? vec3(.467, .459, .486) : vec3(.506, .482, .490);
if (n < .42) s.c *= .95;
if (joint.x < .08 || joint.y < .16) s.c *= .78;
s.gloss = .30 + .34 * smoothstep(.5, .62, puddle);
if (abs(p.y + 1.02) < .13 && k.r > 0.) {
  s.c = vec3(.749, .616, .318) * (fract(p.x * 5.) < .25 ? .82 : 1.);
  s.gloss = .36;
}

// lane: patched concrete with a drain
if (k.b < 0.) {
  float slab = h21(floor(p * vec2(1.2, .9)));
  s.c = vec3(.361, .373, .416) * (slab < .4 ? .93 : 1.) * (n < .45 ? .94 : 1.02);
  if (abs(p.x - 2.15) < .1) s.c *= .7;
  s.gloss = .42 + .4 * smoothstep(.47, .58, puddle);
}

// road: asphalt, kerb stone, worn double line, crossing, manhole
if (k.r < 0.) {
  float wear = vn(p * 5.);
  s.c = asphalt(p, vec2(1., 0.), vec3(.216, .227, .275), vec3(.239, .251, .302), vec3(.263, .275, .325));
  s.gloss = .50 + .48 * smoothstep(.45, .55, puddle);
  if (k.r > -.17) {
    s.c = vec3(.447, .451, .478);
    s.gloss = .3;
  } else if (k.r > -.3) {
    s.c *= .82;
  }
  bool line = abs(p.y - 2.2) < .055 || abs(p.y - 2.4) < .055;
  if (line && wear > .2) s.c = vec3(.796, .620, .251);
  bool crossing = p.x > 4.9 && p.x < 8.5 && fract((p.x - 4.9) / .9) < .52;
  if (crossing && k.r < -.35 && wear > .16) s.c = vec3(.776, .784, .784);
  vec2 lid = p - vec2(-3.4, 3.5);
  float l = length(lid);
  if (l < .38) {
    float stud = mod(floor(lid.x * 9.) + floor(lid.y * 9.), 2.) < 1. ? .86 : 1.08;
    s.c = vec3(.325, .333, .365) * (l > .32 ? .72 : stud);
    s.gloss = .45;
  }
}
if (k.g < 0.) s.c = vec3(.2);
`

export default {
  title: 'Convenience store in the rain',
  cam: { target: [-2.25, 0, -1.75] },
  seed: 8,
  wind: 0.6,
  sun: {
    dir: [0.2, 0.95, 0.25],
    color: '#7f9fd0',
    k: 0.16,
    sky: '#4d6e98',
    skyK: 0.5,
    ground: '#2a3350',
    groundK: 0.6,
    ao: 0.6,
    fill: '#a9bede',
    fillK: 0.36,
  },
  fog: { color: '#5d7ea4', density: 0.22, height: 0.4, start: 4, k: 0.4 },
  wet: { k: 1, blur: 1, ripple: 0.8, sky: '#22324a' },
  post: { bloom: 0.6, threshold: 0.8, sat: 1.06, outline: 0.35, gain: [1.03, 1.02, 1.05], dither: 0 },
  palette,
  back: '#0c1220',
  fxMax: 420,
  surface,
  control: (x, z) => [road(x, z), Math.min(store(x, z), snack(x, z)), lane(x, z), 0],

  build(stage) {
    buildStore(stage)
    buildSnackBar(stage)
    buildLane(stage)
    buildStreet(stage)
    buildNeighbour(stage)
    stage.actor({
      pose: 'umbrella',
      path: [
        [15.6, 3.3],
        [-1.4, 3.3],
        [-5.2, 1.0],
        [-17.4, 0.64],
      ],
      start: 13.43,
      toolR: 'umbrella',
      top: '#d8d2c4',
      coat: true,
      legs: '#2f3a52',
      hair: '#2a2028',
      long: true,
      scarf: '#b8484c',
    })
    // the clerk carries goods from one shelf to the other
    stage.actor({
      pose: 'carry',
      path: [
        [-2.3, -2.8],
        [-3.75, -2.95],
      ],
      speed: 0.7,
      loop: 'bounce',
      wait: 6,
      y: 0.1,
      flat: true,
      top: '#d9506a',
      legs: '#2f3446',
      hair: '#33262a',
      open: '#f0e6da',
      bun: true,
      toolR: 'basket',
    })
    stage.actor({
      pose: 'eat',
      seated: true,
      desk: 0.66,
      pos: [-5.3, -2.78],
      y: 0.42,
      flat: true,
      yaw: 0.05,
      top: '#4f6fa8',
      legs: '#39405a',
      hair: '#231d26',
      pack: '#c9803e',
    })
    stage.actor({
      pose: 'work',
      pos: [6.55, -3.02],
      y: 0.1,
      flat: true,
      yaw: -0.5,
      top: '#e9e1d0',
      legs: '#3b3a48',
      hair: '#3a2a28',
      beanie: '#b8484c',
      bare: true,
    })
    stage.actor({
      pose: 'eat',
      pos: [5.35, -1.5],
      yaw: PI * 0.95,
      top: '#5d7a5c',
      legs: '#3a3f55',
      hair: '#2a2228',
      scarf: '#d9a441',
    })
    stage.actor({
      pose: 'umbrella',
      path: [
        [2.3, -8.5],
        [2.3, -2.6],
      ],
      speed: 0.7,
      start: 1.5,
      loop: 'bounce',
      toolR: 'umbrella',
      top: '#39405a',
      coat: true,
      legs: '#262b3b',
      hair: '#1f1b22',
    })
  },

  // The neon sign stutters now and then.
  update(stage, t) {
    stage.neon.k = stage.neon.base * (Math.sin(t * 17) + Math.sin(t * 3.1) > 1.86 ? 0.5 : 1)
  },

  // Positions are functions of t and the index, so any second can be drawn again exactly.
  fx(stage, t) {
    const [cx, , cz] = stage.cam.target
    for (let i = 0; i < 190; i++) {
      const s = i * 12.9898
      const a = (t * (1.9 + (i % 5) * 0.17) + i * 0.137) % 1
      const u = ((s * 3.7) % 21) - 10.5
      const w = ((s * 1.91) % 24) - 12
      stage.emitFx('rain', cx + (u + w) * 0.707, 7.5 - a * 7.5, cz + (w - u) * 0.707, {
        color: '#a9c6e8',
        k: 0.8,
        a: 0.4,
        add: 0.4,
        pivot: 0,
      })
    }
    for (let i = 0; i < 64; i++) {
      const cyc = t * 2.6 + i * 0.37
      const n = Math.floor(cyc)
      const s = Math.sin(n * 91.7 + i * 12.3) * 4375.5
      const q = Math.sin(n * 37.1 + i * 78.2) * 2917.3
      const x = (s - Math.floor(s)) * 20 - 10
      const z = (q - Math.floor(q)) * 8.6 - 1.9
      stage.emitFx('splash', x, 0.02, z, {
        v: Math.floor((cyc - n) * 3),
        color: '#c9def2',
        k: 0.8,
        a: 0.42,
        add: 0.4,
        pivot: 0.2,
      })
    }
    const steam = (x, y, z, n, col) => {
      for (let i = 0; i < n; i++) {
        const a = (t * 0.28 + i / n) % 1
        stage.emitFx(`puff${Math.min(3, Math.floor(a * 3.6))}`, x + Math.sin(a * 6 + i * 2) * 0.12, y + a * 1.1, z, {
          v: i,
          color: col,
          k: 0.9,
          a: 0.32 * (1 - a),
        })
      }
    }
    steam(5.55, 1.2, -2.35, 7, '#ffe0b8')
    steam(6.9, 1.2, -2.35, 5, '#ffe0b8')
    steam(2.9, 0.1, -5.2, 5, '#9fc2dc')
  },
}

function front(kit, x0, x1, z, y0, y1, panel) {
  const n = Math.max(1, Math.round((x1 - x0) / panel))
  kit.box((x0 + x1) / 2, y0 - 0.05, z, x1 - x0, 0.06, 0.1, '#aeb9c2')
  kit.box((x0 + x1) / 2, y1, z, x1 - x0, 0.07, 0.1, '#aeb9c2')
  for (let i = 0; i <= n; i++) kit.box(x0 + ((x1 - x0) * i) / n, y0, z, 0.06, y1 - y0, 0.09, '#aeb9c2')
}

function buildStore(stage) {
  const { kit } = stage
  const { x0, x1, z0, z1, h } = STORE
  const cx = (x0 + x1) / 2
  const cz = (z0 + z1) / 2
  const IN = indoors(STORE, x1 - 0.1, h + 0.1)
  const OUT = street(STORE)
  kit.box(cx, 0, cz, x1 - x0, 0.1, z1 - z0, '#dfe4e0', { m: 'checker' })
  kit.box(cx, 0.1, z0 + 0.1, x1 - x0, h, 0.2, '#dfe7e6')
  kit.box(x0 + 0.1, 0.1, cz, 0.2, h, z1 - z0, '#d5dfe0')
  // alley-side wall, seen from outside
  kit.box(x1 - 0.06, 0, cz, 0.12, h + 0.6, z1 - z0, '#7f6a68', { m: 'brick' })
  kit.box(x1 + 0.01, 0, cz, 0.06, 0.5, z1 - z0, '#5d6270', { m: 'plaster' })
  // shop front
  kit.box(cx, 0, z1 - 0.04, x1 - x0, 0.36, 0.2, '#58627a')
  front(kit, x0 + 0.06, -2.75, z1 - 0.02, 0.41, h - 0.02, 1.2)
  front(kit, -2.7, -0.98, z1 - 0.01, 0.15, h - 0.02, 0.86)
  kit.box(-0.24, 0.1, z1 - 0.04, 1.42, h, 0.14, '#e6ded2', { m: 'plaster' })
  ;[-1.94, -1.74].forEach((x) => kit.box(x, 0.85, z1 + 0.05, 0.04, 0.5, 0.05, '#e3e9ec'))
  // decals on the glass
  const poster = (x, y, w, hh, a, b) => {
    kit.box(x, y, z1 + 0.05, w, hh, 0.015, a, { e: 0.14 })
    kit.box(x, y + hh * 0.16, z1 + 0.06, w * 0.66, hh * 0.34, 0.015, b, { e: 0.14 })
    kit.box(x, y + hh * 0.66, z1 + 0.06, w * 0.74, hh * 0.12, 0.015, '#f4efe2', { e: 0.14 })
  }
  poster(-6.95, 0.48, 0.46, 0.62, '#e8a13c', '#fbf0d6')
  poster(-6.35, 0.48, 0.42, 0.56, '#4fa39a', '#f4e9cf')
  poster(-3.15, 0.5, 0.44, 0.66, '#d9506a', '#f7d77e')
  poster(-2.32, 0.5, 0.34, 0.42, '#4f78b8', '#f4efe2')
  poster(-0.34, 1.0, 0.72, 1.06, '#35507c', '#f0c35a')
  // sign band: coral box, moon mark, lettering, mint stripe
  const sy = h + 0.02
  const zf = z1 + 0.24
  kit.box(cx, sy, z1 + 0.05, x1 - x0 + 0.1, 0.98, 0.38, '#dd5570', { e: 0.34, top: '#7c3a50' })
  kit.box(cx, sy - 0.1, z1 + 0.06, x1 - x0 + 0.1, 0.1, 0.4, '#8ce0cb', { e: 0.55 })
  kit.sign(lettering('달빛 편의점'), [x0 + 1.72, sy + 0.84, zf], RIGHT, UP, { '#': '#fff6ea' }, { e: 0.75 })
  kit.sign(lettering('24'), [x1 - 1.28, sy + 0.84, zf], RIGHT, UP, { '#': '#ffe08a' }, { e: 0.75 })
  const moon = Array.from({ length: 22 }, (_, j) =>
    Array.from({ length: 22 }, (_2, i) =>
      Math.hypot(i - 10.5, j - 10.5) < 10.6 && Math.hypot(i - 15, j - 8) > 8.6 ? '#' : '.',
    ).join(''),
  )
  kit.sign(moon, [x0 + 0.52, sy + 0.87, zf], RIGHT, UP, { '#': '#ffe08a' }, { e: 0.8 })
  // interior
  const shelf = (x, z, w, hh, d = 0.44) => {
    kit.box(x, 0.1, z, w, hh, d, '#9aa6b0', { m: 'goods' })
    kit.box(x, 0.1 + hh, z, w + 0.04, 0.05, d + 0.04, '#e9eef0')
  }
  shelf(-5.6, -4.3, 2.9, 1.28)
  kit.rbox(-2.0, 0.1, -2.95, 0.5, 0.34, 0.4, 0.04, '#c98f58')
  kit.rbox(-1.5, 0.1, -3.0, 0.44, 0.5, 0.4, 0.04, '#d9a468')
  shelf(-5.6, -5.8, 2.9, 1.28)
  shelf(-2.9, -5.2, 1.5, 1.28)
  for (let i = 0; i < 8; i++) {
    const x = -7.0 + i * 0.86
    kit.box(x, 0.1, z0 + 0.5, 0.82, 2.1, 0.56, '#dff3f6', { m: 'goods', e: 0.25 })
    kit.box(x - 0.4, 0.1, z0 + 0.8, 0.04, 2.1, 0.04, '#8fa0ac')
  }
  kit.box(-0.95, 0.1, -3.45, 1.9, 0.94, 0.5, '#dfd6c8', { top: '#f3ede0' })
  kit.box(-0.95, 0.2, -3.19, 1.9, 0.3, 0.03, '#dd5570')
  kit.box(-1.3, 1.04, -3.45, 0.34, 0.3, 0.2, '#39404e')
  kit.box(-0.5, 1.04, -3.4, 0.4, 0.4, 0.34, '#e2a24a', { e: 0.35 })
  kit.box(-0.9, 1.4, z1 - 5.0, 1.7, 0.9, 0.1, '#e8dfd2', { m: 'goods' })
  // window bar with stools
  kit.box(-5.2, 1.02, z1 - 0.36, 4.3, 0.06, 0.42, '#c98f58', { topM: 'floor' })
  ;[-6.4, -5.3, -4.2].forEach((x) => {
    kit.cyl(x, 0.1, z1 - 0.8, 0.03, 0.03, 0.66, '#8c97a3', { seg: 6 })
    kit.cyl(x, 0.74, z1 - 0.8, 0.17, 0.17, 0.07, '#dd5570', { seg: 12 })
  })
  kit.cyl(-5.16, 1.08, z1 - 0.34, 0.075, 0.06, 0.13, '#e4582f', { seg: 10, top: '#f3d9a2' })
  kit.cyl(-4.3, 1.08, z1 - 0.3, 0.045, 0.045, 0.16, '#4fa39a', { seg: 8 })
  for (let i = 0; i < 3; i++) stage.light([-6.3 + i * 2.5, 2.35, -4.4], 4.9, '#e6fbf4', 2.7, IN)
  stage.light([-1.2, 2.3, -3.0], 3.4, '#f4fbef', 2.1, IN)
  stage.light([-5.2, 1.7, -1.35], 5.2, '#cdeee6', 1.7, OUT)
  stage.light([-1.8, 1.7, -1.2], 5.2, '#dcf3e8', 1.9, OUT)
  stage.neon = stage.light([-3.6, 3.1, -0.9], 5.4, '#ff6f8c', 0.95, OUT)
  // ceiling: only ever seen in the reflection, yet the reflection is half of this picture
  kit.quad([x0, h, z0], [x1, h, z0], [x1, h, z1], [x0, h, z1], '#dfe9e6', { e: 0.24, n: [0, -1, 0] })
  for (let i = 0; i < 4; i++) kit.box(-6.7 + i * 1.9, h - 0.04, -4.2, 0.32, 0.04, 3.6, '#f4fffb', { e: 0.62, skip: '' })
  // roof: parapet, plant, tank, ducts
  const ry = h + 0.12
  kit.box(cx, ry - 0.1, cz - 0.1, x1 - x0, 0.1, z1 - z0 - 0.2, '#4d5668', { m: 'plaster', g: 0.3 })
  kit.box(x1 - 0.1, ry, cz, 0.24, 0.46, z1 - z0, '#717a8b', { m: 'plaster' })
  kit.box(cx, ry, z1 - 0.22, x1 - x0, 0.84, 0.16, '#5c6577', { m: 'plaster' })
  ;[
    [-1.3, -3.7],
    [-2.6, -3.7],
  ].forEach(([x, z]) => condenser(kit, x, ry, z, 0))
  kit.cyl(-4.9, ry + 0.22, -4.4, 0.62, 0.62, 0.95, '#3f6f9a', { seg: 14, top: '#4f83ae' })
  kit.cyl(-4.9, ry + 1.17, -4.4, 0.62, 0.2, 0.16, '#4f83ae', { seg: 14 })
  ;[0.4, 0.75].forEach((y) => kit.cyl(-4.9, ry + y, -4.4, 0.635, 0.635, 0.05, '#335a80', { seg: 14, open: true }))
  kit.box(-4.9, ry, -4.4, 1.1, 0.22, 1.1, '#636c7d')
  kit.limb([-3.7, ry + 0.16, -3.0], [0.1, ry + 0.16, -3.0], 0.07, 0.07, '#7d8797', { seg: 7 })
  kit.limb([0.1, ry + 0.16, -3.0], [0.1, ry + 0.16, -6.0], 0.07, 0.07, '#7d8797', { seg: 7 })
  kit.cyl(-0.9, ry, -5.3, 0.14, 0.14, 0.5, '#8a94a3', { seg: 8 })
  kit.cyl(-0.9, ry + 0.5, -5.3, 0.24, 0.08, 0.16, '#9aa5b3', { seg: 8 })
}

function condenser(kit, x, y, z, ry) {
  kit.at(x, y, z, ry, () => {
    kit.box(0, 0.08, 0, 0.94, 0.78, 0.4, '#b6bcc0', { top: '#cdd2d4' })
    kit.cyl(-0.14, 0.12, 0.2, 0, 0, 0.01, '#3d4450')
    kit.at(
      -0.14,
      0.47,
      0.205,
      0,
      () => {
        kit.cyl(0, 0, 0, 0.3, 0.3, 0.02, '#454d5b', { seg: 14 })
        kit.cyl(0, 0.02, 0, 0.09, 0.09, 0.01, '#8b95a1', { seg: 8 })
        for (let i = 0; i < 4; i++)
          kit.at(0, 0.025, 0, (i * PI) / 2 + 0.4, () => kit.box(0.16, 0, 0, 0.2, 0.01, 0.07, '#6d7683'))
      },
      PI / 2,
    )
    ;[-0.36, 0.36].forEach((i) => kit.box(i, 0, 0, 0.08, 0.08, 0.4, '#5c6577'))
  })
}

function buildSnackBar(stage) {
  const { kit } = stage
  const { x0, x1, z0, z1, h } = SNACK
  const cx = (x0 + x1) / 2
  const cz = (z0 + z1) / 2
  const IN = indoors(SNACK, x1, h)
  const OUT = street(SNACK)
  kit.box(cx, 0, cz, x1 - x0, 0.1, z1 - z0, '#8c6a4c', { m: 'floor' })
  kit.box(cx, 0.1, z1 - 2.4, x1 - x0, h, 0.14, '#d9a868', { m: 'plank' })
  kit.box(x0 + 0.1, 0, cz, 0.2, h + 0.5, z1 - z0, '#8a5b50', { m: 'brick' })
  // posts and brick jambs of the open front
  ;[
    [4.02, 0.42],
    [7.95, 0.36],
    [11.9, 1.2],
  ].forEach(([x, w]) => kit.box(x, 0, z1, w, h, 0.22, '#94604f', { m: 'brick' }))
  // counter with pans and the fishcake pot
  kit.box(6.0, 0, z1 + 0.16, 3.4, 0.92, 0.62, '#b9503f', { m: 'plank', top: '#c9ced0' })
  kit.box(6.0, 0.28, z1 + 0.48, 3.4, 0.34, 0.02, '#f3e3c0')
  ;[
    [4.85, '#d8452c'],
    [6.9, '#d98f4a'],
  ].forEach(([x, c]) => {
    kit.box(x, 0.92, z1 + 0.18, 0.86, 0.1, 0.48, '#8d979f')
    kit.box(x, 0.98, z1 + 0.18, 0.76, 0.05, 0.38, c)
    for (let i = 0; i < 9; i++)
      kit.box(
        x - 0.3 + (i % 5) * 0.15,
        1.03,
        z1 + 0.06 + Math.floor(i / 5) * 0.2,
        0.08,
        0.03,
        0.05,
        i % 3 ? '#f1d7ab' : '#f6efe2',
      )
  })
  kit.cyl(5.85, 0.92, z1 + 0.18, 0.23, 0.25, 0.24, '#a9b2b9', { seg: 12, top: '#e0b878' })
  for (let i = 0; i < 6; i++)
    kit.limb(
      [5.74 + i * 0.045, 1.14, z1 + 0.14 + (i % 2) * 0.1],
      [5.7 + i * 0.05, 1.42, z1 + 0.12 + (i % 2) * 0.1],
      0.012,
      0.012,
      '#e9d3a0',
      { seg: 4 },
    )
  kit.quad([x0, h - 0.02, z0], [x1, h - 0.02, z0], [x1, h - 0.02, z1], [x0, h - 0.02, z1], '#c98f58', {
    e: 0.1,
    n: [0, -1, 0],
  })
  // striped awning and a hanging lamp row
  const ay = h - 0.06
  for (let i = 0; i < 14; i++) {
    const a = 4.25 + i * 0.27
    const c = i % 2 ? '#f0e4cf' : '#c9473c'
    kit.quad([a, ay - 0.3, z1 + 0.72], [a + 0.27, ay - 0.3, z1 + 0.72], [a + 0.27, ay, z1 + 0.1], [a, ay, z1 + 0.1], c)
    kit.quad(
      [a, ay - 0.45, z1 + 0.72],
      [a + 0.27, ay - 0.45, z1 + 0.72],
      [a + 0.27, ay - 0.3, z1 + 0.72],
      [a, ay - 0.3, z1 + 0.72],
      i % 2 ? '#d5c8b3' : '#a63a34',
    )
  }
  ;[4.7, 5.6, 6.5, 7.4].forEach((x) => {
    kit.limb([x, ay - 0.1, z1 + 0.4], [x, ay - 0.4, z1 + 0.4], 0.01, 0.01, '#3a3640', { seg: 4 })
    kit.sphere(x, ay - 0.5, z1 + 0.4, 0.095, '#ffd88c', { e: 1, seg: 8, rings: 5 })
  })
  // signboard
  kit.box(6.05, h + 0.06, z1 + 0.06, 3.7, 0.98, 0.24, '#e7b23f', { e: 0.3, top: '#8d6a34' })
  kit.box(6.05, h + 0.06, z1 + 0.185, 3.7, 0.09, 0.02, '#b9453a', { e: 0.25 })
  kit.sign(lettering('분식', 7), [5.2, h + 0.93, z1 + 0.18], RIGHT, UP, { '#': '#7c2420' }, { e: 0.04 })
  ;[4.62, 7.48].forEach((x) =>
    kit.sign(
      ['..rrr..', '.rrrrr.', 'rrwrrrr', 'rrrrrrr', '.rrrrr.', '..yyy..', '...y...', '...y...', '...y...'].flatMap(
        (q) => [q.replace(/(.)/g, '$1$1'), q.replace(/(.)/g, '$1$1')],
      ),
      [x - 0.28, h + 0.9, z1 + 0.18],
      RIGHT,
      UP,
      { r: '#c9473c', w: '#fff0dc', y: '#f4e3bc' },
      { e: 0.25 },
    ),
  )
  // menu boards and inner shelf
  for (let i = 0; i < 5; i++) kit.box(4.9 + i * 0.62, 1.55, z1 - 2.3, 0.44, 0.62, 0.03, i % 2 ? '#f0e4cf' : '#d9a441')
  kit.box(9.9, 0.1, z1 - 1.2, 2.6, 0.9, 0.5, '#7a5138', { m: 'plank' })
  // closed shutter next door
  kit.box(9.72, 0, z1 + 0.02, 3.1, h - 0.1, 0.1, '#77839a', { m: 'siding' })
  kit.box(9.72, 0.9, z1 + 0.09, 0.9, 0.5, 0.02, '#c9ced0')
  stage.light([5.8, 2.0, -3.3], 4.4, '#ffb45c', 1.6, IN)
  stage.light([5.0, 1.75, -1.7], 4.2, '#ff9d48', 1.25, OUT)
  stage.light([7.1, 1.75, -1.7], 4.2, '#ff9d48', 1.25, OUT)
  // roof terrace with a lit rooftop room
  const ry = h + 0.1
  kit.box(cx, ry - 0.1, cz, x1 - x0, 0.1, z1 - z0, '#4f6a5c', { m: 'plaster', g: 0.3 })
  kit.box(cx, ry, z1 - 0.06, x1 - x0, 0.5, 0.16, '#8a5b50', { m: 'brick' })
  kit.box(x0 + 0.08, ry, cz, 0.16, 0.5, z1 - z0, '#8a5b50', { m: 'brick' })
  kit.box(8.6, ry, -6.2, 3.2, 2.1, 2.4, '#7c8699', { m: 'siding', top: '#59627a' })
  kit.box(8.0, ry + 0.75, -4.98, 0.9, 0.72, 0.04, '#ffcf7c', { m: 'glass', e: 0.8 })
  kit.box(8.0, ry + 0.75, -4.95, 0.05, 0.72, 0.04, '#39404e')
  kit.box(9.3, ry, -4.98, 0.7, 1.75, 0.05, '#4a5568')
  stage.light([8.0, ry + 1.0, -4.3], 2.8, '#ffbe66', 1.0, [
    [3, 2.6, -4.97],
    [14, 7, -2.7],
  ])
  ;[
    [4.6, -3.4],
    [5.2, -3.3],
    [5.75, -3.5],
  ].forEach(([x, z], i) => {
    kit.cyl(x, ry, z, 0.2 - i * 0.02, 0.15, 0.36, ['#6b4a3c', '#7d5644', '#5d4038'][i], { seg: 10 })
    kit.cyl(x, ry + 0.36, z, 0.15, 0.05, 0.07, '#4a332c', { seg: 10 })
  })
  for (let i = 0; i < 5; i++)
    stage.card('leafS', 6.5 + i * 0.32, -3.2, { y: ry + 0.34, tint: '#5f8f63', sway: 0.4, pivot: 0.3 })
  kit.box(7.1, ry, -3.2, 1.7, 0.26, 0.3, '#a0705a')
}

function buildLane(stage) {
  const { kit } = stage
  const r = rng(12)
  const wx = STORE.x1 + 0.03
  // vending machines against the brick, facing the lane
  ;[
    [-3.05, '#d8dfe4', '#3f78b8'],
    [-4.1, '#c9473c', '#f0d9a6'],
  ].forEach(([z, body, band], i) =>
    kit.at(wx, 0, z, PI / 2, () => {
      kit.box(0, 0.06, 0.36, 0.96, 1.86, 0.68, body, { top: '#8b95a5' })
      kit.box(-0.08, 0.82, 0.71, 0.7, 0.9, 0.02, '#eafcff', { m: 'goods', e: 0.55 })
      kit.box(0, 1.74, 0.71, 0.9, 0.14, 0.02, band, { e: 0.5 })
      kit.box(-0.08, 0.34, 0.71, 0.7, 0.26, 0.02, '#2c3340')
      kit.box(0.37, 0.8, 0.71, 0.13, 0.5, 0.02, '#39404e')
      kit.box(0.37, 1.1, 0.72, 0.08, 0.1, 0.02, i ? '#ff8a5c' : '#8ff0e0', { e: 0.9 })
    }),
  )
  stage.light([1.95, 1.3, -3.5], 4.0, '#8fd4ff', 1.35, [
    [0.5, -1, -12],
    [3.9, 6, 6],
  ])
  // pipes, meter boxes, condenser on brackets, posters
  ;[-5.1, -5.25].forEach((z, i) =>
    kit.limb([wx + 0.07, 0.1, z], [wx + 0.07, 3.0, z], 0.045, 0.045, i ? '#7b8797' : '#9a6a50', { seg: 6 }),
  )
  kit.at(wx + 0.24, 1.9, -6.1, PI / 2, () => condenser(kit, 0, 0, 0, 0))
  kit.at(wx, 1.05, -5.7, PI / 2, () => {
    kit.box(0, 0, 0.1, 0.36, 0.5, 0.16, '#8b95a5')
    kit.box(0, 0.24, 0.19, 0.2, 0.18, 0.02, '#cfe3e8')
  })
  kit.limb([wx + 0.05, 2.5, -2.2], [wx + 0.05, 2.5, -7.4], 0.03, 0.03, '#2b303c', { seg: 5 })
  // clutter: crates, bags, boxes, bicycle stand
  ;[
    [3.45, -3.2, '#d9a53c'],
    [3.45, -3.75, '#c9473c'],
    [3.5, -3.2, '#4f78b8', 0.3],
    [3.4, -3.74, '#d9a53c', 0.3],
  ].forEach(([x, z, c, y = 0]) => {
    kit.box(x, y, z, 0.46, 0.27, 0.36, c)
    kit.box(x, y + 0.08, z + 0.185, 0.4, 0.05, 0.01, '#3a2f33')
    kit.box(x, y + 0.17, z + 0.185, 0.4, 0.05, 0.01, '#3a2f33')
  })
  ;[
    [3.3, -4.75, 0.27],
    [3.55, -5.2, 0.31],
    [3.1, -5.3, 0.24],
  ].forEach(([x, z, s], i) => {
    kit.sphere(x, s * 0.75, z, [s, s * 0.9, s], i === 1 ? '#4a5570' : '#e4e7ea', { facet: true, seg: 8, rings: 5 })
    kit.cyl(x, s * 1.5, z, 0.05, 0.1, 0.1, '#9aa5b3', { seg: 6 })
  })
  crate(kit, 1.0, 0, -6.9, 0.5, 0.2, '#8f6f4c')
  for (let i = 0; i < 8; i++)
    stage.card('fern', 3.72 + r.range(-0.08, 0.08), -6 - i * 0.24, { tint: '#4f7a5c', sway: 0.3 })
}

function buildStreet(stage) {
  const { kit } = stage
  // parasol set
  kit.cyl(-6.75, 0, -1.05, 0.2, 0.16, 0.08, '#5c6577', { seg: 10 })
  kit.cyl(-6.75, 0, -1.05, 0.025, 0.025, 2.1, '#d5dbe0', { seg: 6 })
  for (let i = 0; i < 8; i++) {
    const [a, b] = [(i / 8) * PI * 2, ((i + 1) / 8) * PI * 2]
    const at = (t, q, y) => [-6.75 + Math.cos(t) * q, y, -1.05 + Math.sin(t) * q]
    kit.quad(at(a, 0.98, 1.82), at(b, 0.98, 1.82), at(b, 0.02, 2.2), at(a, 0.02, 2.2), i % 2 ? '#f0ead9' : '#3f9a90')
  }
  kit.cyl(-6.75, 0.66, -1.05, 0.44, 0.44, 0.05, '#5f9fd0', { seg: 14 })
  kit.cyl(-6.75, 0.1, -1.05, 0.06, 0.1, 0.56, '#4a86b8', { seg: 8 })
  chair(kit, -6.0, 0, -0.95, -PI / 2, '#5f9fd0')
  chair(kit, -7.4, 0, -1.3, PI / 2 - 0.3, '#5f9fd0')
  kit.cyl(-6.6, 0.71, -0.95, 0.045, 0.045, 0.15, '#4fa37a', { seg: 7 })
  kit.cyl(-6.86, 0.71, -1.15, 0.045, 0.045, 0.15, '#4fa37a', { seg: 7 })
  cat(kit, -6.1, 0, -0.35, 0.7)
  scooter(kit, 2.05, 0, -1.3, PI / 2 - 0.25)
  // ice-cream freezer and umbrella stand at the door
  kit.rbox(-3.45, 0.44, -1.62, 1.1, 0.78, 0.6, 0.06, '#e9edf0')
  kit.box(-3.45, 0.3, -1.3, 0.94, 0.26, 0.02, '#dd5570')
  kit.box(-3.45, 0.83, -1.62, 0.96, 0.03, 0.46, '#a9dcee', { e: 0.35 })
  kit.cyl(-0.72, 0, -1.62, 0.15, 0.15, 0.5, '#58627a', { seg: 10 })
  ;[
    ['#d9506a', -0.78],
    ['#4fa39a', -0.68],
    ['#e7b23f', -0.72],
  ].forEach(([c, x], i) =>
    kit.limb([x, 0.3, -1.62 + i * 0.04], [x + 0.02, 0.86, -1.64 + i * 0.05], 0.035, 0.025, c, { seg: 6 }),
  )
  // utility pole with transformer and cables
  const [px, pz] = [-4.55, 5.55]
  kit.cyl(px, 0, pz, 0.17, 0.13, 7.4, '#6d7482', { seg: 9 })
  for (let i = 0; i < 5; i++) {
    kit.cyl(px, 0.5 + i * 0.16, pz, 0.178, 0.178, 0.08, i % 2 ? '#3a3a42' : '#d9a53c', { seg: 9, open: true })
  }
  ;[4.5, 5.0].forEach((y) => kit.box(px, y, pz, 1.5, 0.09, 0.1, '#5a6170'))
  ;[
    [-0.42, 3.55],
    [0.42, 3.55],
  ].forEach(([d, y]) => {
    kit.cyl(px + d, y, pz + 0.05, 0.2, 0.2, 0.62, '#838c9b', { seg: 10 })
    kit.cyl(px + d, y + 0.62, pz + 0.05, 0.05, 0.03, 0.14, '#b9a58a', { seg: 6 })
  })
  kit.box(px + 0.02, 1.5, pz + 0.2, 0.3, 0.44, 0.14, '#7b8797')
  kit.sign(
    ['ooooooooo', 'oWWWWWWWo', 'oWrrrrrWo', 'oWWWWWWWo', 'oWrrrWWWo', 'oWWWWWWWo', 'oWrrrrWWo', 'ooooooooo'],
    [px - 0.16, 1.44, pz + 0.18],
    RIGHT,
    UP,
    { o: '#d9a441', W: '#f0ead9', r: '#b8484c' },
  )
  const wire = (a, b, sag, n = 9) => {
    let p = a
    for (let i = 1; i <= n; i++) {
      const t = i / n
      const q = a.map((c, j) => c + (b[j] - c) * t - (j === 1 ? Math.sin(t * PI) * sag : 0))
      kit.limb(p, q, 0.016, 0.016, '#27304a', { seg: 4, flat: true })
      p = q
    }
  }
  ;[-0.6, 0.6].forEach((d, i) => {
    wire([px + d, 5.05, pz], [px + d - 9, 5.4 + i * 0.1, pz + 0.6], 0.4)
    wire([px + d, 4.55 + (i % 2) * 0.5, pz], [px + 12 + d, 4.4, pz - 0.4], 0.5, 12)
  })
  // street light on the pole
  kit.limb([px, 4.1, pz], [px + 0.2, 4.35, pz - 1.1], 0.04, 0.035, '#5a6170', { seg: 6 })
  kit.rbox(px + 0.2, 4.33, pz - 1.2, 0.26, 0.13, 0.5, 0.05, '#7b8797')
  kit.box(px + 0.2, 4.22, pz - 1.2, 0.2, 0.04, 0.4, '#fff0c4', { e: 1 })
  stage.cone([px + 0.2, 4.22, pz - 1.2], 0.14, 1.8, 4.1, '#ffe2a6', 0.04)
  stage.light([px + 0.2, 3.7, pz - 1.2], 7, '#ffd594', 3.4)
  // far kerb: planters, bollards, traffic cone, leaflets
  ;[-9.2, -7.6, -1.6, 0.2, 2.0].forEach((x) => {
    kit.cyl(x, 0, 5.35, 0.075, 0.075, 0.72, '#dfa03a', { seg: 8 })
    kit.cyl(x, 0.5, 5.35, 0.08, 0.08, 0.1, '#f0ead9', { seg: 8, open: true })
  })
  ;[
    [-2.6, 6.3],
    [-0.2, 6.5],
  ].forEach(([x, z]) => {
    kit.box(x, 0, z, 1.5, 0.46, 0.62, '#7a6a66', { m: 'brick', top: '#3a332f' })
    for (let i = 0; i < 16; i++)
      stage.cards.add(
        i % 3 ? 'leafS' : 'leaf',
        x - 0.66 + (i % 8) * 0.19,
        0.6 + (i % 3) * 0.13,
        z - 0.16 + Math.floor(i / 8) * 0.28,
        { tint: ['#4f7f62', '#5d8f6a', '#43705a'][i % 3], pivot: 0.4, sway: 0.5 },
      )
  })
  kit.cyl(3.5, 0, 4.4, 0.2, 0.04, 0.56, '#e0663a', { seg: 10 })
  kit.cyl(3.5, 0.22, 4.4, 0.135, 0.1, 0.12, '#f4ead8', { seg: 10, open: true })
  kit.box(3.5, 0, 4.4, 0.44, 0.04, 0.44, '#b64f30')
}

function buildNeighbour(stage) {
  const { kit } = stage
  // old house on the corner, one window still lit
  const [x0, x1, z0, z1, h] = [-16, -8.5, -9, -2.5, 3.1]
  const cx = (x0 + x1) / 2
  kit.box(cx, 0, (z0 + z1) / 2, x1 - x0, h, z1 - z0, '#8a6259', { m: 'brick', top: '#4a5467', topM: 'plaster' })
  kit.box(cx, 0, z1 + 0.02, x1 - x0, 0.5, 0.08, '#6b6f7d', { m: 'plaster' })
  kit.box(cx, h, z1 - 0.05, x1 - x0, 0.36, 0.2, '#747d8e')
  kit.box(x1 - 0.05, h, (z0 + z1) / 2, 0.2, 0.36, z1 - z0, '#747d8e')
  kit.at(-10.1, 0, z1 + 0.02, 0, () => {
    windowUnit(kit, 0, 1.15, 1.3, 1.0, { glass: '#ffc873', e: 0.62, frame: '#b9b2a4' })
    for (let i = 0; i < 7; i++) kit.box(-0.6 + i * 0.2, 1.12, 0.14, 0.025, 1.06, 0.025, '#4a5060')
    kit.box(0, 1.1, 0.14, 1.4, 0.03, 0.03, '#4a5060')
    kit.box(0, 2.16, 0.14, 1.4, 0.03, 0.03, '#4a5060')
  })
  kit.box(-12.3, 0, z1 + 0.05, 1.05, 2.1, 0.08, '#47705f')
  kit.box(-12.3, 2.1, z1 + 0.3, 1.5, 0.07, 0.6, '#5d6b7c')
  kit.box(-11.98, 1.0, z1 + 0.11, 0.06, 0.14, 0.04, '#d9c27a')
  kit.limb([-8.72, 0.1, z1 + 0.07], [-8.72, 3.2, z1 + 0.07], 0.045, 0.045, '#7b8797', { seg: 6 })
  stage.light([-10.1, 1.6, z1 + 0.6], 3.8, '#ffbe6a', 1.5, [
    [-30, -1, z1 + 0.01],
    [20, 6, 20],
  ])
  // waiting taxi, beams along the wet lane
  kit.at(-8.1, 0, 3.75, PI / 2, () => sedan(kit, { lights: true, lamp: true, stripe: '#e39a3a' }))
  const beam = '#fff0c6'
  ;[-0.66, 0.66].forEach((d) => {
    const z = 3.75 + d
    stage.cones.push({
      q: [
        [-5.84, 0.64, z + 0.12],
        [-5.84, 0.64, z - 0.12],
        [-0.9, 0.16, z - 1.0],
        [-0.9, 0.16, z + 1.0],
      ],
      color: beam,
      a: 0.1,
    })
  })
  const F = [
    [-5.8, -1, -20],
    [20, 3, 20],
  ]
  stage.light([-4.9, 0.7, 3.75], 2.6, beam, 1.5, F)
  stage.light([-3.0, 0.8, 3.75], 3.0, beam, 1.1, F)
  stage.light([-10.6, 0.6, 3.75], 2.2, '#ff4a3c', 1.3, [
    [-30, -1, -20],
    [-10.3, 3, 20],
  ])
}

function cat(kit, x, y, z, ry) {
  kit.at(x, y, z, ry, () => {
    const c = '#e0a15c'
    kit.sphere(0, 0.13, -0.02, [0.1, 0.13, 0.15], c)
    kit.sphere(0, 0.24, 0.07, [0.075, 0.11, 0.08], c)
    kit.sphere(0, 0.36, 0.1, [0.085, 0.078, 0.08], c)
    ;[-1, 1].forEach((s) => {
      kit.limb([s * 0.045, 0.41, 0.09], [s * 0.06, 0.48, 0.08], 0.028, 0.006, c, { seg: 4 })
      kit.box(s * 0.035, 0.355, 0.175, 0.022, 0.026, 0.01, '#2b2a2e')
      kit.limb([s * 0.04, 0.02, 0.1], [s * 0.04, 0.17, 0.09], 0.028, 0.03, '#f4e6d0', { seg: 5 })
    })
    kit.limb([0, 0.05, -0.14], [0.16, 0.04, -0.08], 0.03, 0.025, '#c98848', { seg: 5 })
  })
}

function scooter(kit, x, y, z, ry) {
  kit.at(x, y, z, ry, () => {
    const c = '#4fa39a'
    wheel(kit, 0, 0.24, 0.62, 0.24, 0.1)
    wheel(kit, 0, 0.24, -0.52, 0.24, 0.1)
    kit.rbox(0, 0.34, 0.06, 0.3, 0.1, 0.5, 0.04, c)
    kit.rbox(0, 0.5, -0.42, 0.32, 0.36, 0.72, 0.1, c)
    kit.rbox(0, 0.73, -0.34, 0.27, 0.1, 0.66, 0.045, '#2c303b')
    kit.rbox(0, 0.62, 0.42, 0.34, 0.66, 0.1, 0.045, c)
    kit.limb([0, 0.3, 0.6], [0, 1.02, 0.4], 0.045, 0.04, '#39404e', { seg: 6 })
    kit.limb([-0.3, 1.03, 0.36], [0.3, 1.03, 0.36], 0.025, 0.025, '#2c303b', { seg: 5 })
    kit.sphere(0, 0.98, 0.47, 0.085, '#fdf3d2', { e: 0.2 })
    kit.rbox(0, 1.0, -0.66, 0.44, 0.42, 0.42, 0.05, '#dd5570')
    kit.box(0, 0.96, -0.44, 0.26, 0.1, 0.01, '#fff6ea')
  })
}

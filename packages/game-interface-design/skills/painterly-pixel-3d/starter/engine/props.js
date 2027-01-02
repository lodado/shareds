// Shared set dressing. Every prop is authored at real size in metres around its own origin on the floor.
import { onlyKnown } from './check.js'

const PI = Math.PI
export const wheel = (k, x, y, z, r, w, hub = '#8b9098') =>
  k.at(
    x,
    y,
    z,
    0,
    () => {
      k.cyl(0, -w / 2, 0, r, r, w, '#23242b', { seg: 14, bottom: true })
      k.cyl(0, -w / 2 - 0.012, 0, r * 0.52, r * 0.52, w + 0.024, hub, { seg: 10, bottom: true })
    },
    0,
    PI / 2,
  )

// Side profile pushed across the width: u runs along +z, v is height.
export const profile = (k, pts, width, color, o = {}) =>
  k.at(o.x ?? 0, 0, 0, -PI / 2, () => k.extrude(pts, width, color, o))

// Vehicles stand at the origin with the nose along +z: place them with kit.at(x, 0, z, turn, () => pickup(kit)).
export function pickup(k, o = {}) {
  onlyKnown(o, ['paint', 'hi', 'low', 'lights'], 'pickup option')
  const c = o.paint ?? '#a4533f'
  const hi = o.hi ?? '#bd6a50'
  const low = o.low ?? '#7d3d33'
  const steel = '#9aa0a8'
  ;[
    [-0.78, -1.4],
    [0.78, -1.4],
    [-0.78, 1.45],
    [0.78, 1.45],
  ].forEach(([x, z]) => wheel(k, x, 0.36, z, 0.36, 0.24))
  k.box(0, 0.34, 0, 1.5, 0.3, 4.2, '#2a2b33')
  k.box(0, 0.5, 0, 1.78, 0.32, 4.4, low)
  k.box(0, 0.8, 1.66, 1.74, 0.24, 1.2, c, { top: hi })
  k.box(0, 0.8, 0.36, 1.78, 0.3, 1.44, c)
  // greenhouse: glass box, then pillars and roof
  profile(
    k,
    [
      [-0.3, 1.1],
      [1.12, 1.1],
      [0.72, 1.62],
      [-0.24, 1.62],
    ],
    1.56,
    '#31465c',
    { edge: () => ({ color: '#3c5872' }) },
  )
  k.quad([-0.5, 1.16, 1.09], [-0.22, 1.16, 1.09], [-0.1, 1.56, 0.79], [-0.38, 1.56, 0.79], '#6f93ad')
  k.quad([-0.1, 1.16, 1.09], [0, 1.16, 1.09], [0.12, 1.56, 0.79], [0.02, 1.56, 0.79], '#6f93ad')
  k.rbox(0, 1.66, 0.24, 1.6, 0.11, 1.06, 0.05, hi)
  ;[-0.79, 0.79].forEach((x) => {
    k.limb([x, 1.1, 1.1], [x, 1.63, 0.7], 0.035, 0.035, c, { seg: 5 })
    k.box(x, 1.1, 0.3, 0.05, 0.54, 0.07, c)
    k.box(x, 1.1, -0.28, 0.05, 0.54, 0.1, c)
    k.box(x * 1.14, 0.52, 0.66, 0.02, 0.58, 0.03, low)
    k.box(x * 1.14, 0.52, -0.24, 0.02, 0.58, 0.03, low)
    k.box(x * 1.15, 0.93, -0.06, 0.03, 0.04, 0.16, steel)
    k.box(x * 1.24, 1.12, 0.95, 0.16, 0.12, 0.08, low)
  })
  // load bed
  k.box(0, 0.8, -1.3, 1.5, 0.03, 1.86, '#39363d')
  ;[-0.84, 0.84].forEach((x) => k.box(x, 0.8, -1.3, 0.12, 0.28, 1.86, c, { top: hi }))
  k.box(0, 0.8, -2.2, 1.78, 0.28, 0.1, c, { top: hi })
  // nose and tail
  k.box(0, 0.62, 2.24, 1.3, 0.3, 0.06, '#2c2f37')
  ;[0.68, 0.78, 0.88].forEach((y) => k.box(0, y - 0.01, 2.275, 0.86, 0.03, 0.02, steel))
  ;[-0.66, 0.66].forEach((x) => {
    k.box(x, 0.74, 2.24, 0.3, 0.19, 0.08, o.lights ? '#fff3cf' : '#c9cdd0', { e: o.lights ? 1 : 0 })
    k.box(x * 1.2, 0.66, -2.26, 0.16, 0.22, 0.03, '#c33a31', { e: 0.35 })
  })
  k.box(0, 0.4, 2.3, 1.78, 0.18, 0.14, steel)
  k.box(0, 0.4, -2.28, 1.78, 0.18, 0.12, steel)
  return k
}

export const crate = (k, x, y, z, s, ry = 0, color = '#a07a4e') =>
  k.at(x, y, z, ry, () => {
    k.box(0, 0, 0, s, s * 0.8, s, color, { m: 'plank' })
    ;[-1, 1].forEach((i) => {
      k.box(i * s * 0.46, 0, s * 0.5, s * 0.1, s * 0.8, 0.03, '#85623d')
      k.box(s * 0.5, 0, i * s * 0.46, 0.03, s * 0.8, s * 0.1, '#85623d')
    })
    k.box(0, s * 0.72, s * 0.5, s, s * 0.09, 0.035, '#85623d')
    k.box(s * 0.5, s * 0.72, 0, 0.035, s * 0.09, s, '#85623d')
  })

export const jerry = (k, x, y, z, ry = 0, color = '#b5402f') =>
  k.at(x, y, z, ry, () => {
    k.box(0, 0, 0, 0.34, 0.4, 0.17, color, { top: '#cf5b45' })
    k.box(0, 0.4, 0, 0.18, 0.05, 0.05, '#7c2c25')
    k.cyl(0.12, 0.4, 0, 0.03, 0.03, 0.06, '#3a3a40', { seg: 6 })
  })

export const jug = (k, x, y, z, color = '#5f9dc4') => {
  k.cyl(x, y, z, 0.14, 0.14, 0.32, color, { seg: 10 })
  k.cyl(x, y + 0.32, z, 0.13, 0.05, 0.08, color, { seg: 10 })
}

export const chair = (k, x, y, z, ry, color = '#8a5c3c', seat = color) =>
  k.at(x, y, z, ry, () => {
    ;[
      [-0.18, -0.18],
      [0.18, -0.18],
      [-0.18, 0.18],
      [0.18, 0.18],
    ].forEach(([a, b]) => k.box(a, 0, b, 0.045, 0.44, 0.045, color))
    k.box(0, 0.43, 0, 0.44, 0.05, 0.44, seat)
    k.box(-0.18, 0.48, -0.2, 0.045, 0.44, 0.045, color)
    k.box(0.18, 0.48, -0.2, 0.045, 0.44, 0.045, color)
    k.box(0, 0.7, -0.2, 0.4, 0.2, 0.035, color)
  })

export const table = (k, x, y, z, w, d, h, color, ry = 0) =>
  k.at(x, y, z, ry, () => {
    ;[
      [-1, -1],
      [1, -1],
      [-1, 1],
      [1, 1],
    ].forEach(([a, b]) => k.box(a * (w / 2 - 0.06), 0, b * (d / 2 - 0.06), 0.07, h - 0.05, 0.07, '#6e4a32'))
    k.box(0, h - 0.06, 0, w, 0.06, d, color, { topM: 'floor' })
  })

export function sofa(k, x, y, z, ry, len, color, hi, low) {
  k.at(x, y, z, ry, () => {
    k.box(0, 0.06, 0, len, 0.28, 0.82, low)
    const n = Math.round(len / 0.75)
    for (let i = 0; i < n; i++)
      k.rbox(-len / 2 + 0.12 + ((i + 0.5) * (len - 0.24)) / n, 0.4, 0.06, (len - 0.26) / n, 0.17, 0.64, 0.05, hi)
    k.rbox(0, 0.58, -0.34, len, 0.56, 0.2, 0.08, color)
    ;[-1, 1].forEach((s) => k.rbox(s * (len / 2 - 0.07), 0.42, 0.02, 0.18, 0.42, 0.84, 0.07, color))
  })
}

export function bed(k, x, y, z, ry, w, l, sheet, cover, wood = '#7a5138') {
  k.at(x, y, z, ry, () => {
    k.box(0, 0.08, 0, w, 0.22, l, wood)
    k.box(0, 0.08, -l / 2 - 0.03, w + 0.08, 0.86, 0.08, wood, { m: 'plank' })
    k.rbox(0, 0.38, 0, w - 0.04, 0.2, l - 0.04, 0.07, sheet)
    k.rbox(0, 0.43, l * 0.16, w + 0.02, 0.18, l * 0.68, 0.07, cover, { m: 'cloth' })
    k.box(0, 0.5, -l * 0.19, w - 0.06, 0.03, 0.22, sheet)
    ;[-1, 1].forEach((s) => k.rbox(s * w * 0.235, 0.52, -l / 2 + 0.26, w * 0.42, 0.13, 0.34, 0.05, '#e9e3d4'))
  })
}

// Wall units hang on a plane: origin at the wall foot, +z looks into the room.
export function windowUnit(k, x, y, w, h, o = {}) {
  onlyKnown(o, ['frame', 'glass', 'e', 'curtain', 'planks'], 'window option')
  const frame = o.frame ?? '#d8cfbb'
  k.box(x, y, 0.02, w, h, 0.03, o.glass ?? '#33517a', { m: 'glass', e: o.e ?? 0 })
  k.box(x, y - 0.06, 0.05, w + 0.16, 0.07, 0.12, frame)
  k.box(x, y + h, 0.04, w + 0.12, 0.06, 0.08, frame)
  ;[-1, 1].forEach((s) => k.box(x + (s * (w + 0.06)) / 2, y, 0.04, 0.06, h, 0.08, frame))
  k.box(x, y + h * 0.48, 0.045, w, 0.045, 0.03, frame)
  if (w > 0.9) k.box(x, y, 0.045, 0.045, h, 0.03, frame)
  if (o.curtain) {
    k.box(x, y + h + 0.05, 0.1, w + 0.34, 0.035, 0.035, '#5d4534')
    ;[-1, 1].forEach((s) =>
      k.box(x + s * (w / 2 + 0.02), y - 0.14, 0.09, 0.22, h + 0.2, 0.05, o.curtain, { m: 'sheet' }),
    )
  }
  if (o.planks) {
    ;[
      [0.14, 0.12],
      [0.44, -0.1],
      [0.76, 0.07],
    ].forEach(([t, a]) =>
      k.at(x, y + h * t, 0.11, 0, () => k.box(0, 0, 0, w + 0.42, 0.15, 0.035, '#9b7448', { m: 'floor' }), 0, a),
    )
  }
}

// Picket fence from a to b ([x, z]); gaps are [from, to] stretches in metres along it.
export function picket(k, a, b, o = {}) {
  onlyKnown(o, ['h', 'color', 'rail', 'gaps'], 'fence option')
  const [dx, dz] = [b[0] - a[0], b[1] - a[1]]
  const len = Math.hypot(dx, dz)
  const ry = Math.atan2(-dz, dx)
  k.at(a[0], 0, a[1], ry, () => {
    const n = Math.round(len / 0.168)
    for (let i = 0; i <= n; i++) {
      const u = (i * len) / n
      if (o.gaps?.some(([p, q]) => u > p && u < q)) continue
      const tilt = k.rnd() > 0.93 ? 0.12 : 0
      const h = (o.h ?? 0.86) + (k.rnd() - 0.5) * 0.05
      k.at(
        u,
        0,
        0,
        0,
        () => {
          k.box(0, 0.04, 0.03, 0.09, h, 0.025, o.color ?? '#b9b4a6')
          k.box(0, 0.04 + h, 0.03, 0.045, 0.045, 0.025, o.color ?? '#b9b4a6')
        },
        0,
        tilt,
      )
    }
    const rails = o.gaps ? [[0, o.gaps[0][0]], ...o.gaps.map(([, q], i) => [q, o.gaps[i + 1]?.[0] ?? len])] : [[0, len]]
    rails.forEach(([p, q]) =>
      [0.24, 0.66].forEach((y) => k.box((p + q) / 2, y, 0, q - p, 0.07, 0.03, o.rail ?? '#8d8a82')),
    )
  })
}

// Takes the stage, not the kit: the lamp brings its light and its visible cone.
export function streetLamp(stage, x, z, ry, o = {}) {
  onlyKnown(o, ['h', 'reach', 'color', 'k', 'radius', 'spread', 'shaft'], 'street lamp option')
  const k = stage.kit
  const h = o.h ?? 4.1
  const reach = o.reach ?? 1.1
  const head = [x + Math.sin(ry) * reach, h - 0.1, z + Math.cos(ry) * reach]
  k.cyl(x, 0, z, 0.15, 0.13, 0.32, '#3c4250', { seg: 8 })
  k.cyl(x, 0.3, z, 0.07, 0.055, h - 0.3, '#4a5160', { seg: 8 })
  k.limb([x, h - 0.02, z], [head[0], h + 0.05, head[2]], 0.045, 0.04, '#4a5160', { seg: 6 })
  k.at(head[0], h - 0.1, head[2], ry, () => {
    k.rbox(0, 0.1, 0, 0.26, 0.14, 0.5, 0.05, '#59606f')
    k.box(0, 0.0, 0, 0.2, 0.04, 0.4, o.color ?? '#ffe3a8', { e: 1 })
  })
  stage.cone([head[0], h - 0.1, head[2]], 0.14, o.spread ?? 1.9, h - 0.15, o.color ?? '#ffdd9a', o.shaft ?? 0.05)
  return stage.light([head[0], h - 0.5, head[2]], o.radius ?? 6.5, o.color ?? '#ffd48a', o.k ?? 1.7)
}

export function dog(k, x, y, z, ry, c = '#c89a62', lying = false) {
  k.at(x, y, z, ry, () => {
    const h = lying ? 0.13 : 0.34
    k.rbox(0, h, 0, 0.2, 0.2, 0.5, 0.09, c)
    k.rbox(0, h + (lying ? 0.06 : 0.2), 0.3, 0.17, 0.17, 0.18, 0.06, c)
    k.rbox(0, h + (lying ? 0.03 : 0.16), 0.41, 0.09, 0.09, 0.12, 0.035, '#efe2cb')
    k.box(0, h + (lying ? 0.06 : 0.19), 0.47, 0.035, 0.03, 0.02, '#2a2224')
    ;[-1, 1].forEach((s) => {
      k.limb(
        [s * 0.06, h + (lying ? 0.12 : 0.27), 0.27],
        [s * 0.075, h + (lying ? 0.2 : 0.36), 0.26],
        0.035,
        0.015,
        '#9b6f43',
        { seg: 5 },
      )
      if (lying) k.limb([s * 0.08, 0.05, 0.16], [s * 0.08, 0.04, 0.38], 0.035, 0.035, '#efe2cb', { seg: 5 })
      else [-0.18, 0.18].forEach((d) => k.limb([s * 0.07, 0.03, d], [s * 0.07, 0.3, d], 0.032, 0.045, c, { seg: 5 }))
    })
    k.limb([0, h + 0.06, -0.24], [0.06, h + (lying ? 0.0 : 0.26), -0.36], 0.045, 0.025, c, { seg: 5 })
  })
}

export function sedan(k, o = {}) {
  onlyKnown(o, ['paint', 'hi', 'low', 'stripe', 'lights', 'lamp'], 'sedan option')
  const c = o.paint ?? '#c9ced2'
  const hi = o.hi ?? '#e2e5e6'
  const low = o.low ?? '#9aa2aa'
  ;[
    [-0.76, -1.36],
    [0.76, -1.36],
    [-0.76, 1.38],
    [0.76, 1.38],
  ].forEach(([x, z]) => wheel(k, x, 0.32, z, 0.32, 0.2))
  k.box(0, 0.26, 0, 1.6, 0.26, 4.1, '#262a33')
  k.rbox(0, 0.6, 0, 1.8, 0.44, 4.5, 0.12, c)
  k.box(0, 0.42, 0, 1.82, 0.1, 3.9, low)
  k.rbox(0, 0.83, 1.55, 1.62, 0.12, 1.3, 0.055, hi)
  k.rbox(0, 0.84, -1.72, 1.62, 0.12, 0.96, 0.055, hi)
  profile(
    k,
    [
      [-1.28, 0.84],
      [1.06, 0.84],
      [0.42, 1.38],
      [-0.86, 1.38],
    ],
    1.52,
    '#2e4357',
    { edge: () => ({ color: '#39526b' }) },
  )
  k.rbox(0, 1.4, -0.22, 1.42, 0.09, 1.34, 0.04, hi)
  ;[-0.765, 0.765].forEach((x) => {
    k.limb([x, 0.86, 1.02], [x, 1.37, 0.42], 0.03, 0.03, c, { seg: 5 })
    k.limb([x, 0.86, -1.24], [x, 1.37, -0.84], 0.045, 0.04, c, { seg: 5 })
    k.box(x, 0.84, -0.18, 0.04, 0.54, 0.07, c)
    ;[0.72, -0.18, -0.98].forEach((z) => k.box(x * 1.178, 0.46, z, 0.012, 0.4, 0.025, low))
    k.box(x * 1.22, 0.9, 0.82, 0.14, 0.1, 0.07, c)
    if (o.stripe) k.box(x * 1.18, 0.56, 0, 0.014, 0.09, 3.3, o.stripe)
  })
  k.box(0, 0.5, 2.235, 0.9, 0.14, 0.04, '#2c313b')
  ;[-0.66, 0.66].forEach((x) => {
    k.box(x, 0.56, 2.24, 0.36, 0.17, 0.08, o.lights ? '#fff6dc' : '#dfe5e8', { e: o.lights ? 1 : 0 })
    k.box(x, 0.58, -2.22, 0.36, 0.13, 0.06, '#d23a34', { e: o.lights ? 0.9 : 0.1 })
  })
  k.box(0, 0.42, 2.25, 0.5, 0.1, 0.03, '#eef0ea')
  if (o.lamp) {
    k.box(0, 1.44, -0.1, 0.56, 0.16, 0.2, '#fbe58a', { e: 0.95 })
    k.box(0, 1.44, -0.1, 0.64, 0.03, 0.24, '#39404e')
  }
  return k
}

export function camper(k, o = {}) {
  onlyKnown(o, ['low', 'up', 'lit'], 'camper option')
  const low = o.low ?? '#5a9c93'
  const up = o.up ?? '#efe5cf'
  const glass = '#2f4658'
  ;[
    [-0.72, -1.3],
    [0.72, -1.3],
    [-0.72, 1.3],
    [0.72, 1.3],
  ].forEach(([x, z]) => wheel(k, x, 0.33, z, 0.33, 0.2, '#e8e0cd'))
  k.box(0, 0.26, 0, 1.56, 0.2, 3.9, '#2d3038')
  k.rbox(0, 0.72, 0, 1.78, 0.74, 4.3, 0.14, low)
  k.rbox(0, 1.42, -0.02, 1.68, 0.86, 4.14, 0.2, up)
  k.box(0, 1.02, 0, 1.79, 0.06, 4.16, '#f6efdd')
  ;[-0.845, 0.845].forEach((x) => {
    ;[
      [1.28, 0.66],
      [0.42, 0.84],
      [-0.52, 0.84],
      [-1.42, 0.74],
    ].forEach(([z, w], i) => {
      k.box(x, 1.24, z, 0.03, 0.4, w, '#c9c0aa')
      k.box(x * 1.012, 1.27, z, 0.03, 0.34, w - 0.1, o.lit && i > 0 ? '#ffd88e' : glass, {
        e: o.lit && i > 0 ? 0.8 : 0,
      })
    })
    ;[0.86, -0.06, -0.98].forEach((z) => k.box(x * 1.062, 0.44, z, 0.012, 0.56, 0.025, '#41766f'))
    k.box(x * 1.07, 0.92, 0.72, 0.02, 0.04, 0.16, '#d5d9d8')
  })
  // front: split windscreen, lamps, spare wheel, bumper
  ;[-0.37, 0.37].forEach((x) => k.box(x, 1.22, 2.02, 0.68, 0.46, 0.05, glass))
  k.at(0, 0, 2.1, 0, () =>
    k.extrude(
      [
        [-0.62, 1.04],
        [0, 0.6],
        [0.62, 1.04],
      ],
      0.12,
      up,
    ),
  )
  ;[-0.58, 0.58].forEach((x) =>
    k.at(
      x,
      0.74,
      2.13,
      0,
      () => {
        k.cyl(0, 0, 0, 0.14, 0.14, 0.05, '#d5d9d8', { seg: 10 })
        k.cyl(0, 0.05, 0, 0.1, 0.1, 0.02, '#fff3cf', { seg: 10, e: 0.3 })
      },
      PI / 2,
    ),
  )
  k.box(0, 0.36, 2.2, 1.7, 0.13, 0.1, '#e4ddca')
  k.box(0, 0.36, -2.2, 1.7, 0.13, 0.1, '#e4ddca')
  // roof rack with luggage
  ;[-0.62, 0.62].forEach((x) => k.limb([x, 1.94, -1.5], [x, 1.94, 1.2], 0.025, 0.025, '#8b8f94', { seg: 5 }))
  for (let i = 0; i < 6; i++) k.box(0, 1.9, -1.4 + i * 0.5, 1.3, 0.03, 0.06, '#9a7048')
  k.rbox(-0.2, 2.07, -0.9, 0.7, 0.26, 0.62, 0.06, '#b8603f')
  k.rbox(0.28, 2.05, -0.18, 0.6, 0.22, 0.56, 0.06, '#7c8f5c')
  k.rbox(-0.24, 2.03, 0.55, 0.28, 0.13, 1.7, 0.06, '#e0b254')
  return k
}

export function campfire(k, x, z, y = 0) {
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * PI * 2
    k.rock(x + Math.cos(a) * 0.46, y, z + Math.sin(a) * 0.46, 0.15, i % 2 ? '#7d7a80' : '#918c8c')
  }
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * PI * 2 + 0.3
    k.limb([x + Math.cos(a) * 0.32, y + 0.05, z + Math.sin(a) * 0.32], [x, y + 0.3, z], 0.05, 0.035, '#4a3028', {
      seg: 6,
    })
  }
  k.cyl(x, y, z, 0.34, 0.3, 0.05, '#3a2824', { seg: 10, top: '#ff8a3c', e: 0.25 })
}

export const logSeat = (k, a, b, y = 0, r = 0.19) => {
  k.limb([a[0], y + r * 0.8, a[1]], [b[0], y + r * 0.8, b[1]], r, r * 0.94, '#6f5340', {
    m: 'bark',
    seg: 9,
    flat: true,
  })
  const d = Math.hypot(b[0] - a[0], b[1] - a[1])
  const u = [(b[0] - a[0]) / d, (b[1] - a[1]) / d]
  ;[
    [a, -1],
    [b, 1],
  ].forEach(([p, s]) =>
    k.limb(
      [p[0], y + r * 0.8, p[1]],
      [p[0] + u[0] * 0.02 * s, y + r * 0.8, p[1] + u[1] * 0.02 * s],
      r * 0.96,
      r * 0.9,
      '#c9a06c',
      { seg: 9 },
    ),
  )
}

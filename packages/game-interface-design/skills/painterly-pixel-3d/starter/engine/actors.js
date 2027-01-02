// Rigid-bound characters: every vertex follows one bone. acting.js says what they do, rig.js where that puts the bones.
import { POSES, TWEAKS } from './acting.js'
import { lookUp, onlyKnown } from './check.js'
import { Kit } from './kit.js'
import { TAU } from './math.js'
import { ID } from './rig.js'

const BASE =
  'kind pose pos path speed start loop wait yaw y flat scale rate phase look seated desk toolR toolL tweak parts'.split(
    ' ',
  )
const COSTUME = {
  human: 'skin top legs hair shoes eye long bun hood cap beanie open bare gloves scarf coat skirt pack packTrim',
  robot: 'shell trim boots glow cuff pack box hat band towel',
}

const on = (k, bone, fn) => {
  k.bone = ID[bone]
  fn(k)
}
const both = (k, name, fn) => {
  on(k, `${name}L`, (q) => fn(q, 1))
  on(k, `${name}R`, (q) => fn(q, -1))
}

// Woven rings instead of a noisy texture: three tones read as straw at twenty pixels wide.
function strawHat(k, [lit, mid, low], band) {
  k.at(
    0,
    0.2,
    -0.012,
    0,
    () => {
      k.cyl(0, 0, 0, 0.315, 0.262, 0.016, lit, { seg: 18, bottom: true })
      k.cyl(0, 0.016, 0, 0.262, 0.205, 0.016, mid, { seg: 18, open: true })
      k.cyl(0, 0.032, 0, 0.205, 0.14, 0.018, lit, { seg: 18, open: true })
      k.cyl(0, 0.045, 0, 0.142, 0.136, 0.06, band, { seg: 12, open: true })
      k.cyl(0, 0.105, 0, 0.134, 0.1, 0.05, mid, { seg: 12, top: lit })
      k.cyl(0, -0.004, 0, 0.3, 0.14, 0.006, low, { seg: 18 })
    },
    -0.2,
  )
}

function robot(o) {
  const k = new Kit()
  const shell = o.shell ?? '#e2e8ec'
  const trim = o.trim ?? '#8b96a3'
  const core = '#4b545f'
  const dark = '#323a46'
  const boots = o.boots ?? '#4f5d55'
  const glow = o.glow ?? '#8ff0e0'
  on(k, 'hips', () => {
    k.rbox(0, -0.02, 0, 0.2, 0.13, 0.15, 0.05, core)
    k.rbox(0.1, -0.01, 0, 0.09, 0.15, 0.19, 0.035, shell)
    k.rbox(-0.1, -0.01, 0, 0.09, 0.15, 0.19, 0.035, shell)
    k.cyl(0, 0.03, 0, 0.078, 0.07, 0.15, dark)
  })
  on(k, 'torso', () => {
    k.cyl(0, 0.06, 0, 0.095, 0.1, 0.045, trim)
    k.rbox(0, 0.265, 0, 0.35, 0.29, 0.23, 0.085, shell)
    k.box(0, 0.15, 0.108, 0.2, 0.06, 0.02, trim)
    k.box(0.075, 0.27, 0.109, 0.05, 0.04, 0.02, glow, { e: 0.55 })
    k.rbox(0, 0.25, -0.14, 0.22, 0.24, 0.1, 0.03, o.pack ?? '#7c8794')
    k.cyl(0, 0.39, 0, 0.055, 0.05, 0.09, dark)
    if (o.towel) {
      k.cyl(0, 0.385, 0, 0.125, 0.088, 0.065, o.towel, { m: 'cloth' })
      k.box(0.055, 0.24, 0.122, 0.06, 0.16, 0.014, o.towel)
    }
  })
  on(k, 'head', () => {
    if (o.box) {
      k.rbox(0, 0.15, 0, 0.27, 0.25, 0.25, 0.035, shell)
      k.box(0, 0.065, 0.12, 0.21, 0.165, 0.015, '#1f2831')
      k.box(-0.048, 0.145, 0.13, 0.034, 0.048, 0.012, glow, { e: 0.9 })
      k.box(0.048, 0.145, 0.13, 0.034, 0.048, 0.012, glow, { e: 0.9 })
      k.box(0, 0.276, 0, 0.16, 0.02, 0.16, trim)
      k.limb([0.09, 0.27, -0.06], [0.12, 0.4, -0.08], 0.014, 0.012, dark)
      k.sphere(0.12, 0.41, -0.08, 0.024, '#d9824c')
    } else {
      k.sphere(0, 0.14, 0, [0.13, 0.145, 0.138], shell, { seg: 12, rings: 8 })
      k.rbox(0, 0.13, 0.08, 0.205, 0.1, 0.125, 0.045, '#1f2831')
      k.box(-0.044, 0.115, 0.137, 0.032, 0.034, 0.012, glow, { e: 0.9 })
      k.box(0.044, 0.115, 0.137, 0.032, 0.034, 0.012, glow, { e: 0.9 })
      k.sphere(0.128, 0.13, 0, [0.03, 0.05, 0.05], trim)
      k.sphere(-0.128, 0.13, 0, [0.03, 0.05, 0.05], trim)
    }
    if (o.hat) {
      strawHat(k, o.hat === true ? ['#dcb877', '#c29c5c', '#a98248'] : o.hat, o.band ?? '#a2543c')
    }
  })
  both(k, 'arm', (_q, e) => {
    k.sphere(e * 0.012, 0.005, 0, 0.078, shell)
    k.limb([0, -0.05, 0], [0, -0.22, 0], 0.045, 0.042, trim)
  })
  both(k, 'fore', () => {
    k.sphere(0, 0, 0, 0.046, core)
    k.limb([0, -0.05, 0], [0, -0.19, 0], 0.05, 0.056, shell)
    k.cyl(0, -0.235, 0, 0.05, 0.05, 0.03, o.cuff ?? trim)
    k.sphere(0, -0.265, 0, 0.047, core)
  })
  both(k, 'thigh', () => {
    k.sphere(0, -0.01, 0, 0.064, core)
    k.limb([0, -0.08, 0], [0, -0.31, 0], 0.074, 0.058, shell)
  })
  both(k, 'shin', () => {
    k.sphere(0, 0.005, 0.014, 0.056, trim)
    k.limb([0, -0.06, 0], [0, -0.2, 0], 0.05, 0.054, shell)
    k.cyl(0, -0.37, 0, 0.058, 0.07, 0.17, boots)
  })
  both(k, 'foot', () => k.rbox(0, -0.035, 0.04, 0.12, 0.085, 0.23, 0.035, boots))
  return k
}

function human(o) {
  const k = new Kit()
  const skin = o.skin ?? '#d9a684'
  const top = o.top ?? '#566d86'
  const legs = o.legs ?? '#3d4658'
  const hair = o.hair ?? '#3a2c2a'
  const shoes = o.shoes ?? '#2c2a33'
  on(k, 'hips', () => {
    k.rbox(0, -0.01, 0, 0.29, 0.17, 0.2, 0.06, o.skirt ? top : legs)
    if (o.skirt) k.cyl(0, -0.76, 0, 0.4, 0.15, 0.86, o.skirt, { seg: 14, m: 'cloth', bottom: true })
    if (o.coat) k.cyl(0, -0.34, 0, 0.215, 0.18, 0.42, top, { seg: 12, m: 'cloth' })
  })
  on(k, 'torso', () => {
    k.rbox(0, 0.2, 0, 0.37, 0.46, 0.23, 0.085, top, { m: 'cloth' })
    k.cyl(0, 0.4, 0, 0.05, 0.05, 0.08, skin)
    if (o.open) k.box(0, 0.02, 0.112, 0.08, 0.36, 0.012, o.open)
    if (o.pack) {
      k.rbox(0, 0.2, -0.19, 0.3, 0.37, 0.19, 0.06, o.pack)
      k.rbox(0, 0.07, -0.29, 0.2, 0.15, 0.07, 0.03, o.packTrim ?? '#b98a4e')
      k.limb([0.11, 0.36, 0.1], [0.12, 0.06, 0.11], 0.018, 0.018, o.pack)
      k.limb([-0.11, 0.36, 0.1], [-0.12, 0.06, 0.11], 0.018, 0.018, o.pack)
    }
    if (o.scarf) k.cyl(0, 0.4, 0, 0.115, 0.085, 0.085, o.scarf, { m: 'cloth' })
  })
  on(k, 'head', () => {
    k.sphere(0, 0.14, 0, [0.115, 0.138, 0.125], skin, { seg: 12, rings: 8 })
    k.box(-0.042, 0.125, 0.117, 0.024, 0.036, 0.012, o.eye ?? '#2a2226')
    k.box(0.042, 0.125, 0.117, 0.024, 0.036, 0.012, o.eye ?? '#2a2226')
    if (o.hood) k.sphere(0, 0.15, -0.018, [0.145, 0.162, 0.148], o.hood, { seg: 12, rings: 7, to: 0.62 })
    else k.sphere(0, 0.158, -0.02, [0.13, 0.142, 0.135], hair, { seg: 12, rings: 7, to: 0.55 })
    if (o.long) k.rbox(0, 0.03, -0.09, 0.22, 0.28, 0.1, 0.045, hair)
    if (o.bun) k.sphere(0, 0.1, -0.15, 0.058, hair)
    if (o.cap) {
      k.sphere(0, 0.172, -0.02, [0.14, 0.135, 0.145], o.cap, { seg: 12, rings: 5, to: 0.5 }) // covers the hair
      k.rbox(0, 0.185, 0.14, 0.17, 0.025, 0.13, 0.012, o.cap)
    }
    if (o.beanie) k.sphere(0, 0.17, -0.02, [0.14, 0.15, 0.145], o.beanie, { seg: 12, rings: 6, to: 0.55, m: 'cloth' })
  })
  both(k, 'arm', () => k.limb([0, -0.01, 0], [0, -0.25, 0], 0.066, 0.055, top, { m: 'cloth' }))
  both(k, 'fore', () => {
    k.limb([0, -0.01, 0], [0, -0.19, 0], 0.056, 0.05, o.bare ? skin : top, { m: 'cloth' })
    k.sphere(0, -0.245, 0, 0.045, o.gloves ?? skin)
  })
  both(k, 'thigh', () => k.limb([0, -0.01, 0], [0, -0.38, 0], 0.088, 0.066, legs, { m: 'cloth' }))
  both(k, 'shin', () => k.limb([0, -0.01, 0], [0, -0.35, 0], 0.066, 0.055, legs, { m: 'cloth' }))
  both(k, 'foot', () => k.rbox(0, -0.035, 0.045, 0.115, 0.09, 0.25, 0.035, shoes))
  return k
}

export const TOOLS = {
  hoe(k) {
    k.limb([0, -0.8, 0.07], [0, 0.3, -0.03], 0.019, 0.019, '#a27a4c')
    k.box(0, -0.85, 0.15, 0.17, 0.035, 0.17, '#9aa4ae')
  },
  can(k) {
    k.cyl(0, -0.3, 0, 0.1, 0.1, 0.2, '#4f8f86', { bottom: true })
    k.limb([0, -0.2, 0.08], [0, -0.06, 0.29], 0.022, 0.018, '#4f8f86')
    k.limb([0, -0.1, -0.09], [0, 0.03, 0], 0.014, 0.014, '#3b6d68')
  },
  basket(k) {
    k.cyl(0, -0.16, 0.05, 0.15, 0.2, 0.17, '#b98d55', { m: 'thatch', bottom: true })
    k.sphere(-0.07, 0.02, 0.05, 0.085, '#93ab5a')
    k.sphere(0.08, 0.02, 0.08, 0.08, '#a7bb66')
    k.sphere(0, 0.03, -0.04, 0.08, '#87a052')
  },
  lantern(k) {
    k.box(0, -0.25, 0, 0.1, 0.16, 0.1, '#ffdf9a', { e: 1 })
    k.box(0, -0.09, 0, 0.12, 0.025, 0.12, '#33313a')
    k.box(0, -0.275, 0, 0.12, 0.025, 0.12, '#33313a')
  },
  bat(k) {
    k.limb([0, 0, 0], [0, 0.62, 0.24], 0.018, 0.042, '#b98b5b')
  },
  broom(k) {
    k.limb([0, 0.37, -0.043], [0, -0.64, 0.05], 0.017, 0.017, '#b08a58')
    k.cyl(0, -0.94, 0.06, 0.14, 0.035, 0.32, '#c9a468', { m: 'thatch', seg: 8 })
  },
  umbrella(k) {
    k.limb([0, -0.1, 0], [0, 0.98, 0], 0.013, 0.013, '#40434f')
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * TAU
      const b = ((i + 1) / 8) * TAU
      const p = (t, r, y) => [Math.cos(t) * r, y, Math.sin(t) * r]
      const c = i % 2 ? '#f2c84b' : '#e0ae35'
      k.quad(p(a, 0.62, 0.72), p(b, 0.62, 0.72), p(b, 0.36, 0.93), p(a, 0.36, 0.93), c)
      k.quad(p(a, 0.36, 0.93), p(b, 0.36, 0.93), p(b, 0.01, 1.0), p(a, 0.01, 1.0), c)
    }
  },
  rod(k) {
    k.limb([0, -0.05, 0], [0, 0.85, 1.15], 0.016, 0.008, '#8a6a48')
  },
  mug(k) {
    k.cyl(0, -0.02, 0.05, 0.045, 0.045, 0.09, '#d9dde0')
  },
  bag(k) {
    k.rbox(0, -0.18, 0, 0.2, 0.26, 0.11, 0.03, '#e8ecea')
  },
  phone(k) {
    k.box(0, 0.035, 0.012, 0.075, 0.14, 0.018, '#23262f')
    k.box(0, 0.035, 0, 0.058, 0.115, 0.012, '#bfe3f2', { e: 0.9 })
  },
}

// The figure's mesh. Also the place where a misspelt option, pose, tool or bone is caught.
export function actorKit(o) {
  const kind = o.kind ?? 'human'
  onlyKnown(o, [...BASE, ...lookUp(COSTUME, kind, 'actor kind').split(' ')], `${kind} option`)
  onlyKnown(o.tweak ?? {}, Object.keys(TWEAKS), 'part in tweak')
  onlyKnown(o.parts ?? {}, Object.keys(ID), 'bone in parts')
  lookUp(POSES, o.pose ?? 'idle', 'pose')
  const k = kind === 'robot' ? robot(o) : human(o)
  ;['toolR', 'toolL'].filter((hand) => o[hand]).forEach((hand) => on(k, hand, lookUp(TOOLS, o[hand], 'tool')))
  Object.entries(o.parts ?? {}).forEach(([bone, draw]) => on(k, bone, draw))
  return k
}

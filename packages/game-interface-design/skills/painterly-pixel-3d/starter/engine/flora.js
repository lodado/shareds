// Sprite sheets drawn texel by texel, and the plants assembled from them.
// Tinted texels (alpha 128) take the instance tint; opaque texels (alpha 255) keep their own colour.
import { lookUp, onlyKnown, onlyNumbers } from './check.js'
import { clamp, hex, lerp, rgb, rng, TAU } from './math.js'

// One of three values by the sign of n.
const bySign = (n, negative, zero, positive) => [negative, zero, positive][Math.sign(n) + 1]
const PLUS = [
  [0, 0],
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
]

class Pix {
  constructor(sheet, x, y, w, h) {
    Object.assign(this, { sheet, x, y, w, h })
  }

  put(x, y, r, g, b, a) {
    x = Math.round(x)
    y = Math.round(y)
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return
    const i = ((this.y + y) * this.sheet.size + this.x + x) * 4
    this.sheet.data.set([r, g, b, a], i)
  }

  t(x, y, shade) {
    const v = clamp(shade) * 255
    this.put(x, y, v, v, v, 128)
  }

  c(x, y, h) {
    const [r, g, b] = hex(h)
    this.put(x, y, r * 255, g * 255, b * 255, 255)
  }

  leaf(x, y, rx, ry, shade) {
    for (let j = -Math.ceil(ry); j <= ry; j++) {
      for (let i = -Math.ceil(rx); i <= rx; i++) {
        const d = Math.abs(i) / (rx + 0.35) + Math.abs(j) / (ry + 0.35)
        if (d <= 1) this.t(x + i, y + j, shade + bySign(j, -0.045, 0, 0.035))
      }
    }
  }

  // One pointed leaf from (x, y): a dark under-layer one texel wider, then a lit half, a shaded half and a midrib.
  blade(x, y, angle, len, wid, shade, rim = 0.13) {
    const [c, s] = [Math.cos(angle), Math.sin(angle)]
    const R = Math.ceil(len + wid + 1)
    const inside = (u, v, under) =>
      u >= -0.04 &&
      u <= 1.02 + under * 0.08 &&
      Math.abs(v) <= wid * Math.sin(Math.PI * clamp(u * 0.86 + 0.1) ** 0.8) + under * 0.75
    const face = (i, j, v) => {
      if (Math.abs(v) < 0.45 && wid > 1.5) return 0.05
      return (s > 0.25 ? -i : j) > 0 ? 0.02 : -0.03
    }
    ;[1, 0].forEach((under) => {
      for (let j = -R; j <= R; j++) {
        for (let i = -R; i <= R; i++) {
          const u = (i * c + j * s) / len
          const v = -i * s + j * c
          if (inside(u, v, under)) this.t(x + i, y + j, under ? shade - rim : shade + face(i, j, v) + u * 0.05)
        }
      }
    })
  }

  // Rows are written top first. Digits 1-9 are tint shades, letters come from pal, '.' is empty.
  rows(list, pal = {}) {
    list.forEach((row, j) => {
      ;[...row].forEach((ch, i) => {
        if (ch === '.') return
        const y = list.length - 1 - j
        if (ch >= '1' && ch <= '9') this.t(i, y, 0.28 + Number(ch) * 0.045)
        else this.c(i, y, pal[ch])
      })
    })
  }
}

export class Sheet {
  constructor(size = 512) {
    this.size = size
    this.data = new Uint8Array(size * size * 4)
    this.at = [0, 0, 0]
    this.names = {}
  }

  add(name, w, h, variants, paint) {
    this.names[name] = []
    for (let k = 0; k < variants; k++) {
      let [x, y, tall] = this.at
      if (x + w + 1 > this.size) {
        x = 0
        y += tall + 1
        tall = 0
      }
      const r = rng(k * 977 + name.length * 131 + name.charCodeAt(0) * 7)
      paint(new Pix(this, x, y, w, h), r, k)
      this.names[name].push([x, y, w, h])
      this.at = [x + w + 1, y, Math.max(tall, h)]
    }
  }
}

// Shortest and tallest blade of the four grass rows, in texels.
const BLADES = [
  [3, 6],
  [5, 9],
  [8, 12],
  [11, 15],
]

// One layer of n blades in a 16 px cell, dark at the root. tip is the share with a lit upper half.
function blades(p, r, row, n, dark, light, tip) {
  for (let b = 0; b < n; b++) {
    const bx = 1 + Math.round(((b + r.range(0.1, 0.9)) / n) * 13)
    const tall = Math.round(r.range(...BLADES[row]) * (1 - Math.abs(bx - 7.5) * 0.045))
    const lean = (bx - 7.5) * 0.1 * (1 + row * 0.35) + r.range(-0.8, 0.8)
    const lit = r() < tip
    for (let y = 0; y <= tall; y++) {
      const t = y / tall
      p.put(bx + Math.round(lean * t ** 1.8), y, clamp(lerp(dark, light, t)) * 255, lit && t > 0.45 ? 120 : 0, 0, 255)
    }
    if (row === 3 && lit) {
      for (let y = tall - 3; y <= tall; y++) p.put(bx + Math.round(lean) + (y % 2), y, 145, 190, 0, 255)
    }
  }
}

// Stems from one root, each ending in a five-texel leaf.
function creeper(p, r, row) {
  for (let b = 0; b < 5 + row; b++) {
    const a = r.range(0.15, Math.PI - 0.15)
    const len = (row - 2) * r.range(0.9, 1.9)
    const ex = 8 + Math.cos(a) * len * 1.35
    const ey = 1 + Math.sin(a) * len
    const k = clamp(0.42 + ey * 0.012 + r.range(-0.03, 0.04)) * 255
    for (let q = 0; q <= 6; q++) p.put(lerp(8, ex, q / 6), lerp(0, ey, q / 6), k * 0.9, 0, 0, 255)
    PLUS.forEach(([i, j]) => p.put(ex + i, ey + j, k + bySign(j, -14, 0, 16), r() < 0.1 ? 90 : 0, 0, 255))
  }
}

// 8 variants x 8 rows of 16 px cells: rows 0-3 blades by height, rows 4-7 leafy ground cover.
export function tuftSheet() {
  const s = new Sheet(128)
  for (let cell = 0; cell < 64; cell++) {
    const [row, v] = [Math.floor(cell / 8), cell % 8]
    const p = new Pix(s, v * 16, row * 16, 16, 16)
    if (row < 4) {
      const r = rng(row * 50 + v * 7 + 3)
      blades(p, r, row, 5, 0.437, 0.484, 0)
      blades(p, r, row, 4 + (v % 2), 0.467, 0.524, 0.2)
    } else {
      creeper(p, rng(row * 90 + v * 11 + 5), row)
    }
  }
  return s
}

// One small drooping fan of needles, with snow lying on top or without.
function fan(p, r, [x, y, w], snow) {
  for (let i = -Math.floor(w); i <= w; i++) {
    const t = Math.abs(i) / w
    const top = y - t * t * 2.1
    const len = 2.4 + (1 - t) * 1.6 + r() * 1.5
    for (let j = 0; j < len; j++) {
      const needle = 0.58 - (j / len) * 0.15 + ((Math.round(x + i) + j) % 2 ? 0.012 : -0.014)
      if (snow && j < 1.3 + (1 - t) * 1.2) p.c(x + i, top - j, j < 1 ? '#f4f5f4' : '#ccd7e4')
      else p.t(x + i, top - j, needle)
    }
  }
}

export function spriteSheet() {
  const s = new Sheet(512)

  s.add('leaf', 15, 13, 8, (p, r) => {
    const n = 9
    for (let k = 0; k < n; k++) {
      const a = (k / n) * TAU + r() * 0.7
      const d = k < 6 ? r.range(3.2, 4.9) : r.range(0, 2)
      p.leaf(
        7 + Math.cos(a) * d * 1.12,
        6 + Math.sin(a) * d * 0.82,
        r.range(1.7, 2.8),
        r.range(1.2, 2),
        0.5 + r.range(-0.035, 0.045),
      )
    }
  })
  s.add('leafS', 9, 8, 6, (p, r) => {
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * TAU + r()
      const d = r.range(1, 2.9)
      p.leaf(
        4 + Math.cos(a) * d,
        4 + Math.sin(a) * d * 0.8,
        r.range(1, 1.9),
        r.range(0.8, 1.4),
        0.5 + r.range(-0.04, 0.05),
      )
    }
  })
  // conifer bough: a handful of small drooping fans, never one arch, so tiers do not read as scales
  const bough = (p, r, side, snow) => {
    const fans = []
    for (let k = 0; k < 7; k++) {
      const u = side ? k / 6 : r()
      const x = bySign(side, 14 - u * 13, 3 + u * 11, 2 + u * 13)
      const y = side ? 9.5 - u * u * 5.5 + r.range(-0.8, 0.8) : 9 - Math.abs(x - 8) * 0.55 + r.range(-2.4, 0.6)
      fans.push([x, y, r.range(2.2, 3.5)])
    }
    fans.sort((a, b) => b[1] - a[1]).forEach((f) => fan(p, r, f, snow))
  }
  ;[
    ['pine', 0, false],
    ['pineR', 1, false],
    ['pineL', -1, false],
    ['snowpine', 0, true],
    ['snowpineR', 1, true],
    ['snowpineL', -1, true],
  ].forEach(([n, side, snow]) => s.add(n, 17, 13, 6, (p, r) => bough(p, r, side, snow)))
  s.add('spike', 7, 17, 6, (p, r) => {
    const tall = 13 + Math.floor(r() * 4)
    for (let y = 0; y < 6; y++) p.c(3, y, y < 3 ? '#55683f' : '#6a7f48')
    p.c(1, 3, '#617845')
    p.c(5, 2, '#617845')
    const halfWidth = (t) => {
      if (t > 0.86) return 0
      return t < 0.12 || t > 0.6 ? 1 : 2
    }
    for (let y = 5; y < tall; y++) {
      const t = (y - 5) / (tall - 5)
      const w = halfWidth(t)
      for (let i = -w; i <= w; i++) {
        if (Math.abs(i) === 2 && (y + i) % 2) continue
        p.t(3 + i, y, 0.5 + bySign(i, 0.045, 0, -0.055) + ((y + i) % 3 === 0 ? -0.05 : 0) + t * 0.05)
      }
    }
  })
  s.add('daisy', 5, 6, 4, (p, _r, k) => {
    p.c(2, 0, '#5d7443')
    p.c(2, 1, '#6a7f48')
    ;[
      [1, 3],
      [3, 3],
      [2, 4],
      [2, 2],
    ].forEach(([x, y]) => p.t(x, y, 0.52))
    p.c(2, 3, k % 2 ? '#d9a441' : '#e7c36a')
  })
  s.add('cabbage', 17, 13, 6, (p, r, k) => {
    const j = () => r.range(-0.12, 0.12)
    const flip = k % 2 ? 1 : -1
    const put = (a, l, w, sh, y, rim) => p.blade(8, y, a + j(), l * r.range(0.94, 1.06), w, sh, rim)
    put(2.15, 8, 2.6, 0.42, 2, 0.1)
    put(1.0, 8, 2.6, 0.41, 2, 0.1)
    put(1.57, 9, 2.7, 0.45, 2, 0.1)
    put(2.95, 7, 2.1, 0.46, 2, 0.12)
    put(0.19, 7, 2.1, 0.45, 2, 0.12)
    put(1.57 + flip * 0.75, 6.4, 2.6, 0.52, 1, 0.12)
    put(1.57 - flip * 0.7, 5.8, 2.5, 0.52, 1, 0.12)
    put(1.57 + flip * 0.08, 4.6, 2.5, 0.565, 1, 0.13)
  })
  s.add('pepper', 17, 27, 8, (p, r, k) => {
    const stake = k % 3 === 2 ? 0 : 26 // one plant in three stands without a stick
    for (let y = 0; y < stake; y++) {
      const ring = y % 6 === 0 ? '#a56f48' : '#c08a5a'
      p.c(8, y, y > 23 ? '#d3a670' : ring)
    }
    for (let i = 0; i < 8; i++) {
      const y = lerp(14, 3, i / 7) + r.range(-1, 1)
      const side = i % 2 ? 1 : -1
      const a = side > 0 ? r.range(-0.55, 0.75) : Math.PI - r.range(-0.55, 0.75)
      p.blade(
        8 + side * r.range(0, 1.5),
        y,
        a,
        r.range(5, 7),
        r.range(1.9, 2.6),
        0.45 + y * 0.009 + r.range(-0.03, 0.03),
        0.075,
      )
    }
    for (let i = 0; i < 3; i++) {
      const x = 8 + Math.round(r.range(-5, 5))
      const y = Math.round(r.range(4, 13))
      p.c(x, y + 1, '#66834b')
      p.c(x, y, '#dc5f42')
      p.c(x, y - 1, '#c84a34')
      if (i % 2 === 0) p.c(x, y - 2, '#a23a2e')
    }
  })
  s.add('weed', 15, 10, 5, (p, r) => {
    for (let k = 0; k < 9; k++) {
      const a = r.range(0.1, Math.PI - 0.1)
      const len = r.range(4, 7)
      for (let q = 0; q < 8; q++) {
        const t = q / 7
        const x = 7 + Math.cos(a) * len * t
        const y = Math.sin(a) * len * t * 0.95 - t * t * 1.1
        p.t(x, y, 0.43 + t * 0.09)
        if (t > 0.3 && t < 0.95) p.t(x + (Math.cos(a) > 0 ? -1 : 1), y + 1, 0.5 + t * 0.06)
      }
    }
  })
  s.add('fern', 17, 11, 5, (p, r) => {
    for (let k = 0; k < 7; k++) {
      const a = (k / 6) * 2.5 + 0.32
      const len = r.range(6, 8.6)
      for (let q = 1; q < 11; q++) {
        const t = q / 10
        const x = 8 + Math.cos(a) * len * t
        const y = 1 + Math.sin(a) * len * t * 0.95 - t * t * 2
        p.t(x, y, 0.44 + t * 0.08)
        if (q % 2) {
          p.t(x, y + 1, 0.53 + t * 0.06)
          p.t(x, y - 1, 0.41 + t * 0.04)
        }
      }
    }
  })
  s.add('reed', 9, 30, 5, (p, r) => {
    for (let k = 0; k < 5; k++) {
      const bx = 1 + Math.round(r() * 6)
      const tall = Math.round(r.range(14, 27))
      const lean = r.range(-1.5, 1.5)
      for (let y = 0; y < tall; y++) p.t(bx + lean * (y / tall) ** 2, y, 0.42 + (y / tall) * 0.12)
      if (k < 2)
        for (let y = tall - 7; y < tall - 1; y++)
          [0, 1].forEach((i) => p.c(bx + lean * (y / tall) ** 2 + i, y, i ? '#5d4030' : '#7a5639'))
    }
  })
  s.add('twig', 15, 15, 5, (p, r) => {
    const grow = (x, y, a, len, sh) => {
      for (let q = 0; q < len; q++) {
        p.t(x + Math.cos(a) * q, y + Math.sin(a) * q, sh)
        if (len > 4 && q > 2 && r() < 0.28)
          grow(x + Math.cos(a) * q, y + Math.sin(a) * q, a + r.pick([-0.9, 0.8]), len * 0.5, sh + 0.02)
      }
    }
    grow(7, 1, r.range(1.1, 2), 11, 0.5)
  })
  s.add('fruit', 5, 5, 3, (p, _r, k) => {
    p.rows(['.gG..', '.aab.', 'aaabb', 'aabbc', '.bcc.'], {
      g: '#4b4a36',
      G: '#4b4a36',
      a: ['#f08a3c', '#e9772f', '#f59a4a'][k],
      b: '#d9622a',
      c: '#a8431f',
    })
  })
  s.add('pad', 11, 5, 4, (p, r) => {
    const rows = [
      [2.6, 0.4],
      [4.6, 0.5],
      [5.2, 0.5],
      [4.6, 0.55],
      [2.4, 0.55],
    ]
    rows.forEach(([w, shade], y) => {
      for (let x = -Math.floor(w); x <= w; x++) {
        const notch = y > 1 && x === Math.round(r.range(0, 1)) + 1
        if (!notch) p.t(5 + x, y, shade)
      }
    })
  })
  ;[5, 8, 11, 15].forEach((d, q) =>
    s.add(`puff${q}`, d, d, 3, (p, r) => {
      const c = (d - 1) / 2
      for (let y = 0; y < d; y++) {
        for (let x = 0; x < d; x++) {
          const e = Math.hypot(x - c, y - c) + r.range(-0.55, 0.55)
          if (e < c) p.t(x, y, 0.47 + ((y - c) / d) * 0.14 - ((x - c) / d) * 0.05)
        }
      }
    }),
  )
  s.add('rain', 1, 9, 1, (p) => {
    for (let y = 0; y < 9; y++) p.t(0, y, 0.3 + y * 0.025)
  })
  s.add('splash', 7, 4, 3, (p, _r, k) =>
    p.rows(
      [
        ['.......', '...5...', '..5.5..', '...5...'],
        ['.5...5.', '..5.5..', '.......', '..555..'],
        ['5.....5', '.......', '.5...5.', '5.555.5'],
      ][k],
    ),
  )
  s.add('dot', 1, 1, 1, (p) => p.t(0, 0, 0.5))
  s.add('flake', 2, 2, 1, (p) =>
    [
      [0, 0],
      [1, 0],
      [0, 1],
      [1, 1],
    ].forEach(([x, y]) => p.t(x, y, 0.5)),
  )
  s.add('dash', 11, 1, 3, (p, _r, k) => {
    for (let x = 0; x < [11, 7, 4][k]; x++) p.t(x, 0, 0.5)
  })
  s.add('glint', 3, 3, 1, (p) => p.rows(['.5.', '555', '.5.']))
  s.add('flame', 11, 17, 4, (p, r, k) => {
    const sway = [0, 1, 0, -1][k]
    const heat = (d, t) => {
      if (d < 0.34 && t < 0.5) return '#fff0b8'
      if (d < 0.62 && t < 0.72) return '#ffc65a'
      return d < 0.86 ? '#f58a35' : '#d4552a'
    }
    for (let y = 0; y < 16; y++) {
      const t = y / 15
      const w = (t < 0.25 ? 2.6 + t * 7 : 4.6 * (1 - (t - 0.25) / 0.75) ** 1.15) + r.range(-0.6, 0.6)
      const cx = 5 + sway * t * 1.8 + Math.sin(t * 7 + k * 1.7) * 0.8 * t
      for (let x = 0; x < 11; x++) {
        const d = Math.abs(x - cx) / Math.max(w, 0.01)
        if (d <= 1) p.c(x, y, heat(d, t))
      }
    }
  })
  s.add('leaflet', 2, 2, 2, (p, _r, k) => {
    p.t(0, k, 0.52)
    p.t(1, 1 - k, 0.44)
  })
  return s
}

// One instanced batch of cards per scene.
export class Cards {
  constructor(sheet, seed = 5) {
    this.sheet = sheet
    this.r = rng(seed)
    this.data = { iPos: [], iNrm: [], iTint: [], iRect: [], iMisc: [] }
  }

  get count() {
    return this.data.iPos.length / 3
  }

  // tint, sway in pixels, pivot 0 foot to 1 top, n normal, cls .5 foliage or 0 solid, e emissive, v fixed variant.
  add(name, x, y, z, o = {}) {
    onlyKnown(o, ['tint', 'sway', 'pivot', 'n', 'cls', 'e', 'v'], 'card option', ['tint'])
    onlyNumbers([x, y, z], 'A card')
    const list = lookUp(this.sheet.names, name, 'sprite')
    const rect = list[(o.v ?? Math.floor(this.r() * list.length)) % list.length]
    const d = this.data
    d.iPos.push(x, y, z)
    d.iNrm.push(...(o.n ?? [0, 1, 0]))
    d.iTint.push(...rgb(o.tint ?? [1, 1, 1]))
    d.iRect.push(...rect)
    d.iMisc.push(o.pivot ?? 0, o.sway ?? 0, o.cls ?? 0.5, o.e ?? 0)
  }
}

const jitter = (c, r, k = 0.05) => {
  const v = 1 + r.range(-k, k)
  const w = r.range(-k, k) * 0.5
  return [c[0] * (v + w), c[1] * v, c[2] * (v - w)]
}

const radii = (blob) => (Array.isArray(blob.r) ? blob.r : [blob.r, blob.r, blob.r])

const CROWN = 'color inner sprite hollow density accent accentP jitter sway'.split(' ') // and of a bush
const TREE = [...CROWN, ...'h w bark trunk blobs'.split(' ')]
const PINE = 'h w color inner bark sprite'.split(' ')
const TEXTS = 'color inner sprite accent bark'.split(' ')

// Leaf cards on a cluster of ellipsoids { c: centre, r: radius or [rx, ry, rz] }, over a dark inner volume.
// Normals come from the whole crown, so light reads as volume, not noise.
export function crown(cards, kit, blobs, o = {}) {
  onlyKnown(o, CROWN, 'crown or bush option', TEXTS)
  blobs.forEach((b) => onlyNumbers([...b.c, ...radii(b)], 'A plant, [x, y, z, radius]'))
  const r = cards.r
  const base = hex(o.color ?? '#6d8a4a')
  const inner = hex(o.inner ?? '#36482f')
  const accentP = o.accent ? o.accentP ?? 0.25 : 0
  const middle = blobs.reduce((s, b) => s.map((v, i) => v + b.c[i] / blobs.length), [0, 0, 0])
  const buried = (p, own) =>
    blobs.some((b) => b !== own && Math.hypot(...p.map((v, k) => (v - b.c[k]) / radii(b)[k])) < 0.82)
  const leaf = (p, d) => {
    const out = p.map((v, k) => (v - middle[k]) * 0.42 + d[k] * 0.9)
    const l = Math.hypot(...out) || 1
    cards.add(o.sprite ?? 'leaf', ...p, {
      n: [out[0] / l, out[1] / l + 0.12, out[2] / l],
      tint: jitter(r() < accentP ? hex(o.accent) : base, r, o.jitter ?? 0.06),
      pivot: 0.5,
      sway: o.sway ?? 0.8,
    })
  }
  blobs.forEach((b) => {
    const R = radii(b)
    const core = R.map((v) => v * 0.8)
    if (!o.hollow) kit.sphere(...b.c, core, inner, { seg: 9, rings: 6, m: 'flat' })
    const n = Math.round((R[0] * R[1] + R[1] * R[2] + R[0] * R[2]) * 4.2 * (o.density ?? 5.6))
    for (let i = 0; i < n; i++) {
      const yy = 1 - (2 * (i + r())) / n
      if (yy < -0.55 && r() < 0.6) continue // few leaves underneath
      const a = i * 2.39996 + r() * 0.5
      const q = Math.sqrt(1 - yy * yy)
      const d = [Math.cos(a) * q, yy, Math.sin(a) * q]
      const p = d.map((v, k) => b.c[k] + v * R[k] * r.range(0.9, 1.06))
      if (!buried(p, b)) leaf(p, d)
    }
  })
}

// Broadleaf tree: trunk, limbs and a crown of several blobs. h height and w crown radius, in metres.
export function tree(cards, kit, x, y, z, o = {}) {
  onlyKnown(o, TREE, 'tree option', TEXTS)
  onlyNumbers([x, y, z], 'A tree, [x, y, z]')
  const { h = 5, w = 1.7, bark = '#5f4d42', trunk = 0.42, blobs: n = 6, ...leaves } = o
  const r = cards.r
  const th = h * trunk
  const lean = [r.range(-0.2, 0.2), r.range(-0.2, 0.2)]
  const mid = [x + lean[0], y + th * 0.55, z + lean[1]]
  const top = [x + lean[0] * 1.6, y + th, z + lean[1] * 1.6]
  kit.limb([x, y - 0.1, z], mid, h * 0.045 + 0.03, h * 0.036, bark, { m: 'bark' })
  kit.limb(mid, top, h * 0.036, h * 0.028, bark, { m: 'bark' })
  const blobs = [{ c: [top[0], y + h - w * 0.72, top[2]], r: [w * 0.72, w * 0.66, w * 0.72] }]
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU + r() * 0.6
    const d = w * r.range(0.52, 0.78)
    const yy = y + th + w * r.range(0.16, 0.62)
    const b = { c: [top[0] + Math.cos(a) * d, yy, top[2] + Math.sin(a) * d], r: w * r.range(0.46, 0.62) }
    blobs.push(b)
    kit.limb(
      top,
      [lerp(top[0], b.c[0], 0.8), lerp(top[1], b.c[1], 0.8), lerp(top[2], b.c[2], 0.8)],
      h * 0.02,
      h * 0.011,
      bark,
      { m: 'bark', seg: 6 },
    )
  }
  crown(cards, kit, blobs, leaves)
  return blobs
}

// Conifer: tiers of boughs round a dark cone. sprite 'snowpine' puts snow on them.
export function pine(cards, kit, x, y, z, o = {}) {
  onlyKnown(o, PINE, 'pine option', TEXTS)
  onlyNumbers([x, y, z], 'A pine, [x, y, z]')
  const r = cards.r
  const h = o.h ?? 6
  const w = o.w ?? 1.5
  const base = hex(o.color ?? '#4b6b4c')
  const name = o.sprite ?? 'pine'
  kit.limb([x, y - 0.1, z], [x, y + h * 0.9, z], h * 0.026 + 0.03, 0.03, o.bark ?? '#55443c', { m: 'bark' })
  kit.cyl(x, y + h * 0.15, z, w * 0.8, 0.02, h * 0.82, o.inner ?? '#2c3f35', { seg: 9 })
  const tiers = Math.round(h * 2.9)
  const skew = r() * TAU
  for (let i = 0; i < tiers; i++) {
    const t = i / (tiers - 1)
    const R = w * (1 - t) ** 0.82 * r.range(0.82, 1.14) + 0.05
    const yy = y + h * (0.15 + 0.83 * t)
    const n = Math.max(3, Math.round(R * 12.5))
    for (let k = 0; k < n; k++) {
      const a = skew + (k / n) * TAU + i * 1.3 + r() * 0.5
      const d = [Math.cos(a), Math.sin(a)]
      const q = R * r.range(0.8, 1.06)
      const side = (d[0] - d[1]) * 0.707 // how far the bough points to the right of the screen
      cards.add(
        bySign(Math.abs(side) > 0.6 ? side : 0, `${name}L`, name, `${name}R`),
        x + d[0] * q,
        yy - q * 0.12 + r.range(-0.12, 0.12),
        z + d[1] * q,
        {
          n: [d[0] * 0.8, 0.55, d[1] * 0.8],
          tint: jitter(base, r, 0.07).map((v) => v * (0.9 + 0.2 * t)),
          pivot: 0.7,
          sway: 0.5,
        },
      )
    }
  }
}

// Shrub of radius s in metres; takes the crown's options.
export const bush = (cards, kit, x, y, z, s, o = {}) =>
  crown(
    cards,
    kit,
    [
      { c: [x, y + s * 0.55, z], r: [s, s * 0.72, s] },
      { c: [x + s * 0.7, y + s * 0.38, z + s * 0.25], r: s * 0.55 },
      { c: [x - s * 0.55, y + s * 0.36, z + s * 0.4], r: s * 0.5 },
    ],
    { sprite: 'leafS', density: 11, sway: 0.5, ...o },
  )

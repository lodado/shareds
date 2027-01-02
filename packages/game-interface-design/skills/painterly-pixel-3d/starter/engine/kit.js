// Kitbash builder: merges primitives into one vertex-coloured mesh.
// uv is in metres so that material patterns keep one texel density everywhere.
import {
  BufferGeometry,
  Euler,
  Float32BufferAttribute,
  IcosahedronGeometry,
  Matrix4,
  Quaternion,
  ShapeUtils,
  Vector2,
  Vector3,
} from 'three'
import { lookUp, onlyKnown, onlyNumbers } from './check.js'
import { hex, rgb, TAU } from './math.js'

// The options of each call. One that belongs to another call would do nothing, so it stops the build.
const EVERY = 'm e g s' // material, emissive, gloss, pattern seed
const OPTIONS = {
  quad: 'n uv',
  box: 'skip top topM',
  rbox: 'seg rings',
  cyl: 'seg phase top open bottom facet',
  sphere: 'seg rings from to facet',
  limb: 'seg facet flat',
  extrude: 'edge',
  edge: 'color',
  sweep: 'colors',
  patch: 'size',
  rock: 'moss sx sz squash',
  sign: 'texel lift e',
}
const TEXTS = 'm skip top topM color moss'.split(' ')

const check = (call, o) => {
  const own = OPTIONS[call].split(' ')
  onlyKnown(o, call === 'sign' ? own : [...EVERY.split(' '), ...own], `${call}() option`, TEXTS)
}

// Pattern numbers in the shader's MESH_FS pass.
export const MATERIALS = {
  flat: 0,
  siding: 1,
  shingle: 2,
  brick: 3,
  plank: 4,
  floor: 5,
  sheet: 6,
  plaster: 7,
  glass: 8,
  checker: 9,
  bark: 10,
  rock: 11,
  cloth: 12,
  tile: 13,
  hazard: 14,
  snow: 16,
  goods: 18,
  thatch: 19,
  walltile: 20,
  screen: 21,
  snowtile: 22,
  rubble: 23,
}
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const unit = (a) => {
  const l = Math.hypot(...a) || 1
  return a.map((v) => v / l)
}

export class Kit {
  constructor() {
    this.pos = []
    this.nrm = []
    this.col = []
    this.uvs = []
    this.mat = []
    this.bones = []
    this.bone = 0
    this.M = new Matrix4()
    this.stack = []
    this.seed = 1
  }

  // Runs fn with a local frame moved to x, y, z and turned by ry, rx, rz (radians).
  at(x, y, z, ry, fn, rx = 0, rz = 0, s = 1) {
    // ry may be left out, for a prop that looks to +z
    onlyNumbers([x, y, z, ry ?? 0, rx, rz, ...[s].flat()], 'A prop or a frame, [x, y, z, ry, rx, rz, scale]')
    this.stack.push(this.M.clone())
    const e = new Euler(rx, ry, rz, 'YXZ')
    const q = new Quaternion().setFromEuler(e)
    const sc = Array.isArray(s) ? new Vector3(...s) : new Vector3(s, s, s)
    this.M.multiply(new Matrix4().compose(new Vector3(x, y, z), q, sc))
    fn(this)
    this.M = this.stack.pop()
    return this
  }

  rnd() {
    this.seed = (this.seed * 16807) % 2147483647
    return this.seed / 2147483647
  }

  vert([x, y, z], n, c, u, m) {
    onlyNumbers([x, y, z], 'A corner of a shape')
    const v = new Vector3(x, y, z).applyMatrix4(this.M)
    const k = new Vector3(...n).transformDirection(this.M)
    this.pos.push(v.x, v.y, v.z)
    this.nrm.push(k.x, k.y, k.z)
    this.col.push(c[0], c[1], c[2])
    this.uvs.push(u[0], u[1])
    this.mat.push(m[0], m[1], m[2], m[3])
    this.bones.push(this.bone)
  }

  // What the vertices of one call carry: pattern, emissive, gloss and seed.
  spec(call, o) {
    check(call, o)
    return [lookUp(MATERIALS, o.m ?? 'flat', 'material'), o.e ?? 0, o.g ?? 0, o.s ?? this.rnd()]
  }

  quad(a, b, c, d, color, o = {}) {
    const col = rgb(color)
    const n = o.n ?? unit(cross(sub(b, a), sub(d, a)))
    const m = o.spec ?? this.spec('quad', o) // the other calls bring theirs
    const w = Math.hypot(...sub(b, a))
    const h = Math.hypot(...sub(d, a))
    const u = o.uv ?? [
      [0, 0],
      [w, 0],
      [w, h],
      [0, h],
    ]
    const ns = Array.isArray(n[0]) ? n : [n, n, n, n]
    ;[
      [a, 0],
      [b, 1],
      [c, 2],
      [a, 0],
      [c, 2],
      [d, 3],
    ].forEach(([p, i]) => this.vert(p, ns[i], col, u[i], m))
    return this
  }

  // Centre x, z and bottom y. Skip faces with o.skip, e.g. 'b' bottom, 't' top, 'n' -z, 's' +z, 'w' -x, 'e' +x.
  box(x, y, z, w, h, d, color, o = {}) {
    const [x0, x1, y0, y1, z0, z1] = [x - w / 2, x + w / 2, y, y + h, z - d / 2, z + d / 2]
    const sp = this.spec('box', o)
    const k = o.skip ?? 'b'
    const top = o.top ?? color
    const P = { ...o, spec: sp }
    const T = o.topM ? { ...o, spec: [lookUp(MATERIALS, o.topM, 'material'), ...sp.slice(1)] } : P
    if (!k.includes('s'))
      this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], color, {
        ...P,
        uv: [
          [x0, y0],
          [x1, y0],
          [x1, y1],
          [x0, y1],
        ],
      })
    if (!k.includes('n'))
      this.quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], color, {
        ...P,
        uv: [
          [x1, y0],
          [x0, y0],
          [x0, y1],
          [x1, y1],
        ],
      })
    if (!k.includes('e'))
      this.quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], color, {
        ...P,
        uv: [
          [z1, y0],
          [z0, y0],
          [z0, y1],
          [z1, y1],
        ],
      })
    if (!k.includes('w'))
      this.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], color, {
        ...P,
        uv: [
          [z0, y0],
          [z1, y0],
          [z1, y1],
          [z0, y1],
        ],
      })
    if (!k.includes('t'))
      this.quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], top, {
        ...T,
        uv: [
          [x0, z1],
          [x1, z1],
          [x1, z0],
          [x0, z0],
        ],
      })
    if (!k.includes('b')) this.quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], color, P)
    return this
  }

  // Surface of revolution between two radii, optional caps. Axis is local y.
  cyl(x, y, z, r0, r1, h, color, o = {}) {
    const seg = o.seg ?? 10
    const sp = this.spec('cyl', o)
    const col = rgb(color)
    const top = o.top ? hex(o.top) : col
    const slope = (r0 - r1) / (h || 1)
    for (let i = 0; i < seg; i++) {
      const a = (i / seg) * TAU + (o.phase ?? 0)
      const b = ((i + 1) / seg) * TAU + (o.phase ?? 0)
      const [ca, sa, cb, sb] = [Math.cos(a), Math.sin(a), Math.cos(b), Math.sin(b)]
      const na = unit([ca, slope, sa])
      const nb = unit([cb, slope, sb])
      const mid = unit([ca + cb, slope * 2, sa + sb])
      const rr = Math.max(r0, r1)
      this.quad(
        [x + ca * r0, y, z + sa * r0],
        [x + cb * r0, y, z + sb * r0],
        [x + cb * r1, y + h, z + sb * r1],
        [x + ca * r1, y + h, z + sa * r1],
        col,
        {
          spec: sp,
          n: o.facet ? mid : [na, nb, nb, na],
          uv: [
            [a * rr, 0],
            [b * rr, 0],
            [b * rr, h],
            [a * rr, h],
          ],
        },
      )
      const fan = [
        [0, 0],
        [ca, sa],
        [cb, sb],
      ]
      const cap = (height, r, side, tint) =>
        fan.forEach(([cx, cz]) => this.vert([x + cx * r, height, z + cz * r], [0, side, 0], tint, [cx * r, cz * r], sp))
      if (!o.open && r1 >= 0.004) cap(y + h, r1, 1, top)
      if (!o.open && o.bottom && r0 >= 0.004) cap(y, r0, -1, col)
    }
    return this
  }

  sphere(x, y, z, r, color, o = {}) {
    const R = Array.isArray(r) ? r : [r, r, r]
    const [su, sv] = [o.seg ?? 10, o.rings ?? 6]
    const sp = this.spec('sphere', o)
    const col = rgb(color)
    const v0 = o.from ?? 0
    const v1 = o.to ?? 1
    const P = (i, j) => {
      const a = (i / su) * TAU
      const b = (v0 + ((v1 - v0) * j) / sv) * Math.PI
      return [Math.cos(a) * Math.sin(b), Math.cos(b), Math.sin(a) * Math.sin(b)]
    }
    for (let j = 0; j < sv; j++) {
      for (let i = 0; i < su; i++) {
        const q = [P(i, j + 1), P(i + 1, j + 1), P(i + 1, j), P(i, j)]
        const pts = q.map((d) => [x + d[0] * R[0], y + d[1] * R[1], z + d[2] * R[2]])
        const nn = q.map((d) => unit([d[0] / R[0], d[1] / R[1], d[2] / R[2]]))
        const mean = unit(nn.reduce((s, n) => s.map((v, k) => v + n[k]), [0, 0, 0]))
        this.quad(...pts, col, {
          spec: sp,
          n: o.facet ? mean : nn,
          uv: q.map((d, k) => [((i + (k === 1 || k === 2 ? 1 : 0)) / su) * TAU * R[0], d[1] * R[1]]),
        })
      }
    }
    return this
  }

  // Tapered capsule from a to b: limbs, branches, pipes.
  limb(a, b, r0, r1, color, o = {}) {
    check('limb', o)
    const { flat, ...rest } = o
    const d = sub(b, a)
    const len = Math.hypot(...d) || 1e-5
    const up = new Vector3(0, 1, 0)
    const q = new Quaternion().setFromUnitVectors(up, new Vector3(...d).normalize())
    this.stack.push(this.M.clone())
    this.M.multiply(new Matrix4().compose(new Vector3(...a), q, new Vector3(1, 1, 1)))
    const shape = { ...rest, seg: o.seg ?? 8 }
    this.cyl(0, 0, 0, r0, r1, len, color, { ...shape, open: true })
    if (!flat) {
      this.sphere(0, 0, 0, r0, color, { ...shape, rings: 3, from: 0.5, to: 1 })
      this.sphere(0, len, 0, r1, color, { ...shape, rings: 3, from: 0, to: 0.5 })
    }
    this.M = this.stack.pop()
    return this
  }

  // Rounded box centred at x, y, z.
  rbox(x, y, z, w, h, d, r, color, o = {}) {
    const [su, sv] = [o.seg ?? 16, o.rings ?? 8]
    const sp = this.spec('rbox', o)
    const col = rgb(color)
    const half = [w / 2 - r, h / 2 - r, d / 2 - r]
    const dir = (i, j) => {
      const a = ((i + 0.5) / su) * TAU
      const b = (j / sv) * Math.PI
      return [Math.cos(a) * Math.sin(b), Math.cos(b), Math.sin(a) * Math.sin(b)]
    }
    const P = (n) => n.map((v, k) => [x, y, z][k] + Math.sign(Math.abs(v) < 1e-6 ? 0 : v) * half[k] + v * r)
    for (let j = 0; j < sv; j++) {
      for (let i = 0; i < su; i++) {
        const q = [dir(i, j + 1), dir(i + 1, j + 1), dir(i + 1, j), dir(i, j)]
        const pts = q.map(P)
        const face = unit(cross(sub(pts[1], pts[0]), sub(pts[3], pts[0])))
        const big = Math.hypot(...sub(pts[1], pts[0])) > r * 1.5 || Math.hypot(...sub(pts[3], pts[0])) > r * 1.5
        this.quad(...pts, col, {
          spec: sp,
          n: big && Number.isFinite(face[0]) ? face.map((v) => -v) : q,
          uv: pts.map((p) => [p[0] + p[2], p[1]]),
        })
      }
    }
    return this
  }

  // Polygon in the xy plane pushed along z. o.edge(p, q) may return { color, m, e, g } for the side between p and q.
  extrude(poly, depth, color, o = {}) {
    const sp = this.spec('extrude', o)
    const col = rgb(color)
    const z0 = -depth / 2
    const z1 = depth / 2
    const area = poly.reduce((s, p, i) => {
      const q = poly[(i + 1) % poly.length]
      return s + p[0] * q[1] - q[0] * p[1]
    }, 0)
    const pts = area > 0 ? poly : [...poly].reverse()
    const faces = ShapeUtils.triangulateShape(
      pts.map((p) => new Vector2(...p)),
      [],
    )
    faces.forEach((f) => {
      f.forEach((i) => this.vert([pts[i][0], pts[i][1], z1], [0, 0, 1], col, pts[i], sp))
      ;[...f].reverse().forEach((i) => this.vert([pts[i][0], pts[i][1], z0], [0, 0, -1], col, pts[i], sp))
    })
    pts.forEach((p, i) => {
      const q = pts[(i + 1) % pts.length]
      const e = o.edge?.(p, q) ?? {}
      const n = unit([q[1] - p[1], p[0] - q[0], 0])
      this.quad([p[0], p[1], z1], [p[0], p[1], z0], [q[0], q[1], z0], [q[0], q[1], z1], e.color ?? col, {
        n,
        spec: Object.keys(e).length > 0 ? this.spec('edge', e) : sp,
        uv: [
          [z1, 0],
          [z0, 0],
          [z0, Math.hypot(q[0] - p[0], q[1] - p[1])],
          [z1, Math.hypot(q[0] - p[0], q[1] - p[1])],
        ],
      })
    })
    return this
  }

  // Section of [lateral, height] points swept along a path of [x, y, z]; rails, kerbs, pipes.
  sweep(path, section, color, o = {}) {
    const sp = this.spec('sweep', o)
    const frame = path.map((p, i) => {
      const a = path[Math.max(0, i - 1)]
      const b = path[Math.min(path.length - 1, i + 1)]
      const t = unit([b[0] - a[0], 0, b[2] - a[2]])
      return [p, [-t[2], 0, t[0]]]
    })
    let run = 0
    for (let i = 0; i < path.length - 1; i++) {
      const [[p, s], [q, r]] = [frame[i], frame[i + 1]]
      const len = Math.hypot(...sub(q, p))
      let side = 0
      for (let k = 0; k < section.length - 1; k++) {
        const at = (c, lat, [l, h]) => [c[0] + lat[0] * l, c[1] + h, c[2] + lat[2] * l]
        const wide = Math.hypot(section[k + 1][0] - section[k][0], section[k + 1][1] - section[k][1])
        const c = o.colors?.[k] ?? color
        this.quad(at(p, s, section[k]), at(q, r, section[k]), at(q, r, section[k + 1]), at(p, s, section[k + 1]), c, {
          spec: sp,
          uv: [
            [run, side],
            [run + len, side],
            [run + len, side + wide],
            [run, side + wide],
          ],
        })
        side += wide
      }
      run += len
    }
    return this
  }

  // Parametric patch fn(u, v) -> [x, y, z], uv given in metres by o.size.
  patch(fn, nu, nv, color, o = {}) {
    const sp = this.spec('patch', o)
    const [sx, sy] = o.size ?? [1, 1]
    for (let j = 0; j < nv; j++) {
      for (let i = 0; i < nu; i++) {
        const [u0, u1, v0, v1] = [i / nu, (i + 1) / nu, j / nv, (j + 1) / nv]
        this.quad(fn(u0, v0), fn(u1, v0), fn(u1, v1), fn(u0, v1), color, {
          spec: sp,
          uv: [
            [u0 * sx, v0 * sy],
            [u1 * sx, v0 * sy],
            [u1 * sx, v1 * sy],
            [u0 * sx, v1 * sy],
          ],
        })
      }
    }
    return this
  }

  // Pixel lettering and pictograms: one character of rows is one texel, runs are merged into strips.
  // o is the top-left corner, right and up are unit vectors on the wall. colors gives each character its colour, or is
  // the one colour of '#'; '.' stays empty.
  // opt: texel [width, height] in metres, lift off the wall in metres, e emissive.
  sign(rows, o, right, up, colors, opt = {}) {
    check('sign', opt)
    const inks = typeof colors === 'string' ? { '#': colors } : colors
    const [tw, th] = opt.texel ?? [1 / 24, 1 / 29.394]
    const n = cross(right, up)
    const at = (i, j) => o.map((v, k) => v + right[k] * i * tw - up[k] * j * th + n[k] * (opt.lift ?? 0.02))
    rows.forEach((row, j) => {
      let i = 0
      while (i < row.length) {
        const ch = row[i]
        let e = i + 1
        while (e < row.length && row[e] === ch) e++
        if (ch !== '.') {
          const ink = lookUp(inks, ch, 'sign character')
          this.quad(at(i, j + 1), at(e, j + 1), at(e, j), at(i, j), ink, { e: opt.e ?? 0, n, m: 'flat' })
        }
        i = e
      }
    })
    return this
  }

  // Faceted boulder; squash flattens it, moss tints the upward faces.
  rock(x, y, z, r, color, o = {}) {
    const g = new IcosahedronGeometry(1, 1)
    const p = g.attributes.position
    const sp = this.spec('rock', { m: 'rock', ...o })
    const base = rgb(color)
    const moss = o.moss ? hex(o.moss) : null
    const s0 = Math.floor(this.rnd() * 1000)
    const jit = (a, b, c) => {
      const h = Math.sin(a * 12.99 + b * 78.23 + c * 37.72 + s0) * 43758.5453
      return 0.74 + 0.42 * (h - Math.floor(h))
    }
    const at = (i) => {
      const v = [p.getX(i), p.getY(i), p.getZ(i)]
      const k = jit(...v.map((n) => Math.round(n * 50) / 50)) * r
      return [x + v[0] * k * (o.sx ?? 1), y + Math.max(v[1], -0.2) * k * (o.squash ?? 0.75), z + v[2] * k * (o.sz ?? 1)]
    }
    for (let i = 0; i < p.count; i += 3) {
      const t = [at(i), at(i + 1), at(i + 2)]
      const n = unit(cross(sub(t[1], t[0]), sub(t[2], t[0])))
      const c = moss && n[1] > 0.72 ? moss : base
      t.forEach((v) => this.vert(v, n, c, [v[0] + v[2], v[1]], sp))
    }
    g.dispose()
    return this
  }

  geometry() {
    const g = new BufferGeometry()
    g.setAttribute('position', new Float32BufferAttribute(this.pos, 3))
    g.setAttribute('normal', new Float32BufferAttribute(this.nrm, 3))
    g.setAttribute('color', new Float32BufferAttribute(this.col, 3))
    g.setAttribute('uv', new Float32BufferAttribute(this.uvs, 2))
    g.setAttribute('mat', new Float32BufferAttribute(this.mat, 4))
    g.setAttribute('bone', new Float32BufferAttribute(this.bones, 1))
    return g
  }
}

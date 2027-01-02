// Deterministic helpers shared by every scene recipe. Same seed, same picture.
export const TAU = Math.PI * 2
export const RAD = Math.PI / 180
export const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x))
export const lerp = (a, b, t) => a + (b - a) * t
export const modulo = (x, n) => ((x % n) + n) % n // the rest from 0 to n, for an x below zero too
export const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a))
  return t * t * (3 - 2 * t)
}

export function rng(seed) {
  let s = seed >>> 0
  const r = () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  r.range = (a, b) => a + (b - a) * r()
  r.int = (a, b) => Math.floor(a + (b - a + 1) * r())
  r.pick = (list) => list[Math.floor(r() * list.length)]
  return r
}

// A number from 0 to 1 for two whole numbers, always the same one.
export const hash = (x, y) => {
  let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263)
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

export function vnoise(x, y) {
  const xi = Math.floor(x)
  const yi = Math.floor(y)
  const fx = x - xi
  const fy = y - yi
  const ux = fx * fx * (3 - 2 * fx)
  const uy = fy * fy * (3 - 2 * fy)
  return lerp(lerp(hash(xi, yi), hash(xi + 1, yi), ux), lerp(hash(xi, yi + 1), hash(xi + 1, yi + 1), ux), uy)
}

export function fbm(x, y, oct = 4) {
  let a = 0.5
  let s = 0
  let n = 0
  for (let i = 0; i < oct; i++) {
    s += a * vnoise(x, y)
    n += a
    a *= 0.5
    x = x * 2.03 + 17.1
    y = y * 2.03 + 9.2
  }
  return s / n
}

// Catmull-Rom through control points, resampled to a polyline.
export function spline(points, perSegment = 12) {
  const out = []
  const P = (i) => points[clamp(i, 0, points.length - 1)]
  for (let i = 0; i < points.length - 1; i++) {
    const [p0, p1, p2, p3] = [P(i - 1), P(i), P(i + 1), P(i + 2)]
    for (let k = 0; k < perSegment; k++) {
      const t = k / perSegment
      out.push(
        p1.map(
          (_, a) =>
            0.5 *
            (2 * p1[a] +
              (p2[a] - p0[a]) * t +
              (2 * p0[a] - 5 * p1[a] + 4 * p2[a] - p3[a]) * t * t +
              (3 * p1[a] - p0[a] - 3 * p2[a] + p3[a]) * t * t * t),
        ),
      )
    }
  }
  out.push(points[points.length - 1])
  return out
}

// Nearest point on a polyline of [x, z]: distance d, side (1 or -1) and the tangent there.
export function nearest(line, x, z) {
  let [best, at] = [Infinity, 0]
  for (let i = 0; i < line.length - 1; i++) {
    const a = line[i]
    const dx = line[i + 1][0] - a[0]
    const dz = line[i + 1][1] - a[1]
    const t = clamp(((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1e-12))
    const ex = x - a[0] - dx * t
    const ez = z - a[1] - dz * t
    const d = ex * ex + ez * ez
    if (d < best) [best, at] = [d, i]
  }
  const [a, b] = [line[at], line[at + 1]]
  const [dx, dz] = [b[0] - a[0], b[1] - a[1]]
  const len = Math.hypot(dx, dz) || 1e-6
  return { d: Math.sqrt(best), side: Math.sign(dx * (z - a[1]) - dz * (x - a[0])) || 1, tx: dx / len, tz: dz / len }
}

// Signed distance to an axis-aligned rectangle; negative inside. Curried, so a footprint can be named once.
export const rectSdf = (x0, x1, z0, z1) => (x, z) => Math.max(x0 - x, x - x1, z0 - z, z - z1)

// Signed distance to a convex or concave polygon of [x, z]; negative inside.
export function polySdf(poly, x, z) {
  let d = 1e9
  let inside = false
  for (let i = 0; i < poly.length; i++) {
    const [ax, az] = poly[i]
    const [bx, bz] = poly.at(i - 1)
    const ex = bx - ax
    const ez = bz - az
    const t = clamp(((x - ax) * ex + (z - az) * ez) / (ex * ex + ez * ez || 1e-12)) // an outline may repeat a point
    d = Math.min(d, Math.hypot(x - ax - ex * t, z - az - ez * t))
    if (az > z !== bz > z && x < ((bx - ax) * (z - az)) / (bz - az) + ax) inside = !inside
  }
  return inside ? -d : d
}

// '#rrggbb' to [r, g, b] in 0..1, still sRGB.
export const hex = (h) => {
  if (!/^#[\da-f]{6}$/i.test(h)) throw new Error(`Colours are written '#rrggbb', not ${JSON.stringify(h)}`)
  const n = Number.parseInt(h.slice(1), 16)
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]
}
// A colour that may be [r, g, b] already, each from 0 to 1.
export const rgb = (color) => (Array.isArray(color) ? color : hex(color))
export const toLinear = (c) => c.map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))

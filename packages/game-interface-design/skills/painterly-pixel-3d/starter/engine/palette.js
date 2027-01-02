// Palette lookup: a 32-step colour cube in which every cell holds the closest palette entry in OKLab.
import { hex, toLinear } from './math.js'

const STEPS = 32
const HUE = 5.3 // hue counts more than lightness: greys must not borrow a blue

function oklab(srgb) {
  const [r, g, b] = toLinear(srgb)
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ]
}

function closest(entries, lab) {
  let best = entries[0]
  let least = Infinity
  entries.forEach((entry) => {
    const [l, a, b] = entry.lab
    const distance = (lab[0] - l) ** 2 + ((lab[1] - a) ** 2 + (lab[2] - b) ** 2) * HUE
    if (distance < least) {
      least = distance
      best = entry
    }
  })
  return best
}

// RGBA bytes of a 1024 x 32 texture: red runs inside a tile, green down the tile, blue from tile to tile.
export function paletteCube(palette) {
  const entries = palette.map((name) => ({ bytes: hex(name).map((v) => Math.round(v * 255)), lab: oklab(hex(name)) }))
  const last = STEPS - 1
  const data = new Uint8Array(STEPS ** 3 * 4)
  for (let cell = 0; cell < STEPS ** 3; cell++) {
    const red = cell % STEPS
    const blue = Math.floor(cell / STEPS) % STEPS
    const green = Math.floor(cell / STEPS ** 2)
    data.set([...closest(entries, oklab([red / last, green / last, blue / last])).bytes, 255], cell * 4)
  }
  return { data, width: STEPS ** 2, height: STEPS }
}

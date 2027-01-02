// Sign lettering drawn by hand on a 20-texel grid: the glyph's width, then its strokes [x, y, w, h], y down.
// Strokes three texels thick survive the camera angle; thinner ones break up.
import { lookUp } from './check.js'

const G = {
  편: [
    18,
    [0, 1, 12, 3],
    [2, 4, 3, 5],
    [7, 4, 3, 5],
    [0, 9, 12, 3],
    [15, 0, 3, 14],
    [12, 3, 3, 2],
    [12, 8, 3, 2],
    [4, 14, 3, 5],
    [4, 17, 14, 3],
  ],
  의: [18, [3, 0, 6, 3], [0, 3, 3, 5], [9, 3, 3, 5], [3, 8, 6, 3], [0, 14, 13, 3], [15, 0, 3, 20]],
  점: [
    18,
    [0, 1, 12, 3],
    [5, 4, 3, 3],
    [2, 6, 4, 3],
    [0, 8, 3, 3],
    [7, 6, 4, 3],
    [9, 8, 3, 3],
    [15, 0, 3, 12],
    [12, 4, 3, 3],
    [3, 13, 15, 2],
    [3, 18, 15, 2],
    [3, 13, 3, 7],
    [15, 13, 3, 7],
  ],
  분: [
    18,
    [2, 0, 3, 9],
    [13, 0, 3, 9],
    [2, 3, 14, 2],
    [2, 7, 14, 2],
    [0, 10, 18, 3],
    [8, 12, 3, 4],
    [3, 14, 3, 6],
    [3, 17, 13, 3],
  ],
  식: [
    18,
    [5, 0, 3, 4],
    [3, 3, 4, 3],
    [7, 4, 3, 3],
    [1, 6, 3, 4],
    [9, 6, 4, 4],
    [15, 0, 3, 12],
    [3, 13, 15, 3],
    [15, 13, 3, 7],
  ],
  2: [10, [0, 1, 10, 3], [7, 3, 3, 6], [0, 8, 10, 3], [0, 10, 3, 7], [0, 16, 10, 3]],
  4: [11, [0, 1, 3, 11], [0, 10, 11, 3], [6, 6, 3, 13]],
  달: [
    19,
    [1, 0, 10, 2],
    [1, 0, 3, 7],
    [1, 6, 10, 2],
    [14, 0, 3, 8],
    [16, 3, 3, 2],
    [3, 9, 14, 2],
    [14, 9, 3, 5],
    [3, 13, 14, 2],
    [3, 13, 3, 7],
    [3, 18, 14, 2],
  ],
  빛: [
    18,
    [1, 0, 3, 9],
    [8, 0, 3, 9],
    [1, 3, 10, 2],
    [1, 7, 10, 2],
    [14, 0, 3, 10],
    [5, 11, 8, 2],
    [3, 14, 12, 2],
    [8, 15, 3, 2],
    [5, 16, 4, 2],
    [3, 18, 3, 2],
    [10, 16, 4, 2],
    [13, 18, 3, 2],
  ],
  ' ': [6],
}

// Rows of '#' and '.' for kit.sign(). A character without strokes above stops the build: draw it there first.
export function lettering(text, gap = 3) {
  const rows = Array.from({ length: 20 }, () => [])
  let x = 0
  ;[...text].forEach((ch) => {
    const [w, ...strokes] = lookUp(G, ch, 'glyph')
    strokes.forEach(([left, top, width, height]) => {
      for (let j = top; j < top + height; j++) {
        for (let i = left; i < left + width; i++) rows[j][x + i] = '#'
      }
    })
    x += w + gap
  })
  return rows.map((row) => Array.from({ length: x - gap }, (_, i) => row[i] ?? '.').join(''))
}

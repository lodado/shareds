// node scripts/check.mjs <scene> [--t 3] [--out shots]
// Everything a scene has to pass, in one go. A tool judges the contacts, the measurements and whether the recipe draws
// the same picture twice; exits 1 when one of them fails. The rest needs an eye, for which it writes two sheets:
//   <scene>-sheet.png     the frame and its lighting at 1:1, four seconds, four angles, the layers, a thumbnail
//   <scene>-figures.png   every figure, four times enlarged
import process from 'node:process'
import { parseArgs } from 'node:util'
import { visit } from './browser.mjs'
import { numbers, sceneName, text } from './options.mjs'
import { runNode, runPython } from './run.mjs'
import { saveIn } from './save.mjs'

const { values: o, positionals } = parseArgs({
  allowPositionals: true,
  options: { t: text('3'), out: text('shots') },
})
const scene = sceneName(positionals)
const [t] = numbers('t', o.t, { count: 1 })

// Runs inside the page.
async function draw({ scene, t, size: [w, h] }) {
  const [{ createEngine, View }, { default: recipe }] = await Promise.all([
    import('/engine/renderer.js'),
    import(`/scenes/${scene}.js`),
  ])
  const engine = await createEngine()
  const view = new View(engine, recipe)
  const paper = (width, height) => {
    const canvas = Object.assign(document.createElement('canvas'), { width, height })
    return { canvas, context: canvas.getContext('2d', { willReadFrequently: true }) }
  }
  const shoot = (options, from = view) => {
    const { canvas, context } = paper(w, h)
    context.drawImage(from.render(options.t ?? t, { w, h, ...options }), 0, 0)
    return { canvas, pixels: () => context.getImageData(0, 0, w, h).data }
  }

  // Rows of labelled tiles. A tile shows a box of one picture at a size.
  const sheet = (rows) => {
    const [gap, line] = [8, 16]
    const width = (row) => row.reduce((sum, { size }) => sum + size[0] + gap, gap)
    const height = (row) => Math.max(...row.map(({ size }) => size[1])) + line + gap
    const { canvas, context } = paper(
      Math.max(...rows.map(width)),
      rows.map(height).reduce((a, b) => a + b, gap),
    )
    context.fillStyle = '#1b1e22'
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.fillStyle = '#d6dae0'
    context.font = '12px sans-serif'
    rows.reduce((y, row) => {
      row.reduce((x, { label, from, box = [0, 0, w, h], size }) => {
        context.fillText(label, x, y + line - 4)
        context.imageSmoothingEnabled = size[0] < box[2]
        context.imageSmoothingQuality = 'high'
        context.drawImage(from.canvas, ...box, x, y + line, ...size)
        return x + size[0] + gap
      }, gap)
      return y + height(row)
    }, gap)
    return canvas.toDataURL()
  }

  const frame = shoot({})
  const ids = shoot({ view: 5 })
  const full = [w, h]
  const small = [Math.floor(w / 2) - 4, Math.round(h / 2) - 2]
  const layer = (label, view) => ({ label, from: shoot({ view }), size: small })
  const overview = sheet([
    [
      { label: `${scene} at ${t} s`, from: frame, size: full },
      { ...layer('lighting', 3), size: full },
    ],
    [0, 5, 10, 15].map((at) => ({ label: `${at} s`, from: shoot({ t: at }), size: small })),
    [-30, -15, 15, 30].map((turn) => ({ label: `${turn}°`, from: shoot({ turn }), size: small })),
    [
      layer('geometry', 1),
      layer('albedo', 2),
      layer('depth', 4),
      { label: 'thumbnail', from: frame, size: [w / 4, h / 4] },
    ],
  ])

  // Every grey of the id layer is one figure: where it is, and how high
  const marks = new Map()
  const grey = ids.pixels()
  for (let i = 0; i < grey.length; i += 4) {
    if (grey[i] === 0) continue
    const [x, y] = [(i / 4) % w, Math.floor(i / 4 / w)]
    const mark = marks.get(grey[i]) ?? { count: 0, x: 0, y: 0, top: y, bottom: y }
    marks.set(grey[i], { count: mark.count + 1, x: mark.x + x, y: mark.y + y, top: mark.top, bottom: y })
  }
  const portraits = [...marks.values()]
    .map(({ count, x, y, top, bottom }) => {
      const [cx, cy] = [Math.floor(x / count), Math.floor(y / count)]
      const zoom = Math.max(1, Math.min(4, Math.floor(288 / (bottom - top + 9))))
      const box = [Math.floor(316 / zoom), Math.floor(288 / zoom)]
      const corner = [cx - box[0] / 2, (top + bottom - box[1]) / 2].map(Math.round)
      const inside = corner.map((at, i) => Math.max(0, Math.min(full[i] - box[i], at)))
      return {
        label: `at ${cx},${cy}`,
        from: frame,
        box: [...inside, ...box],
        size: box.map((side) => side * zoom),
        cx,
      }
    })
    .sort((a, b) => a.cx - b.cx)
  const rows = Array.from({ length: Math.ceil(portraits.length / 4) }, (_, i) => portraits.slice(i * 4, i * 4 + 4))

  const first = frame.pixels()
  const again = shoot({}, new View(engine, recipe)).pixels() // last: a recipe may keep its lamps in variables
  return {
    frame: frame.canvas.toDataURL(),
    ids: ids.canvas.toDataURL(),
    overview,
    figures: rows.length > 0 ? sheet(rows) : null,
    different: first.reduce((sum, value, i) => sum + (value === again[i] ? 0 : 1), 0),
  }
}

const save = saveIn(o.out)
const files = []
await visit('/scripts/frame.html', {}, async (page) => {
  const made = await page.evaluate(`(${draw})(${JSON.stringify({ scene, t, size: [640, 360] })})`)
  files.push(save(`${scene}-t${t}`, made.frame), save(`${scene}-t${t}-ids`, made.ids))
  save(`${scene}-sheet`, made.overview)
  if (made.figures) save(`${scene}-figures`, made.figures)
  if (made.different > 0) process.exitCode = 1
  const wrong = `FAIL, ${made.different} values differ: a recipe may depend on t and rng(seed) alone`
  console.log('built twice:', made.different === 0 ? 'PASS, the same picture' : wrong)
})
const [frame, ids] = files
const failed = [runNode('audit.mjs', [scene]), runPython('measure.py', [frame, '--ids', ids, '--check'])]
if (failed.some(Boolean)) process.exitCode = 1

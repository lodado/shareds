// node scripts/check.mjs <scene> [--t 3] [--software] [--out shots]
// Everything a scene has to pass, in one go. A tool judges the contacts, the measurements and whether the same second
// always gives the same picture; exits 1 when one of them fails. The rest needs an eye, for which it writes two sheets:
//   <scene>-sheet.png     the frame and its lighting at 1:1, four seconds, four angles, the layers, the blocks that are
//                         too busy to rest the eye (the calm ones are covered), a thumbnail
//   <scene>-figures.png   every figure in the picture, four times enlarged
import { rmSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { parseArgs } from 'node:util'
import { visit } from './browser.mjs'
import { inspect } from './inspect.mjs'
import { flag, numbers, sceneName, text } from './options.mjs'
import { runPython } from './run.mjs'
import { saveIn } from './save.mjs'

const { values: o, positionals } = parseArgs({
  allowPositionals: true,
  options: { t: text('3'), software: flag, out: text('shots') },
})
const scene = sceneName(positionals)
const [t] = numbers('t', o.t, { count: 1 })

// Runs inside the page.
async function draw({ scene, t, size: [w, h] }) {
  const [{ createEngine, View }, { default: recipe }, { default: afresh }] = await Promise.all([
    import('/engine/renderer.js'),
    import(`/scenes/${scene}.js`),
    import(`/scenes/${scene}.js?afresh`), // the same file, run once more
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
    const tall = rows.reduce((sum, row) => sum + height(row), gap)
    const { canvas, context } = paper(Math.max(...rows.map(width)), tall)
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

  // BLOCK, CALM and LUMA of measure.py
  const busy = () => {
    const { canvas, context } = paper(w, h)
    context.drawImage(frame.canvas, 0, 0)
    context.fillStyle = '#1b1e22'
    for (let y = 0; y + 16 <= h; y += 16) {
      for (let x = 0; x + 16 <= w; x += 16) {
        const { data } = context.getImageData(x, y, 16, 16)
        const luma = Array.from({ length: 256 }, (_, i) => i * 4).map(
          (i) => data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114,
        )
        const mean = luma.reduce((a, b) => a + b) / 256
        if (luma.reduce((sum, v) => sum + (v - mean) ** 2, 0) / 256 < 12 ** 2) context.fillRect(x, y, 16, 16)
      }
    }
    return { canvas }
  }
  const overview = sheet([
    [
      { label: `${scene} at ${t} s`, from: frame, size: full },
      { ...layer('lighting', 3), size: full },
    ],
    [0, 5, 10, 15].map((at) => ({ label: `${at} s`, from: shoot({ t: at }), size: small })),
    [-30, -15, 15, 30].map((turn) => ({ label: `${turn}°`, from: shoot({ turn }), size: small })),
    [layer('geometry', 1), layer('albedo', 2), layer('depth', 4), { label: 'busy blocks', from: busy(), size: small }],
    [{ label: 'thumbnail', from: frame, size: [w / 4, h / 4] }],
  ])

  // Every grey of the id layer is one figure: where it is, and how high
  const { actors } = view.stage
  const title = (i) => `#${i + 1} ${actors[i].pose}`
  const marks = new Map()
  const grey = ids.pixels()
  for (let i = 0; i < grey.length; i += 4) {
    if (grey[i] === 0) continue
    const [who, x, y] = [Math.round((grey[i] * 64) / 255) - 1, (i / 4) % w, Math.floor(i / 4 / w)]
    const mark = marks.get(who) ?? { count: 0, x: 0, y: 0, top: y }
    marks.set(who, { count: mark.count + 1, x: mark.x + x, y: mark.y + y, top: mark.top, bottom: y })
  }
  const portraits = [...marks]
    .map(([who, { count, x, y, top, bottom }]) => {
      const [cx, cy] = [Math.floor(x / count), Math.floor(y / count)]
      const zoom = Math.max(1, Math.min(4, Math.floor(288 / (bottom - top + 9))))
      const box = [Math.floor(316 / zoom), Math.floor(288 / zoom)]
      const corner = [cx - box[0] / 2, (top + bottom - box[1]) / 2].map(Math.round)
      const inside = corner.map((at, i) => Math.max(0, Math.min(full[i] - box[i], at)))
      const size = box.map((side) => side * zoom)
      return { label: `${title(who)} at ${cx},${cy}`, from: frame, box: [...inside, ...box], size, cx }
    })
    .sort((a, b) => a.cx - b.cx)
  const rows = Array.from({ length: Math.ceil(portraits.length / 4) }, (_, i) => portraits.slice(i * 4, i * 4 + 4))

  const first = frame.pixels()
  const changed = (other) => other.pixels().some((value, i) => value !== first[i])
  return {
    frame: frame.canvas.toDataURL(),
    ids: ids.canvas.toDataURL(),
    overview,
    figures: rows.length > 0 ? sheet(rows) : null,
    absent: actors.flatMap((_, i) => (marks.has(i) ? [] : [title(i)])),
    redrawn: changed(shoot({})),
    // Last: a recipe may keep its lamps in variables, which now belong to another view
    rebuilt: [recipe, afresh].some((once) => changed(shoot({}, new View(engine, once)))),
  }
}

// First without a browser, which would not say in which line a mistake is
if ((await inspect(scene)) > 0) process.exitCode = 1

const save = saveIn(o.out)
const files = []
await visit('/scripts/frame.html', { software: o.software }, async (page) => {
  const made = await page.evaluate(`(${draw})(${JSON.stringify({ scene, t, size: [640, 360] })})`)
  files.push(save(`${scene}-t${t}`, made.frame), save(`${scene}-t${t}-ids`, made.ids))
  save(`${scene}-sheet`, made.overview)
  if (made.figures) save(`${scene}-figures`, made.figures)
  else rmSync(path.join(o.out, `${scene}-figures.png`), { force: true }) // the one of an earlier run
  if (made.absent.length > 0) console.log(`not in the picture at ${t} s: ${made.absent.join(', ')}`)
  const varies = ['redrawn', 'rebuilt'].filter((how) => made[how])
  if (varies.length > 0) process.exitCode = 1
  const wrong = `FAIL when ${varies.join(' and ')}: a picture may depend on the second and on rng(seed) alone`
  console.log('same picture:', varies.length === 0 ? 'PASS, drawn twice and built twice' : wrong)
})
const [frame, ids] = files
if (runPython('measure.py', [frame, '--ids', ids, '--check']) !== 0) process.exitCode = 1

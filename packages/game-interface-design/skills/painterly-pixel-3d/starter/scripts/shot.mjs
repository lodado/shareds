// node scripts/shot.mjs <scene> [--t 3,20] [--turn=-18,0,18] [--view final,ids] [--zoom 3] [--crop x,y,w,h]
//                               [--size 640x360] [--bench] [--software] [--out shots]
// Writes one PNG per second, turn and view, at the internal resolution. Views: final, raw (no palette), geometry,
// albedo, lighting, depth, ids. --zoom adds an enlarged copy to look at, of the --crop part when one is given.
// Exits 1 when the page logs a warning or an error.
import { Buffer } from 'node:buffer'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { visit } from './browser.mjs'
import { ROOT } from './serve.mjs'

const VIEWS = ['final', 'geometry', 'albedo', 'lighting', 'depth', 'ids']
const text = (value) => ({ type: 'string', default: value })
const flag = { type: 'boolean', default: false }
const { values: o, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    t: text('3'),
    turn: text('0'),
    view: text('final'),
    size: text('640x360'),
    zoom: text('0'),
    crop: text(''),
    out: text('shots'),
    bench: flag,
    software: flag,
  },
})
const scene = positionals[0] ?? 'rainy-alley'
const numbers = (list, by = ',') => (list ? list.split(by).map(Number) : [])

// Runs inside the page.
async function draw({ scene, frames, size: [w, h], zoom, crop, bench }) {
  const [{ createEngine, View }, { default: recipe }] = await Promise.all([
    import('/engine/renderer.js'),
    import(`/scenes/${scene}.js`),
  ])
  const engine = await createEngine()
  const gl = engine.renderer.getContext()
  const gpu = gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info')?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER)
  const begin = performance.now()
  const view = new View(engine, recipe)
  const enlarge = (source) => {
    const [x, y, width, height] = crop.length === 4 ? crop : [0, 0, w, h]
    const copy = document.createElement('canvas')
    copy.width = width * zoom
    copy.height = height * zoom
    const context = copy.getContext('2d')
    context.imageSmoothingEnabled = false
    context.drawImage(source, x, y, width, height, 0, 0, copy.width, copy.height)
    return copy.toDataURL()
  }
  const images = frames.map(({ name, t, turn, layer, noLut }) => {
    const canvas = view.render(t, { turn, view: layer, noLut, w, h })
    return { name, image: canvas.toDataURL(), large: zoom > 0 ? enlarge(canvas) : null }
  })
  const build = performance.now() - begin
  const start = performance.now()
  for (let i = 0; i < bench; i++) {
    view.render(3 + i / 12, { w, h })
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4)) // waits for the GPU
  }
  const ms = bench > 0 ? ((performance.now() - start) / bench).toFixed(1) : null
  const { triangles, stage } = view
  return {
    images,
    build: Math.round(build),
    ms,
    triangles,
    cards: stage.cards.count,
    gpu,
  }
}

const views = o.view.split(',')
const unknown = views.filter((view) => view !== 'raw' && !VIEWS.includes(view))
if (unknown.length > 0) throw new Error(`Unknown view ${unknown.join(', ')}. Known: ${VIEWS.join(', ')}, raw`)
if (!existsSync(path.join(ROOT, 'scenes', `${scene}.js`))) throw new Error(`There is no scenes/${scene}.js`)
const label = (t, turn, view) =>
  [scene, `t${t}`, turn !== 0 && `turn${turn}`, view !== 'final' && view].filter(Boolean).join('-')
const frames = numbers(o.t).flatMap((t) =>
  numbers(o.turn).flatMap((turn) =>
    views.map((view) => ({
      name: label(t, turn, view),
      t,
      turn,
      layer: view === 'raw' ? 0 : VIEWS.indexOf(view),
      noLut: view === 'raw',
    })),
  ),
)
const job = {
  scene,
  frames,
  size: numbers(o.size, 'x'),
  zoom: Number(o.zoom),
  crop: numbers(o.crop),
  bench: o.bench ? 40 : 0,
}

mkdirSync(o.out, { recursive: true })
const save = (name, image) => {
  const file = path.join(o.out, `${name}.png`)
  writeFileSync(file, Buffer.from(image.split(',')[1], 'base64'))
  console.log(file)
}
await visit('/scripts/frame.html', { software: o.software }, async (page) => {
  const made = await page.evaluate(`(${draw})(${JSON.stringify(job)})`)
  made.images.forEach(({ name, image, large }) => {
    save(name, image)
    if (large) save(`${name}-x${o.zoom}`, large)
  })
  const speed = made.ms ? `, ${made.ms} ms per frame` : ''
  console.log(`${made.triangles} triangles, ${made.cards} cards, built in ${made.build} ms${speed}, on ${made.gpu}`)
})

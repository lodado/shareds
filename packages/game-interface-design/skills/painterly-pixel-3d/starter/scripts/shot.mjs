// node scripts/shot.mjs <scene> [--t 3,20] [--turn=-18,0,18] [--view final,ids] [--zoom 3] [--crop x,y,w,h]
//                               [--size 640x360] [--bench] [--software] [--out shots]
// Writes one PNG per second, turn and view, at the internal resolution. Views: final, raw (no palette), geometry,
// albedo, lighting, depth, ids. --zoom adds an enlarged copy to look at, of the --crop part when one is given.
// Exits 1 when the page logs a warning or an error.
import { Buffer } from 'node:buffer'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { visit } from './browser.mjs'
import { flag, numbers, sceneName, text } from './options.mjs'

const VIEWS = ['final', 'geometry', 'albedo', 'lighting', 'depth', 'ids']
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
const scene = sceneName(positionals)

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
    const [x, y, width, height] = crop ?? [0, 0, w, h]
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
const label = (t, turn, view) =>
  [scene, `t${t}`, turn !== 0 && `turn${turn}`, view !== 'final' && view].filter(Boolean).join('-')
const frames = numbers('t', o.t).flatMap((t) =>
  numbers('turn', o.turn).flatMap((turn) =>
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
  size: numbers('size', o.size, { by: 'x', count: 2 }),
  zoom: numbers('zoom', o.zoom, { count: 1 })[0],
  crop: o.crop ? numbers('crop', o.crop, { count: 4 }) : null,
  bench: o.bench ? 40 : 0,
}
if (job.crop) {
  const [x, y, w, h] = job.crop
  if (job.zoom === 0) throw new Error('--crop names the part that --zoom enlarges: give both')
  if (Math.min(x, y) < 0 || x + w > job.size[0] || y + h > job.size[1])
    throw new Error(`--crop ${o.crop} leaves the picture of ${o.size}`)
}

mkdirSync(o.out, { recursive: true })
const save = (name, image) => {
  const file = path.join(o.out, `${name}.png`)
  const bytes = Buffer.from(image.split(',')[1], 'base64')
  if (bytes.length === 0) throw new Error(`${file} came out empty: no browser draws that size`)
  writeFileSync(file, bytes)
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

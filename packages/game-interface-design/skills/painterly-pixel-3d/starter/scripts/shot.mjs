// node scripts/shot.mjs <scene> [--t 3,20] [--turn=-18,0,18] [--view final,ids] [--zoom 3] [--crop x,y,w,h]
//                               [--size 640x360] [--bench] [--software] [--out shots]
// Writes one PNG per second, turn and view, at the internal resolution. Views: final, raw (no palette), geometry,
// albedo, lighting, depth, ids. --zoom adds a copy to look at, of the --crop part when one is given: 4 enlarges, .25
// makes the thumbnail. --bench times 40 frames.
// Exits 1 when the page logs a warning or an error.
import { parseArgs } from 'node:util'
import { visit } from './browser.mjs'
import { flag, numbers, sceneName, text } from './options.mjs'
import { saveIn } from './save.mjs'

const VIEWS = ['final', 'geometry', 'albedo', 'lighting', 'depth', 'ids']
const { values: o, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    t: text('3'),
    turn: text('0'),
    view: text('final'),
    size: text('640x360'),
    zoom: text(''),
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
  const resize = (source) => {
    const [x, y, width, height] = crop ?? [0, 0, w, h]
    const copy = document.createElement('canvas')
    copy.width = width * zoom
    copy.height = height * zoom
    const context = copy.getContext('2d')
    context.imageSmoothingEnabled = zoom < 1
    context.imageSmoothingQuality = 'high'
    context.drawImage(source, x, y, width, height, 0, 0, copy.width, copy.height)
    return copy.toDataURL()
  }
  const images = frames.map(({ name, t, turn, layer, noLut }) => {
    const canvas = view.render(t, { turn, view: layer, noLut, w, h })
    return { name, image: canvas.toDataURL(), copy: zoom > 0 ? resize(canvas) : null }
  })
  const build = performance.now() - begin
  const { info } = engine.renderer
  info.autoReset = false
  info.reset()
  view.render(3, { w, h })
  const calls = info.render.calls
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
    calls,
    textures: info.memory.textures,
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
  size: numbers('size', o.size, { by: 'x', count: 2, from: 16, to: 4096 }),
  zoom: o.zoom ? numbers('zoom', o.zoom, { count: 1, from: 0.1, to: 16 })[0] : 0,
  crop: o.crop ? numbers('crop', o.crop, { count: 4 }) : null,
  bench: o.bench ? 40 : 0,
}
if (job.crop) {
  const [x, y, w, h] = job.crop
  if (!job.zoom) throw new Error('--crop names the part that --zoom enlarges: give both')
  if (Math.min(x, y) < 0 || x + w > job.size[0] || y + h > job.size[1])
    throw new Error(`--crop ${o.crop} leaves the picture of ${o.size}`)
}

const save = saveIn(o.out)
await visit('/scripts/frame.html', { software: o.software }, async (page) => {
  const made = await page.evaluate(`(${draw})(${JSON.stringify(job)})`)
  made.images.forEach(({ name, image, copy }) => {
    save(name, image)
    if (copy) save(`${name}-x${o.zoom}`, copy)
  })
  const parts = [
    `${made.triangles} triangles`,
    `${made.cards} cards`,
    `${made.calls} draw calls`,
    `${made.textures} textures`,
    `built in ${made.build} ms`,
    made.ms && `${made.ms} ms per frame`,
    `on ${made.gpu}`,
  ]
  console.log(parts.filter(Boolean).join(', '))
})

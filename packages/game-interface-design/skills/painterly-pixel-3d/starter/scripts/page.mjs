// node scripts/page.mjs [scene] [--size 1280x800] [--ratio 1] [--calm] [--no-webgl] [--software] [--out shots]
// Screenshot of the viewer on a screen of that size and pixel ratio, paused, plus the arguments that
// check_upscale.py takes. Exits 1 when the page logs a warning or an error.
// --calm is a system that asks for less motion: the picture has to open standing still.
// --no-webgl is a browser that cannot draw: the saved frame scenes/<scene>.png has to stand in.
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { visit } from './browser.mjs'
import { flag, numbers, sceneName, text } from './options.mjs'

const { values: o, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    size: text('1280x800'),
    ratio: text('1'),
    out: text('shots'),
    calm: flag,
    'no-webgl': flag,
    software: flag,
  },
})
const scene = sceneName(positionals)
const [width, height] = numbers('size', o.size, { by: 'x', count: 2, from: 200, to: 8192 })
const [ratio] = numbers('ratio', o.ratio, { count: 1, from: 0.5, to: 8 })
const blind = o['no-webgl']

// Runs inside the page: waits for the first frame, pauses, and returns the picture's place in device pixels,
// or null for the saved frame of a browser that cannot draw.
async function settle({ calm, blind }) {
  const main = document.querySelector('main')
  const frame = () => new Promise((resolve) => requestAnimationFrame(resolve))
  for (let i = 0; i < 1800 && main.dataset.state === 'loading'; i++) await frame()
  if (main.dataset.state !== (blind ? 'failed' : 'drawn'))
    throw new Error(`The viewer shows: ${document.querySelector('.note').textContent}`)
  if (blind) {
    const saved = document.querySelector('.stage img')
    const fine = await saved?.decode().then(
      () => true,
      () => false,
    )
    if (!fine) throw new Error('There is no saved frame of this scene to show instead')
    return null
  }
  const play = document.querySelector('.play')
  if (calm && play.textContent === 'Pause') throw new Error('The picture moves although less motion was asked for')
  if (play.textContent === 'Pause') play.click()
  await frame()
  await frame()
  const canvas = document.querySelector('canvas')
  const { left, top, width } = canvas.getBoundingClientRect()
  const ratio = window.devicePixelRatio
  const scale = Math.round((width * ratio) / canvas.width)
  // Whole blocks of the picture that are inside the window.
  const span = (from, size, room) => Math.floor(Math.min(size * scale, room * ratio - from) / scale) * scale
  const [x, y] = [Math.round(left * ratio), Math.round(top * ratio)]
  return { scale, box: [x, y, span(x, canvas.width, innerWidth), span(y, canvas.height, innerHeight)] }
}

const screen = { width, height, ratio, software: o.software, calm: o.calm, webgl: !blind }
await visit(`/?scene=${scene}`, screen, async (page) => {
  const place = await page.evaluate(`(${settle})(${JSON.stringify({ calm: o.calm, blind })})`)
  if (blind) page.complaints = page.complaints.filter((line) => !line.includes('has no WebGL 2')) // as it should say
  mkdirSync(o.out, { recursive: true })
  const name = [scene, 'page', `${o.size}@${o.ratio}`, o.calm && 'calm', blind && 'no-webgl'].filter(Boolean).join('-')
  const file = path.join(o.out, `${name}.png`)
  writeFileSync(file, await page.screenshot())
  console.log(place ? `${file} --box ${place.box.join(' ')} --scale ${place.scale}` : file)
})

// node scripts/page.mjs [scene] [--size 1280x800] [--ratio 1] [--software] [--out shots]
// Screenshot of the viewer on a screen of that size and pixel ratio, paused, plus the arguments that
// check_upscale.py takes. Exits 1 when the page logs a warning or an error.
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { visit } from './browser.mjs'

const text = (value) => ({ type: 'string', default: value })
const { values: o, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    size: text('1280x800'),
    ratio: text('1'),
    out: text('shots'),
    software: { type: 'boolean', default: false },
  },
})
const scene = positionals[0] ?? 'rainy-alley'
const [width, height] = o.size.split('x').map(Number)

// Runs inside the page: waits for the first frame, pauses, and returns the picture's place in device pixels.
async function settle() {
  const main = document.querySelector('main')
  const frame = () => new Promise((resolve) => requestAnimationFrame(resolve))
  for (let i = 0; i < 1800 && main.dataset.state === 'loading'; i++) await frame()
  if (main.dataset.state !== 'drawn')
    throw new Error(`The viewer shows: ${document.querySelector('.note').textContent}`)
  const play = document.querySelector('.play')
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

const screen = { width, height, ratio: Number(o.ratio), software: o.software }
await visit(`/?scene=${encodeURIComponent(scene)}`, screen, async (page) => {
  const { box, scale } = await page.evaluate(`(${settle})()`)
  mkdirSync(o.out, { recursive: true })
  const file = path.join(o.out, `${scene}-page-${o.size}@${o.ratio}.png`)
  writeFileSync(file, await page.screenshot())
  console.log(`${file} --box ${box.join(' ')} --scale ${scale}`)
})

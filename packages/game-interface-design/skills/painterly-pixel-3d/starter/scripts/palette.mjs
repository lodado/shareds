// node scripts/palette.mjs <scene> [--colours 88] [--t 3,15] [--turn=-30,0,30] [--software]
// Draws the scene without a palette, fits one to the frames and writes scenes/<scene>.palette.js for the recipe to
// import. Run it again after any change of light or colour. A lamp that changes needs one second for each of its states.
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { flag, numbers, sceneName, text } from './options.mjs'
import { runNode, runPython } from './run.mjs'

const { values: o, positionals } = parseArgs({
  allowPositionals: true,
  options: { colours: text('88'), t: text('3,15'), turn: text('-30,0,30'), software: flag },
})
if (positionals.length === 0) throw new Error('Name the scene that needs a palette')
const scene = sceneName(positionals)
const [colours] = numbers('colours', o.colours, { count: 1, from: 8, to: 256 })
const inScenes = (file) => fileURLToPath(new URL(`../scenes/${file}`, import.meta.url))
const palette = inScenes(`${scene}.palette.js`)
const first = !existsSync(palette)
const frames = mkdtempSync(path.join(tmpdir(), 'painterly-frames-'))
process.on('SIGINT', () => {}) // Ctrl+C stops the tool that runs just now; what follows here still tidies up
let failed = 1
try {
  if (first) writeFileSync(palette, `export default ['#000000', '#ffffff']\n`) // the recipe may import it already
  const shot = [scene, '--view', 'raw', '--t', o.t, `--turn=${o.turn}`, '--out', frames]
  const files = () => readdirSync(frames).map((file) => path.join(frames, file))
  failed =
    runNode('shot.mjs', o.software ? [...shot, '--software'] : shot, { quiet: true }) ||
    runPython('fit_palette.py', ['--colours', String(colours), '--out', palette, ...files()])
} finally {
  rmSync(frames, { recursive: true, force: true })
  if (failed && first) rmSync(palette, { force: true })
}
process.exitCode = failed
if (!failed && !readFileSync(inScenes(`${scene}.js`), 'utf8').includes(`./${scene}.palette.js`))
  console.log(`In scenes/${scene}.js: import palette from './${scene}.palette.js', and the key palette in the recipe.`)

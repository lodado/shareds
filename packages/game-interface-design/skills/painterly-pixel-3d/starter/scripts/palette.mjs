// node scripts/palette.mjs <scene> [--colours 88] [--t 3,15] [--turn=-30,0,30]
// Draws the scene without a palette, fits one to the frames and writes scenes/<scene>.palette.js for the recipe to
// import. Run it again after any change of light or colour. A lamp that changes needs one second for each of its states.
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { sceneName, text } from './options.mjs'
import { runNode, runPython } from './run.mjs'

const { values: o, positionals } = parseArgs({
  allowPositionals: true,
  options: { colours: text('88'), t: text('3,15'), turn: text('-30,0,30') },
})
if (positionals.length === 0) throw new Error('Name the scene that needs a palette')
const scene = sceneName(positionals)
const inScenes = (file) => fileURLToPath(new URL(`../scenes/${file}`, import.meta.url))
const frames = mkdtempSync(path.join(tmpdir(), 'painterly-frames-'))
try {
  const shot = [scene, '--view', 'raw', '--t', o.t, `--turn=${o.turn}`, '--out', frames]
  const files = () => readdirSync(frames).map((file) => path.join(frames, file))
  process.exitCode =
    runNode('shot.mjs', shot, { quiet: true }) ||
    runPython('fit_palette.py', ['--colours', o.colours, '--out', inScenes(`${scene}.palette.js`), ...files()])
} finally {
  rmSync(frames, { recursive: true, force: true })
}
if (!process.exitCode && !readFileSync(inScenes(`${scene}.js`), 'utf8').includes(`./${scene}.palette.js`))
  console.log(`In scenes/${scene}.js: import palette from './${scene}.palette.js', and the key palette in the recipe.`)

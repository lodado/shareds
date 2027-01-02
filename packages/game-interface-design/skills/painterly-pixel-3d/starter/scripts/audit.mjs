// node scripts/audit.mjs [scene ...]
// Builds the named scenes (all of them without a name) and lists what walks into what. Exits 1 when anything does.
import { readdirSync } from 'node:fs'
import process from 'node:process'
import { spriteSheet } from '../engine/flora.js'
import { MAX_LIGHTS, Stage } from '../engine/stage.js'
import { contacts } from './contacts.mjs'
import { sceneName } from './options.mjs'

const SCENES = new URL('../scenes/', import.meta.url)
const all = readdirSync(SCENES).flatMap((file) => /^(?<name>[^.]+)\.js$/.exec(file)?.groups.name ?? []) // no palettes
const names = (process.argv.length > 2 ? process.argv.slice(2) : all).map((name) => sceneName([name]))
const sprites = spriteSheet()

for (const name of names) {
  const { default: recipe } = await import(new URL(`${name}.js`, SCENES))
  const stage = new Stage(recipe, sprites)
  const found = contacts(stage)
  const walking = stage.actors.filter((actor) => actor.path).length
  const triangles = stage.kit.pos.length / 9
  console.log(
    `${name}: ${triangles} triangles, ${stage.cards.count} cards, ${stage.lights.length} of ${MAX_LIGHTS} lights, ` +
      `${stage.actors.length} figures (${walking} walking), ${found.length} problems`,
  )
  found.forEach(({ text }) => console.log(`  ${text}`))
  if (found.length > 0) process.exitCode = 1
}

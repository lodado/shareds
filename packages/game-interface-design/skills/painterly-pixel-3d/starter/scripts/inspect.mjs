// Builds a scene without a browser, so that a mistake in its file shows with its line. Prints what the scene holds and
// who runs into what, and returns the number of problems.
import { spriteSheet } from '../engine/flora.js'
import { MAX_LIGHTS, Stage } from '../engine/stage.js'
import { contacts } from './contacts.mjs'

Error.stackTraceLimit = 40 // the line of the scene lies deep below the call that noticed the mistake
const sprites = spriteSheet()

export async function inspect(name) {
  const { default: recipe } = await import(new URL(`../scenes/${name}.js`, import.meta.url))
  const stage = new Stage(recipe, sprites)
  const found = contacts(stage)
  const walking = stage.actors.filter((actor) => actor.path).length
  const triangles = stage.kit.pos.length / 9
  console.log(
    `${name}: ${triangles} triangles, ${stage.cards.count} cards, ${stage.lights.length} of ${MAX_LIGHTS} lights, ` +
      `${stage.actors.length} figures (${walking} walking), ${found.length} problems`,
  )
  found.forEach(({ text }) => console.log(`  ${text}`))
  return found.length
}

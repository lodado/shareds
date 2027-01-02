// Fetches shaders.glsl. Resolves to shader(name), one of its sections together with everything it uses.
import { lookUp } from './check.js'

const SOURCE = new URL('./shaders.glsl', import.meta.url)

export async function loadShaders() {
  const response = await fetch(SOURCE)
  if (!response.ok) throw new Error(`${SOURCE.pathname}: ${response.status}`)
  const text = await response.text()
  const sections = text.split(/^\/{4} /m).slice(1)
  const table = Object.fromEntries(
    sections.map((section) => {
      const end = section.indexOf('\n')
      return [section.slice(0, end).trim(), section.slice(end + 1)]
    }),
  )
  const shader = (name) => lookUp(table, name, 'shader').replace(/^#use (\w+)$/gm, (_, used) => shader(used))
  return shader
}

// What the command lines of these scripts are made of. A typing mistake stops the script here: later it would only
// be an empty picture.
import { existsSync } from 'node:fs'
import { notScene, SCENE_NAME } from '../engine/check.js'

// For parseArgs.
export const text = (value) => ({ type: 'string', default: value })
export const flag = { type: 'boolean', default: false }

// The numbers in '3,20' or '640x360'.
export function numbers(option, value, { by = ',', count = 0 } = {}) {
  const parts = value.split(by)
  const wrong = parts.some((part) => part.trim() === '' || !Number.isFinite(Number(part)))
  if (!wrong && (count === 0 || parts.length === count)) return parts.map(Number)
  const wanted = count === 1 ? 'one number' : `${count || 'one or more'} numbers with "${by}" between them`
  throw new Error(`--${option} takes ${wanted}, not "${value}"`)
}

// The one scene that the arguments name.
export function sceneName(names) {
  const [name = 'rainy-alley'] = names
  if (names.length > 1) throw new Error(`One scene at a time, not ${names.join(', ')}`)
  if (!SCENE_NAME.test(name)) throw new Error(notScene(name))
  if (!existsSync(new URL(`../scenes/${name}.js`, import.meta.url))) throw new Error(`There is no scenes/${name}.js`)
  return name
}

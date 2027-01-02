// What the command lines of these scripts are made of. A typing mistake stops the script here: later it would only
// be an empty picture.
import { existsSync } from 'node:fs'
import { notScene, SCENE_NAME } from '../engine/check.js'

// For parseArgs.
export const text = (value) => ({ type: 'string', default: value })
export const flag = { type: 'boolean', default: false }

// The numbers in '3,20' or '640x360'. from and to: the least and the most each of them may be.
export function numbers(option, value, { by = ',', count = 0, from = -Infinity, to = Infinity } = {}) {
  const list = value.split(by).map((part) => (part.trim() === '' ? NaN : Number(part)))
  const right = list.every((v) => Number.isFinite(v) && v >= from && v <= to)
  if (right && (count === 0 || list.length === count)) return list
  const range = from === -Infinity ? '' : ` from ${from} to ${to}`
  const wanted =
    count === 1 ? `one number${range}` : `${count || 'one or more'} numbers${range} with "${by}" between them`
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

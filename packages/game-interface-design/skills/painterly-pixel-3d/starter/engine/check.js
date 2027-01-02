import { walks } from './acting.js'
import { CUT, isRound } from './motion.js'

// The name of a scene becomes part of an import, a file name and an address: a plain word, nothing else.
export const SCENE_NAME = /^[\w-]+$/
export const notScene = (name) => `"${name}" cannot name a scene: use letters, digits, - and _`

// A misspelt name has to stop the build: otherwise nothing is drawn and nobody notices.
export function lookUp(table, name, what) {
  if (Object.hasOwn(table, name)) return table[name]
  throw new Error(`Unknown ${what} "${name}". Known: ${Object.keys(table).join(', ')}`)
}

// texts: the keys that may hold text. Text or NaN anywhere else would count as zero or as the default, unnoticed.
export function onlyKnown(given, known, what, texts = known) {
  if (Object(given) !== given || Array.isArray(given))
    throw new Error(`${JSON.stringify(given)} stands where { ${what}: value } belongs`)
  const unknown = Object.keys(given).filter((key) => !known.includes(key))
  if (unknown.length > 0) throw new Error(`Unknown ${what} "${unknown.join('", "')}". Known: ${known.join(', ')}`)
  const wrong = Object.keys(given).find(
    (key) => Number.isNaN(given[key]) || (typeof given[key] === 'string' && !texts.includes(key)),
  )
  if (wrong) throw new Error(`The ${what} "${wrong}" takes a number, not ${JSON.stringify(given[wrong]) ?? 'NaN'}`)
}

// So does a number that is none, from an argument that was left out or two that changed places.
export function onlyNumbers(values, what) {
  if (!values.every(Number.isFinite)) throw new Error(`${what}: not a number in [${values.join(', ')}]`)
}

// A path leads somewhere, and no corner in it spins the figure round: past 120 degrees nobody turns without a stop.
export function checkPath(path) {
  const again = ([x, z], i) => i > 0 && x === path[i - 1][0] && z === path[i - 1][1]
  if (path.length < 2 || path.some(again))
    throw new Error('An actor path needs two or more points, and no point twice in a row')
  const heading = ([ax, az], [bx, bz]) => Math.atan2(bx - ax, bz - az)
  const corners = path.slice(1, -1).map((corner, i) => [path[i], corner, path[i + 2]])
  if (isRound(path)) corners.push([path.at(-2), path[0], path[1]])
  const sharp = corners.find(([a, b, c]) => Math.cos(heading(b, c) - heading(a, b)) < -0.5)
  if (sharp) {
    const where = `An actor path turns back at [${sharp[1].join(', ')}]`
    const advice = `cut that corner with a second point ${2 * CUT} m on, or end there with loop: 'bounce'`
    throw new Error(`${where}: ${advice}`)
  }
}

const FASTEST = 2 // metres per second at scale 1: from there on people run
const LONGEST = 600 // seconds that somebody stands at the end of a path

// A figure with a wrong number would stand in the sky, walk on one spot or take steps longer than its legs.
function checkWalk(actor) {
  const { path, scale, speed = 1, start = 0, wait = 0, loop } = actor
  if (!(speed > 0 && scale > 0)) throw new Error('An actor needs speed and scale above 0')
  if (!(start >= 0 && Number.isFinite(start)))
    throw new Error('An actor needs start from 0: to walk back, reverse the path')
  if (!(wait >= 0 && wait <= LONGEST)) throw new Error(`An actor waits 0 to ${LONGEST} seconds at the end of its path`)
  if (loop && loop !== 'bounce') throw new Error(`The loop of an actor is 'bounce' or left out, not ${loop}`)
  if (path) checkPath(path)
  const most = FASTEST * Math.sqrt(scale)
  if (walks(actor) && speed > most)
    throw new Error(
      `An actor of scale ${scale} walks at ${most.toFixed(1)} m/s at most, not ${speed}: nobody runs here`,
    )
}

export function checkActor(actor) {
  const { path, pos, y = 0, yaw, scale, rate, phase, desk = 0, look, tweak } = actor
  for (const [x, z, ...more] of path ?? [pos]) {
    if (more.length > 0) throw new Error('An actor stands at [x, z]: its height is the key y')
    onlyNumbers([x, z, y, yaw, scale, rate, phase, desk], 'An actor, [x, z, y, yaw, scale, rate, phase, desk]')
  }
  checkWalk(actor)
  if (look && !(Array.isArray(look) && [2, 3].includes(look.length)))
    throw new Error('An actor looks at a point of the scene: look is [x, z] or [x, y, z]')
  onlyNumbers(look ?? [], 'What an actor looks at')
  for (const [part, by] of Object.entries(tweak ?? {})) {
    if (by?.length !== 3) throw new Error(`tweak.${part} of an actor is three numbers, [x, y, z]`)
    onlyNumbers(by, `tweak.${part} of an actor`)
  }
}

// A pane of glass or of light is opaque without its strength a, and gone with a corner too few.
export function checkPane(pane, what) {
  onlyKnown(pane, ['q', 'color', 'a'], `key of ${what}`, ['color'])
  if (pane.q?.length !== 4) throw new Error(`${what} needs q, four corners [x, y, z]`)
  onlyNumbers([pane.a, ...pane.q.flatMap(([x, y, z]) => [x, y, z])], `${what}, a and the corners q`)
}

// What a still frame does not show: figures that walk into each other, into walls or bushes, and walks that start
// over in view. Reads a built Stage as plain data, so it needs no browser and no GPU.
import { period, place, WALK } from '../engine/motion.js'

const RAD = Math.PI / 180
const BODY = { half: 0.2, knee: 0.4, shoulder: 1.5, head: 1.9, reach: 0.6 } // metres; reach is an open umbrella
const CLOSE = 0.5 // metres between two figures
const WATCH = 180 // seconds
const STEP = 0.2 // metres between two samples of a walk
const LEAVES = 2 // a figure may brush past this many cards
const TURNS = [-30, -20, -10, 0, 10, 20, 30] // degrees, the range of the viewer
const FRAME = { halfWidth: 352, halfHeight: 180 } // pixels; the viewer shows 704 x 360 at most
const AXES = [0, 1, 2]

const name = (stage, i) => `#${i + 1} ${stage.actors[i].pose}`
const at = (x, z) => `(${x.toFixed(1)}, ${z.toFixed(1)})`

function feet(stage, actor, t) {
  const { x, z } = place(actor, t)
  return [x, (actor.y ?? 0) + (actor.flat ? 0 : stage.ground(x, z)), z]
}

function meetings(stage) {
  const { actors } = stage
  const found = []
  const watch = (i, j) => {
    let [least, first] = [CLOSE, 0]
    for (let t = 0; t < WATCH; t += 0.25) {
      const [p, q] = [feet(stage, actors[i], t), feet(stage, actors[j], t)]
      const gap = Math.hypot(p[0] - q[0], p[2] - q[2])
      if (gap < least && Math.abs(p[1] - q[1]) < BODY.head) {
        if (least === CLOSE) first = t
        least = gap
      }
    }
    if (least === CLOSE) return
    const text = `${name(stage, i)} and ${name(stage, j)} come within ${least.toFixed(2)} m, first at ${first} s`
    found.push({ kind: 'actors', text })
  }
  actors.forEach((a, i) => actors.forEach((b, j) => j > i && (a.path || b.path) && watch(i, j)))
  return found
}

// The body as a box from knee to shoulder at every step of one round.
function steps(stage, actor) {
  const speed = actor.speed ?? WALK
  const list = []
  for (let t = 0; t < period(actor); t += STEP / speed) {
    const [x, y, z] = feet(stage, actor, t)
    const low = [x - BODY.half, y + BODY.knee * actor.scale, z - BODY.half]
    const high = [x + BODY.half, y + BODY.shoulder * actor.scale, z + BODY.half]
    list.push({ t, x, z, low, high })
  }
  return list
}

const overlaps = (pos, k, low, high) =>
  AXES.every(
    (c) =>
      Math.max(pos[k + c], pos[k + 3 + c], pos[k + 6 + c]) >= low[c] &&
      Math.min(pos[k + c], pos[k + 3 + c], pos[k + 6 + c]) <= high[c],
  )

// The plane of the triangle has to cut the box as well, or every slanted beam would count as a solid block.
function cuts(pos, k, low, high) {
  const e = AXES.map((c) => pos[k + 3 + c] - pos[k + c])
  const f = AXES.map((c) => pos[k + 6 + c] - pos[k + c])
  const n = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]]
  const away = n.reduce((sum, v, c) => sum + v * ((low[c] + high[c]) / 2 - pos[k + c]), 0)
  const reach = n.reduce((sum, v, c) => sum + (Math.abs(v) * (high[c] - low[c])) / 2, 0)
  return Math.abs(away) <= reach
}

function obstacles(stage, i) {
  const walk = steps(stage, stage.actors[i])
  const low = AXES.map((c) => Math.min(...walk.map((step) => step.low[c])))
  const high = AXES.map((c) => Math.max(...walk.map((step) => step.high[c])))
  const { pos } = stage.kit
  const near = []
  for (let k = 0; k < pos.length; k += 9) if (overlaps(pos, k, low, high)) near.push(k)
  const cards = stage.cards.data.iPos
  const leaves = []
  for (let k = 0; k < cards.length; k += 3) leaves.push(cards.slice(k, k + 3))

  const solid = (step) => near.some((k) => overlaps(pos, k, step.low, step.high) && cuts(pos, k, step.low, step.high))
  const green = (step) => leaves.filter((p) => p.every((v, c) => v > step.low[c] && v < step.high[c])).length > LEAVES
  const report = (kind, what, hits) => {
    if (hits.length === 0) return []
    const [{ t, x, z }] = hits
    const where = `at ${hits.length} of ${walk.length} steps, first at ${t.toFixed(1)} s near ${at(x, z)}`
    return [{ kind, text: `${name(stage, i)} walks through ${what} ${where}` }]
  }
  return [...report('scenery', 'the scenery', walk.filter(solid)), ...report('foliage', 'foliage', walk.filter(green))]
}

function visible(stage, actor, [x, z], turn) {
  const { cam } = stage
  const [a, p] = [(cam.yaw + turn) * RAD, cam.pitch * RAD]
  const floor = (actor.y ?? 0) + (actor.flat ? 0 : stage.ground(x, z))
  const [dx, dy, dz] = [x - cam.target[0], floor - cam.target[1], z - cam.target[2]]
  const right = (dx * Math.cos(a) - dz * Math.sin(a)) * cam.ppm
  const up = (dy * Math.cos(p) - (dx * Math.sin(a) + dz * Math.cos(a)) * Math.sin(p)) * cam.ppm
  const inside = Math.abs(right) < FRAME.halfWidth + BODY.reach * cam.ppm && up < FRAME.halfHeight
  return inside && up + BODY.head * Math.cos(p) * cam.ppm > -FRAME.halfHeight
}

// Without 'bounce' a walk jumps from its last point to its first. Nobody may see that, whichever way the view turns.
function jumps(stage, i) {
  const actor = stage.actors[i]
  const ends = [actor.path[0], actor.path.at(-1)]
  const closed = Math.hypot(ends[0][0] - ends[1][0], ends[0][1] - ends[1][1]) < CLOSE
  if (actor.loop === 'bounce' || closed) return []
  return ends.flatMap((end, k) => {
    const turns = TURNS.filter((turn) => visible(stage, actor, end, turn))
    if (turns.length === 0) return []
    const what = `${k === 0 ? 'appears' : 'vanishes'} in view at ${at(...end)}`
    return [{ kind: 'frame', text: `${name(stage, i)} ${what}, seen when turned ${turns.join(', ')} degrees` }]
  })
}

export function contacts(stage) {
  const walkers = stage.actors.flatMap((actor, i) => (actor.path ? [i] : []))
  return [...meetings(stage), ...walkers.flatMap((i) => [...obstacles(stage, i), ...jumps(stage, i)])]
}

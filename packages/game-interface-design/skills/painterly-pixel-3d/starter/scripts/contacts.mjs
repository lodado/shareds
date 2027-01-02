// What a still frame does not show: figures that walk into each other, into walls or bushes, or stand in them, walks that
// start over in view, and corners that spin somebody round. Reads a built Stage as plain data, so it needs no browser
// and no GPU.
import { CUT, floorAt, isRound, period, place, sharpest, WALK } from '../engine/motion.js'

const RAD = Math.PI / 180
const BODY = { half: 0.2, knee: 0.4, hip: 0.8, shoulder: 1.5, head: 1.9, reach: 0.6 } // metres; reach: open umbrella
const SPINE = 0.08 // metres: half of what counts of a figure on the spot, which may lean on things
const RESTS = ['sit', 'crouch'] // these, and whoever is seated, touch what they rest on
const CLOSE = 0.5 // metres between two figures when one of them walks
const TOUCH = 0.25 // and between two on the spot, who may sit side by side
const WATCH = 3600 // seconds: rounds of different length bring two figures together late
const TICK = 0.25 // seconds between two looks at a pair
const STEP = 0.2 // metres between two samples of a walk
const SPIN = 15 // degrees that a figure may turn from one picture to the next
const LEAVES = 2 // a figure may brush past this many cards
const TURNS = [-30, -20, -10, 0, 10, 20, 30] // degrees, the range of the viewer
const FRAME = { halfWidth: 352, halfHeight: 180 } // pixels; the viewer shows 704 x 360 at most
const AXES = [0, 1, 2]

const name = (stage, i) => `#${i + 1} ${stage.actors[i].pose}`
const at = (x, z) => `(${x.toFixed(1)}, ${z.toFixed(1)})`

const floor = (stage, actor, x, z) => floorAt(actor, x, z, (...point) => stage.ground(...point))

function feet(stage, actor, t) {
  const { x, z } = place(actor, t)
  return [x, floor(stage, actor, x, z), z]
}

// Where a figure stands at every tick.
function track(stage, actor) {
  const still = actor.path ? null : feet(stage, actor, 0)
  return Array.from({ length: WATCH / TICK }, (_, k) => still ?? feet(stage, actor, k * TICK))
}

function meetings(stage) {
  const { actors } = stage
  const tracks = actors.map((actor) => track(stage, actor))
  const found = []
  const watch = (i, j, limit) => {
    let [least, first] = [limit, 0]
    tracks[i].forEach((p, k) => {
      const q = tracks[j][k]
      const gap = Math.hypot(p[0] - q[0], p[2] - q[2])
      if (gap >= least || Math.abs(p[1] - q[1]) >= BODY.head) return
      if (least === limit) first = k * TICK
      least = gap
    })
    if (least === limit) return
    const text = `${name(stage, i)} and ${name(stage, j)} come within ${least.toFixed(2)} m, first at ${first} s`
    found.push({ kind: 'actors', text })
  }
  actors.forEach((a, i) => actors.forEach((b, j) => j > i && watch(i, j, a.path || b.path ? CLOSE : TOUCH)))
  return found
}

// The body as a box from knee to shoulder at every step of one round; of a figure on the spot no more than the chest.
function steps(stage, actor) {
  if (!actor.path) {
    const [x, y, z] = feet(stage, actor, 0)
    const [low, high] = [BODY.hip, BODY.shoulder].map((v) => y + v * actor.scale)
    return [{ t: 0, x, z, low: [x - SPINE, low, z - SPINE], high: [x + SPINE, high, z + SPINE] }]
  }
  const speed = actor.speed ?? WALK
  const half = BODY.half * actor.scale
  const list = []
  for (let t = 0; t < period(actor); t += STEP / speed) {
    const [x, y, z] = feet(stage, actor, t)
    const low = [x - half, y + BODY.knee * actor.scale, z - half]
    const high = [x + half, y + BODY.shoulder * actor.scale, z + half]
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

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]

// A triangle and a box are apart when their shadows on some axis are. Overlapping bounds alone would turn every
// slanted rope into a solid block: its plane and the axes across its edges have to be tried as well.
function cuts(pos, k, low, high) {
  const half = AXES.map((c) => (high[c] - low[c]) / 2)
  const corners = [0, 3, 6].map((v) => AXES.map((c) => pos[k + v + c] - low[c] - half[c]))
  const edges = corners.map((p, i) => AXES.map((c) => corners[(i + 1) % 3][c] - p[c]))
  const across = edges.flatMap((edge) => AXES.map((c) => cross(edge, [+(c === 0), +(c === 1), +(c === 2)])))
  return [cross(edges[0], edges[1]), ...across].every((axis) => {
    const along = corners.map((p) => dot(p, axis))
    const reach = dot(half, axis.map(Math.abs))
    return Math.min(...along) <= reach && Math.max(...along) >= -reach
  })
}

// Every wall and pane as triangles in one list, every card with its anchor and the height its picture reaches.
function surroundings({ cam, kit, glass, cards }) {
  const { iPos, iRect, iMisc } = cards.data
  const perMetre = cam.ppm * Math.cos(cam.pitch * RAD)
  const leaves = []
  for (let k = 0; k * 3 < iPos.length; k++) {
    const [tall, pivot] = [iRect[k * 4 + 3] / perMetre, iMisc[k * 4]]
    leaves.push({ at: iPos.slice(k * 3, k * 3 + 3), stalk: pivot === 0 ? tall : 0 })
  }
  return { pos: [...kit.pos, ...glass.flatMap(({ q: [a, b, c, d] }) => [a, b, c, a, c, d].flat())], leaves }
}

function obstacles(stage, { pos, leaves }, i) {
  const actor = stage.actors[i]
  const walk = steps(stage, actor)
  const low = AXES.map((c) => Math.min(...walk.map((step) => step.low[c])))
  const high = AXES.map((c) => Math.max(...walk.map((step) => step.high[c])))
  const near = []
  for (let k = 0; k < pos.length; k += 9) if (overlaps(pos, k, low, high)) near.push(k)

  const solid = (step) => near.some((k) => overlaps(pos, k, step.low, step.high) && cuts(pos, k, step.low, step.high))
  // A plant on one card, such as a reed, has its foot below the knee and counts when it grows past the hip.
  const grown = leaves.filter(({ stalk }) => stalk > BODY.hip * actor.scale)
  const inside = (step, [x, y, z], tall = 0) => {
    const top = [x, y + tall, z]
    return [x, y, z].every((v, c) => v < step.high[c] && top[c] > step.low[c])
  }
  const green = (step) =>
    grown.some(({ at, stalk }) => inside(step, at, stalk)) ||
    leaves.filter(({ at }) => inside(step, at)).length > LEAVES
  const report = (kind, what, hits) => {
    if (hits.length === 0) return []
    const [{ t, x, z }] = hits
    if (!actor.path) return [{ kind, text: `${name(stage, i)} stands inside ${what} at ${at(x, z)}` }]
    const where = `at ${hits.length} of ${walk.length} steps, first at ${t.toFixed(1)} s near ${at(x, z)}`
    return [{ kind, text: `${name(stage, i)} walks through ${what} ${where}` }]
  }
  return [...report('scenery', 'the scenery', walk.filter(solid)), ...report('foliage', 'foliage', walk.filter(green))]
}

function visible(stage, actor, [x, z], turn) {
  const { cam } = stage
  const [a, p] = [(cam.yaw + turn) * RAD, cam.pitch * RAD]
  const [dx, dy, dz] = [x, floor(stage, actor, x, z), z].map((v, c) => v - cam.target[c])
  const right = (dx * Math.cos(a) - dz * Math.sin(a)) * cam.ppm
  const up = (dy * Math.cos(p) - (dx * Math.sin(a) + dz * Math.cos(a)) * Math.sin(p)) * cam.ppm
  const inside = Math.abs(right) < FRAME.halfWidth + BODY.reach * cam.ppm && up < FRAME.halfHeight
  return inside && up + BODY.head * actor.scale * Math.cos(p) * cam.ppm > -FRAME.halfHeight
}

// Without 'bounce' a walk jumps from its last point to its first. Nobody may see that, whichever way the view turns.
function jumps(stage, i) {
  const actor = stage.actors[i]
  if (!actor.path || actor.loop === 'bounce' || isRound(actor.path)) return []
  return [actor.path[0], actor.path.at(-1)].flatMap((end, k) => {
    const turns = TURNS.filter((turn) => visible(stage, actor, end, turn))
    if (turns.length === 0) return []
    const what = `${k === 0 ? 'appears' : 'vanishes'} in view at ${at(...end)}`
    return [{ kind: 'frame', text: `${name(stage, i)} ${what}, seen when turned ${turns.join(', ')} degrees` }]
  })
}

// Two corners close together, one next to an end of the path, or one that is taken too fast.
function spins(stage, i) {
  const actor = stage.actors[i]
  if (!actor.path) return []
  const seen = (point) => TURNS.some((turn) => visible(stage, actor, point, turn))
  const { by, x, z } = sharpest(actor, seen)
  const degrees = Math.round(by / RAD)
  if (degrees <= SPIN) return []
  const text = `${name(stage, i)} turns by ${degrees} degrees from one picture to the next near ${at(x, z)}`
  const room = `leave ${2 * CUT} m between corners and before an end of the path`
  const advice = `${room}, cut a sharp corner with a second point, or slow it down`
  return [{ kind: 'spin', text: `${text}: ${advice}` }]
}

export function contacts(stage) {
  const rests = ({ path, pose, seated }) => !path && (seated || RESTS.includes(pose))
  const upright = stage.actors.flatMap((actor, i) => (rests(actor) ? [] : [i]))
  const around = surroundings(stage)
  const alone = (i) => [...obstacles(stage, around, i), ...jumps(stage, i), ...spins(stage, i)]
  return [...meetings(stage), ...upright.flatMap(alone)]
}

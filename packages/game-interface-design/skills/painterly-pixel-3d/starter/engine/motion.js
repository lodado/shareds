// Where a figure and its feet are at a given second. No renderer in here: the contact audit runs the same code in Node.
// The footprints come first. A planted foot keeps its place on the ground and the body is carried over it, so nothing
// slides, whatever the path, the speed or the size of the figure.
import { clamp, hash, lerp, modulo, smooth, TAU } from './math.js'

export const WALK = 0.8 // metres per second
const PICTURES = 12 // in a second
const RATIO = 0.39 // step length squared by speed: people lengthen and quicken their steps in one proportion
export const CUT = 0.8 // metres before a corner of the path where the turn begins
const SEAM = 0.1 // metres between the two ends of a closed round
const WIDTH = { walk: 0.06, stand: 0.1 } // metres from the middle line to either foot
const TOES = 0.14 // radians that the feet point outward
const SHIFT = 0.4 // share of the first step with both feet down: the weight has to leave a foot before it lifts
const PIVOT = 0.4 // seconds for one step of a turn on the spot
const PIVOTS = 4 // steps in half a turn
const WAIT = [2.4, 3.2] // seconds at each end of a 'bounce': the least, and what chance adds

// ---- the walker -------------------------------------------------------------
// The phase seeds all that chance decides about a figure.
export const seedOf = (actor) => Math.round(actor.phase * 1000)
export const traits = (seed) => [0, 1, 2].map((i) => 2 * hash(seed, 90 + i) - 1) // three numbers from -1 to 1, for life

// How somebody walks, with a little chance so that no two go alike.
function gaitOf(pose, [a, b, c]) {
  if (pose === 'shamble') {
    const limp = b > 0 ? 0.3 : -0.3
    const body = { sway: 1.8, rock: 0.1, arms: 0, bounce: 1.5, lean: 0, crouch: 0.03 }
    return { stride: 0.8, width: 1.5, double: 0.34, lift: 0.012, roll: 0.35, limp, ...body }
  }
  return {
    stride: 1, // times the ordinary length of a step
    width: 1, // times the ordinary distance between the feet
    double: 0.24, // share of a step with both feet on the ground
    lift: 0.03, // metres between the ground and the foot that swings
    roll: 1 + 0.08 * a, // how far the feet roll from heel to toe
    limp: 0, // share of a step by which one foot falls short; the sign says which
    sway: 1 + 0.15 * b, // how far the hips swing over the foot that carries them
    rock: 0.02, // radians that the shoulders roll with each step
    arms: 1 + 0.25 * c, // how far the arms swing
    bounce: 1 + 0.15 * a, // how much the hips rise and fall
    lean: 0.04 + 0.025 * b, // radians ahead
    crouch: 0, // metres that the hips stay below a straight leg
  }
}

// ---- the path ---------------------------------------------------------------
const distance = (p, q) => Math.hypot(q[0] - p[0], q[1] - p[1])
const between = (p, q, k) => [lerp(p[0], q[0], k), lerp(p[1], q[1], k)]
export const nearAngle = (a, b) => a - TAU * Math.round((a - b) / TAU) // a, within half a turn of b
export const isRound = (path) => path.length > 2 && distance(path[0], path.at(-1)) < SEAM

function bend(before, corner, after) {
  const cut = (q) => Math.min(CUT / distance(corner, q), 0.45)
  const [from, to] = [between(corner, before, cut(before)), between(corner, after, cut(after))]
  return Array.from({ length: 9 }, (_, k) => between(between(from, corner, k / 8), between(corner, to, k / 8), k / 8))
}

// The path with rounded corners: points, metres walked at each, and the heading there.
function trace(path) {
  const closed = isRound(path)
  const corners = closed ? path.slice(0, -1) : path
  const ends = closed ? [] : [0, corners.length - 1]
  const points = corners.flatMap((p, i) =>
    ends.includes(i) ? [p] : bend(corners.at(i - 1), p, corners[(i + 1) % corners.length]),
  )
  if (closed) points.push(points[0])
  const way = [0]
  points.slice(1).forEach((p, i) => way.push(way[i] + distance(points[i], p)))
  const last = points.length - 1
  const neighbours = (i) => (closed && i % last === 0 ? [last - 1, 1] : [Math.max(i - 1, 0), Math.min(i + 1, last)])
  const heading = []
  points.forEach((_, i) => {
    const [a, b] = neighbours(i).map((k) => points[k])
    const yaw = Math.atan2(b[0] - a[0], b[1] - a[1])
    heading.push(i === 0 ? yaw : nearAngle(yaw, heading[i - 1]))
  })
  return { points, way, heading, closed, len: way[last] }
}

// [x, z, heading] after s metres. An open path goes on straight beyond its ends, for the feet that are already there.
function along({ points, way, heading, closed, len }, metres) {
  const s = closed ? modulo(metres, len) : metres
  let i = 1
  while (i < way.length - 1 && way[i] < s) i += 1
  const k = (s - way[i - 1]) / (way[i] - way[i - 1])
  return [...between(points[i - 1], points[i], k), lerp(heading[i - 1], heading[i], clamp(k))]
}

// The sharpest turn on the way of a figure, where seen([x, z]) is true: by how many radians from one picture to the next,
// and where. The heading changes evenly between two points of the curve, so it is enough to look from each point, ahead
// and back.
export function sharpest({ plan: { route }, speed = WALK }, seen = () => true) {
  const reach = speed / PICTURES
  const turns = route.way
    .flatMap((s) => [s, s - reach])
    .map((s) => {
      const [[x, z, from], [, , to]] = [along(route, s), along(route, s + reach)]
      return { by: Math.abs(nearAngle(to, from) - from), x, z }
    })
    .filter(({ x, z }) => seen([x, z]))
  return turns.reduce((most, turn) => (turn.by > most.by ? turn : most), { by: 0 })
}

// ---- the schedule -----------------------------------------------------------
// What a figure does on its path, in order: parts of { kind, from, dur }, which start over after lap seconds. Without
// 'bounce' there are none, and it walks on and on. The camera decides to which side it turns, so that one sees the face.
export function schedule(actor, cameraYaw = Math.PI / 4) {
  const seed = seedOf(actor)
  const gait = gaitOf(actor.pose, traits(seed))
  const route = trace(actor.path)
  const speed = actor.speed ?? WALK
  const size = gait.stride * actor.scale * Math.sqrt((RATIO * speed) / Math.sqrt(actor.scale))
  const plan = { gait, route, lead: hash(seed, 99) < 0.5 ? 0 : 1 } // lead 0: the left foot goes first
  if (actor.loop !== 'bounce') {
    const count = 2 * Math.max(1, Math.round(route.len / size / 2)) // even: a round ends on the foot it began with
    const step = route.len / count
    return { ...plan, step, beat: step / speed, lap: route.len / speed }
  }
  const count = Math.max(2, Math.round(route.len / size))
  const step = route.len / count
  const beat = step / speed
  const walk = (back) => ({ kind: 'walk', back, count, dur: (count + 1) * beat })
  const turning = (end) => {
    const wait = actor.wait ?? WAIT[0] + WAIT[1] * hash(seed, 11 + end)
    const yaw = along(route, end * route.len)[2] + (end === 0 ? Math.PI : 0)
    const by = Math.cos(yaw + Math.PI / 2 - cameraYaw) >= 0 ? Math.PI : -Math.PI
    return [
      { kind: 'stand', at: end, yaw, dur: 0.45 * wait + 0.1 },
      { kind: 'turn', at: end, yaw, by, dur: PIVOTS * PIVOT },
      { kind: 'stand', at: end, yaw: yaw + by, dur: 0.55 * wait + 0.1 },
    ]
  }
  let lap = 0
  const parts = [walk(false), ...turning(1), walk(true), ...turning(0)].map((part) => {
    lap += part.dur
    return { ...part, from: lap - part.dur }
  })
  return { ...plan, step, beat, lap, parts }
}

// Seconds until the figure is back where it began.
export const period = (actor) => actor.plan.lap

// Steps of way after u steps of time, in a walk of `count`: the first and the last one cover half, from and to a stand.
function walked(u, count) {
  if (u < 1) return (u * u) / 2
  return u > count ? count - (count + 1 - u) ** 2 / 2 : u - 0.5
}
function unwalked(steps, count) {
  if (steps < 0.5) return Math.sqrt(2 * steps)
  return steps > count - 0.5 ? count + 1 - Math.sqrt(2 * (count - steps)) : steps + 0.5
}

// Seconds on the clock of the schedule: `start` counts metres on the way, and may lie on the way back.
function clock(actor, t) {
  const { route, step, beat, lap, parts } = actor.plan
  const start = actor.start ?? 0
  if (!parts) return modulo(t + start / (actor.speed ?? WALK), lap)
  const metres = start % (2 * route.len)
  const back = metres > route.len
  const walk = parts.find((part) => part.kind === 'walk' && part.back === back)
  return modulo(t + walk.from + unwalked((back ? metres - route.len : metres) / step, walk.count) * beat, lap)
}

// The part under way at t. In a walk u counts its steps and s the metres walked.
function moment(actor, t) {
  const { step, beat, parts } = actor.plan
  const now = clock(actor, t)
  if (!parts) return { kind: 'walk', u: now / beat + 0.5, s: (now / beat) * step, count: Infinity }
  const part = parts.findLast(({ from }) => from <= now)
  const time = now - part.from
  const u = time / beat
  return part.kind === 'walk' ? { ...part, u, s: walked(u, part.count) * step } : { ...part, time }
}

// The height that a figure stands on at [x, z]: ground(x, z) is the terrain, y lifts it, flat leaves the terrain out.
export const floorAt = (actor, x, z, ground) => (actor.y ?? 0) + (actor.flat ? 0 : ground(x, z))

// Where the figure is and which way its body faces.
export function place(actor, t) {
  if (!actor.path) return { x: actor.pos[0], z: actor.pos[1], yaw: actor.yaw }
  const { route } = actor.plan
  const now = moment(actor, t)
  if (now.kind === 'walk') {
    const [x, z, yaw] = along(route, now.back ? route.len - now.s : now.s)
    return { x, z, yaw: now.back ? yaw + Math.PI : yaw }
  }
  const [x, z] = along(route, now.at * route.len)
  return { x, z, yaw: now.kind === 'turn' ? now.yaw + now.by * smooth(0, 1, now.time / now.dur) : now.yaw }
}

// ---- the feet ---------------------------------------------------------------
// A footprint: side 1 is the left foot, width metres from the middle line.
const print = ([x, z, yaw], side, width) => ({
  x: x + Math.cos(yaw) * side * width,
  z: z - Math.sin(yaw) * side * width,
  yaw: yaw + side * TOES,
})
const planted = (at, pitch = 0) => ({ ...at, pitch, lift: 0, swing: 0 })
function carried(from, to, k, pitch, lift) {
  const even = smooth(0, 1, k)
  const ahead = even * 0.85 + k * 0.15
  const yaw = lerp(from.yaw, nearAngle(to.yaw, from.yaw), even)
  return { x: lerp(from.x, to.x, ahead), z: lerp(from.z, to.z, ahead), yaw, pitch, lift, swing: 1 }
}

const HEEL = 0.3 // radians, toes up at heel strike
const TOE = 0.95 // radians, heel up at toe off
const PEEL = 0.4 // the same in a turn on the spot
const KICK = 0.07 // metres that the heel whips up after toe off: it folds the knee

// Metres at scale 1: hip to knee and knee to ankle, the height of the ankle, and what of the foot lies behind and before it.
export const LEG = [0.4, 0.365]
const FOOT = { ankle: 0.08, heel: 0.07, ball: 0.13 }

// The ankle of a foot that rolls over its heel (pitch above 0, toes up) or over its ball (heel up): [ahead, up].
export function ankle(pitch) {
  const [sin, cos] = [Math.sin(pitch), Math.cos(pitch)]
  const back = pitch >= 0 ? FOOT.heel : -FOOT.ball
  return [back * cos - FOOT.ankle * sin - back, back * sin + FOOT.ankle * cos]
}

// Height of the hip joints w steps after a heel strike, from the legs: both nearly straight at the strike, one of them
// upright in the middle of the step. Longer steps rise and fall more, without a number for it.
const LOW = 0.05 // of a step after heel strike, when the hips are lowest; half a step later they are highest
function hipHeight(w, step, { bounce, roll, crouch }) {
  const leg = (LEG[0] + LEG[1]) * 0.994
  const [back, up] = ankle(HEEL * roll)
  const low = Math.sqrt(Math.max(0.05, leg * leg - (step / 2 + back) ** 2)) + up
  const high = leg + FOOT.ankle
  return high - (high - low) * bounce * (0.5 + 0.5 * Math.cos(TAU * (w - LOW))) - crouch
}

// Heel strike, foot flat, heel off: the pitch of a foot `age` steps after it landed. Above 0 the toes are up.
function stancePitch(age, lifts, landing, pushing) {
  if (age < 0.22) return landing * (1 - age / 0.22)
  const off = lifts - 0.5
  return age > off ? -pushing * clamp((age - off) / 0.5) ** 2.2 : 0
}

// Step k carries one foot from print k - 2 to print k while the other stands on print k - 1.
function walkingFeet(actor, { u, count, back }) {
  const { gait, route, lead, step } = actor.plan
  const stops = Number.isFinite(count)
  const sideOf = (i) => ((i + lead) % 2 === 0 ? 1 : -1)
  const metres = (i) => {
    const limps = sideOf(i) * gait.limp > 0 && (!stops || (i >= 0 && i < count - 1)) // not where it stands
    return ((stops ? clamp(i + 1, 0, count) : i + 1) - (limps ? Math.abs(gait.limp) : 0)) * step
  }
  const printOf = (i) => {
    const [x, z, yaw] = along(route, back ? route.len - metres(i) : metres(i))
    const stands = stops && (i < 0 || i >= count - 1)
    const width = (stands ? WIDTH.stand : WIDTH.walk * gait.width) * actor.scale
    return print([x, z, back ? yaw + Math.PI : yaw], sideOf(i), width)
  }
  const share = (i) => (metres(i) - metres(i - 2)) / (2 * step) // of a full stride: the first and last are shorter
  const roll = clamp(0.5 + 0.5 * (actor.speed ?? WALK), 0, 1.15) * gait.roll
  const grounded = (i, age, lifts) =>
    planted(printOf(i), stancePitch(age, lifts, HEEL * roll * share(i), TOE * roll * share(i + 2)))

  const k = Math.floor(u)
  const w = u - k
  const double = stops && k === 0 ? SHIFT : gait.double
  const swung = () => {
    const at = (w - double) / (1 - double)
    const far = roll * share(k)
    const pitch = at < 0.6 ? -TOE * far * (1 - smooth(0.05, 0.6, at)) : HEEL * far * smooth(0.6, 1, at)
    const kick = KICK * far * (at / 0.16) * Math.exp(1 - at / 0.16)
    return carried(printOf(k - 2), printOf(k), at, pitch, gait.lift * share(k) * Math.sin(Math.PI * at) + kick)
  }
  const pair = [w < double ? grounded(k - 2, 1 + w, 1 + double) : swung(), grounded(k - 1, w, 1 + gait.double)]
  const side = sideOf(k)
  const hips = hipHeight(w, step / actor.scale, gait)
  const pace = { feet: side === 1 ? pair : pair.reverse(), hips, w, side, turn: 0, still: 0 }
  if (!stops) return { ...pace, walk: 1, push: 0 }
  return { ...pace, walk: clamp(Math.min(u, count + 1 - u)), push: clamp(1 - u) - clamp(u - count) }
}

function turningFeet(actor, now) {
  const { route } = actor.plan
  const [x, z] = along(route, now.at * route.len)
  const u = now.time / PIVOT
  const k = Math.min(Math.floor(u), PIVOTS - 1)
  const w = u - k
  const sideOf = (i) => (i % 2 === 0 ? 1 : -1) * Math.sign(now.by) // the foot on the inner side goes first
  const printOf = (i) => {
    const yaw = now.yaw + now.by * clamp((i + 1) / (PIVOTS - 1))
    return print([x, z, yaw], sideOf(i), WIDTH.stand * actor.scale)
  }
  const at = clamp((w - 0.2) / 0.8)
  const heel = at === 0 ? smooth(0, 0.2, w) : 1 - smooth(0, 0.7, at)
  const stepping =
    at === 0
      ? planted(printOf(k - 2), -PEEL * heel)
      : carried(printOf(k - 2), printOf(k), at, -PEEL * heel, 0.03 * Math.sin(Math.PI * at))
  const pair = [stepping, planted(printOf(k - 1))]
  const side = sideOf(k)
  return { feet: side === 1 ? pair : pair.reverse(), w, side, walk: 0, push: 0, turn: 1, still: 0 }
}

// Both feet, left then right, and what the body makes of it: w runs from one heel strike to the next, side is the foot in
// the air, hips is the height of the hip joints at scale 1 in a walk, walk is 1 at full pace, push is 1 when setting off
// and -1 when stopping, turn is 1 in a turn on the spot, still is 1 at rest.
export function footing(actor, t) {
  const now = moment(actor, t)
  if (now.kind === 'walk') return walkingFeet(actor, now)
  if (now.kind === 'turn') return turningFeet(actor, now)
  const { route } = actor.plan
  const [x, z] = along(route, now.at * route.len)
  const feet = [1, -1].map((side) => planted(print([x, z, now.yaw], side, WIDTH.stand * actor.scale)))
  const still = smooth(0, 0.6, now.time) * smooth(0, 0.6, now.dur - now.time)
  return { feet, w: 0, side: 1, walk: 0, push: 0, turn: 0, still }
}

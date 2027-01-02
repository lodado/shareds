// What a figure does with its body, second by second. A pose is written as a few key positions and the time between them;
// every move is a function of the second, so that any frame can be drawn again exactly.
//
// Body space: metres at scale 1, x to the left of the figure, y up from the ground, z ahead. Rotations are [x, y, z] in
// radians against the upright body, not against the bone before: a lean of the spine tilts neither the head nor the arms.
import { clamp, hash, lerp, modulo, smooth, TAU } from './math.js'
import { floorAt, nearAngle, place, seedOf, traits } from './motion.js'

// ---- time -------------------------------------------------------------------
const ease = (k) => {
  const c = clamp(k)
  return c * c * c * (c * (6 * c - 15) + 10)
}
const mix = (a, b, k) => a.map((v, i) => lerp(v, b[i], k))
const add = (a, b) => a.map((v, i) => v + b[i])
// The value next to the first bound above r, a number from 0 to 1. The last bound is 1.
const choose = (list, r) => list.find(([bound]) => r < bound)[1]

// Holds a value, then moves to the next one in `move` seconds. New values come every so many seconds on average, at
// irregular moments. pick(r, k) gives the value of slot k; r is its random number.
function held(t, seed, every, move, pick) {
  const u = t / every + hash(seed, 1)
  const k = Math.floor(u)
  const late = hash(seed, 2 * k) * Math.max(0, 1 - move / every)
  const value = (i) => pick(hash(seed, 2 * i + 1), i)
  const [from, to] = [value(k - 1), value(k)]
  const at = ease(((u - k - late) * every) / move)
  return Array.isArray(to) ? mix(from, to, at) : lerp(from, to, at)
}

// Something that happens now and then: 0 to 1 over its length, or -1 in between. One chance every so many seconds.
function event(t, seed, every, length, chance = 1) {
  const u = t / every + hash(seed, 3)
  const k = Math.floor(u)
  if (hash(seed, 5 * k + 2) > chance) return -1
  const at = ((u - k) * every - hash(seed, 5 * k + 3) * Math.max(0, every - length)) / length
  return at >= 0 && at < 1 ? at : -1
}
// Up, hold, down.
const swell = (at, up = 0.25, down = 0.3) => (at < 0 ? 0 : Math.min(ease(at / up), ease((1 - at) / down)))

// Key positions on a loop: [[moment 0..1, value], ...], eased from one to the next.
function keys(at, list) {
  const a = modulo(at, 1)
  const i = list.findLastIndex(([when]) => when <= a)
  const [from, to] = [list.at(i), list[(i + 1) % list.length]]
  const begin = i < 0 ? from[0] - 1 : from[0]
  const end = to[0] + (i === list.length - 1 ? 1 : 0)
  return mix(from[1], to[1], ease((a - begin) / (end - begin)))
}

// ---- hands ------------------------------------------------------------------
// Places for a hand: on the torso or the head they follow it, in the world they stay where they are, in body space. `out`
// is 1 where the elbow points to the side. side is 1 for the left hand and -1 for the right.
const chest = (x, y, z, out) => ({ on: 'torso', p: [x, y, z], out })
const face = (x, y, z) => ({ on: 'head', p: [x, y, z] })
const world = (x, y, z) => ({ on: 'body', p: [x, y, z] })
// From one place to another along a bow that swings out to the front.
const travel = (from, to, k, bow = 0.05) => ({ from, to, k: clamp(k), bow })

const hang = (side, c) => chest(side * (0.22 + 0.012 * c.own[0]), -0.112, 0.02 + 0.04 * hash(c.seed, 40 + side))
const REST = [
  [0.46, hang],
  [0.66, (side) => chest(side * 0.03, 0.06 + side * 0.012, 0.19)], // folded in front
  [0.82, (side) => chest(-side * 0.05, 0.15 + side * 0.03, 0.175 + side * 0.02)], // crossed
  [0.92, (side) => chest(side * 0.175, 0, 0.05, 1)], // on the hips
  [1, (side, c) => (side === 1 ? chest(0.16, -0.05, 0.1) : hang(side, c))], // one in a pocket
]

// The free hands of someone who waits: a posture held for a while, then another one.
function waiting(side, c) {
  const every = 11
  const u = c.t / every + hash(c.seed, 21)
  const k = Math.floor(u)
  const at = ((u - k - 0.8 * hash(c.seed, 300 + k)) * every) / 0.9
  const posture = (i) => choose(REST, hash(c.seed, 400 + i))(side, c)
  return travel(posture(k - 1), posture(k), at, 0.06)
}

// How a tool is carried by someone with nothing else to do: its hand, how the tool is turned, where the other hand goes
// when it takes both, and what it does to the head.
export const GRIPS = {
  umbrella: (side) => ({ hand: chest(side * 0.12, 0.17, 0.2), tool: [-0.05, 0, side * 0.05] }),
  mug(side, c) {
    const sip = swell(event(c.t, c.seed + 60, 8, 3.1), 0.3)
    const hand = travel(chest(side * 0.09, 0.1, 0.25), face(side * 0.01, 0.03, 0.16), sip, 0.03)
    return { hand, tool: [-0.72 * smooth(0.75, 1, sip), 0, 0], nod: -0.16 * sip }
  },
  lantern: (side) => ({ hand: chest(side * 0.25, 0.04, 0.3) }),
  bag: (side, c) => ({ hand: hang(side, c), swings: true }),
  can: (side, c) => ({ hand: hang(side, c) }),
  basket: (side) => ({
    hand: chest(side * 0.19, 0, 0.26),
    other: chest(-side * 0.19, 0, 0.26),
    at: chest(0, 0.1, 0.26),
  }),
  bat: (side) => ({ hand: chest(side * 0.17, 0.1, 0.17), tool: [-1.05, 0, -side * 0.12] }),
  hoe: (side) => ({ hand: chest(side * 0.3, 0.04, 0.2) }), // on a path; on the spot it stands, see STAFF
  broom: (side) => ({ hand: chest(side * 0.3, 0.11, 0.2) }),
  rod: (side) => ({ hand: chest(side * 0.07, 0.02, 0.27), other: chest(-side * 0.02, -0.06, 0.2) }),
  phone(side, c) {
    const up = swell(event(c.t, c.seed + 70, 9, 2.6), 0.15, 0.15) // looks up now and then
    return { hand: chest(side * 0.05, 0.16 - 0.04 * up, 0.25), tool: [-0.5, 0, 0], nod: 0.42 * (1 - up), reads: 1 - up }
  },
}
// Tools that reach from the hand to the ground: metres from the grip to the lower end. Whoever stays on the spot and does
// not work with one stands it beside the foot and keeps the hand on it, whatever the pose would do with that hand.
export const LONG = { hoe: 0.87, broom: 0.94 }
const STAFF = { sit: [0.32, 0.62, 0.22], crouch: [0.3, 0.5, 0.26] } // where that hand is, by stance
function onStaff(act, { toolR, toolL }) {
  const [x, y, z] = STAFF[act.stance] ?? [0.3, 0.96, 0.2]
  const right = toolR in LONG ? world(-x, y, z) : act.right
  const left = toolL in LONG ? world(x, y, z) : act.left
  return { ...act, right, left }
}
// A thing that the recipe draws itself, in parts, is held the way the pose is called, or hangs from the hand.
const OWN = {
  hold: (side) => ({ hand: chest(side * 0.12, 0.08, 0.26) }),
  carry: GRIPS.basket,
  umbrella: GRIPS.umbrella,
}
function gripOf(actor, hand) {
  if (actor[hand]) return GRIPS[actor[hand]]
  return actor.parts?.[hand] ? OWN[actor.pose] ?? GRIPS.bag : null
}

// ---- eyes -------------------------------------------------------------------
const eyesOf = (actor) => (actor.seated || ['sit', 'crouch'].includes(actor.pose) ? 1.1 : 1.5) * actor.scale

// [yaw, pitch] of the head, against the body, to a point of the scene. The look lets go of what is behind the figure or at
// its feet: otherwise the head would whip from one shoulder to the other.
function towards({ x, z, yaw }, eyes, [px, py, pz]) {
  const away = Math.hypot(px - x, pz - z)
  const turn = nearAngle(Math.atan2(px - x, pz - z), yaw) - yaw
  const seen = (1 - smooth(2.2, 2.8, Math.abs(turn))) * smooth(0.1, 0.3, away)
  return [clamp(turn, -1.35, 1.35), clamp((eyes - py) / Math.max(away, 0.1), -0.5, 0.6)].map((v) => v * seen)
}

// People in a conversation speak one after the other, round and round. The one who speaks moves the hands in beats and
// looks at the others one by one; they look over and nod.
const TURN = 4.6 // seconds
const GLANCE = TURN / 2
export function converse(group) {
  if (group.some((actor) => actor.talk))
    throw new Error('A figure takes part in one conversation: name everybody in one stage.talk()')
  group.forEach((actor, index) => Object.assign(actor, { talk: { seed: seedOf(group[0]), index, group } }))
}
function speaker({ seed, group }, t) {
  const k = Math.floor(t / TURN)
  const first = Math.floor(hash(seed, 7) * group.length)
  return { who: modulo(first + k, group.length), at: t - k * TURN }
}
function partner(talk, slot) {
  const { group, index } = talk
  const { who } = speaker(talk, (slot + 0.5) * GLANCE)
  if (who !== index) return group[who]
  return group[(index + 1 + (Math.abs(slot) % (group.length - 1))) % group.length]
}

// Where the look goes when it goes anywhere: to who speaks, or to the point that the recipe names.
function aimOf(actor, t, root, floor, ground) {
  const eyes = floor + eyesOf(actor)
  if (actor.talk) {
    const late = 0.5 * hash(seedOf(actor), 97) // nobody turns on the same beat
    const slot = Math.floor((t - late) / GLANCE)
    const [from, to] = [slot - 1, slot].map((i) => {
      const other = partner(actor.talk, i)
      const { x, z } = place(other, t)
      return towards(root, eyes, [x, floorAt(other, x, z, ground) + eyesOf(other), z])
    })
    return mix(from, to, ease((t - late - slot * GLANCE) / 0.5))
  }
  if (!actor.look) return null
  const [x, y, z] = actor.look.length === 3 ? actor.look : [actor.look[0], eyes, actor.look[1]]
  return towards(root, eyes, [x, y, z])
}

// People hold a look for a few seconds and turn to the next one quickly.
function gaze(c, every = 3.4, span = 0.75) {
  return held(c.t, c.seed + 9, every, 0.33, (r, k) => {
    const away = [(hash(c.seed + 10, k) < 0.5 ? -1 : 1) * span * (0.45 + 0.55 * hash(c.seed + 11, k)), 0.1 * r]
    if (c.aim) return r < 0.72 ? c.aim : mix(c.aim, away, 0.6)
    return r < 0.45 ? [0, 0.04] : away
  })
}

// ---- talking ----------------------------------------------------------------
const GESTURES = [
  [0.19, 0.12, 0.25],
  [0.27, 0.2, 0.22],
  [0.12, 0.24, 0.27],
  [0.24, 0.02, 0.26],
  [0.15, 0.06, 0.3],
]
function gesture(side, c) {
  const [x, y, z] = held(c.t, c.seed + 80 + side, 0.95, 0.34, (r) => GESTURES[Math.floor(r * GESTURES.length)])
  return chest(side * x, y, z)
}
// 1 while the figure speaks, 0 while it listens or is alone.
function speaking(c) {
  if (!c.talk) return 0
  const { who, at } = speaker(c.talk, c.t)
  return who === c.talk.index ? Math.min(ease(at / 0.5), ease((TURN - at) / 0.6)) : 0
}

// ---- bodies at rest ---------------------------------------------------------
const breathing = (c, seconds) => smooth(-0.25, 0.25, Math.sin((c.t / (seconds + c.own[1])) * TAU + c.seed))

// The weight goes from one leg to the other. The hip over the standing leg rises, the shoulders tilt against it.
function standing(c, sway = 1) {
  const side = held(c.t, c.seed + 1, 6.2, 0.95, (r, k) => (k % 2 === 0 ? 1 : -1) * (0.5 + 0.5 * r)) * c.still * sway
  const [yaw, pitch] = gaze(c)
  return {
    hips: { x: 0.05 * side, y: 0, z: 0, r: [0, 0.12 * yaw + 0.06 * side, 0.085 * side] },
    torso: [0.03 + 0.05 * c.own[2], 0.28 * yaw, -0.05 * side],
    head: [pitch + 0.02, yaw, -0.03 * side],
    breath: breathing(c, 3.5),
  }
}

// On a seat 0.45 m above the floor. The lean changes now and then.
const LEANS = [
  [0.35, 0.26],
  [0.75, 0.1],
  [1, -0.06],
]
function sitting(c) {
  const [yaw, pitch] = gaze(c, 3.8, 0.6)
  const lean = held(c.t, c.seed + 2, 9, 1.1, (r) => choose(LEANS, r))
  return {
    hips: { x: 0, y: -0.41, z: 0, r: [0, 0, 0] },
    torso: [lean, 0.3 * yaw, 0.03 * held(c.t, c.seed + 3, 7, 1, (r) => 2 * r - 1)],
    head: [pitch + 0.05 + 0.25 * lean, yaw, 0],
    breath: breathing(c, 3.7),
  }
}
function onLap(side, c) {
  const folded = hash(c.seed, 51) >= 0.5
  return folded ? world(side * 0.028, 0.575 + side * 0.01, 0.26) : world(side * (0.12 + 0.02 * c.own[0]), 0.56, 0.3)
}

// Feet of a figure on the spot, left then right: [x, z, toes out, pitch].
export const STANCES = {
  stand: ([a]) => [
    [0.1, a > 0 ? 0.05 : -0.05, a > 0 ? 0.2 : 0.28],
    [-0.1, a > 0 ? -0.05 : 0.05, a > 0 ? 0.28 : 0.2],
  ],
  work: () => [
    [0.13, 0.04, 0.18],
    [-0.13, -0.04, 0.22],
  ],
  stride: () => [
    [0.1, 0.2, 0.12],
    [-0.12, -0.18, 0.45],
  ],
  sit: ([a]) => [
    [a > 0 ? 0.11 : 0.12, a > 0 ? 0.41 : 0.3, a > 0 ? 0.12 : 0.2],
    [a > 0 ? -0.12 : -0.11, a > 0 ? 0.3 : 0.41, a > 0 ? 0.2 : 0.12],
  ],
  crouch: () => [
    [0.11, 0.2, 0.15],
    [-0.1, -0.2, 0.1, -0.95],
  ],
}

// ---- poses ------------------------------------------------------------------
// A pose gets c: t seconds, seed, own (the three numbers of this figure), rate, grips, desk, seated, aim, talk, still (0
// while the feet move) and passing (on a path). It returns stance, hips { x, y, z, r } with y counted from straight legs,
// torso, head, left and right, and where it needs them shaft, the line of a tool held by both hands, turns, how the tools
// are turned, at, where a tool is that no hand marks, and swings, which hands swing along in a walk.

// The hands of a body that is free to hold, to talk and to nod.
function upper(c, body, hands) {
  const say = speaking(c)
  const right = c.grips.right?.(-1, c)
  const left = c.grips.left?.(1, c)
  const free = (side, rest) => (say > 0 ? travel(rest, gesture(side, c), say, 0.04) : rest)
  const grips = [right, left].filter(Boolean)
  const nods = c.talk && say === 0 ? 0.13 * Math.max(0, Math.sin(event(c.t, c.seed + 90, 3.2, 0.9, 0.7) * TAU * 2)) : 0
  const beat = say * 0.06 * Math.sin(c.t * 5.1 + c.seed)
  const [pitch, yaw, tilt] = body.head
  const nod = grips.reduce((sum, grip) => sum + (grip.nod ?? 0), nods + beat)
  const reads = Math.max(0, ...grips.map((grip) => grip.reads ?? 0))
  return {
    ...body,
    right: right?.hand ?? left?.other ?? free(-1, hands.right),
    left: left?.hand ?? right?.other ?? free(1, hands.left),
    head: [pitch + nod, yaw * (1 - 0.8 * reads), tilt],
    turns: { right: right?.tool, left: left?.tool },
    at: { right: right?.at, left: left?.at },
    swings: { right: right ? right.swings : !left?.other, left: left ? left.swings : !right?.other },
  }
}

const onSeat = (c) => upper(c, { stance: 'sit', ...sitting(c) }, { right: onLap(-1, c), left: onLap(1, c) })
function upright(c) {
  if (c.seated) return onSeat(c)
  const hand = c.passing ? hang : waiting // nobody folds their hands for a stop of two seconds
  return upper(c, { stance: 'stand', ...standing(c) }, { right: hand(-1, c), left: hand(1, c) })
}

export const POSES = {
  idle: upright,
  walk: upright,
  carry: upright,
  hold: upright,
  umbrella: upright,
  sit: onSeat,
  // Hands on a counter, a stove, a keyboard: small circles, now and then a reach to the side or a look up.
  work(c) {
    const desk = c.desk ?? (c.seated ? 0.72 : 0.95)
    const body = c.seated ? sitting(c) : standing(c, 0.6)
    const reach = swell(event(c.t, c.seed + 30, 5.2, 1.7), 0.3, 0.35)
    const side = hash(c.seed, 31) < 0.5 ? -1 : 1
    const glance = swell(event(c.t, c.seed + 32, 8, 1.9, 0.8), 0.15, 0.18) * (1 - reach)
    const up = Math.max(glance, c.talk ? 0.75 : 0)
    const a = c.t * (4.4 + c.own[1]) * c.rate
    const main = world(-0.1 + 0.055 * Math.cos(a), desk + 0.07 + 0.012 * Math.sin(2 * a), 0.37 + 0.045 * Math.sin(a))
    const far = world(side * 0.36, desk + 0.11, 0.33)
    const helps = held(c.t, c.seed + 33, 2.6, 0.4, (r) => [0.1 + 0.1 * r, desk + 0.05 + 0.03 * r, 0.33 + 0.06 * r])
    const hands = {
      right: side === -1 ? travel(main, far, reach) : main,
      left: side === 1 ? travel(world(...helps), far, reach) : world(...helps),
    }
    const bend = clamp((c.seated ? 0.92 : 1.12) - desk, 0.1, 0.42) // the lower the surface, the deeper the bow
    const pose = {
      ...body,
      stance: c.seated ? 'sit' : 'work',
      hips: { ...body.hips, z: -0.1 * bend },
      torso: [bend - 0.1 * up, side * 0.3 * reach + 0.2 * up * body.head[1], body.torso[2]],
      head: [lerp(0.38, body.head[0], up), lerp(side * 0.45 * reach, body.head[1], up), 0],
    }
    return upper({ ...c, grips: {} }, pose, hands)
  },
  // Bowl to mouth. Leans over the bowl, looks up after some bites.
  eat(c) {
    const desk = c.desk ?? (c.seated ? 0.72 : 0.95)
    const body = c.seated ? sitting(c) : standing(c, 0.6)
    const u = (c.t * c.rate) / 3.1 + hash(c.seed, 41)
    const at = u - Math.floor(u)
    const pauses = hash(c.seed, 500 + Math.floor(u)) < 0.22
    const lift = pauses ? 0 : Math.min(ease((at - 0.3) / 0.2), ease((0.9 - at) / 0.24))
    const up = pauses ? swell(at, 0.2, 0.2) : 0
    const stir = 0.02 * Math.sin(c.t * 9) * (1 - lift) * (1 - up)
    return {
      ...body,
      stance: c.seated ? 'sit' : 'work',
      torso: [clamp(1.05 - desk, 0.08, 0.34) + 0.1 * lift, 0, 0],
      head: [lerp(0.4, 0.14, lift) * (1 - up), body.head[1] * up, 0],
      right: travel(world(-0.07 + stir, desk + 0.08, 0.34), face(-0.03, 0.03, 0.17), lift, 0.03),
      left: world(0.1, desk + 0.04, 0.3),
    }
  },
  // Picks something from the ground, here and there, and puts it into a basket in front.
  crouch(c) {
    const u = (c.t * c.rate) / 2.3 + hash(c.seed, 61)
    const k = Math.floor(u)
    const at = u - k
    const chance = (i, from, size) => from + size * hash(c.seed, i)
    const spot = (i) => [chance(600 + i, -0.16, 0.34), chance(700 + i, 0.08, 0.06), chance(800 + i, 0.5, 0.1)]
    const basket = [0.02, 0.3, 0.33]
    const comes = at < 0.72
    const right = comes
      ? mix(spot(k), basket, ease((at - 0.34) / 0.28))
      : mix(basket, spot(k + 1), ease((at - 0.72) / 0.28))
    return {
      stance: 'crouch',
      hips: { x: 0, y: -0.4, z: -0.02, r: [0.12, 0, 0] },
      torso: [0.5 + 0.06 * Math.cos(at * TAU), right[0] * 0.4, 0],
      head: [0.5, right[0] * 0.8, 0],
      right: world(...right),
      left: world(0.16, 0.34, 0.34),
      breath: 0,
    }
  },
  // Lift, a short hold, a fast strike, a stop in the ground, the pull towards the feet.
  hoeing(c) {
    const [angle, y, z, lean, low] = keys((c.t * c.rate) / 2.5 + hash(c.seed, 62), [
      [0, [-0.95, 0.9, 0.54, 0.32, -0.05]],
      [0.34, [0.85, 1.2, 0.49, 0.06, 0]],
      [0.42, [0.92, 1.22, 0.47, 0.02, 0]],
      [0.53, [-0.92, 0.82, 0.56, 0.44, -0.06]],
      [0.63, [-0.92, 0.82, 0.56, 0.44, -0.06]],
      [0.84, [-1.02, 0.85, 0.49, 0.32, -0.04]],
    ])
    const [sin, cos] = [Math.sin(angle), Math.cos(angle)]
    return {
      stance: 'stride',
      hips: { x: 0.02, y: low - 0.015, z: lerp(0, 0.05, clamp(lean / 0.44)), r: [0.1, -0.1, 0] },
      torso: [lean, 0.08, 0],
      head: [0.25 + lean * 0.4, 0, 0],
      right: world(-0.04, y, z),
      left: world(0.02, y - 0.25 * sin, z - 0.25 * cos),
      shaft: [0, -sin, -cos], // from the blade to the other end
      front: [0, -cos, sin], // the blade: it points to the ground ahead, then to the feet
      breath: 0,
    }
  },
  // A long stroke along the floor, a flick, and back through the air.
  sweep(c) {
    const [x, y, turn] = keys((c.t * c.rate) / 1.95 + hash(c.seed, 63), [
      [0, [-0.4, 0, -0.32]],
      [0.06, [-0.4, 0, -0.32]],
      [0.5, [0.34, 0, 0.3]],
      [0.58, [0.42, 0.06, 0.34]],
      [0.78, [0.02, 0.1, 0]],
    ])
    const tip = [x, 0.03 + y, 0.78 - 0.1 * Math.abs(x)]
    const way = [-0.05 + 0.3 * x - tip[0], 1.17 - tip[1], 0.35 - tip[2]]
    const shaft = way.map((v) => v / Math.hypot(...way))
    const along = (metres) => world(...tip.map((v, i) => v + shaft[i] * metres))
    return {
      stance: 'stride',
      hips: { x: 0.06 * turn, y: -0.012, z: 0.02, r: [0.06, 0.35 * turn, 0.05 * turn] },
      torso: [0.24, 0.75 * turn, 0.05 * turn],
      head: [0.36, 0.7 * turn, 0],
      right: along(0.95),
      left: along(1.3),
      shaft,
      breath: 0,
    }
  },
  water(c) {
    const pour = 1 - swell(event(c.t, c.seed + 64, 7.5, 1.9), 0.25, 0.25)
    const turn = 0.3 * Math.sin((c.t * TAU) / 5.2 + c.seed) * pour
    return {
      ...standing(c, 0.5),
      stance: 'stride',
      torso: [0.2 * pour + 0.03, turn, 0],
      head: [0.42 * pour, turn * 1.2, 0],
      right: world(-0.14 + 0.3 * turn, lerp(0.8, 0.98, pour), lerp(0.2, 0.44, pour)),
      left: chest(0.27, -0.03, 0.02),
      turns: { right: [0.72 * pour, 0, 0] },
    }
  },
  aim(c) {
    const yaw = held(c.t, c.seed + 65, 4.2, 0.8, (r) => 0.5 * r - 0.25)
    return {
      ...standing(c, 0.25),
      stance: 'stride',
      torso: [0.12, 0.35 + yaw, 0],
      head: [0.08, yaw, 0],
      right: chest(-0.05, 0.27, 0.27),
      left: chest(0.1, 0.25, 0.42),
      turns: { right: [0.1, yaw, 0] },
    }
  },
  // Dead weight on one side: the head lolls, one arm reaches ahead, the other follows lower or just hangs.
  shamble(c) {
    const slow = Math.sin((c.t * TAU) / (4.3 + c.own[0]) + c.seed)
    const jerk = swell(event(c.t, c.seed + 66, 6, 0.8, 0.6), 0.2, 0.5)
    const bad = c.own[1] > 0 ? 1 : -1
    const high = chest(bad * 0.15, 0.33 + 0.03 * slow, 0.48 + 0.02 * jerk)
    const follows = c.own[2] > -0.3
    const low = follows
      ? chest(-bad * 0.15, 0.17 - 0.04 * slow, 0.42 + 0.06 * jerk)
      : chest(-bad * 0.22, -0.1, 0.1 + 0.04 * slow)
    return {
      stance: 'stand',
      hips: { x: 0.035 * slow * c.still, y: -0.03, z: 0, r: [0.05, 0, 0.05 * slow] },
      torso: [0.27 + 0.05 * slow + 0.12 * jerk, 0.12 * slow - 0.1 * bad, 0.1 * bad],
      head: [0.15 - 0.3 * jerk, 0.25 * bad + 0.1 * slow, 0.34 * bad],
      left: bad === 1 ? high : low,
      right: bad === 1 ? low : high,
      breath: 0,
    }
  },
}

// These walk when they have a path. Any other pose, and whoever is seated, is carried along it, for somebody who rides.
const WALKING = ['walk', 'carry', 'hold', 'umbrella', 'idle', 'shamble']
export const walks = ({ path, pose, seated }) => Boolean(path) && !seated && WALKING.includes(pose)

// What a recipe may change on a pose: radians on top of the motion, or the place of a hand in metres from the feet.
const handAt = (hand) => (act, at, scale) => ({
  ...act,
  [hand]: world(...at.map((v) => v / scale)),
  swings: { ...act.swings, [hand]: false },
})
export const TWEAKS = {
  torso: (act, by) => ({ ...act, torso: add(act.torso, by) }),
  head: (act, by) => ({ ...act, head: add(act.head, by) }),
  left: handAt('left'),
  right: handAt('right'),
}

// The body of a figure at t. root is where it is, floor how high the ground lies there, step what its feet do on a path.
export function perform(actor, t, { root, floor, step, ground }) {
  const seed = seedOf(actor)
  const posed = POSES[actor.pose]({
    t,
    seed,
    own: traits(seed),
    rate: actor.rate,
    grips: { right: gripOf(actor, 'toolR'), left: gripOf(actor, 'toolL') },
    desk: actor.desk && actor.desk / actor.scale,
    seated: actor.seated,
    talk: actor.talk,
    aim: aimOf(actor, t, root, floor, ground),
    still: step ? step.still : 1,
    passing: Boolean(step),
  })
  const act = step || posed.shaft ? posed : onStaff(posed, actor)
  return Object.entries(actor.tweak ?? {}).reduce((changed, [part, by]) => TWEAKS[part](changed, by, actor.scale), act)
}

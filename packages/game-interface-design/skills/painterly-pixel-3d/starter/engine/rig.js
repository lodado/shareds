// The skeleton: a body, two feet and two hands in, one matrix per bone out. Legs and arms are solved backwards from where
// the foot stands and the hand is, so a planted foot and a grip on a handle hold whatever the body does.
import { Euler, Matrix4, Quaternion, Vector3 } from 'three'
import { LONG, perform, STANCES, walks } from './acting.js'
import { clamp, lerp, smooth } from './math.js'
import { ankle, floorAt, footing, LEG, nearAngle, place, seedOf, traits, WALK } from './motion.js'

// In the order of the bone numbers. Figures face +z, their left is +x.
const BONES = 'hips torso head armL foreL armR foreR thighL shinL footL thighR shinR footR toolR toolL'.split(' ')
export const ID = Object.fromEntries(BONES.map((name, i) => [name, i]))
export const newSkeleton = () => BONES.map(() => new Matrix4())

// Metres at scale 1. A joint is measured from the one before it, the hips from the ground.
const HIPS = 0.86
const SPINE = 0.07
const NECK = 0.47
const SHOULDER = [0.2, 0.39]
const HIP = [0.088, -0.02]
const ARM = [0.26, 0.25]

const V = (x = 0, y = 0, z = 0) => new Vector3(x, y, z)
const UP = V(0, 1, 0)
const E = new Euler(0, 0, 0, 'YXZ')
const turned = ([x, y, z]) => new Quaternion().setFromEuler(E.set(x, y, z))
const frame = (at, rotation) => new Matrix4().compose(at, turned(rotation), V(1, 1, 1))

// A limb from a to b: its -y axis runs along it, its front looks towards `front`.
function limb(a, b, front) {
  const y = a.clone().sub(b).normalize()
  const z = front.clone().addScaledVector(y, -front.dot(y))
  if (z.lengthSq() < 1e-6) z.set(y.y, -y.x, 0.001)
  z.normalize()
  return new Matrix4().makeBasis(y.clone().cross(z), y, z).setPosition(a)
}

// Two bones from `a` towards `goal`: the middle joint, which `pole` pulls to its side, and the end.
function reach(a, goal, [upper, lower], pole) {
  const way = goal.clone().sub(a)
  const far = clamp(way.length(), Math.abs(upper - lower) + 0.01, (upper + lower) * 0.998)
  way.normalize()
  const side = pole.clone().addScaledVector(way, -pole.dot(way)).normalize()
  const cos = (upper * upper + far * far - lower * lower) / (2 * upper * far)
  const out = upper * Math.sqrt(Math.max(0, 1 - cos * cos))
  const joint = a
    .clone()
    .addScaledVector(way, upper * cos)
    .addScaledVector(side, out)
  return [joint, a.clone().addScaledVector(way, far)]
}

// ---- walking ----------------------------------------------------------------
const STRIDE = { sway: 0.028, yaw: 0.1, list: 0.055 } // the hips: metres to the side, radians round and down

const paceOf = (actor, most) => clamp((actor.speed ?? WALK) / WALK, 0.45, most)

// What walking adds to a pose: the hips swing over the planted foot, drop when both feet are down and turn with the leg
// that leads, the shoulders turn against them, and the head is ahead of a corner by `ahead` radians.
function inStep(act, step, actor, ahead) {
  const { walk, w, side, push, turn } = step
  const { gait } = actor.plan
  const body = walk > 0 || push !== 0 ? 0.5 + 0.5 * walk : turn
  const swing = Math.sin(Math.PI * w)
  const lead = Math.cos(Math.PI * w)
  const calm = 1 - 0.55 * walk
  const { hips, torso, head } = act
  return {
    ...act,
    hips: {
      x: hips.x - side * STRIDE.sway * gait.sway * swing * body,
      y: hips.y - turn * 0.01 * swing,
      z: hips.z,
      r: [
        hips.r[0],
        hips.r[1] * (1 - walk) + side * STRIDE.yaw * lead * walk * gait.roll,
        hips.r[2] * (1 - walk) - side * STRIDE.list * swing * body,
      ],
    },
    torso: [
      torso[0] + walk * gait.lean * paceOf(actor, 1.5) + 0.1 * push,
      torso[1] * calm - side * 0.085 * lead * walk * gait.arms + 0.55 * ahead,
      torso[2] * (1 - 0.7 * walk) + side * gait.rock * swing * body,
    ],
    head: [head[0] * (1 - 0.3 * walk), head[1] * calm * (1 - Math.min(1, Math.abs(ahead))) + ahead, head[2]],
  }
}

// Where the hand of a swinging arm is. Arms move against the legs, and the forearm trails.
function swungHand(side, step, actor, shoulder) {
  const sign = side === step.side ? 1 : -1
  const size = (0.1 + 0.17 * paceOf(actor, 1.6)) * actor.plan.gait.arms * step.walk
  const upper = 0.05 - size * sign * Math.cos(Math.PI * (step.w - 0.08))
  const fore = upper - 0.24 - 0.4 * size * (1 + sign * Math.cos(Math.PI * (step.w - 0.2)))
  const along = (axis) => -axis(upper) * ARM[0] - axis(fore) * ARM[1]
  return shoulder.clone().add(V(side * 0.03, along(Math.cos), along(Math.sin)))
}

// ---- the solver -------------------------------------------------------------
const hipJoints = (hips) => [1, -1].map((side) => V(side * HIP[0], HIP[1], 0).applyMatrix4(hips))

// The hips are as high as the legs on the ground allow: a pose counts y from there, so a standing leg is straight by
// itself. In a walk they go up and down with the steps, and a seat carries them at its own height.
function placeHips({ hips: { x, y, z, r }, stance }, feet, step) {
  const at = (height) => frame(V(x, height, z), r)
  if (stance === 'sit') return at(HIPS + y)
  const long = (LEG[0] + LEG[1]) * 0.995
  const tops = hipJoints(at(0)).map((joint, i) => {
    if (feet[i].lift > 0) return Infinity
    const away = Math.hypot(joint.x - feet[i].ankle.x, joint.z - feet[i].ankle.z)
    return feet[i].ankle.y + Math.sqrt(Math.max(0.02, long * long - away * away)) - joint.y
  })
  const top = Math.min(...tops)
  return at(step?.walk > 0 ? lerp(top + y, Math.min(top, step.hips - HIP[1]), step.walk) : top + y)
}

function legs(put, hips, feet, yaw) {
  const joints = hipJoints(hips)
  ;['L', 'R'].forEach((letter, i) => {
    const way = (feet[i].yaw + yaw) / 2 + (i === 0 ? 0.06 : -0.06)
    const front = V(Math.sin(way), 0.15, Math.cos(way))
    const [knee, end] = reach(joints[i], feet[i].ankle, LEG, front)
    put(`thigh${letter}`, limb(joints[i], knee, front))
    put(`shin${letter}`, limb(knee, end, front))
    put(`foot${letter}`, frame(end, [-feet[i].pitch, feet[i].yaw, 0]))
  })
}

// Places of acting.js to points in body space, and how far to the side a hand there pushes its elbow.
function spotIn(frames, spot) {
  if (!spot.to) return V(...spot.p).applyMatrix4(frames[spot.on])
  const bow = spot.bow * 4 * spot.k * (1 - spot.k)
  return spotIn(frames, spot.from).lerp(spotIn(frames, spot.to), spot.k).add(V(0, 0, bow))
}
const elbowOut = (spot) => (spot.to ? lerp(elbowOut(spot.from), elbowOut(spot.to), spot.k) : spot.out ?? 0)

function arms(put, frames, act, swingAt) {
  const facing = act.torso[1]
  const facingIt = (v) => v.applyAxisAngle(UP, facing)
  return Object.fromEntries(
    [
      ['left', 'L', 1],
      ['right', 'R', -1],
    ].map(([key, letter, side]) => {
      const shoulder = V(side * SHOULDER[0], SHOULDER[1], 0).applyMatrix4(frames.torso)
      const goal = swingAt(side, act.swings?.[key], spotIn(frames, act[key]), shoulder)
      // The elbow of a hanging arm points back, that of a hand in front of the body out and down, clear of the ribs.
      const way = goal.clone().sub(shoulder).applyAxisAngle(UP, -facing)
      const raised = Math.max(elbowOut(act[key]), smooth(-0.34, -0.2, way.y), smooth(0.04, 0.13, -side * way.x))
      const pole = facingIt(V(side * lerp(0.3, 1, raised), lerp(0, -0.7, raised), lerp(-1, -0.2, raised)))
      const [elbow, hand] = reach(shoulder, goal, ARM, pole)
      const front = facingIt(V(-side * 0.35, 0.2, 1))
      put(`arm${letter}`, limb(shoulder, elbow, front))
      put(`fore${letter}`, limb(elbow, hand, front))
      return [key, hand]
    }),
  )
}

// Tools hang or stand upright whatever the arm does, or lie along a shaft that both hands hold. A long one slides through
// the hand: it stands still on the ground, and on a path it is carried just above it.
function tool(grip, long, step, facing, [rx, ry, rz] = [0, 0, 0]) {
  if (!long) return frame(grip, [rx, ry + facing, rz])
  if (step) return frame(V(grip.x, Math.max(long + 0.06, grip.y), grip.z), [0, facing, 0])
  return frame(V(grip.x, Math.max(long, grip.y - 0.2), grip.z), [0, 0, 0])
}

// Writes the bones of a figure at t. env: snap moves a Vector3 to the nearest whole pixel of the screen, unit is the
// height of one pixel in metres, ground(x, z) the height of the terrain.
export function poseActor(actor, bones, t, env) {
  const root = place(actor, t)
  const size = actor.scale
  const heightAt = (x, z) => floorAt(actor, x, z, env.ground)
  const floor = heightAt(root.x, root.z)
  const step = walks(actor) ? footing(actor, t) : null
  let act = perform(actor, t, { root, floor, step, ground: env.ground })
  if (step) {
    const ahead = nearAngle(place(actor, t + 0.42).yaw, root.yaw) - root.yaw
    act = inStep(act, step, actor, clamp(ahead, -1.1, 1.1))
  }

  // World to body space and back. Hips and feet land on whole pixels, so nothing shimmers.
  const base = new Matrix4().compose(V(root.x, floor, root.z), turned([0, root.yaw, 0]), V(size, size, size))
  const inverse = base.clone().invert()
  const onPixel = (v) => env.snap(v.applyMatrix4(base)).applyMatrix4(inverse)
  const put = (name, matrix) => bones[ID[name]].multiplyMatrices(base, matrix)

  const soles = step
    ? step.feet.map(({ x, z, yaw, pitch, lift }) => {
        const at = env.snap(V(x, heightAt(x, z), z)).applyMatrix4(inverse)
        return { at, yaw: nearAngle(yaw, root.yaw) - root.yaw, pitch, lift }
      })
    : STANCES[act.stance](traits(seedOf(actor))).map(([x, z, toes, pitch = 0], i) => {
        return { at: onPixel(V(x, 0, z)), yaw: i === 0 ? toes : -toes, pitch, lift: 0 }
      })
  const feet = soles.map(({ at, yaw, pitch, lift }) => {
    const [ahead, up] = ankle(pitch)
    return { yaw, pitch, lift, ankle: at.add(V(Math.sin(yaw) * ahead, up + lift, Math.cos(yaw) * ahead)) }
  })

  const hips = placeHips(act, feet, step)
  hips.setPosition(onPixel(V().setFromMatrixPosition(hips)))
  put('hips', hips)
  legs(put, hips, feet, act.hips.r[1])

  const waist = V(0, SPINE, 0).applyMatrix4(hips)
  if (act.breath > 0.5) waist.y += env.unit / size // a breath is one pixel
  const torso = frame(waist, act.torso)
  put('torso', torso)
  const [nod, look, tilt] = act.head
  const neck = V(0, NECK, 0).applyMatrix4(torso)
  const head = frame(neck, [nod, clamp(look, act.torso[1] - 1.2, act.torso[1] + 1.2), tilt])
  put('head', head)

  const frames = { torso, head, body: new Matrix4() }
  const hands = arms(put, frames, act, (side, swings, goal, shoulder) =>
    step && swings ? goal.lerp(swungHand(side, step, actor, shoulder), 1 - step.still) : goal,
  )

  for (const [key, name] of [
    ['right', 'toolR'],
    ['left', 'toolL'],
  ]) {
    const grip = act.at?.[key] ? spotIn(frames, act.at[key]) : hands[key]
    put(name, tool(grip, LONG[actor[name]], step, act.torso[1], act.turns?.[key]))
  }
  if (act.shaft)
    put('toolR', limb(hands.right, hands.right.clone().sub(V(...act.shaft)), V(...(act.front ?? [0, 0, 1]))))
}

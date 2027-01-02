import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import path from 'node:path'
import process from 'node:process'
// eslint-disable-next-line test/no-import-node-test -- standalone package contract checks.
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { converse, GRIPS, perform, POSES, walks } from '../skills/painterly-pixel-3d/starter/engine/acting.js'
import {
  checkActor,
  checkPane,
  checkPath,
  lookUp,
  onlyKnown,
  onlyNumbers,
  SCENE_NAME,
} from '../skills/painterly-pixel-3d/starter/engine/check.js'
import { fitPicture } from '../skills/painterly-pixel-3d/starter/engine/fit.js'
import { polySdf } from '../skills/painterly-pixel-3d/starter/engine/math.js'
import {
  ankle,
  footing,
  LEG,
  period,
  place,
  schedule,
  sharpest,
} from '../skills/painterly-pixel-3d/starter/engine/motion.js'
import { contacts } from '../skills/painterly-pixel-3d/starter/scripts/contacts.mjs'
import { numbers } from '../skills/painterly-pixel-3d/starter/scripts/options.mjs'

// The painterly skeleton is solved with the vectors of three.js, which this package does not install: a stand-in does it.
const THREE = new URL('fixtures/three-math.mjs', import.meta.url).href
registerHooks({
  resolve: (name, context, next) => (name === 'three' ? { url: THREE, shortCircuit: true } : next(name, context)),
})
const { ID, newSkeleton, poseActor } = await import('../skills/painterly-pixel-3d/starter/engine/rig.js')
const { TOOLS } = await import('../skills/painterly-pixel-3d/starter/engine/actors.js')

// Structural and headless checks that need no install; typecheck, Steiger, build and browser run in a copy.
const STARTER = fileURLToPath(new URL('../skills/threejs-game-wireframe/starter/', import.meta.url))
const SLICE = path.join(STARTER, 'src/pages/play')
const PAINTERLY = fileURLToPath(new URL('../skills/painterly-pixel-3d/', import.meta.url))

test('starter headless ECS tests pass under Node type stripping', () => {
  const result = spawnSync(process.execPath, ['--test', 'src/**/*.test.ts'], { cwd: STARTER, encoding: 'utf8' })
  assert.equal(result.status, 0, result.stdout + result.stderr)
})

test('starter ships without installed or generated output', () => {
  for (const dir of ['node_modules', 'dist', 'test-results', 'playwright-report']) {
    assert.ok(!existsSync(path.join(STARTER, dir)), `${dir} would be copied into every plugin install`)
  }
})

test('starter keeps FSD layers only, with no extra top-level ECS layer', () => {
  assert.deepEqual(readdirSync(path.join(STARTER, 'src')).sort(), ['app', 'pages'])
  assert.deepEqual(readdirSync(path.join(SLICE, 'model')).sort(), ['__test__', 'ecs', 'game-session.ts', 'runtime'])
  assert.equal(
    readFileSync(path.join(SLICE, 'index.ts'), 'utf8').trim(),
    "export { mountPlayPage } from './ui/play-page.ts'",
  )
})

test('shape-only starter remains free of GLB loaders, model URLs and preload side effects', () => {
  const sourceFiles = []
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        walk(file)
        continue
      }
      if (/\.(?:ts|tsx|js|jsx|md|json)$/.test(entry.name)) sourceFiles.push(file)
    }
  }
  walk(STARTER)
  const source = sourceFiles.map((file) => readFileSync(file, 'utf8')).join('\n')
  assert.doesNotMatch(source, /GLTFLoader|useGLTF|useLoader|\.glb(?:['"`?]|$)|preloadAll/i)
})

test('architecture doc lists systems in the order stepWorld runs them', () => {
  const source = readFileSync(path.join(SLICE, 'model/ecs/step-world.ts'), 'utf8')
  const start = source.indexOf('export function stepWorld(')
  const body = source.slice(start, source.indexOf('\n}\n', start))
  const called = [...body.matchAll(/\b(?<name>[a-z]\w*)\(world,/g)].map((m) => m.groups.name)
  const doc = readFileSync(path.join(SLICE, '__docs__/architecture.md'), 'utf8')
  const documented = [...doc.matchAll(/^\d+\. `(?<name>\w+)`/gm)].map((m) => m.groups.name)
  assert.deepEqual(documented, called)
  assert.equal(called.length, 5)
})

// The painterly starter's contact audit, on plain data shaped like a built stage: no three.js, no browser.
const stage = ({ walls = [], glass = [], leaves = [], plants = [], ground = () => 0, actors }) => ({
  cam: { ppm: 24 * Math.SQRT2, pitch: 30, yaw: 45, target: [0, 0, 0] },
  ground,
  kit: { pos: walls.flat(2) },
  glass: glass.map((q) => ({ q })),
  cards: {
    data: {
      iPos: [...leaves, ...plants.map(({ at: [x, z] }) => [x, 0, z])].flat(),
      iRect: [...leaves.map(() => [0, 0, 15, 13]), ...plants.map(({ pixels }) => [0, 0, 17, pixels])].flat(),
      iMisc: [...leaves.map(() => [0.5, 0, 0.5, 0]), ...plants.map(() => [0, 0, 0.5, 0])].flat(),
    },
  },
  actors,
})
// An upright sheet at x, as the two triangles the kit would store.
const sheet = (x, [z0, z1], [y0, y1]) => [
  [x, y0, z0],
  [x, y0, z1],
  [x, y1, z1],
  [x, y0, z0],
  [x, y1, z1],
  [x, y1, z0],
]
const walker = (route, more = {}) => {
  const actor = { pose: 'walk', path: route, scale: 1, phase: 0, ...more }
  return { ...actor, plan: schedule(actor) }
}
const stander = (pos, more = {}) => ({ pose: 'idle', pos, yaw: 0, scale: 1, ...more })
// Starts and ends outside the picture at every angle the viewer can turn to.
const ACROSS = [
  [-20, 0],
  [20, 0],
]
const kinds = (content) => contacts(stage(content)).map((found) => found.kind)
const TALL = [0, 2.5]

test('a figure that walks through a wall fails the contact audit and a doorway lets it pass', () => {
  const doorway = (half) => [sheet(0, [-4, -half], TALL), sheet(0, [half, 4], TALL)]
  const through = (walls) => kinds({ walls, actors: [walker(ACROSS)] })
  assert.deepEqual(through([sheet(0, [-4, 4], TALL)]), ['scenery'])
  assert.deepEqual(through(doorway(0.45)), [])
  // the body counts as 0.2 m to either side of the path, and grows with the figure
  assert.deepEqual(through(doorway(0.19)), ['scenery'])
  assert.deepEqual(through(doorway(0.21)), [])
  const giant = walker(
    ACROSS.map(([x]) => [x * 2, 0]),
    { scale: 3 },
  )
  assert.deepEqual(kinds({ walls: doorway(0.45), actors: [giant] }), ['scenery'])
  assert.deepEqual(kinds({ walls: doorway(0.61), actors: [giant] }), [])
})

test('the contact audit looks at the whole way and at the height of the ground', () => {
  // between two looks that are further apart than the body is wide there would be room for a wall
  for (const x of [0.3, 1.1, 1.7, 7.5, -11.3]) {
    assert.deepEqual(kinds({ walls: [sheet(x, [-4, 4], TALL)], actors: [walker(ACROSS)] }), ['scenery'], `wall at ${x}`)
  }
  const hill = { ground: (x) => (Math.abs(x) < 2 ? 2.2 : 0), actors: [walker(ACROSS)] }
  assert.deepEqual(kinds({ ...hill, walls: [sheet(0, [-4, 4], TALL)] }), [], 'the wall ends below the knee up there')
  assert.deepEqual(kinds({ ...hill, walls: [sheet(0, [-4, 4], [3, 5])] }), ['scenery'])
  assert.deepEqual(kinds({ ...hill, walls: [sheet(0, [-4, 4], [3, 5])], actors: [walker(ACROSS, { flat: true })] }), [])
})

test('the contact audit stops a figure at a pane of glass as well', () => {
  const pane = [
    [0, 0, -1],
    [0, 0, 1],
    [0, 2, 1],
    [0, 2, -1],
  ]
  assert.deepEqual(kinds({ glass: [pane], actors: [walker(ACROSS)] }), ['scenery'])
})

test('a sloping rope is an obstacle only where it hangs between knee and shoulder', () => {
  // 2.4 m high at z = -1.5, on the ground at z = 1.5, so at shoulder height at z = -0.375 and at the knee at z = 1;
  // its plane is upright and cuts every body on the way, only its edges tell where it is
  const rope = [
    [0, 2.4, -1.5],
    [0, 2.42, -1.5],
    [0, 0.02, 1.5],
    [0, 2.4, -1.5],
    [0, 0.02, 1.5],
    [0, 0, 1.5],
  ]
  const at = (z) => {
    const route = ACROSS.map(([x]) => [x, z])
    return kinds({ walls: [rope], actors: [walker(route)] })
  }
  assert.deepEqual(at(-0.6), [])
  assert.deepEqual(at(-0.55), ['scenery'])
  assert.deepEqual(at(1.15), ['scenery'])
  assert.deepEqual(at(1.25), [])
})

test('the contact audit looks between knee and shoulder, so kerbs and lintels are no obstacle', () => {
  const height = (...range) => kinds({ walls: [sheet(0, [-4, 4], range)], actors: [walker(ACROSS)] })
  assert.deepEqual(height(0, 0.39), [])
  assert.deepEqual(height(0, 0.41), ['scenery'])
  assert.deepEqual(height(1.51, 3), [])
  assert.deepEqual(height(1.49, 3), ['scenery'])
})

test('the contact audit forgives two leaf cards on a path and reports three', () => {
  const leaves = (n) => Array.from({ length: n }, (_, i) => [0, 1 + i * 0.1, 0])
  assert.deepEqual(kinds({ leaves: leaves(2), actors: [walker(ACROSS)] }), [])
  assert.deepEqual(kinds({ leaves: leaves(3), actors: [walker(ACROSS)] }), ['foliage'])
})

test('a plant on one card stops a figure when it grows past the hip, and flowers do not', () => {
  // 29.4 pixels a metre for anything upright: 24 pixels are 0.82 m, 23 are 0.78 m
  const meets = (pixels, z = 0) => kinds({ plants: [{ at: [0, z], pixels }], actors: [walker(ACROSS)] })
  assert.deepEqual(meets(24), ['foliage'])
  assert.deepEqual(meets(23), [])
  assert.deepEqual(meets(60), ['foliage'], 'also one that is taller than the figure')
  assert.deepEqual(meets(24, 0.21), [], 'beside the path')
})

test('the contact audit reports a pair once when one of them walks within half a metre of the other', () => {
  const beside = (z, more) => kinds({ actors: [walker(ACROSS), stander([0, z], more)] })
  assert.deepEqual(beside(0.49), ['actors'])
  assert.deepEqual(beside(0.51), [])
  assert.deepEqual(beside(0.1, { y: 2.6 }), [], 'someone on the floor above is not in the way')
  const still = (gap) => kinds({ actors: [stander([0, 0]), stander([0, gap])] })
  assert.deepEqual(still(0.24), ['actors'], 'two on one spot')
  assert.deepEqual(still(0.26), [], 'two side by side on a bench')
})

test('the contact audit finds a figure that stands in a wall or a bush, not one that leans on it or sits', () => {
  // on the spot the body counts as 0.08 m to either side, from hip to shoulder
  const beside = (x, more) => kinds({ walls: [sheet(x, [-1, 1], TALL)], actors: [stander([0, 0], more)] })
  assert.deepEqual(beside(0.07), ['scenery'])
  assert.deepEqual(beside(0.09), [])
  assert.deepEqual(beside(0.07, { pose: 'sit' }), [], 'a chair touches whoever sits in it')
  assert.deepEqual(beside(0.07, { pose: 'eat', seated: true }), [], 'and whoever eats in it')
  const counter = (top) => kinds({ walls: [sheet(0, [-1, 1], [0, top])], actors: [stander([0, 0])] })
  assert.deepEqual(counter(0.79), [])
  assert.deepEqual(counter(0.81), ['scenery'])
  const leaves = [1, 1.1, 1.2].map((y) => [0, y, 0])
  assert.deepEqual(kinds({ leaves, actors: [stander([0, 0])] }), ['foliage'])
})

test('the contact audit finds two walkers whose rounds bring them together only after minutes', () => {
  // 50 s and 51 s a round on crossing paths: the second one is 12 rounds early, and loses a second in each
  const down = ACROSS.map(([x, z]) => [z, x])
  const pair = (more) => kinds({ actors: [walker(ACROSS), walker(down, more)] })
  assert.deepEqual(pair({ speed: 40 / 51, start: 10 }), ['actors'])
  assert.deepEqual(pair({ start: 10 }), [], 'in step they never meet')
})

test('the contact audit reports a looping walk that begins or ends where the camera can see it', () => {
  const loop = (route, more) => kinds({ actors: [walker(route, more)] })
  const inView = [
    [-20, 0],
    [0, 0],
  ]
  // hidden at the starting angle, in the picture once the viewer has turned 30 degrees
  const roundTheCorner = [
    [12, -6],
    [30, -15],
  ]
  assert.deepEqual(loop(ACROSS), [])
  assert.deepEqual(loop(inView), ['frame'])
  assert.deepEqual(loop(roundTheCorner), ['frame'])
  assert.deepEqual(loop(inView, { loop: 'bounce' }), [], 'turning round in view is fine')
  const round = (gap) => [
    [0, 0],
    [3, 0],
    [3, 3],
    [0, 3],
    [0, gap],
  ]
  assert.deepEqual(loop(round(0)), [], 'a closed round has no seam')
  assert.deepEqual(loop(round(0.3)), ['frame', 'frame'], 'a gap of ten pixels is a jump')
})

test('the contact audit reports corners that spin a figure round', () => {
  const along = (points, more) => kinds({ actors: [walker(points, more)] })
  const twoCorners = (apart) => [
    [-20, 0],
    [0, 0],
    [0, apart],
    [-20, apart],
  ]
  assert.deepEqual(along(twoCorners(1)), [])
  assert.deepEqual(along(twoCorners(0.5)), ['spin'])
  const oneCorner = [
    [-20, 0],
    [0, 0],
    [0, 20],
  ]
  assert.deepEqual(along(oneCorner, { speed: 1.6 }), [])
  assert.deepEqual(along(oneCorner, { speed: 1.9 }), ['spin'], 'a fast walk needs a wider curve')
  assert.deepEqual(along(oneCorner, { pose: 'sit', speed: 5 }), ['spin'], 'and so does a rider')
  const small = [
    [0, 0],
    [0.6, 0],
    [0.6, 0.6],
    [0, 0.6],
    [0, 0],
  ]
  assert.deepEqual(along(small), ['spin'], 'a closed round as well')
  const end = [
    [0, 0],
    [0.5, 0],
    [0.5, 20],
  ]
  assert.deepEqual(along(end, { loop: 'bounce' }), ['spin'], 'a corner right after the end of the path')
  const lanes = (half) => [
    [-half, 0],
    [half, 0],
    [half, 1],
    [-half, 1],
    [-half, 0],
  ]
  assert.deepEqual(along(lanes(20), { speed: 1.4 }), [], 'nobody sees how it turns round out of the picture')
  assert.deepEqual(along(lanes(4), { speed: 1.4 }), ['spin'])
})

// How people move in the painterly starter, twelve pictures a second, without a renderer.
const SHOTS = 12
const filmed = (look, seconds) => Array.from({ length: Math.floor(seconds * SHOTS) }, (_, k) => look(k / SHOTS))
const between = (list, measure) => list.slice(1).map((now, i) => measure(list[i], now))
const gap = (a, b) => Math.hypot(b.x - a.x, b.z - a.z)
const turned = (a, b) => (Math.abs(Math.atan2(Math.sin(b.yaw - a.yaw), Math.cos(b.yaw - a.yaw))) * 180) / Math.PI
const CORNER = [
  [0, 0],
  [5, 0],
  [5, 5],
]
const ROUND = [
  [0, 0],
  [4, 0],
  [4, 4],
  [0, 4],
  [0, 0],
]

test('a planted foot keeps its place until it is lifted, and one foot always carries the body', () => {
  const walks = [
    [ACROSS, {}],
    [CORNER, { speed: 1.4 }],
    [CORNER, { speed: 0.4, scale: 0.7 }],
    [ROUND, {}],
    [CORNER, { loop: 'bounce' }],
    [CORNER, { loop: 'bounce', pose: 'shamble', speed: 0.3 }],
    ...[0, 1.7, 3.4, 5.1].map((phase) => [ROUND, { pose: 'shamble', speed: 0.5, phase }]),
  ]
  for (const [route, more] of walks) {
    const figure = walker(route, more)
    const seconds = route === ROUND || more.loop ? 2 * period(figure) : period(figure) - 0.1 // an open walk jumps back
    const feet = filmed((t) => footing(figure, t).feet, seconds)
    const what = JSON.stringify(more)
    assert.ok(
      feet.every(([left, right]) => !left.swing || !right.swing),
      `${what} flies`,
    )
    for (const i of [0, 1]) {
      const slips = between(feet, (a, b) => (a[i].swing || b[i].swing ? 0 : gap(a[i], b[i])))
      assert.ok(Math.max(...slips) < 1e-9, `${what} slides by ${Math.max(...slips)} m`)
      assert.ok(feet.filter((pair) => pair[i].swing).length > SHOTS, `${what} drags foot ${i}`)
    }
  }
})

test('somebody who shambles steps short with one foot, over and over, and a walker with neither', () => {
  const evenness = (pose) => {
    const figure = walker(ACROSS, { pose, speed: 0.5 })
    const standing = filmed((t) => footing(figure, t).feet, 10).filter(([left, right]) => !left.swing && !right.swing)
    const steps = standing.map(([left, right]) => Math.abs(left.x - right.x))
    return Math.min(...steps) / Math.max(...steps)
  }
  const [walks, shambles] = [evenness('walk'), evenness('shamble')]
  assert.ok(walks > 0.99, `a walker's shorter step is ${walks} of the longer one`)
  assert.ok(shambles > 0.4 && shambles < 0.7, `the shorter step of somebody who shambles is ${shambles} of the longer one`)
})

test('a walker takes a corner in a curve near the drawn line, without a jerk', () => {
  const figure = walker(CORNER, {})
  const way = filmed((t) => place(figure, t), period(figure) - 0.1)
  assert.ok(Math.max(...between(way, turned)) < 10, 'the whole corner used to be one picture')
  assert.ok(Math.max(...between(way, gap)) < (0.8 / SHOTS) * 1.01)
  const off = way.map(({ x, z }) => Math.min(Math.abs(z), Math.abs(x - 5)))
  assert.ok(Math.max(...off) < 0.3, `${Math.max(...off)} m beside the path`)
})

test('the sharpest turn of a way is the largest one between any two pictures', () => {
  const zigzag = walker([
    [-20, 0],
    [0, 0],
    [0.1, 0.5],
    [0.1, 20],
  ])
  const moments = Array.from({ length: 8000 }, (_, i) => (i / 8000) * (period(zigzag) - 1 / SHOTS))
  const most = Math.max(...moments.map((t) => turned(place(zigzag, t), place(zigzag, t + 1 / SHOTS))))
  const { by, x, z } = sharpest(zigzag)
  assert.ok(Math.abs((by * 180) / Math.PI - most) < 0.1, `${(by * 180) / Math.PI} degrees, seen ${most}`)
  assert.ok(Math.hypot(x, z) < 1, `found at ${x}, ${z}`)
})

test('a figure that bounces stops at either end, turns on the spot and walks back', () => {
  const route = [
    [0, 0],
    [4, 0],
  ]
  const figure = walker(route, { loop: 'bounce', wait: 3 })
  const way = filmed((t) => place(figure, t), 2 * period(figure))
  assert.ok(Math.max(...between(way, turned)) < 15)
  assert.ok(Math.max(...between(way, gap)) < (0.8 / SHOTS) * 1.01)
  const reached = way.map(({ x }) => x)
  assert.ok(Math.abs(Math.min(...reached)) < 0.01 && Math.abs(Math.max(...reached) - 4) < 0.01)
  const still = between(way, (a, b) => gap(a, b) === 0 && turned(a, b) === 0).filter(Boolean).length / SHOTS
  assert.ok(still > 4 * 3 && still < 4 * 3.3, `stands for ${still} s at four ends`)
  const back = way.filter(({ x }, k) => k > 0 && x < way[k - 1].x - 0.01)
  assert.ok(back.every(({ yaw }) => turned({ yaw }, { yaw: -Math.PI / 2 }) < 1e-6), 'faces where it goes')
  assert.equal(walker(route, { loop: 'bounce', wait: 3 }).plan.lap, figure.plan.lap, 'the same figure every time')
})

test('a figure is somewhere before second zero too, for a trail that is drawn behind it', () => {
  const route = [
    [0, 0],
    [4, 0],
  ]
  for (const more of [{}, { loop: 'bounce' }, { loop: 'bounce', start: 5 }]) {
    const figure = walker(route, more)
    for (const t of [0.1, 2, period(figure) - 0.1]) {
      const [now, before] = [t, t - 3 * period(figure)].map((when) => place(figure, when))
      assert.ok(gap(now, before) < 1e-6 && turned(now, before) < 1e-3, `${JSON.stringify(more)} at ${t} s`)
    }
  }
})

test('start counts the metres a figure has walked already, the way back included', () => {
  const route = [
    [0, 0],
    [4, 0],
  ]
  for (const metres of [0, 0.1, 1.7, 3.95, 4.2, 6, 7.9]) {
    const { x } = place(walker(route, { loop: 'bounce', start: metres }), 0)
    assert.ok(Math.abs(x - (metres < 4 ? metres : 8 - metres)) < 1e-6, `${metres} m: x = ${x}`)
  }
  assert.ok(Math.abs(place(walker(route, { start: 1.5 }), 0).x - 1.5) < 1e-6)
})

test('a path that nobody could walk is refused', () => {
  checkPath(CORNER)
  checkPath(ROUND)
  const few = { message: 'An actor path needs two or more points, and no point twice in a row' }
  assert.throws(() => checkPath([[0, 0]]), few)
  assert.throws(() => checkPath([CORNER[0], CORNER[0], CORNER[1]]), few)
  const sharp = (x, z) => ({
    message: `An actor path turns back at [${x}, ${z}]: cut that corner with a second point 1.6 m on, or end there with loop: 'bounce'`,
  })
  const there = [CORNER[0], CORNER[1]]
  assert.throws(() => checkPath([...there, [0, 1]]), sharp(5, 0))
  assert.throws(() => checkPath([...there, CORNER[0]]), sharp(5, 0), 'there and back on one line')
  checkPath([...there, [4, 1.8]]) // 119 degrees
  const wedge = [
    [0, 0],
    [3, 0.7],
    [3, -0.7],
    [0, 0],
  ]
  assert.throws(() => checkPath(wedge), sharp(0, 0), 'the corner where a closed round begins')
})

test('a knee is nearly straight when the heel lands and bends by 55 to 65 degrees while the foot swings', () => {
  const [thigh, shin] = LEG
  // the legs are solved from hip and ankle, so the distance between the two says how far the knee is bent
  const bend = (figure, t, i) => {
    const { feet, hips } = footing(figure, t)
    const [ahead, up] = ankle(feet[i].pitch)
    const reach = Math.hypot(feet[i].x + ahead - place(figure, t).x, hips - up - feet[i].lift)
    const cosine = (thigh ** 2 + shin ** 2 - reach ** 2) / (2 * thigh * shin)
    return 180 - (Math.acos(Math.max(-1, cosine)) * 180) / Math.PI
  }
  for (const speed of [0.5, 0.8, 1.2]) {
    for (const phase of [0, 1.7, 3.4, 5.1]) {
      const figure = walker(ACROSS, { speed, phase })
      const moments = Array.from({ length: 1600 }, (_, k) => 5 + k / 200)
      const left = moments.map((t) => ({ bent: bend(figure, t, 0), ...footing(figure, t).feet[0] }))
      const landings = left.filter(({ swing }, k) => k > 0 && !swing && left[k - 1].swing)
      const most = Math.max(...left.map(({ bent }) => bent))
      assert.ok(landings.length > 2)
      assert.ok(Math.max(...landings.map(({ bent }) => bent)) < 24, `${speed} m/s, phase ${phase}: lands on a bent knee`)
      assert.ok(most > 52 && most < 68, `${speed} m/s, phase ${phase}: bends by ${most}`)
    }
  }
})

// Everything a figure does at a picture, without the bones.
const person = (more = {}) => ({ pose: 'idle', pos: [0, 0], yaw: 0, scale: 1, rate: 1, phase: 0, ...more })
const acted = (actor) => (t) =>
  perform(actor, t, {
    root: place(actor, t),
    floor: 0,
    step: walks(actor) ? footing(actor, t) : null,
    ground: () => 0,
  })
const numbersIn = (value) => {
  if (typeof value === 'number') return [value]
  return Object(value) === value ? Object.values(value).flatMap(numbersIn) : []
}
const unmoved = (a, b) => JSON.stringify({ ...a, breath: 0 }) === JSON.stringify({ ...b, breath: 0 })
const share = (list) => list.filter(Boolean).length / list.length

test('every pose holds every tool, seated or not, and stays a pose at any second', () => {
  const ways = [{}, { seated: true, desk: 0.6 }, { toolL: 'bag', phase: 4.1 }]
  const people = Object.keys(POSES).flatMap((pose) =>
    [undefined, ...Object.keys(GRIPS)].flatMap((toolR) => ways.map((more) => person({ pose, toolR, ...more }))),
  )
  for (const actor of people) {
    for (const t of [0, 7.25, 61.5, 3599.75]) {
      const numbers = numbersIn(acted(actor)(t))
      const what = `${actor.pose} with ${actor.toolR} at ${t} s`
      assert.ok(numbers.length > 15 && numbers.every(Number.isFinite), what)
      assert.ok(Math.max(...numbers.map(Math.abs)) < 3, `${what} is out of reach`)
    }
  }
})

test('someone who waits keeps still in most pictures and still changes posture within two minutes', () => {
  const waits = [{}, { phase: 1.7 }, { pose: 'hold', toolR: 'mug' }, { pose: 'sit' }, { pose: 'sit', phase: 5.1 }]
  for (const more of waits) {
    const film = filmed(acted(person(more)), 120)
    const still = between(film, unmoved)
    const what = JSON.stringify(more)
    assert.ok(share(still) > 0.5, `${what} is still in ${share(still)} of the pictures`)
    assert.ok(share(still) < 0.97, `${what} stands like a post`)
    const weights = film.map(({ hips, torso }) => hips.x + torso[0])
    assert.ok(Math.max(...weights) - Math.min(...weights) > 0.03, `${what} never shifts`)
  }
  const hands = filmed(acted(person()), 120).map(({ left, right }) => JSON.stringify([left.to, right.to]))
  assert.ok(new Set(hands).size >= 3, `holds the arms in ${new Set(hands).size} ways`)
})

test('in a conversation the one whom the others look at moves the hands, and everybody gets a turn', () => {
  const trio = [
    [0, 0, 0.5],
    [1, 0, -0.5],
    [0.5, 0.9, Math.PI],
  ].map(([x, z, yaw], i) => person({ pos: [x, z], yaw, phase: 3 + 1.7 * i }))
  converse(trio)
  const films = trio.map((actor) => filmed(acted(actor), 240))
  const sees = (i, k) => {
    const { yaw, pos } = trio[i]
    const way = yaw + films[i][k].head[1]
    return trio.findIndex(({ pos: [x, z] }, j) => {
      return j !== i && turned({ yaw: way }, { yaw: Math.atan2(x - pos[0], z - pos[1]) }) < 15
    })
  }
  const moved = films.map((film) => between(film, (a, b) => !unmoved({ hands: [a.left, a.right] }, { hands: [b.left, b.right] })))
  const heard = [0, 1, 2].map((i) => {
    const others = [0, 1, 2].filter((j) => j !== i)
    return films[i].flatMap((_, k) => (k > 0 && others.every((j) => sees(j, k) === i) ? [k - 1] : []))
  })
  heard.forEach((pictures, i) => {
    assert.ok(pictures.length > 240, `#${i + 1} is listened to for ${pictures.length / SHOTS} of 240 s`)
    const [speaking, listening] = [i, (i + 1) % 3].map((j) => share(pictures.map((k) => moved[j][k])))
    assert.ok(speaking > 0.3 && speaking > 2 * listening, `#${i + 1} speaks: ${speaking}, the next one: ${listening}`)
  })
})

test('nobody in a conversation speaks twice in a row', () => {
  const TURN = 4.6 // seconds
  for (const people of [2, 3, 4]) {
    const group = Array.from({ length: people }, (_, i) => person({ pos: [i, 0], phase: 3 + 1.7 * i }))
    converse(group)
    // the one who speaks moves the hands most
    const moves = group.map((actor) => {
      const still = between(filmed(acted(actor), 40 * TURN), (a, b) => unmoved([a.left, a.right], [b.left, b.right]))
      const turn = (k) => still.filter((_, i) => Math.floor((i + 0.5) / SHOTS / TURN) === k)
      return Array.from({ length: 40 }, (_, k) => 1 - share(turn(k)))
    })
    const speakers = moves[0].map((_, k) => moves.reduce((best, list, i) => (list[k] > moves[best][k] ? i : best), 0))
    assert.ok(
      speakers.every((who, k) => who !== speakers[k - 1]),
      `${people} people: ${speakers.join(' ')}`,
    )
    const second = { message: 'A figure takes part in one conversation: name everybody in one stage.talk()' }
    assert.throws(() => converse([group[0], person({})]), second)
  }
})

test('look, seated, desk and tweak change what they name', () => {
  const window = [3, 1.2, 2]
  const looking = filmed(acted(person({ look: window })), 120)
  const there = { yaw: Math.atan2(window[0], window[2]) }
  assert.ok(share(looking.map(({ head }) => turned({ yaw: head[1] }, there) < 1)) > 0.5)

  const eats = filmed(acted(person({ pose: 'eat', seated: true, desk: 0.6 })), 10)
  assert.ok(eats.every(({ stance, hips, left }) => stance === 'sit' && hips.y < -0.4 && left.p[1] > 0.6 && left.p[1] < 0.7))

  const plain = acted(person({ toolR: 'mug' }))
  const changed = acted(person({ toolR: 'mug', tweak: { head: [0.2, 0, 0], left: [0.3, 1, 0.4] } }))
  for (const t of [0, 9.5, 31]) {
    const [before, after] = [plain(t), changed(t)]
    assert.ok(Math.abs(after.head[0] - before.head[0] - 0.2) < 1e-9)
    assert.deepEqual(after.left, { on: 'body', p: [0.3, 1, 0.4] })
    assert.deepEqual(after.right, before.right)
  }
  // rails and tables are as high for a child: the bones of a figure of half size are half as long
  const small = (more) => acted(person({ scale: 0.5, ...more }))(3)
  assert.deepEqual(small({ tweak: { left: [0.1, 0.5, 0.2] } }).left.p, [0.2, 1, 0.4])
  const [child, adult] = [small({ pose: 'eat', desk: 0.4 }), acted(person({ pose: 'eat', desk: 0.8 }))(3)]
  assert.deepEqual(child.left, adult.left)
})

test('a hand holds what the recipe draws itself the way the pose is called', () => {
  const own = { parts: { toolR: () => {} } }
  const holds = (more) => filmed(acted(person({ ...own, ...more })), 60)
  const same = (film) => new Set(film.map(({ right }) => JSON.stringify(right))).size === 1
  const [held, both, high, hangs] = ['hold', 'carry', 'umbrella', 'idle'].map((pose) => holds({ pose }))
  for (const film of [held, both, high, hangs]) assert.ok(same(film), 'nobody folds the arms with a thing in the hand')
  assert.ok(held[0].right.p[2] > 0.2 && hangs[0].right.p[2] < 0.1, 'in front of the chest, or beside the leg')
  assert.ok(both[0].left.p[2] > 0.2 && both[0].at.right, 'with both hands, and the thing between them')
  assert.ok(high[0].right.p[1] > held[0].right.p[1])
})

test('whoever is seated on a path is carried along it', () => {
  assert.equal(walks({ path: ACROSS, pose: 'hold' }), true)
  assert.equal(walks({ path: ACROSS, pose: 'hold', seated: true }), false)
  assert.equal(walks({ path: ACROSS, pose: 'sit' }), false)
  assert.equal(walks({ pose: 'walk' }), false)
  assert.equal(acted(person({ pose: 'hold', seated: true }))(1).stance, 'sit')
})

test('a figure with a wrong number is refused, with the name of what is wrong', () => {
  const check = (more) => () => checkActor(person(more))
  check({ look: [1, 2], tweak: { head: [0, 0.1, 0] }, desk: 0.7 })()
  check({ path: ACROSS, loop: 'bounce', wait: 0, speed: 2 })()
  check({ path: ACROSS, pose: 'sit', speed: 9 })() // somebody who rides
  assert.throws(check({ pos: [0, 0, 1] }), { message: 'An actor stands at [x, z]: its height is the key y' })
  assert.throws(check({ pos: [0] }), { message: /^An actor, \[x, z, y, .*\]: not a number in \[0, , 0,/ })
  assert.throws(check({ desk: 'high' }), { message: /not a number in .*high/ })
  for (const more of [{ speed: 0 }, { speed: -1 }, { scale: 0 }]) {
    assert.throws(check(more), { message: 'An actor needs speed and scale above 0' })
  }
  check({ path: ACROSS, loop: 'bounce', wait: 600, start: 1e4 })()
  for (const more of [{ start: -1 }, { start: Infinity }]) assert.throws(check(more), { message: /start from 0/ })
  for (const wait of [-1, 601, Infinity]) assert.throws(check({ wait }), { message: /waits 0 to 600 seconds/ })
  assert.throws(check({ loop: 'loop' }), { message: "The loop of an actor is 'bounce' or left out, not loop" })
  const fast = { message: 'An actor of scale 0.64 walks at 1.6 m/s at most, not 1.7: nobody runs here' }
  assert.throws(check({ path: ACROSS, pose: 'walk', speed: 1.7, scale: 0.64 }), fast)
  const point = { message: 'An actor looks at a point of the scene: look is [x, z] or [x, y, z]' }
  for (const look of [[1], [1, 2, 3, 4], 2, 'tv', { x: 1, z: 2 }]) assert.throws(check({ look }), point)
  assert.throws(check({ look: [1, undefined] }), { message: 'What an actor looks at: not a number in [1, ]' })
  assert.throws(check({ tweak: { left: [0.1, 1] } }), { message: 'tweak.left of an actor is three numbers, [x, y, z]' })
  for (const none of [null, false]) check({ tweak: null, look: none })()
})

// The bones of a figure on flat ground, each as sixteen numbers, and points on them.
const solved = (actor) => (t) => {
  const bones = newSkeleton()
  poseActor(actor, bones, t, { snap: (v) => v, unit: 1 / 34, ground: () => 0 })
  return Object.fromEntries(Object.entries(ID).map(([name, i]) => [name, bones[i].elements]))
}
const on = (m, [x, y, z] = [0, 0, 0]) => [0, 1, 2].map((i) => m[i] * x + m[i + 4] * y + m[i + 8] * z + m[i + 12])
const minus = (a, b) => a.map((v, i) => v - b[i])
const dot = (a, b) => a.reduce((sum, v, i) => sum + v * b[i], 0)
const length = (a) => Math.sqrt(dot(a, a))
const PALM = [0, -0.25, 0] // on the forearm
const NORTH = [
  [0, -20],
  [0, 20],
]
// The joints of both sides of each figure at a few moments. Side 1 is the left one.
const limbs = (figures) =>
  figures.flatMap((actor) =>
    [0.4, 3.25, 11, 27.5, 28, 61.75].flatMap((t) => {
      const bones = solved(actor)(t)
      return [1, -1].map((side) => {
        const at = (name, point) => on(bones[name + (side === 1 ? 'L' : 'R')], point)
        const [hip, knee, foot] = [at('thigh'), at('shin'), at('foot')]
        const [shoulder, elbow, hand, tool] = [at('arm'), at('fore'), at('fore', PALM), at('tool')]
        const what = `${actor.pose}${actor.seated ? ', seated,' : ''} at ${t} s, side ${side}`
        return { actor, t, side, bones, hip, knee, foot, shoulder, elbow, hand, tool, what }
      })
    }),
  )
const STROLLERS = ['walk', 'hold', 'shamble'].map((pose) => person(walker(NORTH, { pose })))

test('knees bend ahead and elbows out, and no bone is torn off, stretched or mirrored', () => {
  // from the line between the two ends of a limb to the joint in its middle
  const bow = (a, joint, b) => {
    const [way, off] = [minus(b, a), minus(joint, a)]
    return off.map((v, i) => v - (way[i] * dot(way, off)) / dot(way, way))
  }
  const cross = ([a, b, c], [d, e, f]) => [b * f - c * e, c * d - a * f, a * e - b * d]
  const handed = (m) => dot(cross(m.slice(0, 3), m.slice(4, 7)), m.slice(8, 11)) // -1 for a mirror image
  const poses = Object.keys(POSES).flatMap((pose) => [person({ pose }), person({ pose, seated: true, phase: 4.1 })])
  const bows = limbs([...poses, ...STROLLERS]).map(({ side, bones, hip, knee, foot, shoulder, elbow, hand, what }) => {
    const long = [minus(hip, knee), minus(knee, foot), minus(shoulder, elbow)].map(length)
    assert.ok(length(minus(long, [...LEG, 0.26])) < 1e-9, `${what}: bones of ${long} m`)
    for (const [name, m] of Object.entries(bones))
      assert.ok(Math.abs(handed(m) - 1) < 1e-9, `${what}: ${name} is mirrored or squeezed`)
    const [ahead, out] = [bow(hip, knee, foot)[2], side * dot(bow(shoulder, elbow, hand), bones.torso.slice(0, 3))]
    assert.ok(ahead > -1e-9, `${what}: the knee bends back by ${ahead} m`)
    assert.ok(out > -1e-9, `${what}: the elbow bends into the body by ${out} m`)
    return [ahead, out]
  })
  const [knees, elbows] = [0, 1].map((i) => bows.filter((bent) => bent[i] > 0.05).length)
  assert.ok(knees > 40 && elbows > 40, `${knees} bent knees and ${elbows} bent elbows are few to judge by`)
})

test('legs reach their footprints, and hands stay on their own side and keep hold of a tool', () => {
  for (const { side, bones, hip, foot, what } of limbs(Object.keys(POSES).map((pose) => person({ pose })))) {
    assert.ok(side * (hip[0] - on(bones.hips)[0]) > 0.05 && side * foot[0] > 0.05, `${what}: a leg on the wrong side`)
  }
  for (const { actor, t, side, foot, hand, what } of limbs(STROLLERS)) {
    const print = footing(actor, t).feet[side === 1 ? 0 : 1]
    const [ahead, up] = ankle(print.pitch)
    const there = [print.x + Math.sin(print.yaw) * ahead, up + print.lift, print.z + Math.cos(print.yaw) * ahead]
    assert.ok(print.swing || length(minus(foot, there)) < 0.01, `${what}: the foot misses its print`)
    assert.ok(side * hand[0] > 0.1 || actor.pose === 'shamble', `${what}: the arms cross in a walk`)
  }
  const carriers = ['idle', 'sit', 'hold'].map((pose) => person({ pose, toolR: 'mug', toolL: 'bag' }))
  for (const { hand, tool, what } of limbs([...carriers, person(walker(NORTH, { toolR: 'phone', toolL: 'can' }))]))
    assert.ok(length(minus(hand, tool)) < 1e-9, `${what}: the hand lets go`)
})

// Degrees from where the head looks in one picture to where it looks in the next, and its heading in radians.
const ahead = ({ head }) => minus(on(head, [0, 0, 1]), on(head))
const shakes = (film) => between(film, (a, b) => (Math.acos(Math.min(1, dot(ahead(a), ahead(b)))) * 180) / Math.PI)
const heading = (bones) => ({ yaw: Math.atan2(ahead(bones)[0], ahead(bones)[2]) })

test('the head turns to what a figure looks at, and lets go of what is behind it or underfoot', () => {
  const sign = [3, 1.2, 2]
  const there = { yaw: Math.atan2(sign[0], sign[2]) }
  const looks = share(filmed(solved(person({ look: sign })), 120).map((bones) => turned(heading(bones), there) < 3))
  assert.ok(looks > 0.4, `looks there in ${looks} of the pictures`)
  // over the shoulder as far as the neck goes, and down at a pot in front of the feet
  const shoulder = [3 * Math.sin(2), 3 * Math.cos(2)]
  const over = share(filmed(solved(person({ look: shoulder })), 120).map((bones) => heading(bones).yaw > 1.3))
  assert.ok(over > 0.3, `looks over the shoulder in ${over} of the pictures`)
  const pitches = filmed(solved(person({ look: [0, 0.5, 0.35] })), 120).map((bones) => -ahead(bones)[1])
  const down = share(pitches.map((sine) => sine > Math.sin(0.55)))
  assert.ok(down > 0.3, `looks down at the pot in ${down} of the pictures`)

  const steady = (actor, what) => {
    const film = filmed(solved(actor), 90)
    assert.ok(film.flatMap(({ head }) => head).every(Number.isFinite), `${what}: the head is gone`)
    const most = Math.max(...shakes(film))
    assert.ok(most < 30, `${what}: the head jumps by ${most} degrees`)
  }
  const back = { loop: 'bounce' }
  const line = [
    [0, 0],
    [4, 0],
  ]
  steady(person({ ...walker(line, back), look: [9, 0] }), 'a sign beyond the end of the path')
  steady(person({ ...walker(line, back), look: [4, 0] }), 'a thing at the end of the path')
  steady(person({ look: [0, 0] }), 'a thing underfoot')
  const pair = [0, 0.9].map((start) => person(walker(line, { ...back, start, wait: 1, phase: start })))
  converse(pair)
  steady(pair[0], 'one who walks behind')
  steady(pair[1], 'one who walks in front')
})

// The ends and corners of a tool, from the calls that draw it. Bristles give way: of a cone the middle counts.
function outline(draw) {
  const points = []
  const corners = [-1, 1].flatMap((a) => [-1, 1].map((b) => [a / 2, b / 2]))
  draw({
    limb: (from, to) => points.push(from, to),
    box: (x, y, z, _w, h, d) => points.push(...corners.map(([a, b]) => [x, y + a * h, z + b * d])),
    cyl: (x, y, z, _low, _high, h) => points.push([x, y, z], [x, y + h, z]),
  })
  return points
}
const [HOE, BROOM] = [outline(TOOLS.hoe), outline(TOOLS.broom)]
const lowest = (film, tool, hand = 'toolR') =>
  film.map((bones) => Math.min(...tool.map((point) => on(bones[hand], point)[1])))

test('a hoe strikes the ground ahead of the feet, and a broom is swept along it', () => {
  // metres between the ground and the tool, and degrees that it may turn in one picture
  for (const [pose, toolR, tool, near, most] of [
    ['hoeing', 'hoe', HOE, [-0.05, 0.01], 60],
    ['sweep', 'broom', BROOM, [0, 0.07], 20],
  ]) {
    const film = filmed(solved(person({ pose, toolR })), 12)
    const heights = lowest(film, tool)
    const down = Math.min(...heights)
    const works = film.filter((_, k) => heights[k] < down + 0.03)
    const reaches = works.map((bones) => on(bones.toolR, [0, -0.85, 0])[2])
    assert.ok(down > near[0] && down < near[1], `${pose}: the tool comes down to ${down} m`)
    assert.ok(works.length > 0.3 * film.length, `${pose}: on the ground in ${works.length} of ${film.length} pictures`)
    assert.ok(Math.min(...reaches) > 0.5, `${pose}: ${Math.min(...reaches)} m ahead, into the own feet`)
    for (const axis of [4, 8]) {
      const same = between(film, (a, b) => dot(a.toolR.slice(axis, axis + 3), b.toolR.slice(axis, axis + 3)))
      const by = (Math.acos(Math.min(1, ...same)) * 180) / Math.PI
      assert.ok(by < most, `${pose}: the tool turns by ${by} degrees in one picture`)
    }
  }
})

test('handles and hands stay out of the chest', () => {
  const inChest = (m, point) => {
    const [x, y, z] = [0, 4, 8].map((i) => dot(minus(point, on(m)), m.slice(i, i + 3)))
    return Math.abs(x) < 0.185 && y > -0.03 && y < 0.43 && Math.abs(z) < 0.115
  }
  for (const [pose, toolR, tool] of [
    ['hoeing', 'hoe', HOE],
    ['sweep', 'broom', BROOM],
    ['idle', 'hoe', HOE],
    ['sit', 'broom', BROOM],
    ['crouch', 'hoe', HOE],
  ]) {
    const top = Math.max(...tool.map(([, y]) => y))
    const handle = Array.from({ length: 9 }, (_, i) => [0, (top * i) / 8, 0])
    const through = filmed(solved(person({ pose, toolR })), 30).filter((bones) => {
      const hands = [on(bones.foreL, PALM), on(bones.foreR, PALM)]
      return [...handle.map((point) => on(bones.toolR, point)), ...hands].some((point) => inChest(bones.torso, point))
    })
    assert.equal(through.length, 0, `${pose} with a ${toolR}: in the chest in ${through.length} pictures`)
  }
})

// Every way to have a hoe or a broom in a hand, by pose, hand and chance.
const LONG_TOOLS = [
  { tool: 'hoe', points: HOE, work: 'hoeing' },
  { tool: 'broom', points: BROOM, work: 'sweep' },
]
const withTool = (poses, hands = ['toolR', 'toolL']) =>
  LONG_TOOLS.flatMap((held) =>
    (poses ?? [held.work]).flatMap((pose) =>
      hands.flatMap((hand) =>
        [0, 1.7, 3.4, 5.1].map((phase) => {
          const what = `${pose} with a ${held.tool} as ${hand}, phase ${phase}`
          return { ...held, hand, what, figure: { pose, phase, [hand]: held.tool } }
        }),
      ),
    ),
  )
const FORE = { toolR: 'foreR', toolL: 'foreL' }
const topOf = (points) => Math.max(...points.map(([, y]) => y))
// Metres from the handle to the middle of the head, and from a palm to the handle: beside it, and up from the grip.
const fromFace = (held, points, head) => length(minus(on(held, [0, topOf(points), 0]), on(head, [0, 0.14, 0])))
function grasp(held, fore) {
  const off = minus(on(fore, PALM), on(held))
  const up = dot(off, held.slice(4, 7))
  return { up, beside: length(off.map((v, i) => v - held[i + 4] * up)) }
}

test('whoever stays on the spot stands a long tool still on the ground and keeps a hand on it', () => {
  for (const { points, hand, what, figure } of withTool(['idle', 'sit', 'crouch', 'shamble', 'work', 'eat', 'aim'])) {
    const film = filmed(solved(person(figure)), 30)
    const places = film.map((bones) => points.flatMap((point) => on(bones[hand], point)))
    const moves = Math.max(...between(places, (a, b) => length(minus(a, b))))
    assert.ok(moves < 0.001, `${what}: the tool moves by ${moves} m in one picture`)
    const height = lowest(film.slice(0, 1), points, hand)[0]
    assert.ok(Math.abs(height) < 0.01, `${what}: the tool ends ${height} m above the ground`)
    const beside = Math.max(...film.map((bones) => grasp(bones[hand], bones[FORE[hand]]).beside))
    assert.ok(beside < 0.01, `${what}: the hand is ${beside} m beside the handle`)
    const face = Math.min(...film.map((bones) => fromFace(bones[hand], points, bones.head)))
    assert.ok(face > 0.14, `${what}: the handle ends ${face} m from the middle of the head`)
  }
})

test('a long tool is carried just above the ground on a path, and a bag hangs from the hand', () => {
  for (const { points, hand, what, figure } of withTool(['walk', 'shamble'])) {
    const heights = lowest(filmed(solved(person({ ...walker(NORTH, figure) })), 20), points, hand)
    const [low, high] = [Math.min(...heights), Math.max(...heights)]
    assert.ok(low > 0.03 && high < 0.25, `${what}: ${low} to ${high} m above the ground`)
    const glides = figure.pose === 'walk' && high - low < 0.01
    assert.ok(!glides, `${what}: the tool does not go up and down with the body`)
  }
  for (const pose of ['idle', 'sit', 'hold']) {
    const tilts = filmed(solved(person({ pose, toolR: 'bag' })), 20).map((bones) => bones.toolR[5])
    assert.ok(Math.min(...tilts) > 0.999, `${pose}: the bag hangs askew`)
  }
})

test('both hands work with a hoe or a broom, and the handle stays out of the face', () => {
  for (const { points, hand, what, figure } of withTool(null, ['toolR'])) {
    for (const bones of filmed(solved(person(figure)), 20)) {
      const face = fromFace(bones[hand], points, bones.head)
      assert.ok(face > 0.14, `${what}: the handle ends ${face} m from the middle of the head`)
      const grasps = [bones.foreL, bones.foreR].map((fore) => grasp(bones[hand], fore))
      // a hand is a ball of 0.045 m, a handle 0.019 m thick
      const holds = grasps.every(({ up, beside }) => beside < 0.064 && up < topOf(points))
      assert.ok(holds, `${what}: a hand is off the handle, ${JSON.stringify(grasps)}`)
    }
  }
})

test('the painterly picture grows by whole device pixels and keeps its CSS width whole at every pixel ratio', () => {
  assert.deepEqual(fitPicture(1280, 1), { width: 640, height: 360, scale: 2 })
  assert.deepEqual(fitPicture(390, 3), { width: 582, height: 360, scale: 2 })
  assert.deepEqual(fitPicture(390, 2.625), { width: 504, height: 360, scale: 2 })
  assert.deepEqual(fitPicture(641, 1), { width: 640, height: 360, scale: 1 }, 'one pixel more does not halve the scene')
  for (const ratio of [1, 1.25, 1.5, 1.75, 2, 2.625, 2.75, 3, 3.5]) {
    for (let room = 320; room <= 2560; room += 1) {
      const { width, scale } = fitPicture(room, ratio)
      const shown = (width * scale) / ratio
      const whole = Number.isInteger(scale) && Math.abs(shown - Math.round(shown)) < 1e-3
      const enough = width <= 704 && (width >= 460 || room * ratio < 640)
      assert.ok(whole && enough && shown <= room, `${room} px at ${ratio}: ${width} x ${scale} is ${shown} px wide`)
    }
  }
})

test('a misspelt name, a missing number and an odd scene name are refused', () => {
  const props = { crate: 'a crate', dog: 'a dog' }
  assert.equal(lookUp(props, 'dog', 'prop'), 'a dog')
  assert.throws(() => lookUp(props, 'dogs', 'prop'), { message: 'Unknown prop "dogs". Known: crate, dog' })
  assert.throws(() => lookUp(props, 'constructor', 'prop'), { message: 'Unknown prop "constructor". Known: crate, dog' })
  onlyKnown({ seg: 3 }, ['seg', 'rings'], 'option')
  const message = 'Unknown option "ring". Known: seg, rings'
  assert.throws(() => onlyKnown({ seg: 3, ring: 4 }, ['seg', 'rings'], 'option'), { message })
  const painted = (o) => onlyKnown(o, ['seg', 'color'], 'option', ['color'])
  painted({ seg: 3, color: '#ffffff' })
  assert.throws(() => painted({ seg: 'many' }), { message: 'The option "seg" takes a number, not "many"' })
  assert.throws(() => painted(2), { message: '2 stands where { option: value } belongs' })
  assert.throws(() => painted('#ffffff'), { message: '"#ffffff" stands where { option: value } belongs' })
  onlyNumbers([0, -1.5], 'A corner')
  for (const wrong of [undefined, null, Number.NaN, '2']) {
    assert.throws(() => onlyNumbers([0, wrong], 'A corner'), { message: `A corner: not a number in [0, ${wrong ?? ''}]` })
  }
  for (const name of ['lane', 'last-train', 'alley_2']) assert.match(name, SCENE_NAME)
  for (const name of ['', '../lane', 'my lane', 'lane.js', '골목']) assert.doesNotMatch(name, SCENE_NAME)
})

test('a pane of glass without its strength or with a corner too few is refused', () => {
  const square = [0, 1, 1, 0].map((x, i) => [x, i > 1 ? 1 : 0, 0])
  const pane = (o) => checkPane({ q: square, color: '#ffffff', a: 0.2, ...o }, 'stage.glass[0]')
  pane({})
  const unknown = 'Unknown key of stage.glass[0] "alpha". Known: q, color, a'
  assert.throws(() => pane({ alpha: 0.2 }), { message: unknown })
  assert.throws(() => pane({ a: null }), { message: /^stage\.glass\[0\], a and the corners q: not a number in \[, 0,/ })
  const corners = { message: 'stage.glass[0] needs q, four corners [x, y, z]' }
  assert.throws(() => pane({ q: square.slice(1) }), corners)
  assert.throws(() => pane({ q: null }), corners)
  assert.throws(() => pane({ q: square.map(([x, y]) => [x, y]) }), { message: /not a number in \[0\.2, 0, 0, , 1, 0, ,/ })
})

test('a number on the command line is refused when it is none or out of its range', () => {
  assert.deepEqual(numbers('t', '3, 15.5'), [3, 15.5])
  assert.deepEqual(numbers('size', '640x360', { by: 'x', count: 2 }), [640, 360])
  const many = (wrong) => ({ message: `--t takes one or more numbers with "," between them, not "${wrong}"` })
  for (const wrong of ['', '3,', 'three', '3;15', 'Infinity']) assert.throws(() => numbers('t', wrong), many(wrong))
  const zoom = (value) => numbers('zoom', value, { count: 1, from: 0.1, to: 16 })
  assert.deepEqual([...zoom('0.1'), ...zoom('16')], [0.1, 16])
  const one = (wrong) => ({ message: `--zoom takes one number from 0.1 to 16, not "${wrong}"` })
  for (const wrong of ['0', '-1', '16.1', '2,3']) assert.throws(() => zoom(wrong), one(wrong))
})

test('a ground shape measures the same whether its outline repeats the first point or not', () => {
  const open = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ]
  const closed = [...open, open[0]]
  const at = (x, z) => [polySdf(open, x, z), polySdf(closed, x, z)]
  assert.deepEqual(at(0, 0), [-1, -1])
  assert.deepEqual(at(0.75, 0.25), [-0.25, -0.25])
  assert.deepEqual(at(3, 0), [2, 2])
  assert.deepEqual(at(-4, -5), [5, 5], 'the repeated corner itself is the nearest point')
})

// A scene author has no other list of names, and a name that is missing there is as good as not built.
test('the painterly scene reference names every key, option, material, sprite, pose, tool, bone and prop', () => {
  const engine = (file) => readFileSync(path.join(PAINTERLY, 'starter/engine', file), 'utf8')
  const list = (file, name) => engine(file).split(new RegExp(`const ${name} =\\s`))[1].split(/\n[\])}]/)[0]
  const quoted = (text) => [...text.matchAll(/'(?<words>[^']+)'/g)].flatMap((m) => m.groups.words.split(' '))
  const named = (text, pattern) => [...text.matchAll(pattern)].map((m) => m.groups.name)
  const entry = /^ {2}(?<name>\w+)[(:]/gm
  // A list written into the call itself: onlyKnown(o, ['tint', 'sway'], 'card option', ['tint'])
  const inline = (file, kind) => quoted(engine(file).split(`], '${kind}'`)[0].split('onlyKnown(').at(-1))
  const known = {
    'Recipe keys': { 'recipe key': quoted(list('stage.js', 'KEYS')) },
    'Solid geometry': {
      'kit call': named(list('kit.js', 'OPTIONS'), entry),
      'kit option': quoted(list('kit.js', 'OPTIONS')),
      material: named(list('kit.js', 'MATERIALS'), entry),
    },
    'Plants and cards': {
      sprite: named(engine('flora.js'), /(?:s\.add\(|^ {4}\[)'(?<name>\w+)', -?\d/gm),
      'card option': inline('flora.js', 'card option'),
      'plant option': ['CROWN', 'TREE', 'PINE'].flatMap((name) => quoted(list('flora.js', name).split('\n')[0])),
    },
    Props: { prop: named(engine('props.js'), /^export (?:const|function) (?<name>\w+)/gm) },
    Figures: {
      'actor option': [...quoted(list('actors.js', 'BASE')), ...quoted(list('actors.js', 'COSTUME'))],
      bone: quoted(list('rig.js', 'BONES').split('\n')[0]),
      tool: named(list('actors.js', 'TOOLS'), entry),
      pose: named(list('acting.js', 'POSES'), entry),
      'part of a tweak': named(list('acting.js', 'TWEAKS'), entry),
    },
    Effects: { 'effect option': inline('stage.js', 'effect option') },
  }
  const reference = readFileSync(path.join(PAINTERLY, 'references/scene-recipe.md'), 'utf8')
  for (const [heading, kinds] of Object.entries(known)) {
    // The name has to stand in code, in the part that is about it: "uv run" explains no option.
    const part = reference.split(`\n## ${heading}`)[1].split('\n## ')[0]
    const code = new Set([...part.matchAll(/```[\s\S]*?```|`[^`]+`/g)].flatMap(([span]) => span.match(/\w+/g) ?? []))
    for (const [kind, names] of Object.entries(kinds)) {
      assert.ok(names.length > 2, `only ${names.length} found for ${kind}`)
      const missing = names.filter((name) => name && !code.has(name))
      assert.deepEqual(missing, [], `${kind} missing under "${heading}" in the reference`)
    }
  }
})

test('painterly starter ships without installed or generated output', () => {
  const starter = path.join(PAINTERLY, 'starter')
  assert.deepEqual(readdirSync(starter).sort(), [
    '.gitignore',
    'README.md',
    'engine',
    'index.html',
    'package-lock.json',
    'package.json',
    'scenes',
    'scripts',
    'viewer.css',
    'viewer.js',
  ])
})

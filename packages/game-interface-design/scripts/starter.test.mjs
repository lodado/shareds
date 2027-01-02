import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
// eslint-disable-next-line test/no-import-node-test -- standalone package contract checks.
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import {
  checkPane,
  lookUp,
  onlyKnown,
  onlyNumbers,
  SCENE_NAME,
} from '../skills/painterly-pixel-3d/starter/engine/check.js'
import { fitPicture } from '../skills/painterly-pixel-3d/starter/engine/fit.js'
import { polySdf } from '../skills/painterly-pixel-3d/starter/engine/math.js'
import { pathLength } from '../skills/painterly-pixel-3d/starter/engine/motion.js'
import { contacts } from '../skills/painterly-pixel-3d/starter/scripts/contacts.mjs'
import { numbers } from '../skills/painterly-pixel-3d/starter/scripts/options.mjs'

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
const walker = (route, more = {}) => ({ pose: 'walk', path: route, len: pathLength(route), scale: 1, ...more })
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
    [0, gap],
  ]
  assert.deepEqual(loop(round(0)), [], 'a closed round has no seam')
  assert.deepEqual(loop(round(0.3)), ['frame', 'frame'], 'a gap of ten pixels is a jump')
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
  const list = (file, name) => engine(file).split(`const ${name} = `)[1].split(/\n[\])}]/)[0]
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
      bone: named(list('actors.js', 'BONES'), /^ {2}\['(?<name>\w+)'/gm),
      tool: named(list('actors.js', 'TOOLS'), entry),
      pose: named(list('actors.js', 'POSES'), entry),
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

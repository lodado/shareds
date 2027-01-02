import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
// eslint-disable-next-line test/no-import-node-test -- standalone package contract checks.
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { fitPicture } from '../skills/painterly-pixel-3d/starter/engine/fit.js'
import { pathLength } from '../skills/painterly-pixel-3d/starter/engine/motion.js'
import { contacts } from '../skills/painterly-pixel-3d/starter/scripts/contacts.mjs'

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
const stage = ({ walls = [], leaves = [], actors }) => ({
  cam: { ppm: 24 * Math.SQRT2, pitch: 30, yaw: 45, target: [0, 0, 0] },
  ground: () => 0,
  kit: { pos: walls.flat(2) },
  cards: { data: { iPos: leaves.flat() } },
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
  // the body counts as 0.2 m to either side of the path
  assert.deepEqual(through(doorway(0.19)), ['scenery'])
  assert.deepEqual(through(doorway(0.21)), [])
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

test('the contact audit reports a pair once when one of them walks within half a metre of the other', () => {
  const beside = (z, more) => kinds({ actors: [walker(ACROSS), stander([0, z], more)] })
  assert.deepEqual(beside(0.49), ['actors'])
  assert.deepEqual(beside(0.51), [])
  assert.deepEqual(beside(0.1, { y: 2.6 }), [], 'someone on the floor above is not in the way')
  assert.deepEqual(kinds({ actors: [stander([0, 0]), stander([0, 0.1])] }), [], 'two people sitting close stay close')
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
})

test('the painterly picture grows by whole device pixels and keeps its CSS width whole at every pixel ratio', () => {
  assert.deepEqual(fitPicture(1280, 1), { width: 640, height: 360, scale: 2 })
  assert.deepEqual(fitPicture(390, 3), { width: 582, height: 360, scale: 2 })
  assert.deepEqual(fitPicture(390, 2.625), { width: 504, height: 360, scale: 2 })
  for (const ratio of [1, 1.25, 1.5, 1.75, 2, 2.625, 2.75, 3, 3.5]) {
    for (let room = 320; room <= 2560; room += 1) {
      const { width, scale } = fitPicture(room, ratio)
      const shown = (width * scale) / ratio
      const whole = Number.isInteger(scale) && Math.abs(shown - Math.round(shown)) < 1e-3
      assert.ok(whole && width <= 704 && shown <= room, `${room} px at ${ratio}: ${width} x ${scale} is ${shown} px wide`)
    }
  }
})

// A scene author has no other list of names, and a name that is missing there is as good as not built.
test('the painterly scene reference names every key, option, material, sprite, pose, tool, bone and prop', () => {
  const engine = (file) => readFileSync(path.join(PAINTERLY, 'starter/engine', file), 'utf8')
  const list = (file, name) => engine(file).split(`const ${name} = `)[1].split(/\n[\])}]/)[0]
  const quoted = (text) => [...text.matchAll(/'(?<words>[^']+)'/g)].flatMap((m) => m.groups.words.split(' '))
  const named = (text, pattern) => [...text.matchAll(pattern)].map((m) => m.groups.name)
  const entry = /^ {2}(?<name>\w+)[(:]/gm
  const known = {
    'recipe key': quoted(list('stage.js', 'KEYS')),
    'kit option': quoted(list('kit.js', 'OPTIONS')),
    material: named(list('kit.js', 'MATERIALS'), entry),
    sprite: named(engine('flora.js'), /(?:s\.add\(|^ {4}\[)'(?<name>\w+)', -?\d/gm),
    'actor option': [...quoted(list('actors.js', 'BASE')), ...quoted(list('actors.js', 'COSTUME'))],
    bone: named(list('actors.js', 'BONES'), /^ {2}\['(?<name>\w+)'/gm),
    tool: named(list('actors.js', 'TOOLS'), entry),
    pose: named(list('actors.js', 'POSES'), entry),
    prop: named(engine('props.js'), /^export (?:const|function) (?<name>\w+)/gm),
  }
  const reference = readFileSync(path.join(PAINTERLY, 'references/scene-recipe.md'), 'utf8')
  const code = new Set([...reference.matchAll(/```[\s\S]*?```|`[^`]+`/g)].flatMap(([span]) => span.match(/\w+/g) ?? []))
  for (const [kind, names] of Object.entries(known)) {
    assert.ok(names.length > 8, `only ${names.length} found for ${kind}`)
    assert.deepEqual(
      names.filter((name) => name && !code.has(name)),
      [],
      `${kind} missing in the reference`,
    )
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

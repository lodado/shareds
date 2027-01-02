// What a recipe's build(), update() and fx() receive. Nothing here needs a GPU, so tools can build a scene in Node.
import { actorKit } from './actors.js'
import { checkPane, lookUp, onlyKnown, onlyNumbers } from './check.js'
import { Cards } from './flora.js'
import { Kit } from './kit.js'
import { RAD, rgb, TAU, toLinear } from './math.js'
import { pathLength } from './motion.js'

export const MAX_LIGHTS = 24
const MAX_ACTORS = 63 // the id layer stores (index + 1) / 64 in eight bits
const MAX_EFFECTS = 512 // default for recipe.fxMax

const KEYS = {
  recipe:
    'title seed cam palette back terrain height control surface glsl grass wind ' +
    'sun fog wet rays post build update fx fxMax',
  cam: 'ppm pitch yaw target range half',
  sun: 'dir color k sky skyK ground groundK ao wrap fill fillK',
  fog: 'color density height start k air',
  wet: 'k blur ripple sky plane bank',
  rays: 'k len top color',
  post: 'bloom threshold gain lift sat gamma outline dither',
  grass: 'cells spread',
}

const TEXTS = {
  recipe: 'title back surface glsl'.split(' '),
  group: 'color sky ground fill'.split(' '), // the colours in sun, fog, wet and rays
}

function checkRecipe(recipe) {
  if (!recipe) throw new Error('The scene file exports no recipe: export default { ... }')
  onlyKnown(recipe, KEYS.recipe.split(' '), 'recipe key', TEXTS.recipe)
  Object.entries(KEYS).forEach(([name, keys]) => {
    if (recipe[name]) onlyKnown(recipe[name], keys.split(' '), `recipe.${name} key`, TEXTS.group)
  })
  const missing = ['sun', 'surface', 'build'].filter((name) => !recipe[name])
  if (missing.length > 0) throw new Error(`The recipe needs ${missing.join(', ')}`)
  if (recipe.grass && !recipe.grass.cells) throw new Error('recipe.grass needs cells, the number of them per side')
  for (const [name, list] of [
    ['sun.dir', recipe.sun.dir],
    ['cam.target', recipe.cam?.target ?? [0, 0, 0]],
  ]) {
    if (list?.length !== 3) throw new Error(`recipe.${name} is three numbers, [x, y, z]`)
    onlyNumbers(list, `recipe.${name}`)
  }
  const masks = recipe.control?.(0, 0) ?? [0, 0, 0, 0]
  if (masks.length !== 4) throw new Error('control(x, z) returns four numbers in a list, for k.r, k.g, k.b and k.a')
  onlyNumbers(masks, 'What control(0, 0) returns')
}

const linear = (color) => toLinear(rgb(color))

export class Stage {
  constructor(recipe, sprites) {
    checkRecipe(recipe)
    this.recipe = recipe
    this.cam = { ppm: 24 * Math.SQRT2, pitch: 30, yaw: 45, target: [0, 0, 0], range: 60, half: 64 / 3, ...recipe.cam }
    this.kit = new Kit() // everything solid
    this.hidden = new Kit() // casts a shadow and is never drawn: the missing roof of a cutaway
    this.glass = [] // { q: four corners, color, a }, drawn over the lit frame
    this.cones = [] // the same, added as light
    this.cards = new Cards(sprites, recipe.seed ?? 5)
    this.actors = []
    this.lights = []
    this.effects = this.effectBuffers(recipe.fx ? recipe.fxMax ?? MAX_EFFECTS : 0)
    recipe.build(this)
    for (const list of ['glass', 'cones']) this[list].forEach((pane, i) => checkPane(pane, `stage.${list}[${i}]`))
  }

  effectBuffers(max) {
    return {
      max,
      count: 0,
      warned: false,
      iPos: new Float32Array(max * 3),
      iRect: new Float32Array(max * 4),
      iTint: new Float32Array(max * 4),
      iMisc: new Float32Array(max * 4),
    }
  }

  // Ground point [x, z] under a screen offset in low-resolution pixels from the frame centre, y up.
  at(sx, sy, ...more) {
    // A prop that was given the stage calls this at() with five arguments, and nothing of it would be drawn
    if (more.length > 0) throw new Error('Shapes and props take stage.kit, not the stage: crate(stage.kit, x, y, z)')
    onlyNumbers([sx, sy], 'stage.at(sx, sy)')
    const { ppm, pitch, yaw, target } = this.cam
    const a = yaw * RAD
    const u = sx / ppm
    const v = (sy + target[1] * Math.cos(pitch * RAD) * ppm) / (ppm * Math.sin(pitch * RAD))
    return [target[0] + Math.cos(a) * u - Math.sin(a) * v, target[2] - Math.sin(a) * u - Math.cos(a) * v]
  }

  ground(x, z) {
    return this.recipe.height ? this.recipe.height(x, z) : 0
  }

  // A sprite card standing on the ground; y lifts it.
  card(name, x, z, o = {}) {
    if (typeof o === 'number') throw new Error('stage.card(name, x, z) stands on the ground: the option y lifts it')
    const { y = 0, ...rest } = o
    this.cards.add(name, x, this.ground(x, z) + y, z, rest)
  }

  // A practical light. box, two opposite corners [x, y, z], stops it at the walls. Change .k in update() to flicker.
  light(pos, radius, color, k, box) {
    if (this.lights.length === MAX_LIGHTS) throw new Error(`A scene holds ${MAX_LIGHTS} practical lights at most`)
    for (const [x, y, z] of [pos, ...(box ?? [])]) onlyNumbers([x, y, z, radius, k], 'A light, [x, y, z, radius, k]')
    const corner = (pick) => box[0].map((v, i) => pick(v, box[1][i]))
    const light = { pos, radius, color: linear(color), k, box: box && [corner(Math.min), corner(Math.max)], base: k }
    this.lights.push(light)
    return light
  }

  // Visible light shaft under a lamp: r0 at the lamp, r1 at h metres below it, a is its strength.
  cone([x, y, z], r0, r1, h, color, a, seg = 12) {
    onlyNumbers([x, y, z, r0, r1, h, a, seg], 'A cone, [x, y, z, r0, r1, h, a, seg]')
    const rim = (i, r, height) => {
      const angle = (i / seg) * TAU
      return [x + Math.cos(angle) * r, height, z + Math.sin(angle) * r]
    }
    for (let i = 0; i < seg; i++) {
      this.cones.push({ q: [rim(i, r0, y), rim(i + 1, r0, y), rim(i + 1, r1, y - h), rim(i, r1, y - h)], color, a })
    }
  }

  // A figure with one pose loop, standing at pos or walking along path.
  actor(o) {
    if (this.actors.length === MAX_ACTORS) throw new Error(`A scene holds ${MAX_ACTORS} actors at most`)
    const defaults = { pose: o.path ? 'walk' : 'idle', pos: [0, 0], yaw: 0, scale: 1, rate: 1, steps: 8 }
    const actor = { ...defaults, phase: this.actors.length * 1.7, ...o, kit: actorKit(o) }
    const { path, pos, y = 0, yaw, scale, rate, steps, phase, speed = 1, start = 0, loop } = actor
    for (const [x, z, ...more] of path ?? [pos]) {
      if (more.length > 0) throw new Error('An actor stands at [x, z]: its height is the key y')
      onlyNumbers([x, z, y, yaw, scale, rate, steps, phase], 'An actor, [x, z, y, yaw, scale, rate, steps, phase]')
    }
    if (!(speed > 0 && start >= 0)) throw new Error('An actor needs speed above 0 and start from 0: reverse the path')
    if (loop && loop !== 'bounce') throw new Error(`The loop of an actor is 'bounce' or left out, not ${loop}`)
    if (path) {
      actor.len = pathLength(path)
      const stuck =
        actor.path.length < 2 || actor.path.some((p, i) => i > 0 && pathLength([actor.path[i - 1], p]) === 0)
      if (stuck) throw new Error('An actor path needs two or more points, and no point twice in a row')
    }
    this.actors.push(actor)
    return actor
  }

  // One effect sprite for this frame; call it from the recipe's fx().
  emitFx(name, x, y, z, o = {}) {
    onlyKnown(o, ['v', 'color', 'k', 'a', 'pivot', 'add', 's'], 'effect option', ['color'])
    onlyNumbers([x, y, z], 'An effect, [x, y, z]')
    const list = lookUp(this.cards.sheet.names, name, 'sprite')
    const fx = this.effects
    if (fx.count === fx.max) {
      if (!fx.warned) console.warn(`More than ${fx.max} effect sprites in one frame: the rest is dropped. Raise fxMax.`)
      fx.warned = true
      return
    }
    const i = fx.count
    fx.iPos.set([x, y, z], i * 3)
    fx.iRect.set(list[(o.v ?? 0) % list.length], i * 4)
    fx.iTint.set([...linear(o.color ?? [1, 1, 1]).map((v) => v * (o.k ?? 1)), o.a ?? 1], i * 4)
    fx.iMisc.set([o.pivot ?? 0.5, o.add ?? 0, o.s ?? 1, 0], i * 4)
    fx.count = i + 1
  }
}

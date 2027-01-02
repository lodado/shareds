// Deferred low-resolution renderer: shadow map, G-buffer, lighting, reflection, effects, bloom, grade and palette.
// The engine owns the WebGL context and the shared buffers. View holds one recipe's meshes and draws its frames.
import {
  AddEquation,
  BufferGeometry,
  Camera,
  CustomBlending,
  DataTexture,
  DataUtils,
  DepthTexture,
  DoubleSide,
  DynamicDrawUsage,
  Float32BufferAttribute,
  GLSL3,
  HalfFloatType,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  LinearFilter,
  Matrix4,
  Mesh,
  NearestFilter,
  NoBlending,
  OneFactor,
  OneMinusSrcAlphaFactor,
  RawShaderMaterial,
  RGBAFormat,
  Scene,
  UnsignedByteType,
  UnsignedIntType,
  Vector2,
  Vector3,
  Vector4,
  WebGLRenderer,
  WebGLRenderTarget,
} from 'three'
import { newSkeleton, poseActor } from './actors.js'
import { spriteSheet, tuftSheet } from './flora.js'
import { clamp, hex, RAD, TAU, toLinear } from './math.js'
import { place, WALK } from './motion.js'
import { paletteCube } from './palette.js'
import { loadShaders } from './shaders.js'
import { MAX_LIGHTS, Stage } from './stage.js'

const SHADOW = 2048
const CONTROL = 256 // texels along one side of the baked control and height maps
const FLAT_LIGHT = 0.55 // ambient occlusion when a recipe names none

const vec3 = (a) => new Vector3(...a)
const channels = (v) => vec3(Array.isArray(v) ? v : [v, v, v]) // one number stands for red, green and blue
const u = (value) => ({ value })
const light = (color, k = 1) => vec3(toLinear(hex(color))).multiplyScalar(k)
const nearest = { minFilter: NearestFilter, magFilter: NearestFilter }
const OVERLAY = {
  blending: CustomBlending,
  blendSrc: OneFactor,
  blendDst: OneMinusSrcAlphaFactor,
  blendEquation: AddEquation,
  depthTest: false,
  depthWrite: false,
  transparent: true,
}

function depthTexture(w, h) {
  return Object.assign(new DepthTexture(w, h, UnsignedIntType), nearest)
}

function dataTexture(data, w, h, type = UnsignedByteType, filter = NearestFilter) {
  const texture = new DataTexture(data, w, h, RGBAFormat, type)
  return Object.assign(texture, { minFilter: filter, magFilter: filter, needsUpdate: true })
}

// Two triangles over 0..1, drawn once per instance; the vertex shader places them.
function quads(attributes, count) {
  const geometry = new InstancedBufferGeometry()
  geometry.setAttribute(
    'position',
    new Float32BufferAttribute([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 0, 0, 1, 1, 0, 0, 1, 0], 3),
  )
  Object.entries(attributes).forEach(([name, attribute]) => geometry.setAttribute(name, attribute))
  geometry.instanceCount = count
  return geometry
}

// A mistake in the GLSL of a recipe stops the scene and names the line, instead of a message in the console alone.
function stopOnShaderError(gl, program, ...shaders) {
  const broken = shaders.find((shader) => !gl.getShaderParameter(shader, gl.COMPILE_STATUS))
  const [first] = (broken ? gl.getShaderInfoLog(broken) : gl.getProgramInfoLog(program)).split('\n')
  const line = broken && gl.getShaderSource(broken).split('\n')[/^ERROR: \d+:(?<row>\d+)/.exec(first)?.groups.row - 1]
  throw new Error(`A shader does not compile. ${first}, in the line: ${line?.trim() ?? 'unknown'}`)
}

class Engine {
  constructor(shader) {
    this.shader = shader
    this.canvas = document.createElement('canvas')
    this.renderer = new WebGLRenderer({
      canvas: this.canvas,
      antialias: false,
      alpha: false,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    })
    this.renderer.debug.onShaderError = stopOnShaderError
    const gl = this.renderer.getContext()
    const float = gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float')
    this.lightType = float ? HalfFloatType : UnsignedByteType
    this.renderer.autoClear = false
    this.renderer.sortObjects = false
    this.camera = new Camera()
    this.sprites = spriteSheet()
    this.atlas = dataTexture(this.sprites.data, this.sprites.size, this.sprites.size)
    const tufts = tuftSheet()
    this.tufts = dataTexture(tufts.data, tufts.size, tufts.size)
    const corner = new BufferGeometry()
    corner.setAttribute('position', new Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3))
    this.fullScreen = new Mesh(corner)
    this.fullScreen.frustumCulled = false
    this.passScene = new Scene()
    this.passScene.add(this.fullScreen)
    this.shadow = new WebGLRenderTarget(SHADOW, SHADOW, { ...nearest, depthTexture: depthTexture(SHADOW, SHADOW) })
    this.size = [0, 0]
  }

  target(w, h, type, extra = {}) {
    return new WebGLRenderTarget(w, h, { ...nearest, type, depthBuffer: false, ...extra })
  }

  // Three colour targets and a depth texture; see GOUT in shaders.glsl for what each channel holds.
  geometryTarget(w, h) {
    return this.target(w, h, UnsignedByteType, { count: 3, depthBuffer: true, depthTexture: depthTexture(w, h) })
  }

  resize(w, h) {
    if (this.size[0] === w && this.size[1] === h) return
    this.size = [w, h]
    ;[this.gbuffer, this.litA, this.litB, this.blurA, this.blurB, this.mirror, this.mirrorLit].forEach((old) =>
      old?.dispose(),
    )
    this.mirror = null
    this.gbuffer = this.geometryTarget(w, h)
    this.litA = this.target(w, h, this.lightType)
    this.litB = this.target(w, h, this.lightType)
    this.blurA = this.target(w, h, this.lightType)
    this.blurB = this.target(w, h, this.lightType)
    this.renderer.setSize(w, h, false)
  }

  // Only scenes with a reflection pay for these two.
  mirrorTargets() {
    if (this.mirror) return
    this.mirror = this.geometryTarget(...this.size)
    this.mirrorLit = this.target(...this.size, this.lightType)
  }

  material(vertex, fragment, uniforms, params = {}) {
    return new RawShaderMaterial({
      glslVersion: GLSL3,
      vertexShader: `${this.shader('HEAD')}\n${this.shader(vertex)}`,
      fragmentShader: `${this.shader('HEAD')}\n${this.shader(fragment)}`,
      uniforms,
      side: DoubleSide,
      blending: NoBlending,
      ...params,
    })
  }

  pass(material, target) {
    this.fullScreen.material = material
    this.renderer.setRenderTarget(target)
    this.renderer.render(this.passScene, this.camera)
  }
}

export const createEngine = async () => new Engine(await loadShaders())

export class View {
  constructor(engine, recipe) {
    this.engine = engine
    this.recipe = recipe
    this.stage = new Stage(recipe, engine.sprites)
    const { cam } = this.stage
    this.shared = {
      uVP: u(new Matrix4()),
      uLVP: u(new Matrix4()),
      uRes: u(new Vector2(640, 360)),
      uPpm: u(cam.ppm),
      uSinP: u(Math.sin(cam.pitch * RAD)),
      uCosP: u(Math.cos(cam.pitch * RAD)),
      uRange: u(cam.range),
      uTime: u(0),
      uWind: u(recipe.wind ?? 1),
      uR: u(new Vector3()),
      uU: u(new Vector3()),
      uD: u(new Vector3()),
      uT: u(new Vector3()),
      uSun: u(vec3(recipe.sun.dir).normalize()),
      uShadow: u(engine.shadow.depthTexture),
      uFlip: u(new Vector2(1, 0)),
      uHalf: u(cam.half),
      uLR: u(new Vector3()),
      uLU: u(new Vector3()),
    }
    this.solid = new Scene() // drawn into the G-buffer
    this.casters = new Scene() // drawn into the shadow map
    this.overlay = new Scene() // drawn over the lit frame
    this.bakeGround()
    this.addActors()
    this.addTerrain()
    this.addKit()
    this.addCards()
    this.addGrass()
    this.addGlass()
    this.addEffects()
    this.addPasses()
  }

  mesh(scene, geometry, material) {
    const mesh = new Mesh(geometry, material)
    mesh.frustumCulled = false
    mesh.matrixAutoUpdate = false
    scene.add(mesh)
    return mesh
  }

  // The recipe's control() and height() sampled once into textures, then its surface() painted once from them.
  bakeGround() {
    const { engine, recipe, shared, stage } = this
    const { half } = stage.cam
    const control = new Uint16Array(CONTROL * CONTROL * 4)
    const height = new Uint16Array(CONTROL * CONTROL * 4)
    const slope = 0.12
    for (let cell = 0; cell < CONTROL * CONTROL; cell++) {
      const x = (((cell % CONTROL) + 0.5) / CONTROL) * 2 * half - half
      const z = ((Math.floor(cell / CONTROL) + 0.5) / CONTROL) * 2 * half - half
      const masks = recipe.control ? recipe.control(x, z) : [0, 0, 0, 0]
      control.set(
        masks.map((v) => DataUtils.toHalfFloat(clamp(v, -60, 60))),
        cell * 4,
      )
      const fall = [
        stage.ground(x, z),
        -(stage.ground(x + slope, z) - stage.ground(x - slope, z)) / (2 * slope),
        -(stage.ground(x, z + slope) - stage.ground(x, z - slope)) / (2 * slope),
      ]
      height.set(
        fall.map((v) => DataUtils.toHalfFloat(v)),
        cell * 4,
      )
    }
    shared.uCtl = u(dataTexture(control, CONTROL, CONTROL, HalfFloatType, LinearFilter))
    shared.uHgt = u(dataTexture(height, CONTROL, CONTROL, HalfFloatType, LinearFilter))
    const side = engine.renderer.capabilities.maxTextureSize >= 4096 ? 1536 : 1024
    const painted = engine.target(side, side, UnsignedByteType, { count: 3 })
    const brush = engine.material('BAKE_VS', 'BAKE_FS', shared)
    brush.fragmentShader = brush.fragmentShader
      .replace('#helpers', () => recipe.glsl ?? '')
      .replace('#surface', () => recipe.surface)
    engine.pass(brush, painted)
    brush.dispose()
    ;[shared.uGA, shared.uGD, shared.uGT] = painted.textures.map((texture) => u(texture))
  }

  addActors() {
    this.figures = this.stage.actors.map((actor, i) => {
      const bones = newSkeleton()
      const own = { ...this.shared, uBones: u(bones), uClass: u(1), uId: u((i + 1) / 64) }
      const rig = { defines: { RIG: bones.length } }
      const geometry = actor.kit.geometry()
      this.mesh(this.solid, geometry, this.engine.material('MESH_VS', 'MESH_FS', own, rig))
      this.mesh(this.casters, geometry, this.engine.material('MESH_DEPTH_VS', 'DEPTH_FS', own, rig))
      return { actor, bones }
    })
  }

  addTerrain() {
    if (this.recipe.terrain === false) return
    const { stage } = this
    const { half } = stage.cam
    const cells = 150
    const d = 0.15
    const [position, normal, index] = [[], [], []]
    for (let corner = 0; corner < (cells + 1) ** 2; corner++) {
      const [i, j] = [corner % (cells + 1), Math.floor(corner / (cells + 1))]
      const x = (i / cells) * 2 * half - half
      const z = (j / cells) * 2 * half - half
      position.push(x, stage.ground(x, z), z)
      const fall = [
        stage.ground(x - d, z) - stage.ground(x + d, z),
        2 * d,
        stage.ground(x, z - d) - stage.ground(x, z + d),
      ]
      normal.push(...vec3(fall).normalize())
      const below = corner + cells + 1
      if (i < cells && j < cells) index.push(corner, below, corner + 1, corner + 1, below, below + 1)
    }
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new Float32BufferAttribute(position, 3))
    geometry.setAttribute('normal', new Float32BufferAttribute(normal, 3))
    geometry.setIndex(index)
    this.terrain = this.mesh(this.solid, geometry, this.engine.material('TERRAIN_VS', 'TERRAIN_FS', this.shared))
    this.mesh(this.casters, geometry, this.engine.material('MESH_DEPTH_VS', 'DEPTH_FS', this.shared))
  }

  addKit() {
    const { engine, shared, stage } = this
    const caster = engine.material('MESH_DEPTH_VS', 'DEPTH_FS', shared)
    this.triangles = stage.kit.pos.length / 9
    if (this.triangles > 0) {
      const geometry = stage.kit.geometry()
      this.mesh(this.solid, geometry, engine.material('MESH_VS', 'MESH_FS', { ...shared, uClass: u(0), uId: u(0) }))
      this.mesh(this.casters, geometry, caster)
    }
    if (stage.hidden.pos.length > 0) this.mesh(this.casters, stage.hidden.geometry(), caster)
  }

  addCards() {
    const { engine, stage } = this
    if (stage.cards.count === 0) return
    const attributes = Object.entries(stage.cards.data).map(([name, values]) => {
      const size = name === 'iRect' || name === 'iMisc' ? 4 : 3
      return [name, new InstancedBufferAttribute(new Float32Array(values), size)]
    })
    const geometry = quads(Object.fromEntries(attributes), stage.cards.count)
    const own = { ...this.shared, uAtlas: u(engine.atlas), uBias: u(0.05) }
    this.mesh(this.solid, geometry, engine.material('CARD_VS', 'CARD_FS', own))
    this.mesh(this.casters, geometry, engine.material('CARD_DEPTH_VS', 'CARD_DEPTH_FS', own))
  }

  addGrass() {
    const { grass } = this.recipe
    if (!grass) return
    const own = {
      ...this.shared,
      uTuft: u(this.engine.tufts),
      uCells: u(grass.cells),
      uSpread: u(grass.spread ?? this.stage.cam.half),
    }
    const material = this.engine.material('GRASS_VS', 'GRASS_FS', own)
    this.grass = this.mesh(this.solid, quads({}, grass.cells ** 2), material)
  }

  // Glass is laid over the picture, light cones are added to it; the shader tells them apart by uMode.
  addGlass() {
    this.sheets = [this.stage.glass, this.stage.cones].flatMap((list, mode) => {
      if (list.length === 0) return []
      const [position, uv, color] = [[], [], []]
      list.forEach((sheet) => {
        const tint = [...toLinear(hex(sheet.color)), sheet.a]
        ;[0, 1, 2, 0, 2, 3].forEach((i) => {
          position.push(...sheet.q[i])
          uv.push(i === 1 || i === 2 ? 1 : 0, i > 1 ? 1 : 0)
          color.push(...tint)
        })
      })
      const geometry = new BufferGeometry()
      geometry.setAttribute('position', new Float32BufferAttribute(position, 3))
      geometry.setAttribute('uv', new Float32BufferAttribute(uv, 2))
      geometry.setAttribute('color', new Float32BufferAttribute(color, 4))
      const own = { ...this.shared, gd: u(null), uMode: u(mode) }
      const material = this.engine.material('GLASS_VS', 'GLASS_FS', own, OVERLAY)
      this.mesh(this.overlay, geometry, material)
      return [material]
    })
  }

  addEffects() {
    const { effects } = this.stage
    if (effects.max === 0) return
    const attributes = ['iPos', 'iRect', 'iTint', 'iMisc'].map((name) => {
      const attribute = new InstancedBufferAttribute(effects[name], name === 'iPos' ? 3 : 4)
      return [name, attribute.setUsage(DynamicDrawUsage)]
    })
    this.sprites = quads(Object.fromEntries(attributes), 0)
    const own = { ...this.shared, uAtlas: u(this.engine.atlas), gd: u(null) }
    this.spriteMaterial = this.engine.material('FX_VS', 'FX_FS', own, OVERLAY)
    this.mesh(this.overlay, this.sprites, this.spriteMaterial)
  }

  // The full-screen passes and everything a recipe sets on them.
  addPasses() {
    const { engine, recipe, shared } = this
    const { sun, fog = {}, wet = {}, rays = { k: 0 } } = recipe
    const post = {
      bloom: 0,
      threshold: 0.9,
      gain: [1, 1, 1],
      lift: [0, 0, 0],
      sat: 1,
      gamma: 1,
      outline: 0.35,
      dither: 0,
    }
    this.post = { ...post, ...recipe.post }
    this.read = { g0: u(null), g1: u(null), g2: u(null), gd: u(null) } // the G-buffer a pass reads from
    const slots = () => u(Array.from({ length: MAX_LIGHTS }, () => new Vector4()))
    const inputs = { ...shared, ...this.read }
    const lighting = {
      uSunCol: u(light(sun.color, sun.k)),
      uSky: u(light(sun.sky, sun.skyK)),
      uGround: u(light(sun.ground, sun.groundK)),
      uFill: u(light(sun.fill ?? '#000000', sun.fillK)),
      uAO: u(sun.ao ?? FLAT_LIGHT),
      uWrap: u(sun.wrap ?? 0.35),
      uFog: u(light(fog.color ?? '#8899aa', fog.k)),
      uFogP: u(new Vector4(fog.density ?? 0, fog.height ?? 0, fog.start ?? 6, fog.air ?? 0)),
      uBack: u(light(recipe.back ?? '#101418')),
      uRay: u(new Vector4(rays.k ?? 0.1, rays.len ?? 10, rays.top ?? 8, 0)),
      uRayCol: u(light(rays.color ?? '#ffffff')),
      uNL: u(0),
      uLP: slots(),
      uLC: slots(),
      uLA: slots(),
      uLB: slots(),
    }
    this.lighting = engine.material('QUAD_VS', 'LIGHT_FS', { ...inputs, ...lighting }, { defines: { MAX_LIGHTS } })
    this.reflection = engine.material('QUAD_VS', 'MIRROR_FS', {
      ...inputs,
      uLit: u(null),
      uMir: u(null),
      uMirZ: u(null),
      uSkyRef: u(light(wet.sky ?? '#000000')),
      uWet: u(new Vector4(wet.k ?? 1, wet.blur ?? 0, wet.ripple ?? 0, wet.plane ?? 0)),
    })
    this.blur = engine.material('QUAD_VS', 'BLUR_FS', { ...shared, uTex: u(null), uDir: u(new Vector2()), uThr: u(0) })
    const cube = recipe.palette && paletteCube(recipe.palette)
    this.grade = engine.material('QUAD_VS', 'POST_FS', {
      ...inputs,
      uLit: u(null),
      uBloom: u(null),
      uLut: u(cube ? dataTexture(cube.data, cube.width, cube.height) : null),
      uLutOn: u(0),
      uView: u(0),
      uBloomK: u(this.post.bloom),
      uDither: u(this.post.dither),
      uOutline: u(this.post.outline),
      uGain: u(channels(this.post.gain)),
      uLift: u(channels(this.post.lift)),
      uSat: u(this.post.sat),
      uGamma: u(this.post.gamma),
    })
  }

  // ---- per frame -----------------------------------------------------------
  // Camera and sun matrices. The target is snapped to whole pixels, or the picture would crawl.
  aim(turn) {
    const { cam } = this.stage
    const { uR, uU, uD, uT, uVP, uRes, uSun, uLR, uLU, uLVP } = this.shared
    const a = (cam.yaw + turn) * RAD
    const p = cam.pitch * RAD
    const right = uR.value.set(Math.cos(a), 0, -Math.sin(a))
    const forward = uD.value.set(-Math.sin(a) * Math.cos(p), -Math.sin(p), -Math.cos(a) * Math.cos(p))
    const up = uU.value.set(-Math.sin(a) * Math.sin(p), Math.cos(p), -Math.cos(a) * Math.sin(p))
    const target = uT.value.set(...cam.target)
    const snap = (axis) => Math.round(target.dot(axis) * cam.ppm) / cam.ppm - target.dot(axis)
    target.addScaledVector(right, snap(right)).addScaledVector(up, snap(up))
    const row = (v, scale) => [v.x * scale, v.y * scale, v.z * scale, -target.dot(v) * scale]
    const [w, h] = uRes.value
    uVP.value.set(
      ...row(right, (2 * cam.ppm) / w),
      ...row(up, (2 * cam.ppm) / h),
      ...row(forward, 1 / cam.range),
      0,
      0,
      0,
      1,
    )
    const sun = uSun.value
    const overhead = Math.hypot(sun.x, sun.z) < 1e-4 // no direction to take the shadow map's sideways axis from
    const sunRight = uLR.value.set(overhead ? 1 : sun.z, 0, overhead ? 0 : -sun.x).normalize()
    const sunUp = uLU.value.copy(sun).cross(sunRight).normalize()
    const fit = 1 / (cam.half * 1.12)
    const sunRow = (v, scale) => [v.x * scale, v.y * scale, v.z * scale, 0]
    uLVP.value.set(...sunRow(sunRight, fit), ...sunRow(sunUp, fit), ...sunRow(sun, -1 / 60), 0, 0, 0, 1)
  }

  // Poses step a few times per cycle and the root lands on whole pixels, like frames drawn by hand.
  moveActors(t) {
    const { ppm } = this.stage.cam
    const axes = [this.shared.uR.value, this.shared.uU.value]
    this.figures.forEach(({ actor, bones }) => {
      const { x, z, yaw } = place(actor, t)
      const root = new Vector3(x, (actor.y ?? 0) + (actor.flat ? 0 : this.stage.ground(x, z)), z)
      axes.forEach((axis) => root.addScaledVector(axis, Math.round(root.dot(axis) * ppm) / ppm - root.dot(axis)))
      const cycle = actor.path ? (t * (actor.speed ?? WALK)) / (1.25 * actor.scale) : t * 0.4 * actor.rate
      const phase = (Math.floor((cycle + actor.phase) * actor.steps) / actor.steps) * TAU
      poseActor(actor, bones, root, yaw, phase)
    })
  }

  setLights() {
    const { uNL, uLP, uLC, uLA, uLB } = this.lighting.uniforms
    this.stage.lights.forEach(({ pos, radius, color, k, box }, i) => {
      const [low, high] = box ?? [
        [-99, -99, -99],
        [99, 99, 99],
      ]
      uLP.value[i].set(...pos, radius)
      uLC.value[i].set(color[0] * k, color[1] * k, color[2] * k, 0)
      uLA.value[i].set(...low, 0)
      uLB.value[i].set(...high, 0)
    })
    uNL.value = this.stage.lights.length
  }

  draw(scene, target) {
    const { renderer, camera } = this.engine
    renderer.setRenderTarget(target)
    renderer.clear()
    renderer.render(scene, camera)
  }

  // Lights the G-buffer of one target into another.
  shade(from, into) {
    ;[this.read.g0.value, this.read.g1.value, this.read.g2.value] = from.textures
    this.read.gd.value = from.depthTexture
    this.engine.pass(this.lighting, into)
  }

  // The scene drawn again upside down through the water plane, lit, then smeared into the wet pixels.
  reflect(lit, into) {
    const { engine, recipe, shared } = this
    engine.mirrorTargets()
    shared.uFlip.value.set(-1, 2 * (recipe.wet.plane ?? 0))
    const skipped = [recipe.wet.bank ? null : this.terrain, this.grass].filter(Boolean)
    skipped.forEach((mesh) => (mesh.visible = false))
    this.draw(this.solid, engine.mirror)
    skipped.forEach((mesh) => (mesh.visible = true))
    this.shade(engine.mirror, engine.mirrorLit)
    shared.uFlip.value.set(1, 0)
    ;[this.read.g0.value, this.read.g1.value, this.read.g2.value] = engine.gbuffer.textures
    this.read.gd.value = engine.gbuffer.depthTexture
    const { uLit, uMir, uMirZ } = this.reflection.uniforms
    uLit.value = lit.texture
    uMir.value = engine.mirrorLit.texture
    uMirZ.value = engine.mirror.depthTexture
    engine.pass(this.reflection, into)
  }

  drawOverlay(lit, t) {
    const { engine, recipe, stage } = this
    const depth = engine.gbuffer.depthTexture
    if (this.sprites) {
      stage.effects.count = 0
      recipe.fx(stage, t)
      this.sprites.instanceCount = stage.effects.count
      ;['iPos', 'iRect', 'iTint', 'iMisc'].forEach((name) => (this.sprites.attributes[name].needsUpdate = true))
      this.spriteMaterial.uniforms.gd.value = depth
    }
    this.sheets.forEach((material) => (material.uniforms.gd.value = depth))
    engine.renderer.setRenderTarget(lit)
    engine.renderer.render(this.overlay, engine.camera)
  }

  bloom(lit) {
    const { engine } = this
    const { uTex, uDir, uThr } = this.blur.uniforms
    uTex.value = lit.texture
    uThr.value = this.post.threshold
    uDir.value.set(1, 0)
    engine.pass(this.blur, engine.blurA)
    uTex.value = engine.blurA.texture
    uThr.value = 0
    uDir.value.set(0, 1)
    engine.pass(this.blur, engine.blurB)
  }

  // Draws the frame at t seconds and returns the canvas. turn is degrees away from the recipe's yaw.
  // view: 0 final, 1 geometry, 2 albedo, 3 lighting, 4 depth, 5 actor ids. noLut leaves the palette out.
  render(t, { turn = 0, view = 0, w = 640, h = 360, noLut = false } = {}) {
    const { engine, recipe, shared } = this
    engine.resize(w, h)
    shared.uRes.value.set(w, h)
    shared.uTime.value = t
    this.aim(turn)
    recipe.update?.(this.stage, t) // first, so that a pose it changes shows in this frame and not in the next
    this.moveActors(t)
    this.setLights()
    engine.renderer.setClearColor(0x000000, 0)
    this.draw(this.casters, engine.shadow)
    this.draw(this.solid, engine.gbuffer)
    this.shade(engine.gbuffer, engine.litA)
    let lit = engine.litA
    if (recipe.wet) {
      this.reflect(lit, engine.litB)
      lit = engine.litB
    }
    if (view === 0 && this.overlay.children.length > 0) this.drawOverlay(lit, t)
    if (this.post.bloom > 0) this.bloom(lit)
    const { uLit, uBloom, uView, uLutOn } = this.grade.uniforms
    uLit.value = lit.texture
    uBloom.value = engine.blurB.texture
    uView.value = view
    uLutOn.value = recipe.palette && !noLut ? 1 : 0
    engine.pass(this.grade, null)
    return engine.canvas
  }
}

// node scripts/catalogue.mjs [--software] [--out shots]
// Labelled pictures of everything a recipe can name: materials, sprites with their size in pixels, props, big props
// and plants, poses and tools. The names come from the engine, so nothing is missing. Exits 1 on a warning or error.
import { Buffer } from 'node:buffer'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { visit } from './browser.mjs'

const { values: o } = parseArgs({
  options: { out: { type: 'string', default: 'shots' }, software: { type: 'boolean', default: false } },
})

// Runs inside the page. Resolves to [name, PNG data URL] pairs.
async function draw() {
  const [{ createEngine, View }, { lookUp }, { MATERIALS }, { POSES, TOOLS }, flora, props] = await Promise.all(
    ['renderer', 'check', 'kit', 'actors', 'flora', 'props'].map((name) => import(`/engine/${name}.js`)),
  )
  const [width, height, zoom] = [640, 360, 2]
  const engine = await createEngine()
  const sprites = engine.sprites.names
  const light = {
    sun: {
      dir: [0.35, 0.8, 0.6],
      color: '#fff4e0',
      k: 0.6,
      sky: '#dfe6ee',
      skyK: 0.6,
      ground: '#8a8478',
      groundK: 0.5,
    },
    surface: 's.c = vec3(.34, .36, .38);',
  }

  // One thing per cell, standing on the ground at [x, z], with its name under it.
  function sheet(names, columns, put, label = (name) => name) {
    const [wide, high] = [width / columns, height / Math.ceil(names.length / columns)]
    const foot = (i) => [((i % columns) + 0.5) * wide, (Math.floor(i / columns) + 0.72) * high]
    const build = (stage) =>
      names.forEach((name, i) => {
        const [x, y] = foot(i)
        put(stage, name, ...stage.at(x - width / 2, height / 2 - y))
      })
    const picture = new View(engine, { ...light, build }).render(3, { w: width, h: height })
    const copy = Object.assign(document.createElement('canvas'), { width: width * zoom, height: height * zoom })
    const context = copy.getContext('2d')
    context.imageSmoothingEnabled = false
    context.drawImage(picture, 0, 0, copy.width, copy.height)
    Object.assign(context, { font: '18px sans-serif', textAlign: 'center', fillStyle: '#ffffff' })
    names.forEach((name, i) => {
      const [x, y] = foot(i)
      context.fillText(label(name), x * zoom, (y + high * 0.24) * zoom)
    })
    return copy.toDataURL()
  }

  const hull = [
    [-0.8, 0.55],
    [-0.6, 0],
    [0.6, 0],
    [1.1, 0.6],
  ]
  const small = {
    crate: ({ kit }, x, z) => props.crate(kit, x, 0, z, 0.7, 0.4),
    jerry: ({ kit }, x, z) => props.jerry(kit, x, 0, z, 0.4),
    jug: ({ kit }, x, z) => props.jug(kit, x, 0, z),
    chair: ({ kit }, x, z) => props.chair(kit, x, 0, z, 0.4),
    table: ({ kit }, x, z) => props.table(kit, x, 0, z, 1.4, 0.8, 0.74, '#a07a4e'),
    sofa: ({ kit }, x, z) => props.sofa(kit, x, 0, z, 0, 1.8, '#7d8f6a', '#9aab86', '#5d6c50'),
    bed: ({ kit }, x, z) => props.bed(kit, x, 0, z, 0, 1.1, 2, '#e6e2d6', '#6f86a8'),
    dog: ({ kit }, x, z) => props.dog(kit, x, 0, z, 0.4),
    campfire: ({ kit }, x, z) => props.campfire(kit, x, z),
    logSeat: ({ kit }, x, z) => props.logSeat(kit, [x - 0.6, z], [x + 0.6, z]),
    wheel: ({ kit }, x, z) => props.wheel(kit, x, 0.33, z, 0.33, 0.2),
    picket: ({ kit }, x, z) => props.picket(kit, [x - 0.9, z], [x + 0.9, z]),
    windowUnit: ({ kit }, x, z) =>
      kit.at(x, 0, z, 0, () => props.windowUnit(kit, 0, 0.2, 1.2, 1, { curtain: '#b5584a' })),
    profile: ({ kit }, x, z) => kit.at(x, 0, z, 0.4, () => props.profile(kit, hull, 0.9, '#b5584a')),
    bush: ({ cards, kit }, x, z) => flora.bush(cards, kit, x, 0, z, 0.6),
  }
  const big = {
    tree: ({ cards, kit }, x, z) => flora.tree(cards, kit, x, 0, z, { h: 3.6, w: 1.2 }),
    pine: ({ cards, kit }, x, z) => flora.pine(cards, kit, x, 0, z, { h: 3.6, w: 1 }),
    streetLamp: (stage, x, z) => props.streetLamp(stage, x, z, 0.8, { h: 3.4 }),
    sedan: ({ kit }, x, z) => kit.at(x, 0, z, 0, () => props.sedan(kit)),
    pickup: ({ kit }, x, z) => kit.at(x, 0, z, 0, () => props.pickup(kit)),
    camper: ({ kit }, x, z) => kit.at(x, 0, z, 0, () => props.camper(kit)),
  }
  const unseen = Object.keys(props).filter((name) => !Object.hasOwn({ ...small, ...big }, name))
  if (unseen.length > 0) throw new Error(`The catalogue has no example of ${unseen.join(', ')}`)
  const example = (table) => (stage, name, x, z) => lookUp(table, name, 'example')(stage, x, z)
  const figure = (stage, name, x, z) => {
    const more = Object.hasOwn(POSES, name) ? { pose: name } : { pose: 'hold', toolR: name.split(' ')[1] }
    stage.actor({ pos: [x, z], yaw: 0.5, ...(name === 'robot' ? { kind: 'robot' } : more) })
  }

  return [
    [
      'materials',
      sheet(Object.keys(MATERIALS), 8, ({ kit }, m, x, z) => kit.box(x, 0, z, 1.4, 1.4, 1.4, '#b09070', { m })),
    ],
    [
      'sprites',
      sheet(
        Object.keys(sprites),
        8,
        (stage, name, x, z) => stage.card(name, x, z, { tint: '#b9cc86', v: 0, cls: 0 }),
        (name) => `${name} ${sprites[name][0].slice(2).join('×')}`,
      ),
    ],
    ['props', sheet(Object.keys(small), 5, example(small))],
    ['big', sheet(Object.keys(big), 3, example(big))],
    ['figures', sheet([...Object.keys(POSES), 'robot', ...Object.keys(TOOLS).map((tool) => `+ ${tool}`)], 8, figure)],
  ]
}

mkdirSync(o.out, { recursive: true })
await visit('/scripts/frame.html', { software: o.software }, async (page) => {
  const sheets = await page.evaluate(`(${draw})()`)
  sheets.forEach(([name, image]) => {
    const file = path.join(o.out, `catalogue-${name}.png`)
    writeFileSync(file, Buffer.from(image.split(',')[1], 'base64'))
    console.log(file)
  })
})

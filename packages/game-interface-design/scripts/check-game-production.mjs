import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { spawnSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

import { changedFiles, record } from '../skills/game-production/scripts/canvas-changed.mjs'
import { mergePage } from '../skills/game-production/scripts/canvas-merge.mjs'
import {
  besideSheet,
  boardRows,
  checkFlow,
  imageSize,
  renderBoard,
} from '../skills/game-production/scripts/flow-board.mjs'
import { judge, parseLoudness } from '../skills/game-production/scripts/loudness.mjs'

const SKILL = fileURLToPath(new URL('../skills/game-production/', import.meta.url))
const HOME = path.join(SKILL, 'examples/lighthouse')
const failures = []
const folders = []

// Every check runs even after one fails; the exit code tells `npm test`.
function check(name, body) {
  try {
    body()
    console.log(`ok - ${name}`)
  } catch (error) {
    failures.push(name)
    console.error(`not ok - ${name}\n${error.message}`)
  }
}

const read = (rel) => readFileSync(path.join(SKILL, rel), 'utf8')
const example = () => JSON.parse(readFileSync(path.join(HOME, 'plan.json'), 'utf8'))
const captures = (plan) => plan.screens.flatMap((screen) => screen.captures)
const captureOf = (plan, step) => captures(plan).find((capture) => capture.id === step.capture)
const codes = (errors) => errors.map((error) => error.code)
function temporary() {
  const dir = mkdtempSync(path.join(tmpdir(), 'game-production-'))
  folders.push(dir)
  return dir
}
function copyShots(plan, dir) {
  mkdirSync(path.join(dir, 'shots'), { recursive: true })
  for (const { image } of captures(plan)) writeFileSync(path.join(dir, image), readFileSync(path.join(HOME, image)))
}

// A PNG header is enough for the size check; the pixels are never decoded.
function png(width, height) {
  const bytes = Buffer.alloc(33)
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13]).copy(bytes)
  bytes.write('IHDR', 12, 'latin1')
  bytes.writeUInt32BE(width, 16)
  bytes.writeUInt32BE(height, 20)
  return bytes
}

// ---------- flow-board: what makes a draft incomplete

check('the shipped example passes and reads as rows in the order a player meets the screens', () => {
  const plan = example()
  assert.deepEqual(checkFlow(plan, HOME), [])
  const rows = boardRows(plan)
  assert.deepEqual(
    rows.map((row) => row.cells.length),
    plan.flows.map((flow) => flow.steps.length),
  )
  // a cell is numbered on the rail and names its screen when the player has just come to it
  assert.deepEqual(
    rows[0].cells.map(({ number, label }) => [number, label]),
    [
      [1, 'Night map'],
      [2, 'Storm signal'],
      [3, 'Night map'],
      [4, 'Morning report'],
    ],
  )
  const [first] = plan.flows[0].steps
  plan.flows[0].steps.splice(1, 0, { ...first, capture: 'S1-out' })
  assert.equal(boardRows(plan)[0].cells[1].label, '')
})

check('the outcome that leads to the next cell comes first, the others follow quietly', () => {
  const plan = example()
  const [item] = plan.screens[0].captures.find(({ id }) => id === 'S1-low').items
  item.interaction = {
    trigger: 'Tap the lamp',
    response: 'It dims.',
    alternatives: [{ when: 'Tap Storm signal', response: 'The sheet opens.', to: 'S2-short' }],
  }
  const refused = boardRows(plan).find((row) => row.cells.some((cell) => cell.bad))
  assert.deepEqual(
    refused.cells[0].says.map(({ act, lead }) => [act, lead]),
    [
      ['Tap Storm signal', true],
      ['Tap the lamp', false],
    ],
  )
})

check('a rule no cell shows is an error that names the rule', () => {
  const plan = example()
  plan.policies.push({ id: 'R-99', rule: 'The lamp goes out after 9 nights.', source: 'proposal' })
  const errors = checkFlow(plan, HOME)
  assert.deepEqual(codes(errors), ['rule_not_shown'])
  assert.match(errors[0].message, /R-99/)
})

check('a rule no screen can show says why, and an empty reason does not count', () => {
  const plan = example()
  const hidden = { id: 'R-99', rule: 'A saved run gets it on its next night.', source: 'proposal' }
  plan.policies.push(hidden)
  hidden.unseen = 'Loading a run looks the same.'
  assert.deepEqual(checkFlow(plan, HOME), [])
  hidden.unseen = ' '
  assert.deepEqual(codes(checkFlow(plan, HOME)), ['rule_not_shown'])
})

check('a rule cited only by a capture no flow visits counts as not shown', () => {
  const plan = example()
  const last = plan.flows[0].steps.pop()
  assert.ok(captureOf(plan, last).items.some((item) => item.refs?.length > 0))
  assert.ok(codes(checkFlow(plan, HOME)).includes('rule_not_shown'))
})

check('a number in a cell that no rule contains is an error', () => {
  const plan = example()
  plan.flows[0].steps[0].note = 'Costs 21 oil.'
  const errors = checkFlow(plan, HOME)
  assert.deepEqual(codes(errors), ['number_not_in_rules'])
  assert.match(errors[0].message, /21/)
})

check(
  'the summary, a goal and the words under the current look are held to the rules too; a screen name is not',
  () => {
    const places = [
      (plan) => (plan.summary = 'The 77 ships stay.'),
      (plan) => (plan.flows[0].goal = 'After 77 nights.'),
      (plan) => (plan.screens[0].captures[0].beforeNote = 'It was 77.'),
      (plan) => (plan.screens[0].captures[0].beforeCaption = '77 before'),
    ]
    for (const put of places) {
      const plan = example()
      put(plan)
      assert.deepEqual(codes(checkFlow(plan, HOME)), ['number_not_in_rules'])
    }
    const plan = example()
    plan.screens[0].name = 'Chapter 77'
    assert.deepEqual(checkFlow(plan, HOME), [])
  },
)

check('numbers match as whole values: separators are ignored and 2 is not found inside 20', () => {
  const plan = example()
  plan.policies[0].rule = 'Costs 20 oil, the keeper has 12. The record is 1,200 nights, or 1.5 times more.'
  plan.flows[0].steps[0].note = 'Record 1200, 1.5 times.'
  assert.ok(!codes(checkFlow(plan, HOME)).includes('number_not_in_rules'))
  plan.policies = plan.policies.slice(0, 1)
  plan.flows = [{ ...plan.flows[0], steps: [{ ...plan.flows[0].steps[0], note: 'Costs 2 oil.' }] }]
  assert.ok(codes(checkFlow(plan, HOME)).includes('number_not_in_rules'))
})

check('a draft with no blocked, lost or failed cell is an error', () => {
  const plan = example()
  for (const flow of plan.flows) flow.kind = 'main'
  for (const capture of captures(plan)) capture.state = 'default'
  assert.deepEqual(codes(checkFlow(plan, HOME)), ['no_failure_cell'])
  plan.nothingRefused = 'Only how a merge feels changes.'
  assert.deepEqual(checkFlow(plan, HOME), [])
  delete plan.nothingRefused
  plan.flows.at(-1).kind = 'error'
  assert.deepEqual(codes(checkFlow(plan, HOME)), ['no_failure_cell'], 'a row called an error still needs a red cell')
})

check('a change of looks alone, with no rules, needs no refusal and may name sizes', () => {
  const plan = example()
  plan.policies = []
  for (const flow of plan.flows) flow.kind = 'main'
  for (const capture of captures(plan)) {
    capture.state = 'default'
    for (const item of capture.items) item.refs = []
  }
  plan.flows[0].steps[0].note = 'The ground is drawn at 3 pixels a dot.'
  assert.deepEqual(checkFlow(plan, HOME), [])
})

check('a cell needs a name and a line', () => {
  const plan = example()
  delete captureOf(plan, plan.flows[0].steps.at(-1)).caption
  delete plan.flows[0].steps[1].note
  assert.deepEqual(codes(checkFlow(plan, HOME)).sort(), ['cell_without_line', 'cell_without_name'])
})

check('a picture must exist inside the plan folder at the size the plan declares', () => {
  const missing = example()
  missing.screens[0].captures[0].image = 'shots/none.png'
  assert.deepEqual(codes(checkFlow(missing, HOME)), ['missing_image'])
  const outside = example()
  outside.screens[0].captures[0].image = '../../SKILL.md'
  assert.deepEqual(codes(checkFlow(outside, HOME)), ['missing_image'])
  const folder = example()
  folder.screens[0].captures[0].image = 'shots'
  assert.deepEqual(codes(checkFlow(folder, HOME)), ['missing_image'])
  const before = example()
  before.screens[0].captures[0].before = 'shots/none.png'
  assert.deepEqual(codes(checkFlow(before, HOME)), ['missing_image'])
  const plan = example()
  const dir = temporary()
  copyShots(plan, dir)
  assert.deepEqual(checkFlow(plan, dir), [])
  writeFileSync(path.join(dir, captureOf(plan, plan.flows[0].steps[1]).image), png(64, 48))
  assert.deepEqual(codes(checkFlow(plan, dir)), ['image_size'])
  const { image } = captureOf(plan, plan.flows[0].steps[1])
  rmSync(path.join(dir, image))
  symlinkSync(path.join(HOME, image), path.join(dir, image))
  assert.deepEqual(codes(checkFlow(plan, dir)), ['missing_image'], 'a link may not lead out of the folder')
})

check('a step the previous one does not lead to is an error', () => {
  const plan = example()
  plan.flows[0].steps.splice(1, 1)
  assert.ok(codes(checkFlow(plan, HOME)).includes('broken_flow'))
})

check('a step that names no capture is an error, not a crash', () => {
  const plan = example()
  plan.flows[0].steps[1].capture = 'nowhere'
  assert.ok(codes(checkFlow(plan, HOME)).includes('unknown_capture'))
})

check('a plan with no flows is one error, not a crash', () => {
  assert.deepEqual(codes(checkFlow({ title: 'x' }, '.')), ['no_flows'])
  assert.deepEqual(codes(checkFlow({ title: 'x', flows: [] }, '.')), ['no_flows'])
})

check('image size is read from PNG and JPEG headers', () => {
  assert.deepEqual(imageSize(png(780, 1688)), { width: 780, height: 1688 })
  const jpeg = Buffer.from([
    0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc2, 0, 11, 8, 0x06, 0x98, 0x03, 0x0c, 1, 0, 0, 0,
  ])
  assert.deepEqual(imageSize(jpeg), { width: 780, height: 1688 })
  assert.equal(imageSize(Buffer.from('<svg/>')), null)
})

// ---------- flow-board: the page it writes

check('text from the plan is escaped on the page', () => {
  const plan = example()
  plan.title = '<script>alert(1)</script>'
  plan.flows[0].steps[0].note = '"><img src=x onerror=alert(1)>'
  plan.screens[0].captures[0].caption = 'x" onload="alert(1)'
  const { html } = renderBoard(plan)
  assert.doesNotMatch(html, /onload="alert/)
  assert.doesNotMatch(html, /<script>alert|<img src=x/)
  assert.match(html, /&lt;script&gt;alert/)
})

check('a capture with a before image shows the current look first', () => {
  const plan = example()
  plan.screens[0].captures[0].before = plan.screens[0].captures[0].image
  const [row] = boardRows(plan)
  assert.equal(row.cells.length, plan.flows[0].steps.length + 1)
  assert.deepEqual([row.cells[0].label, row.cells[0].number, row.cells[1].number], ['Now', undefined, 1])
  assert.equal(boardRows({ ...plan, lang: 'ko' })[0].cells[0].label, '지금')
  Object.assign(plan.screens[0].captures[0], { beforeCaption: 'No button', beforeNote: 'The boat never leaves.' })
  const [old] = boardRows(plan)[0].cells
  assert.deepEqual([old.name, old.line], ['No button', 'The boat never leaves.'])
})

check('a video has controls, so its sound can be heard, and hides them until someone comes to it', () => {
  const plan = example()
  plan.screens[0].captures[0].video = 'shots/start.mp4'
  assert.match(renderBoard(plan).html, /<video[^>]*src="shots\/start\.mp4"[^>]*controls/)
  assert.match(renderBoard(plan).html, /pointerenter[^<]*controls = true/)
  assert.deepEqual(codes(checkFlow(plan, HOME)), ['missing_video'])
  plan.screens[0].captures[0].video = 7
  assert.deepEqual(codes(checkFlow(plan, HOME)), ['missing_video'])
})

check('a packed sheet crops every still cell from one picture', () => {
  const plan = example()
  plan.flows[0].steps.push({ ...plan.flows[0].steps[0] })
  const { html, sheet } = renderBoard(plan, { sheet: 'media/sheet.jpg' })
  const cells = boardRows(plan).flatMap((row) => row.cells)
  const pictures = new Set(cells.map((cell) => cell.image)).size
  assert.ok(pictures < cells.length, 'one capture is shown twice')
  assert.equal(sheet.tiles.length, pictures)
  assert.equal(new Set(sheet.tiles.map(({ x, y }) => `${x},${y}`)).size, pictures)
  assert.equal([...html.matchAll(/src="media\/sheet\.jpg"/g)].length, cells.length)
  assert.doesNotMatch(html, /src="shots\//)
})

check('stills shot at twice the size are cropped at half the sheet, each moved to its own place', () => {
  const plan = example()
  for (const capture of captures(plan)) Object.assign(capture, { width: 780, height: 1688 })
  const { html, sheet } = renderBoard(plan, { sheet: 'media/sheet.jpg' })
  assert.ok(sheet.tiles.some((tile) => tile.x > 0) && sheet.tiles.some((tile) => tile.y > 0))
  const at = (place) => (place === 0 ? '0' : `-${place / 2}`)
  for (const { x, y } of sheet.tiles)
    assert.ok(
      html.includes(`left: ${at(x)}px; top: ${at(y)}px; width: ${sheet.width / 2}px; height: ${sheet.height / 2}px`),
    )
})

check('a portrait still is 390 wide on the board and a landscape one 844', () => {
  const plan = example()
  const wide = plan.screens[1].captures[0]
  Object.assign(wide, { width: wide.height, height: wide.width })
  const { html } = renderBoard(plan)
  assert.match(html, /<img src="shots\/S1-default\.png"[^>]*width: 390px; height: 844px/)
  assert.match(html, /<img src="shots\/S2-default\.png"[^>]*width: 844px; height: 390px/)
})

check('a cropped cell shows only that part, no smaller than a phone is wide', () => {
  const plan = example()
  const [wide] = plan.screens[1].captures
  Object.assign(wide, { width: 960, height: 760, crop: { x: 50, y: 0, w: 50, h: 50 } })
  const loose = renderBoard(plan).html
  // half of the 844 px a landscape screen gets, moved left by the half that is cut
  assert.match(loose, /width: 422px; height: 334px; overflow: hidden/)
  assert.match(loose, /<img src="shots\/S2-default\.png"[^>]*left: -422px; top: 0px; width: 844px/)
  const packed = renderBoard(plan, { sheet: 'media/sheet.jpg' })
  const tile = packed.sheet.tiles.find(({ image }) => image === wide.image)
  const scale = 422 / 480
  assert.ok(packed.html.includes(`left: ${-(tile.x + 480) * scale}px`))
  wide.crop = { x: 0, y: 0, w: 20, h: 20 }
  assert.match(renderBoard(plan).html, /width: 390px; height: 309px; overflow: hidden/)
})

check('a crop outside the picture, or on a video, is an error', () => {
  for (const crop of [{ x: 60, y: 0, w: 50, h: 50 }, { x: 0, y: 0, w: 0, h: 50 }, { x: 0, y: 0, w: 50 }, 'top']) {
    const plan = example()
    plan.screens[0].captures[0].crop = crop
    assert.deepEqual(codes(checkFlow(plan, HOME)), ['bad_crop'], JSON.stringify(crop))
  }
  const plan = example()
  Object.assign(plan.screens[0].captures[0], { crop: { x: 0, y: 0, w: 50, h: 50 }, video: 'shots/S1-default.png' })
  assert.deepEqual(codes(checkFlow(plan, HOME)), ['bad_crop'])
})

check('portrait and landscape stills share a sheet no larger than the pictures need', () => {
  const plan = example()
  const wide = plan.screens[1].captures[0]
  Object.assign(wide, { width: wide.height, height: wide.width })
  const { sheet } = renderBoard(plan, { sheet: 'media/sheet.jpg' })
  const { tiles } = sheet
  // ffmpeg ends the picture at the outermost tile. A larger size here would shift every crop.
  assert.equal(sheet.width, Math.max(...tiles.map((tile) => tile.x + tile.width)))
  assert.equal(sheet.height, Math.max(...tiles.map((tile) => tile.y + tile.height)))
  const apart = (a, b) => a.x + a.width <= b.x || a.y + a.height <= b.y
  const overlaps = tiles.some((a, at) => tiles.slice(at + 1).some((b) => !apart(a, b) && !apart(b, a)))
  assert.equal(overlaps, false)
  const used = tiles.reduce((sum, tile) => sum + tile.width * tile.height, 0)
  assert.ok(used / (sheet.width * sheet.height) > 0.6, 'one turned picture must not leave most of the sheet black')
})

check('a board of videos alone has no sheet to pack', () => {
  const plan = example()
  for (const capture of captures(plan)) capture.video = 'shots/start.mp4'
  assert.equal(renderBoard(plan, { sheet: 'media/sheet.jpg' }).sheet, null)
  // nothing is packed, so no address is asked for a sheet that is never made
  const { files } = renderBoard(plan, { sheet: 'media/sheet.jpg' })
  assert.ok(!files.includes('media/sheet.jpg'))
  renderBoard(plan, { sheet: 'media/sheet.jpg', urls: Object.fromEntries(files.map((file) => [file, '/_blob/x'])) })
})

check('files copied beside a sheet carry its name and their own path, so none share a name', () => {
  assert.equal(besideSheet('media/rescue.jpg', 'shots/a/start.mp4'), 'media/rescue-shots-a-start.mp4')
  assert.equal(besideSheet('media/rescue.jpg', 'rescue.jpg'), 'media/rescue-rescue.jpg')
  assert.equal(besideSheet('media/a.jpg', 'at tack#1.mp4'), 'media/a-at-tack-1.mp4')
  const plan = example()
  plan.screens[0].captures[0].video = 'a/b.mp4'
  plan.screens[1].captures[0].video = 'a-b.mp4'
  assert.throws(() => renderBoard(plan, { sheet: 'media/rescue.jpg' }), /a-b\.mp4 and a\/b\.mp4/)
})

check('pictures kept by the host are linked by the address it gave them, and a missing address stops the board', () => {
  const plan = example()
  plan.screens[0].captures[0].video = 'shots/start.mp4'
  const urls = {
    'media/rescue.jpg': '/_blob/sheet',
    'media/rescue-shots-start.mp4': '/_blob/film',
    'media/rescue-shots-S1-default.png': '/_blob/poster',
  }
  const { html } = renderBoard(plan, { sheet: 'media/rescue.jpg', urls })
  assert.match(html, /<video[^>]*src="\/_blob\/film" poster="\/_blob\/poster"/)
  assert.match(html, /<img src="\/_blob\/sheet"/)
  assert.doesNotMatch(html, /(?:src|poster)="media\//)
  delete urls['media/rescue-shots-start.mp4']
  assert.throws(() => renderBoard(plan, { sheet: 'media/rescue.jpg', urls }), /rescue-shots-start\.mp4/)
})

check('a cell rings the one thing pressed with its number on the rail and says what happens', () => {
  const plan = example()
  const { html } = renderBoard(plan)
  // 5.1% and 81.5% of a 390x844 screen, 4 px outside the button
  assert.match(html, /<div data-press="S1-default\.1" style="[^"]*left: 16px; top: 684px; width: 356px; height: 58px/)
  assert.match(html, /Tap Storm signal<\/span> → Opens the sheet over the map\./)
  const steps = plan.flows.reduce((sum, flow) => sum + flow.steps.length, 0)
  assert.equal(html.match(/data-press/g).length, steps)
  assert.equal(html.match(/data-step/g).length, steps)
  // the rail runs from each cell to the next and stops at the last
  assert.equal(html.match(/<span data-rail/g).length, steps - plan.flows.length)
})

check('today stands close beside its cell: no number, no ring, and the rail runs through', () => {
  const plan = example()
  plan.screens[1].captures[0].before = plan.screens[0].captures[0].image
  const [row] = boardRows(plan)
  assert.deepEqual(
    row.cells.map(({ number, today }) => [number, Boolean(today)]),
    [
      [1, false],
      [undefined, true],
      [2, false],
      [3, false],
      [4, false],
    ],
  )
  assert.equal(row.cells[1].ring, undefined)
  const { html } = renderBoard(plan)
  assert.equal(html.match(/data-pair/g).length, 1)
  assert.match(html, /data-pair style="[^"]*gap: 12px/)
})

check('a row of ideas to choose from names each idea, and has no numbers and no rail', () => {
  const plan = example()
  const [flow] = plan.flows
  plan.flows = [flow]
  const { interaction } = plan.screens[0].captures[0].items[0]
  interaction.alternatives = [{ when: 'Flare', response: 'A flare.', to: 'S2-default' }]
  delete interaction.to
  assert.equal(boardRows(plan)[0].cells[0].says.length, 2)
  flow.compare = true
  const [row] = boardRows(plan)
  assert.ok(row.cells.every((cell) => cell.number === undefined))
  assert.deepEqual([row.cells[0].label, row.cells[1].label], ['Night map', 'Flare'])
  assert.deepEqual(
    row.cells[0].says.map(({ act }) => act),
    ['Tap Storm signal'],
  )
  assert.doesNotMatch(renderBoard(plan).html, /<span data-(?:step|rail)/)
})

check('only the press that moves the row is ringed; other buttons are said quietly, once in a row', () => {
  const plan = example()
  const [first] = plan.screens[0].captures
  first.items.push({
    n: 2,
    name: 'Lamp',
    box: { x: 40, y: 40, w: 10, h: 10 },
    interaction: { trigger: 'Tap the lamp', response: 'It dims.' },
  })
  const [cell] = boardRows(plan)[0].cells
  assert.deepEqual(
    [cell.ring.n, cell.says.map(({ act, lead }) => [act, lead])],
    [
      1,
      [
        ['Tap Storm signal', true],
        ['Tap the lamp', false],
      ],
    ],
  )
  plan.flows[0].steps.splice(1, 0, { ...plan.flows[0].steps[0] })
  assert.equal(boardRows(plan)[0].cells[1].says.length, 0)
})

check('nothing is ringed when time passes or the whole screen is the control', () => {
  const plan = example()
  const [item] = plan.screens[0].captures[0].items
  item.box = { x: 0, y: 0, w: 100, h: 100 }
  assert.deepEqual(codes(checkFlow(plan, HOME)), ['ring_too_large'])
  item.ring = false
  assert.deepEqual(checkFlow(plan, HOME), [])
  assert.doesNotMatch(renderBoard(plan).html, /data-press="S1-default/)
})

check('words that would not be read are an error that says how much fits', () => {
  const long = 'The boat rows out past the rocks and the keeper waits for it. '
  const places = {
    summary: (plan) => (plan.summary = long.repeat(5)),
    name: (plan) => (plan.screens[0].captures[0].caption = long),
    line: (plan) => (plan.flows[0].steps[0].note = long.repeat(3)),
    press: (plan) => (plan.screens[0].captures[0].items[0].interaction.response = long.repeat(3)),
    title: (plan) => (plan.title = long),
    row: (plan) => (plan.flows[0].name = long.repeat(2)),
    goal: (plan) => (plan.flows[0].goal = long.repeat(5)),
    screen: (plan) => (plan.screens[2].name = long),
  }
  for (const [name, put] of Object.entries(places)) {
    const plan = example()
    put(plan)
    assert.deepEqual(codes(checkFlow(plan, HOME)), ['too_long'], name)
  }
})

check('an idea is held to the room of its own name, and to no text the board leaves out', () => {
  const ideas = (when, response) => {
    const plan = example()
    plan.policies = []
    plan.flows = [{ ...plan.flows[0], compare: true, steps: plan.flows[0].steps.slice(0, 2) }]
    const { interaction } = plan.screens[0].captures[0].items[0]
    interaction.alternatives = [{ when, response, to: 'S2-default' }]
    delete interaction.to
    return codes(checkFlow(plan, HOME))
  }
  assert.deepEqual(ideas('Flare', 'The boat rows out past the rocks. '.repeat(9)), [])
  assert.deepEqual(ideas('A flare that the keeper lights by hand every night', 'A flare.'), ['too_long'])
})

check('today is shown once when two steps stand on one capture', () => {
  const plan = example()
  plan.screens[0].captures[0].before = plan.screens[0].captures[0].image
  plan.flows[0].steps.splice(1, 0, { ...plan.flows[0].steps[0] })
  assert.deepEqual(
    boardRows(plan)[0].cells.map(({ today }) => Boolean(today)),
    [true, false, false, false, false, false],
  )
})

check('the number never covers a small target, wherever the target is', () => {
  const plan = example()
  const [item] = plan.screens[0].captures[0].items
  const spots = [
    [2, 1],
    [90, 1],
    [2, 96],
    [90, 96],
    [45, 45],
  ]
  for (const [x, y] of spots) {
    item.box = { x, y, w: 8, h: 3.5 }
    const { html } = renderBoard(plan)
    const [left, top] = /<span data-number="1"[^>]*left: (\d+)px; top: (\d+)px/.exec(html).slice(1).map(Number)
    const target = { left: (390 * x) / 100, top: (844 * y) / 100, w: 31.2, h: 29.5 }
    const apart =
      left + 24 <= target.left + 1 ||
      left >= target.left + target.w - 1 ||
      top + 24 <= target.top + 1 ||
      top >= target.top + target.h - 1
    assert.ok(apart, `${x},${y}: number at ${left},${top}`)
    assert.ok(left >= 0 && top >= 0 && left + 24 <= 390 && top + 24 <= 844)
  }
})

check('a ring is measured by what the crop leaves of it', () => {
  const plan = example()
  const [capture] = plan.screens[0].captures
  capture.crop = { x: 0, y: 0, w: 100, h: 50 }
  capture.items[0].box = { x: 0, y: 45, w: 100, h: 35 }
  assert.deepEqual(checkFlow(plan, HOME), [])
})

check('a canvas board keeps room for a long summary and goal on a narrow board', () => {
  const plan = example()
  plan.flows = [{ ...plan.flows[0], steps: plan.flows[0].steps.slice(0, 1) }]
  const { height } = renderBoard(plan, { page: 'rescue' })
  plan.flows[0].goal =
    'The keeper sees the boat come back before the lamp is lit again, and hears who was on it. '.repeat(2)
  assert.ok(renderBoard(plan, { page: 'rescue' }).height >= height + 5 * 27)
  plan.summary = 'The lamp stays.'
  assert.ok(renderBoard(plan, { page: 'rescue' }).height < height + 6 * 27)
})

check('the short example says every press of the full one', () => {
  const short = read('examples/flow.md')
  for (const [flow, row] of example().flows.entries())
    for (const cell of boardRows(example())[flow].cells) {
      const { act } = cell.says.find(({ lead }) => lead)
      assert.ok(short.includes(`_${act}._`), `${row.name}: ${act}`)
    }
})

check('the look written down for a board made by hand is the look the script draws', () => {
  const byHand = read('references/flow-draft.md').split('### By hand')[1].split('\n## ')[0]
  const plan = example()
  plan.summary = 'The lamp stays.'
  plan.flows[0].goal = 'One boat.'
  plan.screens[0].captures[0].before = plan.screens[0].captures[0].image
  const { html } = renderBoard(plan, { page: 'rescue' })
  const colors = new Set(html.match(/#[\da-f]{6}\b/g))
  assert.ok(colors.size > 8)
  for (const color of colors) assert.ok(byHand.includes(color), color)
  const named = ['font-size', 'gap', 'padding', 'padding-top', 'border-radius']
  const sizes = new Set(
    html
      .split(/[;"]/)
      .map((part) => part.trim().split(': '))
      .filter(([property]) => named.includes(property))
      .flatMap(([, value]) => value.split(' ').filter((size) => size.endsWith('px')))
      .map((size) => Number.parseInt(size, 10)),
  )
  assert.ok(sizes.size > 10)
  for (const size of sizes) assert.match(byHand, new RegExp(`(?<![\\d#])${size}(?!\\d)`), `${size}px`)
  assert.ok(existsSync(path.join(HOME, 'board.jpg')))
})

check('a cell where nothing is pressed, or the press cannot be seen, is an error', () => {
  const silent = example()
  delete silent.screens[0].captures[0].items[0].interaction.response
  assert.ok(codes(checkFlow(silent, HOME)).includes('nothing_pressed'))
  const pointless = example()
  delete pointless.flows[0].steps[0].item
  assert.ok(codes(checkFlow(pointless, HOME)).includes('nothing_pressed'))
  const outside = example()
  outside.screens[0].captures[0].items[0].box = { x: 90, y: 90, w: 20, h: 5 }
  assert.deepEqual(codes(checkFlow(outside, HOME)), ['press_not_visible'])
  const cropped = example()
  cropped.screens[0].captures[0].crop = { x: 0, y: 0, w: 100, h: 50 }
  assert.deepEqual(codes(checkFlow(cropped, HOME)), ['press_not_visible'])
})

check('an item number that is not a number is refused, and never reaches the page as markup', () => {
  const plan = example()
  const [item] = plan.screens[0].captures[0].items
  item.n = '1"><img src=x onerror=alert(1)>'
  for (const { steps } of plan.flows) for (const step of steps) if (step.capture === 'S1-default') step.item = item.n
  assert.deepEqual(codes(checkFlow(plan, HOME)), ['bad_item_number'])
  assert.doesNotMatch(renderBoard(plan).html, /<img src=x/)
})

check('a number in what a press does must be in a rule too', () => {
  const plan = example()
  plan.screens[0].captures[0].items[0].interaction.response = 'Opens the sheet in 777 ms.'
  assert.deepEqual(codes(checkFlow(plan, HOME)), ['number_not_in_rules'])
})

check('the plain page starts its videos by itself and folds a long row into the window', () => {
  const plan = example()
  assert.doesNotMatch(renderBoard(plan).html, /<script/)
  plan.screens[0].captures[0].video = 'shots/start.mp4'
  const { html } = renderBoard(plan)
  assert.match(html, /<script>[^<]*video\.muted = true; video\.play\(\)/)
  assert.match(html, /flex-wrap: wrap; align-items: flex-start/)
  assert.doesNotMatch(renderBoard(plan, { page: 'rescue' }).html, /flex-wrap: wrap; align-items: flex-start/)
})

check('the canvas board carries its size and the plain page has no canvas markup', () => {
  const plan = example()
  const board = renderBoard(plan, { page: 'rescue', height: 2400 })
  assert.match(board.html, /<x-dc>/)
  assert.match(board.html, new RegExp(`"width":${board.width},"height":2400`))
  assert.doesNotMatch(renderBoard(plan).html, /<x-dc>/)
})

check('the command writes nothing when a check fails and names what to fix', () => {
  const dir = temporary()
  const plan = example()
  copyShots(plan, dir)
  const out = path.join(dir, 'board.html')
  const run = (note) => {
    plan.flows[0].steps[0].note = note
    writeFileSync(path.join(dir, 'plan.json'), JSON.stringify(plan))
    return spawnSync(process.execPath, [path.join(SKILL, 'scripts/flow-board.mjs'), path.join(dir, 'plan.json'), out], {
      encoding: 'utf8',
    })
  }
  const failed = run('Costs 21 oil.')
  assert.equal(failed.status, 1)
  assert.match(failed.stderr, /number_not_in_rules/)
  assert.equal(existsSync(out), false)
  const passed = run('Costs 20 oil.')
  assert.equal(passed.status, 0, passed.stderr)
  assert.match(readFileSync(out, 'utf8'), /Costs 20 oil\./)
})

// Stands in for ffmpeg: writes down what it was asked, so the command is checked on a machine without it.
function recorder(dir) {
  const file = path.join(dir, 'recorder.mjs')
  writeFileSync(
    file,
    `#!${process.execPath}
import { writeFileSync } from 'node:fs'
const args = process.argv.slice(2)
if (args.at(-1) === '-') console.error(process.env.REPORT)
else writeFileSync(args.at(-1), JSON.stringify(args))
`,
  )
  chmodSync(file, 0o755)
  return file
}
const command = (name, args, env = {}) =>
  spawnSync(process.execPath, [path.join(SKILL, `scripts/${name}.mjs`), ...args], {
    encoding: 'utf8',
    env: { ...process.env, ...env },
  })
function workFolder() {
  const dir = temporary()
  const plan = example()
  copyShots(plan, dir)
  writeFileSync(path.join(dir, 'start.mp4'), 'film')
  const save = () => writeFileSync(path.join(dir, 'plan.json'), JSON.stringify(plan))
  save()
  const at = (...parts) => path.join(dir, ...parts)
  const env = { FFMPEG_PATH: recorder(dir) }
  const draw = (out, ...options) => command('flow-board', [at('plan.json'), at(out), ...options], env)
  return { plan, save, at, draw }
}
const SHEET = ['--sheet', 'media/rescue.jpg', '--canvas', 'rescue']

check('a canvas board is written with its sheet, its videos and its page entry', () => {
  const { plan, save, at, draw } = workFolder()
  plan.screens[1].captures[0].video = 'start.mp4'
  save()
  const run = draw('project/Rescue.dc.html', ...SHEET, '--height', '2400')
  assert.equal(run.status, 0, run.stderr)
  assert.deepEqual(readdirSync(at('project/media')).sort(), [
    'rescue-shots-S2-default.png',
    'rescue-start.mp4',
    'rescue.jpg',
  ])
  const entry = JSON.parse(readFileSync(at('project/Rescue.dc.html.page.json'), 'utf8'))
  const { width } = renderBoard(plan, { page: 'rescue' })
  assert.deepEqual(entry, {
    id: 'rescue',
    name: plan.title,
    boards: { 'Rescue.dc.html': { x: 0, y: 0, w: width, h: 2400, title: plan.title, page: 'rescue' } },
    notes: {},
  })
  // each picture is handed to ffmpeg in the order of the places it is given
  const asked = JSON.parse(readFileSync(at('project/media/rescue.jpg'), 'utf8'))
  const inputs = asked.filter((_, at_) => asked[at_ - 1] === '-i').map((file) => path.basename(file))
  const { sheet } = renderBoard(plan, { sheet: 'media/rescue.jpg' })
  assert.deepEqual(
    inputs,
    sheet.tiles.map((tile) => path.basename(tile.image)),
  )
  const layout = asked.find((argument) => argument.startsWith('xstack'))
  const places = sheet.tiles.map((tile) => `${tile.x}_${tile.y}`)
  assert.ok(layout.includes(`layout=${places.join('|')}`))
})

check('drawing again replaces what this page wrote and nothing else', () => {
  const { at, draw } = workFolder()
  assert.equal(draw('project/Rescue.dc.html', ...SHEET).status, 0)
  assert.equal(draw('project/Rescue.dc.html', ...SHEET).status, 0, 'the same page may be drawn again')
  const others = draw('project/Rescue.dc.html', '--sheet', 'media/rescue.jpg', '--canvas', 'other')
  assert.equal(others.status, 2)
  assert.match(others.stderr, /not a board of this page/)
  const media = draw('project/Other.dc.html', '--sheet', 'media/rescue.jpg', '--canvas', 'other')
  assert.equal(media.status, 2)
  assert.match(media.stderr, /media\/rescue\.jpg exists/)
  assert.equal(existsSync(at('project/Other.dc.html')), false)
  writeFileSync(at('project/Hand.dc.html'), '<p>drawn by hand</p>')
  assert.equal(draw('project/Hand.dc.html', '--sheet', 'media/hand.jpg', '--canvas', 'hand').status, 2)
  assert.equal(readFileSync(at('project/Hand.dc.html'), 'utf8'), '<p>drawn by hand</p>')
})

check('with addresses only the board is written, and it can be drawn from files again', () => {
  const { at, draw } = workFolder()
  writeFileSync(at('urls.json'), JSON.stringify({ 'media/rescue.jpg': '/_blob/1' }))
  assert.equal(draw('linked/Rescue.dc.html', ...SHEET, '--urls', at('urls.json')).status, 0)
  assert.deepEqual(readdirSync(at('linked')).sort(), ['Rescue.dc.html', 'Rescue.dc.html.page.json'])
  assert.equal(draw('linked/Rescue.dc.html', ...SHEET).status, 0)
  assert.ok(existsSync(at('linked/media/rescue.jpg')))
})

check('wrong arguments and unreadable files end with a message, never a stack trace or a lost plan', () => {
  const { at, draw } = workFolder()
  const before = readFileSync(at('plan.json'), 'utf8')
  const wrong = [
    draw('plan.json'),
    draw('board.html', '--height', 'Infinity'),
    draw('board.html', '--height', 'tall'),
    draw('board.html', '--canvas', 'rescue'),
    draw('board.html', '--sheet', '../../out.jpg'),
    draw('board.html', '--sheet', 'sheet.png'),
    draw('board.html', '--colour'),
    command('flow-board', [at('none.json'), at('board.html')]),
    command('canvas-merge', [at('none.json'), at('none.json'), at('out.json')]),
    command('canvas-changed', [at('none'), at('published.json')]),
    command('canvas-changed', [at('shots'), at('published.json'), '--limit', 'abc']),
    command('loudness', ['--target=abc', at('start.mp4')]),
    command('loudness', [at('start.mp4')], { FFMPEG_PATH: at('no-such-program') }),
  ]
  for (const [position, run] of wrong.entries()) {
    assert.equal(run.status, 2, `case ${position}: ${run.stdout}`)
    assert.notEqual(run.stderr.trim(), '', `case ${position} says why`)
    assert.ok(!run.stderr.includes('\n    at '), `case ${position} prints no stack`)
  }
  assert.equal(readFileSync(at('plan.json'), 'utf8'), before)
  assert.equal(existsSync(at('board.html')), false)
})

check('a plan without rules says what was not checked, and a board too large for a canvas is named', () => {
  const { plan, save, draw } = workFolder()
  assert.doesNotMatch(draw('board.html').stdout, /note:/)
  plan.nothingRefused = 'Only the feel changes.'
  plan.policies[0].unseen = 'It cannot be seen.'
  save()
  assert.match(draw('board.html').stdout, /note: nothing is refused: Only the feel changes\.\n/)
  assert.match(draw('board.html').stdout, /note: R-01 is on no screen: It cannot be seen\.\n/)
  assert.match(draw('board.html').stdout, /2 rows, 6 cells, /)
  plan.screens[0].captures[0].before = plan.screens[0].captures[0].image
  save()
  assert.match(draw('board.html').stdout, /2 rows, 6 cells and 1 of today, /)
  plan.policies = []
  for (const capture of captures(plan)) for (const item of capture.items) item.refs = []
  save()
  assert.match(draw('board.html').stdout, /note: no rules in the plan/)
  assert.match(draw('Large.dc.html', ...SHEET, '--height', '9000').stdout, /note: .*8000 px/)
})

const hasFfmpeg = spawnSync(process.env.FFMPEG_PATH ?? 'ffmpeg', ['-version']).status === 0
if (hasFfmpeg) {
  check('a packed sheet holds each picture where the page looks for it (real ffmpeg)', () => {
    const dir = temporary()
    const ffmpeg = (args) => {
      const run = spawnSync(process.env.FFMPEG_PATH ?? 'ffmpeg', ['-y', '-v', 'error', ...args])
      assert.equal(run.status, 0, String(run.stderr))
      return run.stdout
    }
    const plan = example()
    const wide = plan.screens[1].captures[0]
    Object.assign(wide, { width: wide.height, height: wide.width })
    mkdirSync(path.join(dir, 'shots'))
    const greys = new Map(captures(plan).map((capture, position) => [capture.image, 40 + position * 30]))
    for (const { image, width, height } of captures(plan)) {
      const grey = greys.get(image).toString(16).padStart(2, '0').repeat(3)
      ffmpeg(['-f', 'lavfi', '-i', `color=0x${grey}:s=${width}x${height}`, '-frames:v', '1', path.join(dir, image)])
    }
    writeFileSync(path.join(dir, 'plan.json'), JSON.stringify(plan))
    const run = command('flow-board', [path.join(dir, 'plan.json'), path.join(dir, 'b.html'), '--sheet', 'sheet.jpg'])
    assert.equal(run.status, 0, run.stderr)
    const { sheet } = renderBoard(plan, { sheet: 'sheet.jpg' })
    assert.deepEqual(imageSize(readFileSync(path.join(dir, 'sheet.jpg'))), { width: sheet.width, height: sheet.height })
    for (const { image, x, y, width, height } of sheet.tiles) {
      const spot = `crop=2:2:${x + width - 8}:${y + height - 8},format=gray`
      const [grey] = ffmpeg(['-i', path.join(dir, 'sheet.jpg'), '-vf', spot, '-f', 'rawvideo', '-'])
      assert.ok(Math.abs(grey - greys.get(image)) < 6, `${image}: ${grey}, expected ${greys.get(image)}`)
    }
  })
} else console.log('skip - a packed sheet with real ffmpeg: ffmpeg is not installed')

// ---------- one shared canvas, several people editing it

const live = () => ({
  pages: [
    { id: 'a', name: 'A' },
    { id: 'mine', name: 'Old name' },
    { id: 'c', name: 'C' },
  ],
  boards: { 'A.dc.html': { page: 'a' }, 'Old.dc.html': { page: 'mine' }, 'C.dc.html': { page: 'c' } },
  order: ['A.dc.html', 'Old.dc.html', 'C.dc.html'],
  notes: { n1: { page: 'c' }, n2: { page: 'mine' } },
  extra: { kept: true },
})

const redraw = (more = {}) => ({
  id: 'mine',
  name: 'New name',
  boards: { 'New.dc.html': { x: 0, y: 0, w: 500, h: 900, page: 'mine' } },
  notes: {},
  ...more,
})

check('merging adds my board beside what the page holds and leaves every other thing alone', () => {
  const before = live()
  before.boards['Old.dc.html'] = { x: 40, y: 7, w: 300, h: 100, page: 'mine' }
  const given = JSON.parse(JSON.stringify(before))
  const merged = mergePage(before, redraw())
  assert.deepEqual(merged.pages, before.pages, 'the page keeps its place and the name people know')
  assert.deepEqual(merged.order, ['A.dc.html', 'Old.dc.html', 'C.dc.html', 'New.dc.html'])
  assert.deepEqual(merged.boards['Old.dc.html'], before.boards['Old.dc.html'])
  assert.deepEqual(merged.boards['New.dc.html'], { x: 420, y: 0, w: 500, h: 900, page: 'mine' }, 'not on top of it')
  assert.deepEqual(merged.notes, before.notes, "an owner's note on my page is not mine to remove")
  assert.deepEqual(merged.extra, { kept: true })
  assert.deepEqual(before, given, 'the live canvas object is not modified')
})

check('a board drawn again stays where someone moved it', () => {
  const canvas = live()
  canvas.boards['New.dc.html'] = { x: 900, y: 30, w: 1, h: 1, page: 'mine' }
  const { boards, order } = mergePage(canvas, redraw())
  assert.deepEqual(boards['New.dc.html'], { x: 900, y: 30, w: 500, h: 900, page: 'mine' })
  assert.equal(order.filter((file) => file === 'New.dc.html').length, order.includes('New.dc.html') ? 1 : 0)
})

check('boards go away and pages are renamed only when asked by name', () => {
  const merged = mergePage(live(), redraw(), { drop: ['Old.dc.html'], rename: true })
  assert.deepEqual(Object.keys(merged.boards).sort(), ['A.dc.html', 'C.dc.html', 'New.dc.html'])
  assert.deepEqual(merged.order, ['A.dc.html', 'C.dc.html', 'New.dc.html'])
  assert.deepEqual(
    merged.pages.map((page) => page.name),
    ['A', 'New name', 'C'],
  )
  assert.throws(() => mergePage(live(), redraw(), { drop: ['A.dc.html'] }), /A\.dc\.html is not a board of page mine/)
  assert.throws(() => mergePage(live(), redraw(), { drop: ['None.dc.html'] }), /None/)
})

check('a canvas without pages keeps its boards on a page of their own', () => {
  const plain = { title: 'Game', pages: [], boards: { 'A.dc.html': { x: 0 } }, order: ['A.dc.html'], notes: {} }
  const merged = mergePage(plain, redraw())
  assert.deepEqual(
    merged.pages.map((page) => page.name),
    ['Game', 'New name'],
  )
  // a board that names no page belongs to the first one, so it is not taken for mine
  const pages = [{ id: 'first', name: 'F' }]
  assert.throws(() => mergePage({ ...plain, pages }, redraw({ boards: { 'A.dc.html': { page: 'mine' } } })), /first/)
  assert.deepEqual(mergePage({ pages: [], boards: {}, order: [] }, redraw()).pages, [{ id: 'mine', name: 'New name' }])
})

check('the merge command writes the canvas and says what the page now holds', () => {
  const dir = temporary()
  const at = (name) => path.join(dir, name)
  writeFileSync(at('live.json'), JSON.stringify(live()))
  writeFileSync(at('page.json'), JSON.stringify(redraw()))
  const run = command('canvas-merge', [at('live.json'), at('page.json'), at('out.json'), '--drop', 'Old.dc.html'])
  assert.equal(run.status, 0, run.stderr)
  assert.match(run.stdout, /on mine: New\.dc\.html\n/)
  assert.deepEqual(
    JSON.parse(readFileSync(at('out.json'), 'utf8')),
    mergePage(live(), redraw(), { drop: ['Old.dc.html'] }),
  )
})

check('a new page goes last', () => {
  const merged = mergePage(live(), { id: 'new', name: 'New', boards: { 'New.dc.html': { page: 'new' } } })
  assert.deepEqual(
    merged.pages.map((page) => page.id),
    ['a', 'mine', 'c', 'new'],
  )
})

check('a board of another page is never taken over', () => {
  assert.throws(
    () => mergePage(live(), { id: 'mine', name: 'M', boards: { 'A.dc.html': { page: 'mine' } } }),
    /A\.dc\.html/,
  )
  assert.throws(
    () => mergePage(live(), { id: 'mine', name: 'M', boards: { 'New.dc.html': { page: 'c' } } }),
    /New\.dc\.html/,
  )
})

check('only files that differ from the published record are listed, with deletions apart', () => {
  const dir = temporary()
  mkdirSync(path.join(dir, 'media'))
  writeFileSync(path.join(dir, 'a.html'), 'a')
  writeFileSync(path.join(dir, 'media/b.jpg'), 'b')
  const published = record(dir, 'v1')
  assert.equal(published.version, 'v1')
  assert.deepEqual(changedFiles(dir, published), { upload: [], remove: [], total: 2 })
  writeFileSync(path.join(dir, 'a.html'), 'changed')
  rmSync(path.join(dir, 'media/b.jpg'))
  writeFileSync(path.join(dir, 'c.html'), 'c')
  assert.deepEqual(changedFiles(dir, published), { upload: ['a.html', 'c.html'], remove: ['media/b.jpg'], total: 2 })
  assert.deepEqual(changedFiles(dir, null).upload, ['a.html', 'c.html'])
  writeFileSync(path.join(dir, 'c.html.page.json'), '{}')
  writeFileSync(path.join(dir, '.DS_Store'), '')
  assert.equal(changedFiles(dir, null).total, 2, 'notes between scripts and hidden files are not uploaded')
})

check('the command records an upload and stops over the file limit', () => {
  const dir = temporary()
  const [project, file] = [path.join(dir, 'project'), path.join(dir, 'published.json')]
  mkdirSync(project)
  for (const name of ['a.html', 'b.html']) writeFileSync(path.join(project, name), name)
  assert.equal(command('canvas-changed', [project, file, '--limit', '2']).status, 0)
  const over = command('canvas-changed', [project, file, '--limit', '1'])
  assert.equal(over.status, 1)
  assert.match(over.stderr, /2 files, over the limit of 1/)
  assert.equal(command('canvas-changed', [project, file, '--done', 'v2']).status, 0)
  const after = JSON.parse(command('canvas-changed', [project, file]).stdout)
  assert.deepEqual(after, { since: 'v2', upload: [], remove: [], total: 2 })
})

// ---------- loudness

const REPORT = `[Parsed_ebur128_0 @ 0x1] Summary:

  Integrated loudness:
    I:         -17.4 LUFS
    Threshold: -27.9 LUFS

  Loudness range:
    LRA:         3.1 LU

  True peak:
    Peak:       -0.4 dBFS
`
const LIMITS = { target: -18, tolerance: 2, peak: -1 }

check('loudness is read from the summary and judged against target and peak', () => {
  const measured = parseLoudness(REPORT)
  assert.deepEqual(measured, { lufs: -17.4, peak: -0.4 })
  assert.deepEqual(judge(measured, LIMITS), ['peak -0.4 dBFS is above -1'])
  assert.deepEqual(judge({ lufs: -20, peak: -1 }, LIMITS), [])
  assert.deepEqual(judge({ lufs: -20.1, peak: -1 }, LIMITS), ['-20.1 LUFS is outside -20 to -16'])
})

check('silence and an unreadable report are failures, not a pass', () => {
  assert.deepEqual(judge(parseLoudness(REPORT.replace('-17.4', '-inf').replace('-0.4', '-inf')), LIMITS), ['silent'])
  assert.throws(() => parseLoudness('no summary'), /loudness/)
  assert.match(judge({ lufs: -70, peak: -18 }, LIMITS)[0], /too short/, 'a loud clip under 0.4 s is not silent')
})

check('the command fails when any file is off target and passes when all fit', () => {
  const FFMPEG_PATH = recorder(temporary())
  const measure = (report, ...args) => command('loudness', args, { FFMPEG_PATH, REPORT: report })
  const loud = measure(REPORT, 'a.wav', 'b.wav')
  assert.equal(loud.status, 1)
  assert.equal(loud.stdout.match(/FAIL/g).length, 2)
  assert.equal(measure(REPORT, 'a.wav', '--peak=0').status, 0)
  assert.equal(measure(REPORT, 'a.wav', '--peak=0', '--target=-23').status, 1)
  assert.equal(measure(REPORT, 'a.wav', '--peak=0', '--target=-23', '--tolerance=6').status, 0)
})

// ---------- the instructions themselves

// Low risk: static instruction contract; what a model does with it is checked by running it, not here.
check('the skill puts plan and flow together and links the planning skill and every reference', () => {
  const skill = read('SKILL.md')
  for (const ref of ['planning', 'flow-draft', 'look', 'sound-effects', 'music', 'canvas', 'profile']) {
    assert.match(skill, new RegExp(`\\(references/${ref}\\.md\\)`), ref)
  }
  assert.match(skill, /`screen-plan`/)
  assert.match(skill, /even\s+when\s+the\s+request\s+never\s+says\s+draft/)
  assert.match(skill, /one\s+approval/)
  assert.match(skill, /NOT_RUN/)
  assert.ok(Buffer.byteLength(skill) <= 8192, `SKILL.md is ${Buffer.byteLength(skill)} bytes`)
})

for (const dir of folders) rmSync(dir, { recursive: true, force: true })
if (failures.length > 0) {
  console.error(`${failures.length} failed: ${failures.join('; ')}`)
  process.exitCode = 1
}

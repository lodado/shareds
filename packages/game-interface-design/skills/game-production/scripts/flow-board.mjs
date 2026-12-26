#!/usr/bin/env node
// Lays a screen-plan file out as one board: a row per flow, a cell per step, in the order a player meets them.
// It refuses a draft whose rules are not all on screen. `screen-plan` checks the plan's own shape; run that first.
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { parseArgs } from 'node:util'
import { runCommand } from './command.mjs'

const NOW = { en: 'Now', ko: '지금' }
const PAGE = { padding: 48, gap: 44, pair: 12, portrait: 390, landscape: 844 }
const WHOLE = { x: 0, y: 0, w: 100, h: 100 }
const RING = 4
const BADGE = 24
const LARGEST_RING = 1 / 3
const TEXT = { title: 34, row: 28, summary: 20, goal: 18, name: 22, line: 17, quiet: 16, widest: 460 }
// How many lines each text may take in a cell as wide as a phone; the title, the summary and the row's words run wider.
const FITS = { title: 1, summary: 2, row: 1, goal: 2, name: 1, line: 3, press: 3 }
const COLOR = {
  page: '#0f1419',
  rail: '#56646f',
  edge: '#3a464f',
  chip: '#27323b',
  soft: '#e6eaec',
  quiet: '#aeb8be',
  press: '#ff3b30',
  loss: '#ffb4a8',
  lossChip: '#4a1f1c',
}
const FFMPEG = process.env.FFMPEG_PATH ?? 'ffmpeg'
const MADE = 'flow-board'
const LARGEST_FRAME = 8000
const HEAD_WIDTH = 900
const FONT = "Pretendard, 'Apple SD Gothic Neo', 'Noto Sans KR', system-ui, sans-serif"
const NUMBER = /(?<![A-Z\d.])(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?/gi

const list = (value) => (Array.isArray(value) ? value : [])
const isText = (value) => typeof value === 'string' && value.trim() !== ''
const escapeHtml = (text) =>
  String(text).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')

// Wide glyphs take a full em, the rest about half; good enough to reserve a board's height before it is measured.
const linesOf = (text, size, width) =>
  Math.ceil(
    [...String(text ?? '')].reduce((sum, glyph) => sum + (glyph.codePointAt(0) > 0x2e80 ? size : size * 0.55), 0) /
      width,
  )

// ---------- reading the plan

/** Every step with the capture, screen and item it points at; a step that points at nothing keeps `capture` undefined. */
function walk(plan) {
  const captures = new Map(
    list(plan.screens).flatMap((screen) => list(screen.captures).map((capture) => [capture.id, { capture, screen }])),
  )
  return list(plan.flows).map((flow) => ({
    flow,
    steps: list(flow.steps).map((step) => {
      const found = captures.get(step.capture)
      return { step, ...found, item: list(found?.capture.items).find((item) => item.n === step.item) }
    }),
  }))
}

/** Everything an item can lead to: the usual outcome first, then the others. */
const outcomesOf = ({ trigger, response, to, alternatives }) => [{ when: trigger, response, to }, ...list(alternatives)]

/** The outcome that takes the player from one step to the next, or null when the first does not lead to the second. */
function passage(from, to) {
  if (!from.item?.interaction) return null
  const outcomes = outcomesOf(from.item.interaction)
  const lands = [
    (outcome) => outcome.to === to.capture.id,
    (outcome) => outcome.to === to.screen.id,
    (outcome) => outcome.to === undefined && from.screen === to.screen,
  ]
  for (const matches of lands) {
    const at = outcomes.findIndex(matches)
    if (at >= 0) return { ...outcomes[at], at }
  }
  return null
}

/** The things a player can press on a capture, or wait for: the items whose trigger and response are both written. */
const pressesOf = (capture) =>
  list(capture.items).filter(({ interaction }) => isText(interaction?.trigger) && isText(interaction.response))

/** What a cell says under its picture: first the outcome that leads to the next cell, then quietly the item's other
 * outcomes and the other buttons. In a row of ideas the other outcomes are the ideas, which have cells of their own. */
function saysOf({ capture, item }, { leadsOn = 0, compare } = {}) {
  const own = pressesOf(capture).includes(item) ? outcomesOf(item.interaction) : []
  const others = pressesOf(capture)
    .filter((press) => press !== item)
    .flatMap((press) => outcomesOf(press.interaction))
  const rest = compare ? [] : own.filter((_, at) => at !== leadsOn)
  return [...own.slice(leadsOn, leadsOn + 1).map((outcome) => ({ ...outcome, lead: true })), ...rest, ...others]
    .filter(({ when, response }) => isText(when) && isText(response))
    .map(({ when, response, lead = false }) => ({ act: when, result: response, lead }))
}

/** The words above a picture: the screen when the player has just come to it, or the idea's name in a row of ideas. */
function labelOf(entry, previous, compare) {
  if (compare && previous) return passage(previous, entry)?.when ?? ''
  return previous?.screen === entry.screen ? '' : entry.screen.name
}

/** Keeps a row from saying a thing twice: what leads on is said again only after it was said quietly. */
function onlyNew() {
  const said = new Set()
  const led = new Set()
  return ({ act, result, lead }) => {
    const key = `${act}\n${result}`
    const known = (lead ? led : said).has(key)
    said.add(key)
    if (lead) led.add(key)
    return !known
  }
}

function rowOf({ flow, steps }, lang) {
  const known = steps.filter((entry) => entry.capture)
  const fresh = onlyNew()
  const { compare } = flow
  const cells = known.flatMap((entry, position) => {
    const { capture, item, step } = entry
    const { width, height, crop } = capture
    const next = known[position + 1]
    const leadsOn = compare || !next ? 0 : passage(entry, next)?.at ?? 0
    const cell = {
      number: compare ? undefined : position + 1,
      label: labelOf(entry, known[position - 1], compare),
      name: capture.caption,
      line: step.note,
      image: capture.image,
      video: capture.video,
      bad: capture.state === 'error',
      id: capture.id,
      ring: pressesOf(capture).includes(item) && item.ring !== false ? item : undefined,
      says: saysOf(entry, { leadsOn, compare }).filter(fresh),
      crop,
      width,
      height,
    }
    const today = {
      today: true,
      label: NOW[lang] ?? NOW.en,
      name: capture.beforeCaption ?? capture.caption,
      line: capture.beforeNote ?? '',
      image: capture.before,
      bad: false,
      says: [],
      crop,
      width,
      height,
    }
    const again = known[position - 1]?.capture === capture
    return capture.before && !again ? [today, cell] : [cell]
  })
  return { title: flow.name, goal: flow.goal, compare: Boolean(compare), cells }
}

/** The board's rows: what each cell shows, its number, what is pressed there and what that does. */
export const boardRows = (plan) => walk(plan).map((entry) => rowOf(entry, plan.lang))

// ---------- checking the draft

/** Width and height from a PNG or JPEG header, or null for anything else. */
export function imageSize(bytes) {
  if (bytes.length >= 24 && bytes.readUInt32BE(0) === 0x89504e47)
    return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) }
  if (bytes.length < 4 || bytes.readUInt16BE(0) !== 0xffd8) return null
  let at = 2
  while (at + 9 <= bytes.length) {
    const marker = bytes[at + 1]
    // SOF markers hold the size; C4, C8 and CC share the range but are tables.
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker))
      return { width: bytes.readUInt16BE(at + 7), height: bytes.readUInt16BE(at + 5) }
    at += 2 + bytes.readUInt16BE(at + 2)
  }
  return null
}

function insideFolder(dir, file) {
  const full = path.resolve(dir, file)
  if (!existsSync(full)) return null
  const root = realpathSync(dir)
  const real = realpathSync(full)
  return real.startsWith(root + path.sep) && statSync(real).isFile() ? real : null
}

const numbersIn = (text) => [...String(text ?? '').matchAll(NUMBER)].map(([token]) => Number(token.replaceAll(',', '')))

function cropFits({ x, y, w, h }) {
  const inside = (from, size) => Number.isFinite(from + size) && from >= 0 && size > 0 && from + size <= 100
  return inside(x, w) && inside(y, h)
}

function checkCrop({ crop, video }, where, report) {
  if (crop === undefined) return
  const wrong = 'crop needs x, y, w and h as percentages inside the picture'
  const moving = 'a video is not cropped; record the part you want to show'
  if (video !== undefined || crop === null || !cropFits(crop))
    report('bad_crop', `${where}: ${video === undefined ? wrong : moving}.`)
}

function checkPicture(capture, dir, where, report) {
  checkCrop(capture, where, report)
  for (const image of [capture.image, capture.before].filter((file) => file !== undefined)) {
    const file = isText(image) ? insideFolder(dir, image) : null
    if (!file) {
      report('missing_image', `${where}: "${image}" is not a file inside the plan's folder.`)
      continue
    }
    const size = imageSize(readFileSync(file))
    if (size?.width !== capture.width || size?.height !== capture.height) {
      const found = size ? `${size.width}x${size.height}` : 'not a PNG or JPEG'
      report('image_size', `${where}: "${image}" is ${found}; the plan says ${capture.width}x${capture.height}.`)
    }
  }
  if (capture.video !== undefined && !(isText(capture.video) && insideFolder(dir, capture.video)))
    report('missing_video', `${where}: "${capture.video}" is not a file inside the plan's folder.`)
}

function checkNumbers(texts, where, allowed, report) {
  const strangers = numbersIn(texts.join(' ')).filter((number) => allowed && !allowed.has(number))
  if (strangers.length > 0)
    report(
      'number_not_in_rules',
      `${where}: ${strangers.join(', ')} is in no rule. Fix the text, or add the rule it comes from.`,
    )
}

/** How much of what a cell shows lies inside the box. */
function share({ box }, shown) {
  const across = Math.min(box.x + box.w, shown.x + shown.w) - Math.max(box.x, shown.x)
  const down = Math.min(box.y + box.h, shown.y + shown.h) - Math.max(box.y, shown.y)
  return (across * down) / (shown.w * shown.h)
}

/** A press the board cannot ring: no box, or one that reaches outside what the cell shows. */
function hidden({ box }, { x, y, w, h }) {
  if (!box || !cropFits(box)) return true
  return box.x + box.w <= x || box.x >= x + w || box.y + box.h <= y || box.y >= y + h
}

function checkPresses({ capture, item }, where, report) {
  const presses = pressesOf(capture)
  if (presses.some(({ n }) => !Number.isInteger(n) || n < 1))
    report('bad_item_number', `${where}: an item's n is a whole number from 1.`)
  if (!presses.includes(item))
    report(
      'nothing_pressed',
      `${where}: point the step at what the player presses or waits for here, with its trigger and its response.`,
    )
  const cut = capture.crop && !capture.video && cropFits(capture.crop)
  const shown = cut ? capture.crop : WHOLE
  if (!presses.includes(item) || item.ring === false) return
  if (hidden(item, shown)) {
    report('press_not_visible', `${where}: the box of "${item.name}" is not inside the picture the cell shows.`)
    return
  }
  if (share(item, shown) > LARGEST_RING)
    report(
      'ring_too_large',
      `${where}: the box of "${item.name}" covers over a third of the picture. Box the button itself, or write "ring": false when time passes or the whole screen is the control.`,
    )
}

/** The room above a picture for the words beside the number, or inside an idea's chip. */
const labelRoom = (capture, compare) => frameOf(capture).width - (compare ? 16 : 48)

/** Text a reader would skip. The estimate runs a little wide, so a tenth is forgiven. */
function checkLength(texts, where, report) {
  for (const [what, text, size, most, width = PAGE.portrait] of texts) {
    const lines = linesOf(text, size, width * 1.1)
    if (lines > most)
      report('too_long', `${where}: the ${what} takes ${lines} lines and ${most} fit. Cut what the picture shows.`)
  }
}

function checkCells({ flow, steps }, allowed, report) {
  checkNumbers([flow.goal], `${flow.id ?? flow.name}, goal`, allowed, report)
  checkLength(
    [
      ['name of the row', flow.name, TEXT.row, FITS.row, HEAD_WIDTH],
      ['goal', flow.goal, TEXT.goal, FITS.goal, HEAD_WIDTH],
    ],
    flow.id ?? flow.name,
    report,
  )
  steps.forEach((entry, position) => {
    const where = `${flow.id ?? flow.name}, cell ${position + 1}`
    if (!entry.capture) return report('unknown_capture', `${where}: no capture is called "${entry.step.capture}".`)
    const previous = steps[position - 1]
    if (previous?.capture && !passage(previous, entry))
      report('broken_flow', `${where}: the cell before it does not lead here.`)
    if (!isText(entry.capture.caption))
      report('cell_without_name', `${where}: write the capture's caption, the name of what it shows.`)
    if (!isText(entry.step.note))
      report('cell_without_line', `${where}: write the step's note, one or two sentences with the rule's numbers.`)
    checkPresses(entry, where, report)
    // A screen's name ("Chapter 1") is not a claim about a rule, so it is not read here.
    const { caption, beforeCaption, beforeNote } = entry.capture
    const says = saysOf(entry, { compare: flow.compare })
    const label = labelOf(entry, previous?.capture && previous, flow.compare)
    const does = says.flatMap(({ act, result }) => [act, result])
    checkLength(
      [
        [
          flow.compare ? 'name of the idea' : "screen's name",
          label,
          TEXT.quiet,
          1,
          labelRoom(entry.capture, flow.compare),
        ],
        ['name', caption, TEXT.name, FITS.name],
        ['name of today', beforeCaption, TEXT.name, FITS.name],
        ['line', entry.step.note, TEXT.line, FITS.line],
        ['line of today', beforeNote, TEXT.line, FITS.line],
        ...says.map(({ act, result }) => [`press "${act}"`, `${act} → ${result}`, TEXT.line, FITS.press]),
      ],
      where,
      report,
    )
    return checkNumbers([caption, entry.step.note, beforeCaption, beforeNote, ...does], where, allowed, report)
  })
}

/** Everything that makes a draft incomplete: a rule nobody can see, a cell that explains nothing, a missing picture. */
export function checkFlow(plan, dir) {
  const errors = []
  const report = (code, message) => {
    errors.push({ code, message })
  }
  const flows = walk(plan)
  if (flows.length === 0) {
    report('no_flows', 'The plan has no flows, so the board would be empty.')
    return errors
  }
  // A change of looks alone has no rules, so nothing can be refused and no number has a rule to match.
  const rules = list(plan.policies)
  const allowed = rules.length > 0 ? new Set(rules.flatMap((policy) => numbersIn(policy.rule))) : null
  checkNumbers([plan.summary], 'summary', allowed, report)
  checkLength(
    [
      ['title', plan.title, TEXT.title, FITS.title, HEAD_WIDTH],
      ['summary', plan.summary, TEXT.summary, FITS.summary, HEAD_WIDTH],
    ],
    'top of the board',
    report,
  )
  for (const flow of flows) checkCells(flow, allowed, report)
  const shown = flows.flatMap((flow) => flow.steps).filter((entry) => entry.capture)
  for (const capture of new Set(shown.map((entry) => entry.capture))) checkPicture(capture, dir, capture.id, report)
  const cited = new Set(shown.flatMap((entry) => list(entry.capture.items).flatMap((item) => list(item.refs))))
  for (const policy of rules) {
    if (!cited.has(policy.id) && !isText(policy.unseen))
      report(
        'rule_not_shown',
        `${policy.id}: no cell shows this rule. Add a cell, cite it from the item that shows it, or say in "unseen" why no screen can: ${policy.rule}`,
      )
  }
  if (rules.length > 0 && !isText(plan.nothingRefused) && !shown.some((entry) => entry.capture.state === 'error'))
    report(
      'no_failure_cell',
      'No cell shows a cost refused, a block, a loss or a failure. Show one, with the state `error` on its capture.',
    )
  return errors
}

// ---------- drawing the board

/** The size a cell gets on the board and how much its picture is scaled. A crop keeps the scale of the whole screen, and
 * grows only when that would leave it narrower than a phone. */
function frameOf({ width, height, crop = WHOLE }) {
  const whole = height >= width ? PAGE.portrait : PAGE.landscape
  const shown = crop === WHOLE ? whole : Math.max(PAGE.portrait, Math.round((whole * crop.w) / 100))
  const scale = shown / ((width * crop.w) / 100)
  return { width: shown, height: Math.round(((height * crop.h) / 100) * scale), scale }
}

/** Where each distinct still goes on one picture: shelves of like heights, close to a square so no side grows past what
 * browsers decode. The size is exactly the outermost tile's edge, which is where ffmpeg ends the picture. */
function layoutSheet(rows) {
  const stills = new Map(
    rows
      .flatMap((row) => row.cells)
      .filter((cell) => !cell.video)
      .map((cell) => [cell.image, cell]),
  )
  if (stills.size === 0) return null
  const pictures = [...stills.values()].sort((a, b) => b.height - a.height)
  const area = pictures.reduce((sum, cell) => sum + cell.width * cell.height, 0)
  const limit = Math.max(Math.ceil(Math.sqrt(area)), ...pictures.map((cell) => cell.width))
  const pen = { x: 0, y: 0, shelf: 0 }
  const tiles = pictures.map(({ image, width, height }) => {
    if (pen.x + width / 2 > limit) Object.assign(pen, { x: 0, y: pen.y + pen.shelf, shelf: 0 })
    const tile = { image, x: pen.x, y: pen.y, width, height }
    Object.assign(pen, { x: pen.x + width, shelf: Math.max(pen.shelf, height) })
    return tile
  })
  return {
    tiles,
    width: Math.max(...tiles.map((tile) => tile.x + tile.width)),
    height: Math.max(...tiles.map((tile) => tile.y + tile.height)),
  }
}

/** The name a file gets beside the sheet: the sheet's own, then the file's path, so no two pictures or pages share one. */
export function besideSheet(sheet, file) {
  const own = path.basename(sheet, path.extname(sheet))
  const flat = path.posix.normalize(file).replaceAll(/[^\p{L}\p{N}._-]+/gu, '-')
  return path.posix.join(path.dirname(sheet), `${own}-${flat}`)
}

/** The videos and their posters, by the name each gets beside the sheet. Two files that would share a name stop the board. */
function copiesOf(rows, sheet) {
  const copies = new Map()
  const moving = rows.flatMap((row) => row.cells).filter((cell) => cell.video)
  for (const file of new Set(moving.flatMap((cell) => [cell.video, cell.image]))) {
    const name = besideSheet(sheet, file)
    if (copies.has(name)) throw new Error(`${file} and ${copies.get(name)} would both become ${name}: rename one`)
    copies.set(name, file)
  }
  return copies
}

function picture(cell, { sheet, sheetPath, source }) {
  const { width, height, scale } = frameOf(cell)
  const block = `display: block; width: ${width}px; height: ${height}px`
  if (cell.video) {
    return `<video src="${escapeHtml(source(cell.video))}" poster="${escapeHtml(
      source(cell.image),
    )}" aria-label="${escapeHtml(cell.name)}" muted loop playsinline controls tabindex="0" style="${block}"></video>`
  }
  const alt = escapeHtml(cell.name)
  if (!sheet && !cell.crop) return `<img src="${escapeHtml(source(cell.image))}" alt="${alt}" style="${block}">`
  const tile = sheet?.tiles.find((entry) => entry.image === cell.image) ?? { x: 0, y: 0 }
  const whole = sheet ?? cell
  const { x, y } = cell.crop ?? WHOLE
  // Adding 0 keeps a picture that does not move from being written as -0.
  const left = -(tile.x + (cell.width * x) / 100) * scale + 0
  const top = -(tile.y + (cell.height * y) / 100) * scale + 0
  return `<img src="${escapeHtml(
    sheet ? sheetPath : source(cell.image),
  )}" alt="${alt}" style="position: absolute; left: ${left}px; top: ${top}px; width: ${
    whole.width * scale
  }px; height: ${whole.height * scale}px; max-width: none">`
}

const within = (value, least, most) => Math.min(Math.max(value, least), most)

/** Where the number of a ring goes: on its top left corner, or for a small target outside the corner that has room. */
function numberSpot(ring, frame) {
  const small = Math.min(ring.right - ring.left, ring.bottom - ring.top) < 2 * BADGE
  const farthest = { x: frame.width - BADGE - 2, y: frame.height - BADGE - 2 }
  const near = small ? BADGE - 4 : BADGE / 2
  const corners = [
    [ring.left - near, ring.top - near],
    [ring.right - 4, ring.top - near],
    [ring.left - near, ring.bottom - 4],
    [ring.right - 4, ring.bottom - 4],
  ]
  const fits = ([x, y]) => x >= 2 && y >= 2 && x <= farthest.x && y <= farthest.y
  const [x, y] = (small && corners.find(fits)) || corners[0]
  return [within(x, 2, farthest.x), within(y, 2, farthest.y)].map(Math.round)
}

/** The ring around what is pressed, 4 px outside it, and the cell's number at a corner. */
function ringHtml(cell) {
  if (!cell.ring) return ''
  const { width, height, scale } = frameOf(cell)
  const { x, y } = cell.crop ?? WHOLE
  const { box, n } = cell.ring
  const across = (percent) => (cell.width * percent * scale) / 100
  const down = (percent) => (cell.height * percent * scale) / 100
  const left = Math.max(0, across(box.x - x) - RING)
  const top = Math.max(0, down(box.y - y) - RING)
  const w = Math.min(width, across(box.x + box.w - x) + RING) - left
  const h = Math.min(height, down(box.y + box.h - y) + RING) - top
  const ring = `<div data-press="${escapeHtml(cell.id)}.${escapeHtml(n)}" style="position: absolute; left: ${Math.round(
    left,
  )}px; top: ${Math.round(top)}px; width: ${Math.round(w)}px; height: ${Math.round(
    h,
  )}px; box-sizing: border-box; border: 3px solid ${COLOR.press}; border-radius: 8px; pointer-events: none"></div>`
  if (cell.number === undefined) return ring
  const badge = numberSpot({ left, top, right: left + w, bottom: top + h }, { width, height })
  return `${ring}<span data-number="${cell.number}" aria-hidden="true" style="position: absolute; left: ${badge[0]}px; top: ${badge[1]}px; width: ${BADGE}px; height: ${BADGE}px; border-radius: 12px; background: ${COLOR.press}; color: #ffffff; font-size: 14px; font-weight: 700; line-height: ${BADGE}px; text-align: center; pointer-events: none">${cell.number}</span>`
}

const LOSS = `background: ${COLOR.lossChip}; color: ${COLOR.loss}`
const IDEA = `background: ${COLOR.chip}; color: ${COLOR.soft}`
const CHIP = 'display: inline-block; padding: 2px 8px; border-radius: 4px; font-size: 16px; line-height: 1.45'

/** One line per outcome: what the player does as a chip, an arrow, what happens. The one that leads on is bright. */
function saysHtml(says) {
  if (says.length === 0) return ''
  const lines = says.map(({ act, result, lead }) => {
    const chip = lead ? `background: ${COLOR.chip}; color: #ffffff` : `box-shadow: inset 0 0 0 1px ${COLOR.edge}`
    const text = lead
      ? `font-size: ${TEXT.line}px; color: #ffffff`
      : `font-size: ${TEXT.quiet}px; color: ${COLOR.quiet}`
    return `<p style="margin: 0; line-height: 1.65; ${text}"><span style="${CHIP}; ${chip}">${escapeHtml(
      act,
    )}</span> → ${escapeHtml(result)}</p>`
  })
  return `<div style="display: flex; flex-direction: column; gap: 6px; padding-top: 4px">${lines.join('')}</div>`
}

/** How the words above a picture look: today is an outline, an idea a chip, a screen's name plain text. */
function labelLook({ today, number, bad }) {
  if (today) return `${CHIP}; box-shadow: inset 0 0 0 1px ${COLOR.rail}; color: ${COLOR.quiet}`
  if (number !== undefined) return `font-size: 16px; line-height: 1.45; color: ${COLOR.quiet}`
  return `${CHIP}; ${bad ? LOSS : IDEA}`
}

/** Above the picture: the number on the rail, the screen the player has come to, and the rail on to the next cell. */
function bandHtml(cell, gap) {
  const colors = cell.bad ? LOSS : `background: ${COLOR.soft}; color: ${COLOR.page}`
  const parts = []
  if (cell.number !== undefined)
    parts.push(
      `<span data-step style="flex: none; width: 36px; height: 36px; border-radius: 18px; ${colors}; font-size: 18px; font-weight: 700; line-height: 36px; text-align: center">${cell.number}</span>`,
    )
  if (cell.label)
    parts.push(
      `<span style="flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; ${labelLook(
        cell,
      )}">${escapeHtml(cell.label)}</span>`,
    )
  if (gap !== undefined)
    parts.push(
      `<span data-rail style="flex: 1 0 12px; height: 2px; margin-right: -${gap}px; background: ${COLOR.rail}"></span>`,
    )
  return `<div style="display: flex; align-items: center; gap: 12px; height: 36px">${parts.join('')}</div>`
}

/** A cell; `gap` is the distance its rail has to cross to the next one, undefined where the rail ends. */
function cellHtml(cell, options, gap) {
  const { width, height } = frameOf(cell)
  const soft = cell.today ? COLOR.quiet : COLOR.soft
  const line = isText(cell.line)
    ? `<p style="margin: 0; font-size: ${TEXT.line}px; line-height: 1.55; color: ${soft}">${escapeHtml(cell.line)}</p>`
    : ''
  return `<div style="width: ${width}px; flex: none; display: flex; flex-direction: column; gap: 14px">
${bandHtml(cell, gap)}
<div style="position: relative; width: ${width}px; height: ${height}px; overflow: hidden; border-radius: 12px; outline: 1px solid ${
    COLOR.edge
  }">${picture(cell, options)}${ringHtml(cell)}</div>
<div style="display: flex; flex-direction: column; gap: 6px; max-width: ${TEXT.widest}px">
<h3 style="margin: 0; font-size: ${TEXT.name}px; line-height: 1.3; color: ${
    cell.today ? COLOR.quiet : '#ffffff'
  }">${escapeHtml(cell.name)}</h3>
${line}
${saysHtml(cell.says)}
</div>
</div>`
}

/** The row's cells in order. Today and the cell it is compared with stand close together, as one stop on the rail. */
function cellsHtml(row, options) {
  const parts = []
  for (let at = 0; at < row.cells.length; at += 1) {
    const cell = row.cells[at]
    const ends = row.compare || at === row.cells.length - 1
    if (cell.today) {
      at += 1
      const after = row.compare || at === row.cells.length - 1 ? undefined : PAGE.gap
      const pair = [
        cellHtml(cell, options, row.compare ? undefined : PAGE.pair),
        cellHtml(row.cells[at], options, after),
      ]
      parts.push(`<div data-pair style="display: flex; ${options.wrap}gap: ${PAGE.pair}px">${pair.join('\n')}</div>`)
    } else parts.push(cellHtml(cell, options, ends ? undefined : PAGE.gap))
  }
  return parts.join('\n')
}

const paragraph = (text, size) =>
  isText(text)
    ? `<p style="margin: 0; font-size: ${size}px; line-height: 1.5; color: #e6eaec">${escapeHtml(text)}</p>`
    : ''

function rowHtml(row, options) {
  return `<section style="display: flex; flex-direction: column; gap: 24px; padding-top: 28px; border-top: 1px solid ${
    COLOR.edge
  }">
<div style="display: flex; flex-direction: column; gap: 6px; max-width: ${HEAD_WIDTH}px"><h2 style="margin: 0; font-size: ${
    TEXT.row
  }px; line-height: 1.2">${escapeHtml(row.title)}</h2>${paragraph(row.goal, TEXT.goal)}</div>
<div style="display: flex; gap: ${PAGE.gap}px; ${options.wrap}align-items: flex-start">
${cellsHtml(row, options)}
</div>
</section>`
}

function cellHeight(cell) {
  const { width, height } = frameOf(cell)
  const lines = (text, size) => linesOf(text, size, Math.min(width, TEXT.widest))
  const says = cell.says.map(({ act, result }) => 6 + 29 * lines(`   ${act} → ${result}`, TEXT.line))
  const words = 29 * lines(cell.name, TEXT.name) + 6 + 27 * lines(cell.line, TEXT.line)
  return 36 + 14 + height + 14 + words + 10 + says.reduce((sum, tall) => sum + tall, 0)
}
/** A title and the paragraph under it, on a board this wide inside its padding. */
function headHeight([title, titleSize], [text, size], gap, inner) {
  const width = Math.min(inner, HEAD_WIDTH)
  const under = isText(text) ? gap + 1.5 * size * linesOf(text, size, width) : 0
  return Math.ceil(1.2 * titleSize * Math.max(1, linesOf(title, titleSize, width)) + under)
}
const rowHeight = (row, inner) =>
  30 +
  headHeight([row.title, TEXT.row], [row.goal, TEXT.goal], 6, inner) +
  24 +
  Math.max(0, ...row.cells.map((cell) => cellHeight(cell)))
const spaceAfter = (cell) => (cell.today ? PAGE.pair : PAGE.gap)
const rowWidth = ({ cells }) =>
  cells.reduce((sum, cell) => sum + frameOf(cell).width + spaceAfter(cell), 0) - (cells.length > 0 ? PAGE.gap : 0)

// A canvas refuses play() while the board is still being put on screen, so it is asked again as the videos arrive. The
// controls stay out of the picture until someone comes to it.
const START_VIDEOS = `const calm = matchMedia('(prefers-reduced-motion: reduce)')
const start = () => { for (const video of document.querySelectorAll('video:not([data-started])')) { if (calm.matches) return; video.muted = true; video.play().then(() => { video.dataset.started = ''; video.controls = false }, () => {}) } }
for (const event of ['loadeddata', 'canplay']) document.addEventListener(event, start, true)
for (const event of ['pointerenter', 'focusin']) document.addEventListener(event, ({ target }) => { if (target.tagName === 'VIDEO') target.controls = true }, true)
document.addEventListener('pointerleave', ({ target, pointerType }) => { if (target.tagName === 'VIDEO' && pointerType === 'mouse' && !target.paused && target !== document.activeElement) target.controls = false }, true)
document.addEventListener('focusout', ({ target }) => { if (target.tagName === 'VIDEO' && !target.paused) target.controls = false }, true)
for (const wait of [0, 500, 1500, 4000]) setTimeout(start, wait)`
const CANVAS_SCRIPT = `class Component extends DCLogic {
componentDidMount() {
${START_VIDEOS}
}
renderVals() { return {} }
}`

const inUrl = (file) => file.split('/').map(encodeURIComponent).join('/')

/** Where the page finds a picture: beside a sheet it has a new name, and a host that keeps uploads gives its own address. */
function addresses({ sheet, packed, urls, link }) {
  const at = (file) => {
    if (urls && !urls[file]) throw new Error(`no address for ${file}: upload it and add it to the --urls file`)
    return urls ? urls[file] : inUrl(file)
  }
  return {
    sheetPath: packed ? at(sheet) : undefined,
    source: (file) => (sheet ? at(besideSheet(sheet, file)) : inUrl(link(file))),
  }
}

/** The board as HTML, with its size and, when packed, where every picture goes on the sheet. */
export function renderBoard(plan, { page, height, sheet: sheetFile, urls, link = (file) => file } = {}) {
  const canvas = page !== undefined
  const rows = boardRows(plan)
  const sheet = sheetFile ? layoutSheet(rows) : null
  const { sheetPath, source } = addresses({ sheet: sheetFile, packed: sheet !== null, urls, link })
  const copies = sheetFile ? copiesOf(rows, sheetFile) : new Map()
  const files = [...(sheet ? [sheetFile] : []), ...copies.keys()]
  const width = 2 * PAGE.padding + Math.max(PAGE.portrait, ...rows.map((row) => rowWidth(row)))
  const inner = width - 2 * PAGE.padding
  const top = headHeight([plan.title, TEXT.title], [plan.summary, TEXT.summary], 10, inner)
  const boardHeight = height ?? 2 * PAGE.padding + top + rows.reduce((sum, row) => sum + 32 + rowHeight(row, inner), 0)
  const wrap = canvas ? '' : 'flex-wrap: wrap; '
  const head = `<div style="display: flex; flex-direction: column; gap: 10px; max-width: ${HEAD_WIDTH}px"><h1 style="margin: 0; font-size: ${
    TEXT.title
  }px; line-height: 1.2">${escapeHtml(plan.title)}</h1>${paragraph(plan.summary, TEXT.summary)}</div>`
  const body = [head, ...rows.map((row) => rowHtml(row, { sheet, sheetPath, source, wrap }))].join('\n')
  const size = canvas ? `width: ${width}px; height: ${boardHeight}px` : `max-width: ${width}px`
  const board = `<div${canvas ? '' : ' class="board"'} style="${size}; box-sizing: border-box; padding: ${
    PAGE.padding
  }px; background: ${
    COLOR.page
  }; color: #ffffff; font-family: ${FONT}; display: flex; flex-direction: column; gap: 32px">\n${body}\n</div>`
  const lang = plan.lang === 'ko' ? 'ko' : 'en'
  const made = escapeHtml(JSON.stringify({ page: page ?? null, files }))
  const start = `<!doctype html>\n<html lang="${lang}">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<meta name="${MADE}" content="${made}">\n<title>${escapeHtml(
    plan.title,
  )}</title>`
  // A plain page is read in a window, so it is drawn smaller: four phones fit across a laptop.
  const near = canvas
    ? ''
    : '.board{zoom:.75}.board section{overflow-x:auto}@media(max-width:520px){.board{zoom:.72;padding:20px!important}[data-rail]{margin-right:0!important}}'
  const style = `<style>body{margin:0;background:${COLOR.page};word-break:keep-all}${near}</style>`
  const moving = rows.some((row) => row.cells.some((cell) => cell.video)) ? `<script>${START_VIDEOS}</script>\n` : ''
  const html = canvas
    ? `${start}\n<script src="./support.js"></script>\n</head>\n<body>\n<x-dc>\n<helmet>\n${style}\n</helmet>\n${board}\n</x-dc>\n<script type="text/x-dc" data-dc-script data-props='{"$preview":{"width":${width},"height":${boardHeight}}}'>\n${CANVAS_SCRIPT}\n</script>\n</body>\n</html>\n`
    : `${start}\n${style}\n</head>\n<body>\n${board}\n${moving}</body>\n</html>\n`
  return { html, width, height: boardHeight, sheet, copies, files }
}

function packSheet(sheet, dir, out) {
  const inputs = sheet.tiles.flatMap(({ image }) => ['-i', path.resolve(dir, image)])
  const layout = sheet.tiles.map(({ x, y }) => `${x}_${y}`).join('|')
  const stack = `xstack=inputs=${sheet.tiles.length}:layout=${layout}:fill=black`
  const filter = sheet.tiles.length > 1 ? ['-filter_complex', stack] : []
  mkdirSync(path.dirname(out), { recursive: true })
  const run = spawnSync(
    FFMPEG,
    ['-y', '-v', 'error', ...inputs, ...filter, '-frames:v', '1', '-pix_fmt', 'yuvj444p', '-q:v', '2', out],
    { encoding: 'utf8' },
  )
  if (run.status !== 0) throw new Error(`ffmpeg could not pack the sheet: ${run.stderr || run.error?.message}`)
}

const USAGE = `usage: node flow-board.mjs <plan.json> <out.html> [--sheet media/name.jpg] [--canvas <page id>] [--height <px>] [--urls urls.json]
  --sheet    pack every still into one .jpg beside the output (needs ffmpeg, or FFMPEG_PATH) and copy the videos there
  --urls     a JSON file { "media/name.jpg": "address" }: link the uploaded copies and write only the board
  --canvas   write a design-canvas board (.dc.html) and <out>.page.json for canvas-merge; use it with --sheet`

const isBeside = (sheet) =>
  /\.jpe?g$/i.test(sheet) && !path.isAbsolute(sheet) && !path.posix.normalize(sheet).startsWith('..')

function readArguments(argv) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      sheet: { type: 'string' },
      canvas: { type: 'string' },
      height: { type: 'string' },
      urls: { type: 'string' },
    },
  })
  const [planFile, out] = positionals
  const { sheet, canvas: page } = values
  const height = values.height === undefined ? undefined : Number(values.height)
  const badHeight = height !== undefined && !(Number.isFinite(height) && height > 0)
  const needsSheet = page !== undefined || values.urls !== undefined
  const badSheet = sheet === undefined ? needsSheet : !isBeside(sheet)
  if (!out?.endsWith('.html') || badHeight || badSheet) return null
  const urls = values.urls === undefined ? undefined : JSON.parse(readFileSync(values.urls, 'utf8'))
  return { planFile, out, height, sheet, page, urls }
}

const unescapeHtml = (text) =>
  text.replaceAll('&quot;', '"').replaceAll('&gt;', '>').replaceAll('&lt;', '<').replaceAll('&amp;', '&')

/** What an earlier run for the same page wrote at `out`; null when the file is someone else's. */
function madeBefore(out, page) {
  if (!existsSync(out)) return { files: [] }
  const found = new RegExp(`<meta name="${MADE}" content="(?<made>[^"]*)">`).exec(readFileSync(out, 'utf8'))
  const made = found && JSON.parse(unescapeHtml(found.groups.made))
  const samePage = made?.page === (page ?? null)
  return samePage ? made : null
}

/** Stops before a file is replaced that this page did not write. */
function refuseTaken(home, out, files, page) {
  const made = madeBefore(out, page)
  if (!made) throw new Error(`${out} exists and is not a board of this page: choose another name`)
  const taken = files.filter((file) => !made.files.includes(file) && existsSync(path.join(home, file)))
  if (taken.length > 0)
    throw new Error(`${taken.join(', ')} exists and this page did not write it: choose another --sheet name`)
}

function writePictures(board, dir, home, sheet) {
  if (board.sheet) packSheet(board.sheet, dir, path.join(home, sheet))
  for (const [name, file] of board.copies) {
    mkdirSync(path.dirname(path.join(home, name)), { recursive: true })
    copyFileSync(path.resolve(dir, file), path.join(home, name))
  }
}

/** Writes the board, its pictures unless they are linked by address, and the canvas page entry; returns the board. */
function writeBoard(plan, dir, { out, height, sheet, page, urls }) {
  const home = path.dirname(path.resolve(out))
  const link = (file) => path.relative(home, path.resolve(dir, file)).split(path.sep).join('/')
  const board = renderBoard(plan, { page, height, sheet, urls, link })
  refuseTaken(home, out, urls ? [] : board.files, page)
  mkdirSync(home, { recursive: true })
  if (!urls) writePictures(board, dir, home, sheet)
  writeFileSync(out, board.html)
  if (page !== undefined) {
    const place = { x: 0, y: 0, w: board.width, h: board.height, title: plan.title, page }
    const entry = { id: page, name: plan.title, boards: { [path.basename(out)]: place }, notes: {} }
    writeFileSync(`${out}.page.json`, `${JSON.stringify(entry, null, 2)}\n`)
  }
  return board
}

/** What the person should know about a board that was written. */
function remarks(plan, board, page) {
  const unruled = 'no rules in the plan, so numbers, refusals and whether every rule is shown were not checked'
  const large = `a canvas may cut a board over ${LARGEST_FRAME} px: split the longest row or make two boards`
  const unseen = list(plan.policies).filter((policy) => isText(policy.unseen))
  return [
    ...(list(plan.policies).length === 0 ? [unruled] : []),
    ...(isText(plan.nothingRefused) ? [`nothing is refused: ${plan.nothingRefused}`] : []),
    ...unseen.map((policy) => `${policy.id} is on no screen: ${policy.unseen}`),
    ...boardRows(plan)
      .filter(({ cells }) => {
        const widths = cells.map((cell) => frameOf(cell).width)
        return Math.max(...widths) > 1.5 * Math.min(...widths)
      })
      .map((row) => `"${row.title}" mixes wide and narrow cells: crop the wide ones to the part that matters`),
    ...(page !== undefined && Math.max(board.width, board.height) > LARGEST_FRAME ? [large] : []),
  ]
}

function main(argv) {
  const options = readArguments(argv)
  if (!options) {
    console.error(USAGE)
    return 2
  }
  const plan = JSON.parse(readFileSync(options.planFile, 'utf8'))
  const dir = path.dirname(path.resolve(options.planFile))
  const errors = checkFlow(plan, dir)
  if (errors.length > 0) {
    for (const error of errors) console.error(`${error.code}: ${error.message}`)
    return 1
  }
  const board = writeBoard(plan, dir, options)
  const rows = boardRows(plan)
  const cells = plan.flows.reduce((sum, flow) => sum + flow.steps.length, 0)
  const today = rows.reduce((sum, row) => sum + row.cells.length, 0) - cells
  const before = today > 0 ? ` and ${today} of today` : ''
  console.log(`${options.out}: ${rows.length} rows, ${cells} cells${before}, ${board.width}x${board.height}`)
  for (const remark of remarks(plan, board, options.page)) console.log(`note: ${remark}`)
  return 0
}

runCommand(import.meta.url, main)

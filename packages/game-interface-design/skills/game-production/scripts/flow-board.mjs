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
const PAGE = { padding: 48, gap: 44, portrait: 390, landscape: 844 }
const WHOLE = { x: 0, y: 0, w: 100, h: 100 }
const RING = 4
const FFMPEG = process.env.FFMPEG_PATH ?? 'ffmpeg'
const MADE = 'flow-board'
const LARGEST_FRAME = 8000
const FONT = "Pretendard, 'Apple SD Gothic Neo', 'Noto Sans KR', system-ui, sans-serif"
const NUMBER = /(?<![A-Z\d.])(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?/gi

const list = (value) => (Array.isArray(value) ? value : [])
const isText = (value) => typeof value === 'string' && value.trim() !== ''
const escapeHtml = (text) =>
  String(text).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')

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

/** What brought the player from one step to the next, or null when the first does not lead to the second. */
function passage(from, to) {
  const { interaction } = from.item ?? {}
  if (!interaction) return null
  const outcomes = [{ when: interaction.trigger, to: interaction.to }, ...list(interaction.alternatives)]
  const lands = [
    (outcome) => outcome.to === to.capture.id,
    (outcome) => outcome.to === to.screen.id,
    (outcome) => outcome.to === undefined && from.screen === to.screen,
  ]
  for (const matches of lands) {
    const outcome = outcomes.find(matches)
    if (outcome) return outcome.when
  }
  return null
}

/** The things a player can press on a capture, or wait for: the items whose trigger and response are both written. */
const pressesOf = (capture) =>
  list(capture.items).filter(({ interaction }) => isText(interaction?.trigger) && isText(interaction.response))

/** What each press does, as the board says it: the usual outcome, then the others, which in a row of ideas are the ideas. */
function saysOf(item, { number, compare } = {}) {
  const { trigger, response, alternatives } = item.interaction
  const others = list(compare ? [] : alternatives).filter((other) => isText(other.when) && isText(other.response))
  return [
    { number, act: trigger, result: response },
    ...others.map(({ when, response: result }) => ({ act: when, result })),
  ]
}

function rowOf({ flow, steps }, lang) {
  const known = steps.filter((entry) => entry.capture)
  const said = new Set()
  const { compare } = flow
  const fresh = ({ act, result }) => {
    const key = `${act}\n${result}`
    return !said.has(key) && said.add(key)
  }
  const cells = known.flatMap((entry, position) => {
    const { capture, screen, step } = entry
    const { width, height, crop } = capture
    const presses = pressesOf(capture)
    const cell = {
      when: position === 0 ? screen.name : passage(known[position - 1], entry) ?? '',
      arrow: !compare && position > 0 && !capture.before,
      name: capture.caption,
      line: step.note,
      image: capture.image,
      video: capture.video,
      bad: capture.state === 'error',
      id: capture.id,
      presses,
      says: presses
        .flatMap((item, at) => saysOf(item, { number: presses.length > 1 ? at + 1 : undefined, compare }))
        .filter(fresh),
      crop,
      width,
      height,
    }
    const before = {
      when: NOW[lang] ?? NOW.en,
      arrow: !compare && position > 0,
      name: capture.beforeCaption ?? capture.caption,
      line: capture.beforeNote ?? '',
      image: capture.before,
      bad: false,
      presses: [],
      says: [],
      crop,
      width,
      height,
    }
    return capture.before ? [before, cell] : [cell]
  })
  return { title: flow.name, goal: flow.goal, cells }
}

/** The board's rows: what each cell shows, what brought the player there, and the sentence under it. */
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
  for (const press of presses.filter((entry) => hidden(entry, shown)))
    report('press_not_visible', `${where}: the box of "${press.name}" is not inside the picture the cell shows.`)
}

function checkCells({ flow, steps }, allowed, report) {
  checkNumbers([flow.goal], `${flow.id ?? flow.name}, goal`, allowed, report)
  steps.forEach((entry, position) => {
    const where = `${flow.id ?? flow.name}, cell ${position + 1}`
    if (!entry.capture) return report('unknown_capture', `${where}: no capture is called "${entry.step.capture}".`)
    const previous = steps[position - 1]
    const when = previous?.capture ? passage(previous, entry) : entry.screen.name
    if (when === null) report('broken_flow', `${where}: the cell before it does not lead here.`)
    if (!isText(entry.capture.caption))
      report('cell_without_name', `${where}: write the capture's caption, the name of what it shows.`)
    if (!isText(entry.step.note))
      report('cell_without_line', `${where}: write the step's note, one or two sentences with the rule's numbers.`)
    checkPresses(entry, where, report)
    // The first label is a screen's name ("Chapter 1"), not a claim about a rule.
    const { caption, beforeCaption, beforeNote } = entry.capture
    const does = pressesOf(entry.capture).flatMap((item) => saysOf(item).flatMap(({ act, result }) => [act, result]))
    const said = [position > 0 ? when : '', caption, entry.step.note, beforeCaption, beforeNote, ...does]
    return checkNumbers(said, where, allowed, report)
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
    )}" aria-label="${escapeHtml(cell.name)}" muted loop playsinline controls style="${block}"></video>`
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

const NUMBERED =
  'display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 24px; border-radius: 12px; background: #ffc400; color: #0f1419; font: 700 15px/1 system-ui, sans-serif'

/** A ring around what is pressed, 4 px outside it, in the same colour as the words that say what the press does. */
function ringHtml(cell, item, number) {
  const { width, height, scale } = frameOf(cell)
  const { x, y } = cell.crop ?? WHOLE
  const across = (percent) => (cell.width * percent * scale) / 100
  const down = (percent) => (cell.height * percent * scale) / 100
  const left = Math.max(0, across(item.box.x - x) - RING)
  const top = Math.max(0, down(item.box.y - y) - RING)
  const right = Math.min(width, across(item.box.x + item.box.w - x) + RING)
  const bottom = Math.min(height, down(item.box.y + item.box.h - y) + RING)
  const [w, h] = [right - left, bottom - top]
  const mark = number ? `<i style="position: absolute; left: -3px; top: -3px; ${NUMBERED}">${number}</i>` : ''
  return `<div data-press="${escapeHtml(cell.id)}.${escapeHtml(item.n)}" style="position: absolute; left: ${Math.round(
    left,
  )}px; top: ${Math.round(top)}px; width: ${Math.round(w)}px; height: ${Math.round(
    h,
  )}px; box-sizing: border-box; border: 3px solid #ffc400; border-radius: 10px; box-shadow: 0 0 0 2px #0f1419, inset 0 0 0 1px #0f1419; pointer-events: none">${mark}</div>`
}

function saysHtml(says) {
  if (says.length === 0) return ''
  const lines = says.map(({ number, act, result }) => {
    const mark = number ? `<i style="${NUMBERED}; margin-right: 8px; vertical-align: 2px">${number}</i>` : ''
    return `<li style="margin: 0; font-size: 18px; line-height: 1.55">${mark}<b style="color: #ffc400">${escapeHtml(
      act,
    )}</b> <span>${escapeHtml(result)}</span></li>`
  })
  return `<ul style="margin: 0; padding: 12px 0 0; list-style: none; border-top: 1px solid #3a464f; display: flex; flex-direction: column; gap: 8px">${lines.join(
    '',
  )}</ul>`
}

// Drawn in the gap before the cell, level with the words that say what brought the player here.
const ARROW =
  '<svg data-arrow viewBox="0 0 32 24" width="32" height="24" aria-hidden="true" style="position: absolute; left: -38px; top: 4px"><path d="M2 12h26M19 3l9 9-9 9" fill="none" stroke="#ffc400" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>'

function cellHtml(cell, options) {
  const { width, height } = frameOf(cell)
  const chip = cell.bad ? 'background: #4a1f1c; color: #ffb4a8' : 'background: #27323b; color: #e6eaec'
  const rings = cell.presses.map((item, at) => ringHtml(cell, item, cell.presses.length > 1 ? at + 1 : undefined))
  return `<div style="position: relative; width: ${width}px; flex: none; display: flex; flex-direction: column; gap: 16px">
${
  cell.arrow ? ARROW : ''
}<div style="min-height: 32px"><span style="display: inline-block; padding: 3px 10px; border-radius: 4px; font-size: 18px; line-height: 1.45; ${chip}">${escapeHtml(
    cell.when,
  )}</span></div>
<div style="position: relative; width: ${width}px; height: ${height}px; overflow: hidden; border-radius: 12px; outline: 1px solid #3a464f">${picture(
    cell,
    options,
  )}${rings.join('')}</div>
<h3 style="margin: 0; font-size: 22px; line-height: 1.3">${escapeHtml(cell.name)}</h3>
${
  cell.line
    ? `<p style="margin: 0; font-size: 18px; line-height: 1.55; color: #e6eaec">${escapeHtml(cell.line)}</p>`
    : ''
}
${saysHtml(cell.says)}
</div>`
}

const paragraph = (text, size) =>
  isText(text)
    ? `<p style="margin: 0; font-size: ${size}px; line-height: 1.5; color: #e6eaec">${escapeHtml(text)}</p>`
    : ''

function rowHtml(row, options) {
  return `<section style="display: flex; flex-direction: column; gap: 24px; padding-top: 28px; border-top: 2px solid #3a464f">
<div style="display: flex; flex-direction: column; gap: 6px"><h2 style="margin: 0; font-size: 28px; line-height: 1.2">${escapeHtml(
    row.title,
  )}</h2>${paragraph(row.goal, 18)}</div>
<div style="display: flex; gap: ${PAGE.gap}px; ${options.fold}align-items: flex-start">
${row.cells.map((cell) => cellHtml(cell, options)).join('\n')}
</div>
</section>`
}

// Wide glyphs take a full em, the rest about half; good enough to reserve a board's height before it is measured.
const linesOf = (text, size, width) =>
  Math.ceil(
    [...String(text ?? '')].reduce((sum, glyph) => sum + (glyph.codePointAt(0) > 0x2e80 ? size : size * 0.55), 0) /
      width,
  )
function cellHeight(cell) {
  const { width, height } = frameOf(cell)
  const lines = (text, size) => linesOf(text, size, width)
  const says = cell.says.map(({ act, result }) => 28 * lines(`   ${act} ${result}`, 18) + 8)
  const spoken = says.length > 0 ? 21 + says.reduce((sum, tall) => sum + tall, 0) : 0
  return (
    6 +
    27 * lines(cell.when, 18) +
    16 +
    height +
    16 +
    29 * lines(cell.name, 22) +
    16 +
    28 * lines(cell.line, 18) +
    spoken
  )
}
const rowHeight = (row) =>
  30 + 34 + (isText(row.goal) ? 33 : 0) + 24 + Math.max(0, ...row.cells.map((cell) => cellHeight(cell)))
const rowWidth = (row) =>
  row.cells.reduce((sum, cell) => sum + frameOf(cell).width, 0) + PAGE.gap * Math.max(0, row.cells.length - 1)

// A canvas refuses play() while the board is still being put on screen, so it is asked again as the videos arrive.
const START_VIDEOS = `const calm = matchMedia('(prefers-reduced-motion: reduce)')
const start = () => { for (const video of document.querySelectorAll('video:not([data-started])')) { if (calm.matches) return; video.muted = true; video.play().then(() => { video.dataset.started = '' }, () => {}) } }
for (const event of ['loadeddata', 'canplay']) document.addEventListener(event, start, true)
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
  const boardHeight = height ?? 2 * PAGE.padding + 90 + rows.reduce((sum, row) => sum + 32 + rowHeight(row), 0)
  const fold = canvas ? '' : 'flex-wrap: wrap; '
  const head = `<div style="display: flex; flex-direction: column; gap: 10px"><h1 style="margin: 0; font-size: 34px; line-height: 1.2">${escapeHtml(
    plan.title,
  )}</h1>${paragraph(plan.summary, 20)}</div>`
  const body = [head, ...rows.map((row) => rowHtml(row, { sheet, sheetPath, source, fold }))].join('\n')
  const size = canvas ? `width: ${width}px; height: ${boardHeight}px` : `max-width: ${width}px`
  const board = `<div style="${size}; box-sizing: border-box; padding: ${PAGE.padding}px; background: #0f1419; color: #ffffff; font-family: ${FONT}; display: flex; flex-direction: column; gap: 32px">\n${body}\n</div>`
  const lang = plan.lang === 'ko' ? 'ko' : 'en'
  const made = escapeHtml(JSON.stringify({ page: page ?? null, files }))
  const top = `<!doctype html>\n<html lang="${lang}">\n<head>\n<meta charset="utf-8">\n<meta name="${MADE}" content="${made}">\n<title>${escapeHtml(
    plan.title,
  )}</title>`
  const style = '<style>body{margin:0;background:#0f1419;word-break:keep-all}</style>'
  const moving = rows.some((row) => row.cells.some((cell) => cell.video)) ? `<script>${START_VIDEOS}</script>\n` : ''
  const html = canvas
    ? `${top}\n<script src="./support.js"></script>\n</head>\n<body>\n<x-dc>\n<helmet>\n${style}\n</helmet>\n${board}\n</x-dc>\n<script type="text/x-dc" data-dc-script data-props='{"$preview":{"width":${width},"height":${boardHeight}}}'>\n${CANVAS_SCRIPT}\n</script>\n</body>\n</html>\n`
    : `${top}\n${style}\n</head>\n<body>\n${board}\n${moving}</body>\n</html>\n`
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

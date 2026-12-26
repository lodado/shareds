#!/usr/bin/env node
// Puts boards on one page of a canvas other people are editing: everything it was not told to touch stays as it is live.
import { readFileSync, realpathSync, writeFileSync } from 'node:fs'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const GAP = 80
const rightEdge = (boards) => Math.max(...boards.map((board) => (board.x ?? 0) + (board.w ?? 0)))

/** A canvas with no pages keeps its boards on an unnamed first page; name it before a second one joins. */
function pagesOf(live) {
  const pages = live.pages ?? []
  if (pages.length > 0 || Object.keys(live.boards ?? {}).length === 0) return pages
  return [{ id: 'first', name: live.title ?? 'First page' }]
}

/**
 * The live canvas with the boards of `page` added to that page, or replaced where a board of the same file name stands.
 * Everything else stays: other pages, and this page's other boards, its notes and its name. Only `drop` takes boards away.
 */
export function mergePage(live, page, { drop = [], rename = false } = {}) {
  const pages = pagesOf(live)
  const home = (entry) => entry.page ?? pages[0]?.id
  const boards = { ...live.boards }
  for (const file of drop) {
    if (!Object.hasOwn(boards, file) || home(boards[file]) !== page.id)
      throw new Error(`${file} is not a board of page ${page.id}, so it is not dropped`)
    delete boards[file]
  }
  for (const [file, board] of Object.entries(page.boards)) {
    if (board.page !== page.id) throw new Error(`${file} says it is on page ${board.page}, not ${page.id}`)
    const old = boards[file]
    if (old && home(old) !== page.id)
      throw new Error(`${file} is already a board of page ${home(old)}; choose another file name`)
    const others = Object.values(boards).filter((entry) => entry !== old && home(entry) === page.id)
    const free = others.length > 0 ? { x: rightEdge(others) + GAP, y: 0 } : {}
    const place = old ? { x: old.x ?? 0, y: old.y ?? 0 } : free
    boards[file] = { ...board, ...place }
  }
  const known = pages.some(({ id }) => id === page.id)
  const order = (live.order ?? Object.keys(live.boards ?? {})).filter((file) => Object.hasOwn(boards, file))
  return {
    ...live,
    pages: known
      ? pages.map((entry) => (entry.id === page.id && rename ? { ...entry, name: page.name } : entry))
      : [...pages, { id: page.id, name: page.name }],
    boards,
    order: [...order, ...Object.keys(page.boards).filter((file) => !order.includes(file))],
    notes: { ...live.notes, ...page.notes },
  }
}

const USAGE = `usage: node canvas-merge.mjs <live canvas.json> <page.json> <out canvas.json> [--drop <board file>]... [--rename]
  --drop     take one board of this page away; without it every board already on the page stays
  --rename   give a page that exists the name in <page.json>`

function main(argv) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: { drop: { type: 'string', multiple: true }, rename: { type: 'boolean' } },
  })
  const [liveFile, pageFile, out] = positionals
  if (!out) {
    console.error(USAGE)
    return 2
  }
  const page = JSON.parse(readFileSync(pageFile, 'utf8'))
  const merged = mergePage(JSON.parse(readFileSync(liveFile, 'utf8')), page, values)
  writeFileSync(out, JSON.stringify(merged))
  const [first] = merged.pages
  const mine = Object.keys(merged.boards).filter((file) => (merged.boards[file].page ?? first.id) === page.id)
  console.log(`${merged.pages.length} pages, ${Object.keys(merged.boards).length} boards`)
  console.log(`on ${page.id}: ${mine.join(', ')}`)
  return 0
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = main(process.argv.slice(2))
  } catch (error) {
    console.error(error.message)
    process.exitCode = 2
  }
}

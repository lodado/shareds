#!/usr/bin/env node
// Lists the files that differ from the last published version, so an upload names only those.
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

// Notes between scripts and the system's own litter are not part of the canvas.
const isUploaded = (name) => !name.startsWith('.') && !name.endsWith('.page.json')

function hashes(dir) {
  const files = readdirSync(dir, { recursive: true, withFileTypes: true }).filter(
    (entry) => entry.isFile() && isUploaded(entry.name),
  )
  const named = files.map((entry) => path.join(entry.parentPath, entry.name)).sort()
  return Object.fromEntries(
    named.map((file) => [
      path.relative(dir, file).split(path.sep).join('/'),
      createHash('sha256').update(readFileSync(file)).digest('hex'),
    ]),
  )
}

/** What to remember after an upload: the version it made and the hash of every file in it. */
export const record = (dir, version) => ({ version, files: hashes(dir) })

export function changedFiles(dir, published) {
  const now = hashes(dir)
  const was = published?.files ?? {}
  return {
    upload: Object.keys(now).filter((file) => now[file] !== was[file]),
    remove: Object.keys(was).filter((file) => !Object.hasOwn(now, file)),
    total: Object.keys(now).length,
  }
}

function main(argv) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: { done: { type: 'string' }, limit: { type: 'string' } },
  })
  const [dir, recordFile] = positionals
  const limit = values.limit === undefined ? Number.POSITIVE_INFINITY : Number(values.limit)
  if (!recordFile || Number.isNaN(limit)) {
    console.error(
      'usage: node canvas-changed.mjs <project dir> <published.json> [--limit <files>] [--done <new version>]',
    )
    return 2
  }
  if (values.done) {
    writeFileSync(recordFile, `${JSON.stringify(record(dir, values.done), null, 2)}\n`)
    console.log(`recorded ${values.done}`)
    return 0
  }
  const published = existsSync(recordFile) ? JSON.parse(readFileSync(recordFile, 'utf8')) : null
  const { upload, remove, total } = changedFiles(dir, published)
  console.log(JSON.stringify({ since: published?.version ?? null, upload, remove, total }, null, 2))
  if (total > limit) {
    console.error(`${total} files, over the limit of ${limit}: pack pictures into sheets or remove settled pages first`)
    return 1
  }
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

#!/usr/bin/env node
// Lists the Claude Code installs of this repository's plugins that are older than the marketplace
// entry in this checkout. A stale install keeps running the old code with nothing to say so.
// Usage: node tools/plugin-installs.mjs [path to installed_plugins.json]
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath, pathToFileURL } from 'node:url'

const numbers = (version) => String(version).split('.').map((part) => Number.parseInt(part, 10) || 0)

function isOlder(installed, latest) {
  const [mine, theirs] = [numbers(installed), numbers(latest)]
  for (let at = 0; at < Math.max(mine.length, theirs.length); at += 1) {
    const difference = (mine[at] ?? 0) - (theirs[at] ?? 0)
    if (difference !== 0) return difference < 0
  }
  return false
}

/** Installs older than the marketplace entry: `[{ name, scope, installed, latest }]`. */
export function staleInstalls(marketplace, record) {
  const latest = new Map(marketplace.plugins.map((plugin) => [plugin.name, plugin.version]))
  return Object.entries(record.plugins ?? {}).flatMap(([id, installs]) => {
    const [name, source] = id.split('@')
    if (source !== marketplace.name || !latest.has(name)) return []
    return installs
      .filter((install) => isOlder(install.version, latest.get(name)))
      .map((install) => ({ name, scope: install.scope, installed: install.version, latest: latest.get(name) }))
  })
}

const print = (line) => process.stdout.write(`${line}\n`)

function main() {
  const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
  const recordPath = process.argv[2] ?? path.join(os.homedir(), '.claude/plugins/installed_plugins.json')
  if (!fs.existsSync(recordPath)) {
    print(`No Claude Code install record at ${recordPath}`)
    return 0
  }
  const marketplace = JSON.parse(fs.readFileSync(path.join(root, '.claude-plugin/marketplace.json'), 'utf8'))
  const stale = staleInstalls(marketplace, JSON.parse(fs.readFileSync(recordPath, 'utf8')))
  for (const { name, scope, installed, latest } of stale) {
    print(`${name} ${installed} -> ${latest} (${scope}): claude plugin update ${name}@${marketplace.name}`)
  }
  if (stale.length === 0) {
    print('Every install matches the marketplace.')
    return 0
  }
  print(`${stale.length} install(s) behind the marketplace.`)
  return 1
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exitCode = main()

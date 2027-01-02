// node scripts/audit.mjs [scene ...]
// Builds the named scenes (all of them without a name) and lists what walks into what. Exits 1 when anything does.
import { readdirSync } from 'node:fs'
import process from 'node:process'
import { inspect } from './inspect.mjs'
import { sceneName } from './options.mjs'

const SCENES = new URL('../scenes/', import.meta.url)
const all = readdirSync(SCENES).flatMap((file) => /^(?<name>[^.]+)\.js$/.exec(file)?.groups.name ?? []) // no palettes
const names = (process.argv.length > 2 ? process.argv.slice(2) : all).map((name) => sceneName([name]))

for (const name of names) if ((await inspect(name)) > 0) process.exitCode = 1

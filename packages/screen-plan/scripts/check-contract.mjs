import assert from 'node:assert/strict'
import { access, readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { DECISION_STATUSES, FLOW_KINDS, LANGUAGES, STATES } from '../skills/screen-plan/scripts/spec.mjs'

const packageDirectory = dirname(dirname(fileURLToPath(import.meta.url)))
const repositoryDirectory = dirname(dirname(packageDirectory))
const skillDirectory = join(packageDirectory, 'skills/screen-plan')
const read = (file) => readFile(join(skillDirectory, file), 'utf8')

const skill = await read('SKILL.md')
assert.match(skill, /^name: screen-plan$/m)
assert.match(skill, /never\s+as\s+a\s+policy/)
assert.match(skill, /A\s+page\s+that\s+renders\s+is\s+not\s+a\s+correct\s+plan/)
assert.match(skill, /Estimated\s+boxes\s+and\s+proposed\s+states\s+are\s+reported\s+as\s+such/)
assert.match(skill, /do\s+not\s+publish\s+or\s+upload/)
assert.match(skill, /load\s+the\s+`unslop-ui`\s+skill\s+and\s+run\s+it\s+on\s+those\s+screens\s+before\s+capturing/)
assert.match(skill, /load\s+`unslop-ui`\s+and\s+run\s+it\s+over\s+that\s+surface/)
assert.match(skill, /Do\s+not\s+install\s+the\s+skill/)

// Every file the skill points at must ship with it.
const links = [...skill.matchAll(/\]\(((?:references|examples|scripts)\/[^)]+)\)/g)].map(([, path]) => path)
assert.deepEqual([...new Set(links)].sort(), ['examples/study-room/screen-plan.json', 'references/boxes.md', 'references/presentation.md', 'references/spec.md', 'references/writing.md'])
await Promise.all(links.map((path) => access(join(skillDirectory, path))))

// The field reference must name every value the validator accepts, and every code it can report.
const reference = await read('references/spec.md')
for (const value of [...LANGUAGES, ...STATES, ...FLOW_KINDS, ...DECISION_STATUSES]) assert.ok(reference.includes(`\`${value}\``), `spec.md does not name ${value}`)
const validator = await read('scripts/spec.mjs')
const reported = [...new Set([...validator.matchAll(/(?:report|warn)\('([a-z_]+)'/g)].map(([, code]) => code))]
assert.equal(reported.length, 39)
for (const code of reported) assert.ok(reference.includes(`\`${code}\``), `spec.md does not list ${code}`)

const json = async (directory, file) => JSON.parse(await readFile(join(directory, file), 'utf8'))
const { version } = await json(packageDirectory, 'package.json')
const codexPluginJson = await json(packageDirectory, '.codex-plugin/plugin.json')
const marketplace = await json(repositoryDirectory, '.claude-plugin/marketplace.json')
assert.equal((await json(packageDirectory, '.claude-plugin/plugin.json')).version, version)
assert.equal(codexPluginJson.version, version)
assert.equal(marketplace.plugins.find(({ name }) => name === 'screen-plan').version, version)
assert.equal(codexPluginJson.skills, './skills/')
process.stdout.write('contract checks passed\n')

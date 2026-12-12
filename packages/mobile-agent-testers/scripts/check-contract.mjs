import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const packageDirectory = dirname(dirname(fileURLToPath(import.meta.url)))
const repositoryDirectory = dirname(dirname(packageDirectory))

const skill = await readFile(join(packageDirectory, 'skills/mobile-agent-testers/SKILL.md'), 'utf8')
assert.match(skill, /^name: mobile-agent-testers$/m)
assert.match(skill, /never\s+read,\s+print,\s+store\s+or\s+ask\s+for/)
assert.match(skill, /private\s+repository/)
assert.match(skill, /real\s+terminal/)
assert.match(skill, /UIScene/)
assert.match(skill, /not\s+verified/)

const [packageJson, claudePluginJson, codexPluginJson, marketplaceJson] = await Promise.all(
  [
    join(packageDirectory, 'package.json'),
    join(packageDirectory, '.claude-plugin/plugin.json'),
    join(packageDirectory, '.codex-plugin/plugin.json'),
    join(repositoryDirectory, '.claude-plugin/marketplace.json'),
  ].map(async (path) => JSON.parse(await readFile(path, 'utf8'))),
)
const entry = marketplaceJson.plugins.find(({ name }) => name === 'mobile-agent-testers')

assert.equal(claudePluginJson.version, packageJson.version)
assert.equal(codexPluginJson.version, packageJson.version)
assert.equal(entry.version, packageJson.version)

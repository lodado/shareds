import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { refreshLine, staleInstalls } from './plugin-installs.mjs'

const MARKETPLACE = {
  name: 'my-vibe-coding-helper',
  plugins: [
    { name: 'lint-guard', version: '0.6.0' },
    { name: 'test', version: '0.11.0' },
  ],
}
const installs = (plugins) => ({ version: 2, plugins })
const at = (version, scope = 'user') => ({ scope, version })

test('an install older than its marketplace entry is listed with both versions', () => {
  const stale = staleInstalls(MARKETPLACE, installs({ 'lint-guard@my-vibe-coding-helper': [at('0.5.1')] }))
  assert.deepEqual(stale, [{ name: 'lint-guard', scope: 'user', installed: '0.5.1', latest: '0.6.0' }])
})

test('an install at or past its marketplace entry is not listed', () => {
  for (const version of ['0.6.0', '0.6.1', '1.0.0']) {
    assert.deepEqual(staleInstalls(MARKETPLACE, installs({ 'lint-guard@my-vibe-coding-helper': [at(version)] })), [], version)
  }
})

test('versions compare by number, not by text', () => {
  // As text '0.9.0' sorts after '0.11.0'; as numbers it is older.
  const stale = staleInstalls(MARKETPLACE, installs({ 'test@my-vibe-coding-helper': [at('0.9.0')] }))
  assert.deepEqual(stale, [{ name: 'test', scope: 'user', installed: '0.9.0', latest: '0.11.0' }])
  assert.deepEqual(staleInstalls(MARKETPLACE, installs({ 'test@my-vibe-coding-helper': [at('0.11.0')] })), [])
})

test('every install of a plugin is checked, one row per scope', () => {
  const stale = staleInstalls(
    MARKETPLACE,
    installs({ 'lint-guard@my-vibe-coding-helper': [at('0.6.0'), at('0.5.2', 'project')] }),
  )
  assert.deepEqual(stale, [{ name: 'lint-guard', scope: 'project', installed: '0.5.2', latest: '0.6.0' }])
})

test('an install outside user scope keeps the folder it belongs to', () => {
  const copy = { ...at('0.5.2', 'local'), projectPath: '/work/app' }
  const stale = staleInstalls(MARKETPLACE, installs({ 'lint-guard@my-vibe-coding-helper': [copy] }))
  assert.deepEqual(stale, [{ name: 'lint-guard', scope: 'local', installed: '0.5.2', latest: '0.6.0', projectPath: '/work/app' }])
})

test('only a user-scope install gets the update line; another scope gets the line that removes the copy', () => {
  const row = { name: 'lint-guard', installed: '0.5.2', latest: '0.6.0' }
  assert.equal(refreshLine({ ...row, scope: 'user' }, 'my-vibe-coding-helper'), 'claude plugin update lint-guard@my-vibe-coding-helper')
  assert.equal(
    refreshLine({ ...row, scope: 'project', projectPath: '/work/app' }, 'my-vibe-coding-helper'),
    'claude plugin uninstall lint-guard@my-vibe-coding-helper --scope project (run in /work/app)',
  )
  // An older record may not say where the copy lives.
  assert.equal(refreshLine({ ...row, scope: 'local' }, 'my-vibe-coding-helper'), 'claude plugin uninstall lint-guard@my-vibe-coding-helper --scope local')
})

test('plugins from another marketplace, or that this marketplace does not list, are left alone', () => {
  const stale = staleInstalls(
    MARKETPLACE,
    installs({ 'lint-guard@elsewhere': [at('0.1.0')], 'retired@my-vibe-coding-helper': [at('0.1.0')] }),
  )
  assert.deepEqual(stale, [])
})

test('an install record without plugins lists nothing', () => {
  assert.deepEqual(staleInstalls(MARKETPLACE, {}), [])
})

const SCRIPT = fileURLToPath(new URL('./plugin-installs.mjs', import.meta.url))
const LISTED = JSON.parse(fs.readFileSync(new URL('../.claude-plugin/marketplace.json', import.meta.url), 'utf8'))

// Runs the command against an install record that holds these installs of lint-guard.
function runWith(t, ...copies) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'plugin-installs-'))
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }))
  const record = path.join(folder, 'installed_plugins.json')
  fs.writeFileSync(record, JSON.stringify(installs({ [`lint-guard@${LISTED.name}`]: copies })))
  return spawnSync(process.execPath, [SCRIPT, record], { encoding: 'utf8' })
}

test('the command exits 1 and prints the update line for a stale install', (t) => {
  const latest = LISTED.plugins.find((plugin) => plugin.name === 'lint-guard').version
  const run = runWith(t, at('0.0.1'))
  assert.equal(run.status, 1)
  assert.equal(
    run.stdout,
    `lint-guard 0.0.1 -> ${latest} (user): claude plugin update lint-guard@${LISTED.name}\n1 install(s) behind the marketplace.\n`,
  )
})

test('the command prints the line that removes a stale copy outside user scope, and says why', (t) => {
  const latest = LISTED.plugins.find((plugin) => plugin.name === 'lint-guard').version
  const run = runWith(t, at(latest), { ...at('0.0.1', 'project'), projectPath: '/work/app' })
  assert.equal(run.status, 1)
  assert.equal(
    run.stdout,
    [
      `lint-guard 0.0.1 -> ${latest} (project): claude plugin uninstall lint-guard@${LISTED.name} --scope project (run in /work/app)`,
      '1 install(s) behind the marketplace.',
      'A project or local install is a second copy: this repository installs at user scope only, so its line removes it.',
      '',
    ].join('\n'),
  )
})

test('the command exits 0 when every install matches', (t) => {
  const run = runWith(t, at(LISTED.plugins.find((plugin) => plugin.name === 'lint-guard').version))
  assert.equal(run.status, 0)
  assert.equal(run.stdout, 'Every install matches the marketplace.\n')
})

test('the command exits 0 and says so when there is no install record', () => {
  const run = spawnSync(process.execPath, [SCRIPT, path.join(os.tmpdir(), 'plugin-installs-missing.json')], { encoding: 'utf8' })
  assert.equal(run.status, 0)
  assert.match(run.stdout, /^No Claude Code install record at .*plugin-installs-missing\.json\n$/)
})

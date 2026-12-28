import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { after, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const NODE_MODULES = path.resolve(ROOT, '../../node_modules')
const { hooks } = JSON.parse(readFileSync(path.join(ROOT, 'hooks/hooks.json'), 'utf8'))

const scratch = mkdtempSync(path.join(tmpdir(), 'work-guards-'))
after(() => rmSync(scratch, { recursive: true, force: true }))

// A git hook sets GIT_DIR and the like; they would point the scratch repositories at this one.
const env = Object.fromEntries(
  Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_') && name !== 'CLAUDE_PROJECT_DIR'),
)

/** Runs every hook that hooks.json registers for this event and tool, as Claude Code would. */
function fire(event, toolName, toolInput) {
  const runs = hooks[event]
    .filter(({ matcher }) => new RegExp(`^(${matcher})$`).test(toolName))
    .flatMap((group) => group.hooks)
    .map(({ command }) =>
      spawnSync('bash', ['-c', command], {
        input: JSON.stringify({ tool_name: toolName, tool_input: toolInput }),
        encoding: 'utf8',
        env: { ...env, CLAUDE_PLUGIN_ROOT: ROOT },
      }),
    )
  return {
    ran: runs.length,
    status: Math.max(0, ...runs.map((run) => run.status)),
    stderr: runs.map((run) => run.stderr).join(''),
  }
}

describe('guardrails as a check on shell commands', () => {
  const bash = (command) => fire('PreToolUse', 'Bash', { command })

  for (const command of [
    'rm -rf /',
    'rm -rf ~',
    'cd x && rm -fr $HOME',
    'mkfs.ext4 /dev/sda1',
    'psql -c "DROP DATABASE app"',
  ]) {
    it(`to be a refusal of ${command}`, () => {
      const result = bash(command)
      assert.equal(result.status, 2)
      assert.match(result.stderr, /BLOCKED by guardrails hook/)
    })
  }

  for (const command of ['rm -rf ./node_modules', 'rm -rf .next && ls /', 'git push --force', 'git status']) {
    it(`to be silent about ${command}`, () => {
      assert.deepEqual(bash(command), { ran: 1, status: 0, stderr: '' })
    })
  }
})

describe('no-fable-subagent as a check on delegated work', () => {
  it('to be a refusal of a Fable subagent', () => {
    const result = fire('PreToolUse', 'Agent', { model: 'fable', prompt: 'review' })
    assert.equal(result.status, 2)
    assert.match(result.stderr, /Fable subagent blocked/)
  })

  it('to be a refusal of a workflow script that starts one', () => {
    const script = "agent('x', { model: 'claude-fable-5-2' })"
    assert.equal(fire('PreToolUse', 'Workflow', { script }).status, 2)
  })

  it('to be silent about another model whose prompt only names Fable', () => {
    const result = fire('PreToolUse', 'Agent', { model: 'opus', prompt: 'compare with fable' })
    assert.deepEqual(result, { ran: 1, status: 0, stderr: '' })
  })
})

describe('no-ctx-background as a check on Context Mode', () => {
  const tool = 'mcp__plugin_context-mode_context-mode__ctx_execute'

  it('to be a refusal of a detached run', () => {
    const result = fire('PreToolUse', tool, { code: 'sleep 9', background: true })
    assert.equal(result.status, 2)
    assert.match(result.stderr, /run_in_background/)
  })

  it('to be silent about a foreground run', () => {
    assert.deepEqual(fire('PreToolUse', tool, { code: 'ls' }), { ran: 1, status: 0, stderr: '' })
  })
})

describe('oracle-test-guard as a check on written tests', () => {
  const write = (file, content) => fire('PostToolUse', 'Write', { file_path: path.join(scratch, file), content })

  it('to be a report of a weak assertion with its line', () => {
    const result = write('a.test.ts', 'const a = 1\nexpect(a).toBeTruthy()\n') // oracle-ok: input for the guard
    assert.equal(result.status, 2)
    assert.match(result.stderr, /L2: toBeTruthy/)
  })

  for (const [name, file, content] of [
    ['an exact assertion', 'a.test.ts', 'expect(a).toBe(1)\n'],
    ['a line marked oracle-ok', 'a.test.ts', 'expect(a).toBeDefined() // oracle-ok: type probe\n'],
    ['product code', 'a.ts', 'x.toBeTruthy()\n'], // oracle-ok: input for the guard
  ]) {
    it(`to be silent about ${name}`, () => {
      assert.deepEqual(write(file, content), { ran: 2, status: 0, stderr: '' })
    })
  }
})

describe('format-code as a formatter of edited files', () => {
  function repo(name, { config, committed }) {
    const dir = path.join(scratch, name)
    const identity = ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid']
    const git = (...args) => execFileSync('git', ['-C', dir, ...identity, ...args], { env, stdio: 'pipe' })
    mkdirSync(dir)
    git('init', '-q')
    symlinkSync(NODE_MODULES, path.join(dir, 'node_modules'))
    if (config) writeFileSync(path.join(dir, '.prettierrc'), '{}\n')
    const file = path.join(dir, 'a.md')
    if (committed) {
      writeFileSync(file, committed)
      git('add', 'a.md')
      git('commit', '-q', '-m', 'base')
    }
    return file
  }

  function edit(file, text) {
    writeFileSync(file, text)
    const { status } = fire('PostToolUse', 'Edit', { file_path: file })
    return { status, text: readFileSync(file, 'utf8') }
  }

  it('to be formatted when the project configures prettier', () => {
    assert.deepEqual(edit(repo('configured', { config: true }), '* one\n'), { status: 0, text: '- one\n' })
  })

  it('to be left alone when the project does not', () => {
    assert.deepEqual(edit(repo('unconfigured', { config: false }), '* one\n'), { status: 0, text: '* one\n' })
  })

  it('to be left alone when the committed file was never formatted', () => {
    const file = repo('unformatted', { config: true, committed: '* one\n' })
    assert.deepEqual(edit(file, '* one\n* two\n'), { status: 0, text: '* one\n* two\n' })
  })
})

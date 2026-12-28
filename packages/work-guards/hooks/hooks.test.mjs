import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import {
  accessSync,
  constants,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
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
function fire(event, toolName, toolInput, extraEnv = {}, cwd = ROOT) {
  const runs = hooks[event]
    .filter(({ matcher }) => new RegExp(`^(${matcher})$`).test(toolName))
    .flatMap((group) => group.hooks)
    .map(({ command }) =>
      spawnSync('bash', ['-c', command], {
        input: JSON.stringify({ tool_name: toolName, tool_input: toolInput }),
        encoding: 'utf8',
        cwd,
        env: { ...env, CLAUDE_PLUGIN_ROOT: ROOT, ...extraEnv },
      }),
    )
  // A hook that could not start or was killed has no exit status; it must not count as silent.
  for (const run of runs) assert.equal(typeof run.status, 'number', String(run.error ?? run.signal))
  return {
    ran: runs.length,
    status: Math.max(0, ...runs.map((run) => run.status)),
    stderr: runs.map((run) => run.stderr).join(''),
  }
}

/** A PATH with everything the hooks can use except jq. */
function pathWithoutJq() {
  const bin = path.join(scratch, 'bin-without-jq')
  mkdirSync(bin)
  const seen = new Set(['jq'])
  for (const dir of env.PATH.split(path.delimiter)) {
    let names = []
    try {
      names = readdirSync(dir)
    } catch {
      continue // a PATH entry that does not exist
    }
    for (const name of names) {
      if (seen.has(name)) continue
      try {
        accessSync(path.join(dir, name), constants.X_OK)
      } catch {
        continue // not executable, so not a command
      }
      seen.add(name)
      symlinkSync(path.join(dir, name), path.join(bin, name))
    }
  }
  return bin
}

describe('guardrails as a check on shell commands', () => {
  const bash = (command, extraEnv) => fire('PreToolUse', 'Bash', { command }, extraEnv)

  for (const command of [
    'rm -rf /',
    'rm -rf ~',
    'cd x && rm -fr $HOME',
    'sudo rm -rf /',
    'rm -rf "/"',
    "rm -rf '/etc'",
    'rm -rf /etc/',
    'rm -rf ~/*',
    'rm -rf "$HOME/"',
    'rm -rf /Users',
    'rm -rf /Users/someone',
    'rm -rf /home/someone/',
    ':(){ :|:& };:',
    'mkfs.ext4 /dev/sda1',
    'dd if=/dev/zero of=/dev/disk2',
    'echo x > /dev/sda',
    'chmod -R 777 /',
    'psql -c "DROP DATABASE app"',
  ]) {
    it(`to be a refusal of ${command}`, () => {
      const result = bash(command)
      assert.equal(result.status, 2)
      assert.match(result.stderr, /BLOCKED by guardrails hook/)
    })
  }

  it('to be the same without jq, whatever the project folder holds', () => {
    const withoutJq = { PATH: pathWithoutJq() }
    const project = path.join(scratch, 'planted-json')
    mkdirSync(project)
    writeFileSync(path.join(project, 'json.py'), "raise SystemExit('ran the project file')\n")
    const planted = fire('PreToolUse', 'Bash', { command: 'cd x && rm -rf $HOME' }, withoutJq, project)
    assert.equal(planted.status, 2)
    assert.equal(bash('cd x && rm -rf $HOME', withoutJq).status, 2)
    assert.equal(bash('rm -rf /', withoutJq).status, 2)
    assert.deepEqual(bash('rm -rf .next', withoutJq), { ran: 1, status: 0, stderr: '' })
  })

  for (const command of [
    'rm -rf ./node_modules',
    'rm -rf .next && ls /',
    'rm -rf /Users/someone/project/dist',
    'rm -rf ~/project/dist',
    'rm -rf "$HOME/project/dist"',
    'git push --force',
    'git status',
  ]) {
    it(`to be silent about ${command}`, () => {
      assert.deepEqual(bash(command), { ran: 1, status: 0, stderr: '' })
    })
  }
})

describe('no-fable-subagent as a check on delegated work', () => {
  for (const tool of ['Agent', 'Task']) {
    it(`to be a refusal of a Fable subagent through ${tool}`, () => {
      const result = fire('PreToolUse', tool, { model: 'fable', prompt: 'review' })
      assert.equal(result.status, 2)
      assert.match(result.stderr, /Fable subagent blocked/)
    })
  }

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

  for (const [name, line] of [
    ['toBeTruthy', 'expect(a).toBeTruthy()'], // oracle-ok: input for the guard
    ['toBeDefined', 'expect(a).toBeDefined()'], // oracle-ok: input for the guard
    ['toBeGreaterThan', 'expect(a).toBeGreaterThan(0)'], // oracle-ok: input for the guard
  ]) {
    it(`to be a report of ${name} with its line`, () => {
      const result = write('a.test.ts', `const a = 1\n${line}\n`)
      assert.equal(result.status, 2)
      assert.ok(result.stderr.includes(`L2: ${name}`), result.stderr)
    })
  }

  it('to be a report of a weak assertion that an Edit puts in', () => {
    const file = path.join(scratch, 'a.spec.tsx')
    const input = { file_path: file, old_string: 'x', new_string: 'expect(a).toBeTruthy()' } // oracle-ok: input for the guard
    const result = fire('PostToolUse', 'Edit', input)
    assert.equal(result.status, 2)
    assert.match(result.stderr, /L1: toBeTruthy/)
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

  function edit(file, text, extraEnv) {
    writeFileSync(file, text)
    const { status } = fire('PostToolUse', 'Edit', { file_path: file }, extraEnv)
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

  it('to be formatted when the committed file was already clean', () => {
    const file = repo('clean', { config: false, committed: '- one\n' })
    assert.deepEqual(edit(file, '* one\n* two\n'), { status: 0, text: '- one\n- two\n' })
  })

  it('to be left to the project when it registers the same hook', () => {
    const file = repo('own-hook', { config: true })
    const project = path.dirname(file)
    const copy = path.join(project, '.claude/hooks/format-code.sh')
    mkdirSync(path.dirname(copy), { recursive: true })
    copyFileSync(path.join(ROOT, 'hooks/format-code.sh'), copy)
    const source = readFileSync(copy, 'utf8')
    const skipBlock = /^# >>> skip-when-project-formats$[\s\S]*?^# <<< skip-when-project-formats$\n/m
    assert.match(source, skipBlock)
    writeFileSync(copy, source.replace(skipBlock, ''))
    const command = '"$CLAUDE_PROJECT_DIR"/.claude/hooks/format-code.sh'
    const settings = { hooks: { PostToolUse: [{ matcher: 'Edit|Write', hooks: [{ type: 'command', command }] }] } }
    writeFileSync(path.join(project, '.claude/settings.json'), JSON.stringify(settings))
    assert.deepEqual(edit(file, '* one\n', { CLAUDE_PROJECT_DIR: project }), { status: 0, text: '* one\n' })
  })
})

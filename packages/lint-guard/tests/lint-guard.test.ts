import { expect, test } from 'claude-code/testing'

const DIFF_WITH_EVASION = [
  '+++ b/src/a.ts',
  '@@ -0,0 +3,1 @@',
  '+const bad = value as any',
].join('\n')

test('an Edit that adds an evasion is denied before the tool runs', async ($, on) => {
  on('tool.call', () => ({ result: 'tool ran' }))
  const result = await $.tool.call({
    tool: 'Edit',
    file_path: 'src/a.ts',
    old_string: 'const a = 1',
    new_string: '// eslint-disable-next-line no-console\nconst a = 1',
  })
  expect(result.deny).toContain('src/a.ts:1 eslint-disable')
})

test('a clean Edit reaches the tool', async ($, on) => {
  on('tool.call', () => ({ result: 'tool ran' }))
  // The post-edit lint reads the file; an edit that is not in it is skipped
  on('fs.read', () => ({ value: '' }))
  const result = await $.tool.call({
    tool: 'Edit',
    file_path: 'src/a.ts',
    old_string: 'const a = 1',
    new_string: 'const a = 2 as const',
  })
  expect(result).toEqual({ result: 'tool ran' })
})

test('git commit is denied when the diff adds an evasion', async ($, on) => {
  on('tool.call', () => ({ result: 'tool ran' }))
  on('process.run', () => ({ value: { exitCode: 0, stdout: DIFF_WITH_EVASION, stderr: '' } }))
  const result = await $.tool.call({ tool: 'Bash', command: 'git commit -m "feat: x"' })
  expect(result.deny).toContain('src/a.ts:3 as-any')
})

test('git commit passes when the diff is clean', async ($, on) => {
  on('tool.call', () => ({ result: 'tool ran' }))
  on('process.run', () => ({ value: { exitCode: 0, stdout: '', stderr: '' } }))
  const result = await $.tool.call({ tool: 'Bash', command: 'git commit -m "feat: x"' })
  expect(result).toEqual({ result: 'tool ran' })
})

// git quotes a non-ASCII path as octal UTF-8 bytes; the mod runtime has no Node `Buffer` to decode it.
const QUOTED_DOC_DIFF = [
  '+++ "b/src/__docs__/\\354\\225\\204\\355\\202\\244\\355\\205\\215\\354\\262\\230.md"',
  '@@ -0,0 +1,1 @@',
  '+# 문서',
].join('\n')
const QUOTED_CODE_DIFF = DIFF_WITH_EVASION.replace('+++ b/src/a.ts', '+++ "b/src/\\355\\225\\234\\352\\270\\200.ts"')

test('git commit passes when the clean diff has a git-quoted non-ASCII path', async ($, on) => {
  on('tool.call', () => ({ result: 'tool ran' }))
  on('process.run', () => ({ value: { exitCode: 0, stdout: QUOTED_DOC_DIFF, stderr: '' } }))
  const result = await $.tool.call({ tool: 'Bash', command: 'git commit -m "feat: x"' })
  expect(result).toEqual({ result: 'tool ran' })
})

test('git commit names the decoded path of an evasion in a git-quoted non-ASCII file', async ($, on) => {
  on('tool.call', () => ({ result: 'tool ran' }))
  on('process.run', () => ({ value: { exitCode: 0, stdout: QUOTED_CODE_DIFF, stderr: '' } }))
  const result = await $.tool.call({ tool: 'Bash', command: 'git commit -m "feat: x"' })
  expect(result.deny).toContain('src/한글.ts:3 as-any')
})

test('git commit is denied when the diff cannot be read', async ($, on) => {
  on('tool.call', () => ({ result: 'tool ran' }))
  on('process.run', () => ({ value: { exitCode: 128, stdout: '', stderr: 'fatal: broken' } }))
  const result = await $.tool.call({ tool: 'Bash', command: 'git commit -m "feat: x"' })
  expect(result.deny).toContain('fatal: broken')
})

test('git commit --no-verify is denied before the tool runs', async ($, on) => {
  on('tool.call', () => ({ result: 'tool ran' }))
  on('process.run', () => ({ value: { exitCode: 0, stdout: '', stderr: '' } }))
  const result = await $.tool.call({ tool: 'Bash', command: 'git commit --no-verify -m "feat: x"' })
  expect(result.deny).toContain('skips git hooks (no-verify)')
})

test('git push --no-verify is denied before the tool runs', async ($, on) => {
  on('tool.call', () => ({ result: 'tool ran' }))
  const result = await $.tool.call({ tool: 'Bash', command: 'git push --no-verify origin HEAD:main' })
  expect(result.deny).toContain('skips git hooks (no-verify)')
})

const FILE_AFTER_EDIT = ['const a = 1', 'if (a == 1) {}', 'const b = 2'].join('\n')
const EDIT = { tool: 'Edit', tool_use_id: 'toolu_1', file_path: '/repo/src/a.ts', old_string: 'x', new_string: 'if (a == 1) {}' }
const TOOL_RESULT = { ref: 1, result: { type: 'update' }, text: 'edited' }
const lintReport = (...messages: object[]) => JSON.stringify([{ filePath: '/repo/src/a.ts', messages }])

// The row the session stores for the call, which is what Claude reads.
const storedRow = async ($) => {
  const row = await $.session.append({
    message: { type: 'user', role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'edited' }] },
    door: 'tool-result',
    origin: { kind: 'tool', tool: 'Edit' },
    uuid: 'u1',
  })
  return row.message.content[0].content
}

const editWith = async ($, on, run: { exitCode: number; stdout: string; stderr: string }) => {
  on('tool.call', () => TOOL_RESULT)
  on('fs.read', () => ({ value: FILE_AFTER_EDIT }))
  on('process.run', () => ({ value: run }))
  await $.tool.call(EDIT)
  return storedRow($)
}

test('lint findings on the written lines reach the tool result Claude reads', async ($, on) => {
  const content = await editWith($, on, {
    exitCode: 1,
    stdout: lintReport(
      { ruleId: 'eqeqeq', severity: 2, message: 'Expected ===', line: 2, column: 7 },
      { ruleId: 'no-unused-vars', severity: 2, message: 'pre-existing', line: 3, column: 7 },
    ),
    stderr: '',
  })
  expect(content).toContain('edited')
  expect(content).toContain('src/a.ts:2:7 error Expected === (eqeqeq)')
  expect(content).not.toContain('pre-existing')
})

test('a clean lint leaves the tool result unchanged', async ($, on) => {
  expect(await editWith($, on, { exitCode: 0, stdout: '[]', stderr: '' })).toBe('edited')
})

// Several edits in one session: each gets the ESLint run at its position, and the row stored for it comes back.
const editsWith = async ($, on, runs: { exitCode: number; stdout: string; stderr: string }[]) => {
  let current = runs[0]
  on('tool.call', () => TOOL_RESULT)
  on('fs.read', () => ({ value: FILE_AFTER_EDIT }))
  on('process.run', () => ({ value: current }))
  const rows: string[] = []
  for (const run of runs) {
    current = run
    await $.tool.call(EDIT)
    rows.push(await storedRow($))
  }
  return rows
}

test('[R4] a project without ESLint is said once, then stays quiet', async ($, on) => {
  const run = { exitCode: 1, stdout: '', stderr: 'npm error could not determine executable to run' }
  const [first, second] = await editsWith($, on, [run, run])
  expect(first).toContain('no ESLint to run here (npm error could not determine executable to run)')
  expect(first).toContain('once per session')
  expect(second).toBe('edited')
})

test('an ESLint crash is reported instead of passing as clean', async ($, on) => {
  const content = await editWith($, on, { exitCode: 2, stdout: '', stderr: 'TypeError: boom' })
  expect(content).toContain('ESLint did not run (TypeError: boom)')
})

test('[R3] the same ESLint failure is reported once, a different one again', async ($, on) => {
  const crash = (reason: string) => ({ exitCode: 2, stdout: '', stderr: reason })
  const rows = await editsWith($, on, [crash('RangeError: twice'), crash('RangeError: twice'), crash('SyntaxError: other')])
  expect(rows[0]).toContain('ESLint did not run (RangeError: twice)')
  expect(rows[1]).toBe('edited')
  expect(rows[2]).toContain('ESLint did not run (SyntaxError: other)')
})

test('[R3] the reported reason is the line that names the failure, not the banner', async ($, on) => {
  const stderr = ['npm warn Unknown project config "always-auth".', '', 'Oops! Something went wrong! :(', '', 'ESLint: 10.11.0', '', 'Error: bad plugin'].join('\n')
  expect(await editWith($, on, { exitCode: 2, stdout: '', stderr })).toContain('ESLint did not run (Error: bad plugin)')
})

const NO_TSCONFIG = {
  ruleId: null,
  fatal: true,
  severity: 2,
  message: "Parsing error: project was set to `true` but couldn't find any tsconfig.json relative to '/repo/src/a.ts' within '/repo/src'.",
  line: 1,
  column: 1,
}

test('[R3] a typed-lint setup error names the setup once, not the edit every time', async ($, on) => {
  const run = { exitCode: 1, stdout: lintReport(NO_TSCONFIG), stderr: '' }
  const [first, second] = await editsWith($, on, [run, run])
  expect(first).toContain("typed lint cannot load this file (Parsing error: project was set to `true` but couldn't find any tsconfig.json")
  expect(first).toContain('once per session')
  expect(first).not.toContain('problem(s) on the lines you just wrote')
  expect(second).toBe('edited')
})

const UNRESOLVED = { ruleId: 'ts/no-unsafe-call', severity: 2, message: 'Unsafe call of a type that could not be resolved.', line: 2, column: 5 }

test('[R1] a finding that waits for a type to resolve leaves the tool result unchanged', async ($, on) => {
  expect(await editWith($, on, { exitCode: 1, stdout: lintReport(UNRESOLVED), stderr: '' })).toBe('edited')
})

test('[R1][R2] held-back and auto-fixable findings are counted beside the ones shown', async ($, on) => {
  const fixable = { ruleId: 'perfectionist/sort-imports', severity: 2, message: 'Expected "a" before "b"', line: 2, column: 1, fix: { range: [0, 1], text: '' } }
  const shown = { ruleId: 'eqeqeq', severity: 2, message: 'Expected ===', line: 2, column: 7 }
  const content = await editWith($, on, { exitCode: 1, stdout: lintReport(UNRESOLVED, fixable, shown), stderr: '' })
  expect(content).toContain('ESLint found 1 problem(s) on the lines you just wrote')
  expect(content).toContain('src/a.ts:2:7 error Expected === (eqeqeq)')
  expect(content).toContain('1 more that `eslint --fix` repairs')
  expect(content).toContain('1 more wait for types that do not resolve yet')
  expect(content).not.toContain('could not be resolved')
  expect(content).not.toContain('sort-imports')
})

const EVASION_LINE = DIFF_WITH_EVASION.split('\n')[2].slice(1)

// A commit in a folder the command names is checked in two steps. Before the call is allowed only the
// session folder is read, as for any commit. The named folder is read once the call is allowed and is
// about to run (tool.run): git runs there then anyway.
const OTHER_REPO_COMMIT = { tool: 'Bash', command: 'git -C /other/repo commit -m "feat: x"' }

test('[R5] a call that is not allowed runs git in the session folder only', async ($, on) => {
  on('tool.call', () => ({ result: 'tool ran' }))
  on('tool.check', () => ({ decision: 'deny', reason: 'the person said no' }))
  const seen: string[] = []
  on('process.run', ($, e) => {
    seen.push(e.argv.join(' '))
    return { value: { exitCode: 0, stdout: '', stderr: '' } }
  })
  const result = await $.tool.call(OTHER_REPO_COMMIT)
  expect(result).not.toEqual({ result: 'tool ran' })
  expect(seen).toEqual(['git diff HEAD -U0 --no-color'])
})

test('[R5] an allowed call reads the session folder first, then the named folder', async ($, on) => {
  on('tool.call', () => ({ result: 'tool ran' }))
  const seen: string[] = []
  on('process.run', ($, e) => {
    seen.push(e.argv.join(' '))
    return { value: { exitCode: 0, stdout: '', stderr: '' } }
  })
  expect(await $.tool.call(OTHER_REPO_COMMIT)).toEqual({ result: 'tool ran' })
  expect(seen).toEqual(['git diff HEAD -U0 --no-color', 'git -C /other/repo diff HEAD -U0 --no-color'])
})

test('[R5] an evasion in the session folder still denies a commit that names another folder', async ($, on) => {
  on('tool.call', () => ({ result: 'tool ran' }))
  on('process.run', () => ({ value: { exitCode: 0, stdout: DIFF_WITH_EVASION, stderr: '' } }))
  const result = await $.tool.call(OTHER_REPO_COMMIT)
  expect(result.deny).toContain('src/a.ts:3 as-any')
  // The command names another folder, so the denial says where the lines are.
  expect(result.deny).toContain('In the session folder')
})

// A folder the command only knows once it runs cannot be read first, so the commit is refused and
// Claude is told the spelling that can be: no git runs for it.
test('[R5] a commit whose folder is only known once it runs is denied before any git runs', async ($, on) => {
  on('tool.call', () => ({ result: 'tool ran' }))
  const seen: string[] = []
  on('process.run', ($, e) => {
    seen.push(e.argv.join(' '))
    return { value: { exitCode: 0, stdout: '', stderr: '' } }
  })
  for (const command of [
    'cd "$REPO" && git commit -m "feat: x"',
    // The shell skips this `cd`, so the commit may run here or there.
    'false && cd /other/repo; git commit -m "feat: x"',
    'if cd /other/repo; then git commit -m "feat: x"; fi',
    "bash <<'EOF'\ncd /other/repo && git commit -m x\nEOF",
    // git commits from another index than the one the guard would read.
    'GIT_INDEX_FILE=/tmp/index git commit -m "feat: x"',
    // `sh` sends this move to the background.
    'cd /other/repo &>/dev/null && git commit -m "feat: x"',
    // A substitution runs its commit in a folder it computes.
    'out="$(cd "$REPO" && git commit -m x)"',
  ]) {
    const result = await $.tool.call({ tool: 'Bash', command })
    expect(result.deny).toContain('cannot tell which folder this commit runs in')
    expect(result.deny).toContain('git -C <path> commit')
  }
  expect(seen).toEqual([])
})

test('[R5] a folder under ~ is not known without a home folder', async ($, on) => {
  on('tool.call', () => ({ result: 'tool ran' }))
  on('env.get', () => ({ value: undefined }))
  on('process.run', () => ({ value: { exitCode: 0, stdout: '', stderr: '' } }))
  const result = await $.tool.call({ tool: 'Bash', command: 'cd ~/work/repo && git commit -m "feat: x"' })
  expect(result.deny).toContain('cannot tell which folder this commit runs in')
})

test('[R5] once allowed, every folder the command commits in is read', async ($, on) => {
  on('tool.run', () => ({ result: 'tool ran' }))
  const seen: string[] = []
  on('process.run', ($, e) => {
    seen.push(e.argv.join(' '))
    return { value: { exitCode: 0, stdout: e.argv.includes('/b') ? DIFF_WITH_EVASION : '', stderr: '' } }
  })
  const result = await $.tool.run({ tool: 'Bash', command: 'git -C /a commit -m "feat: a" && git -C /b commit -m "feat: b"' })
  expect(result.deny).toContain('In /b')
  expect(result.deny).toContain('src/a.ts:3 as-any')
  expect(seen).toEqual(['git -C /a diff HEAD -U0 --no-color', 'git -C /b diff HEAD -U0 --no-color'])
})

test('[R5] a commit inside a quoted command substitution has its folder read', async ($, on) => {
  on('tool.run', () => ({ result: 'tool ran' }))
  const seen: string[] = []
  on('process.run', ($, e) => {
    seen.push(e.argv.join(' '))
    return { value: { exitCode: 0, stdout: DIFF_WITH_EVASION, stderr: '' } }
  })
  const result = await $.tool.run({ tool: 'Bash', command: 'out="$(cd /other/repo && git commit -m x 2>&1)"' })
  expect(result.deny).toContain('In /other/repo')
  expect(seen).toEqual(['git -C /other/repo diff HEAD -U0 --no-color'])
})

const NOT_A_REPOSITORY = { exitCode: 128, stdout: '', stderr: 'fatal: not a git repository' }

test('[R5] a session folder that is not a repository does not block a commit in a named folder', async ($, on) => {
  on('tool.call', () => ({ result: 'tool ran' }))
  on('process.run', ($, e) => ({
    value: e.argv.includes('/other/repo') ? { exitCode: 0, stdout: '', stderr: '' } : NOT_A_REPOSITORY,
  }))
  expect(await $.tool.call(OTHER_REPO_COMMIT)).toEqual({ result: 'tool ran' })
})

test('[R5] a session folder that is not a repository still blocks a commit that names no folder', async ($, on) => {
  on('tool.call', () => ({ result: 'tool ran' }))
  on('process.run', () => ({ value: NOT_A_REPOSITORY }))
  const result = await $.tool.call({ tool: 'Bash', command: 'git commit -m "feat: x"' })
  expect(result.deny).toContain('cannot inspect the diff before commit (fatal: not a git repository)')
})

test('[R5] a session repository whose diff cannot be read denies even with a named folder', async ($, on) => {
  on('tool.call', () => ({ result: 'tool ran' }))
  on('process.run', ($, e) => ({
    value: e.argv.includes('rev-parse') ? { exitCode: 0, stdout: 'true\n', stderr: '' } : { exitCode: 128, stdout: '', stderr: 'fatal: bad index' },
  }))
  const result = await $.tool.call(OTHER_REPO_COMMIT)
  expect(result.deny).toContain('cannot inspect the diff in the session folder before commit (fatal: bad index)')
})

test('[R5] once allowed, the diff is read from the folder the commit runs in', async ($, on) => {
  on('tool.run', () => ({ result: 'tool ran' }))
  const seen: string[] = []
  on('process.run', ($, e) => {
    seen.push(e.argv.join(' '))
    return { value: { exitCode: 0, stdout: e.argv.includes('/other/repo') ? DIFF_WITH_EVASION : '', stderr: '' } }
  })
  const result = await $.tool.run(OTHER_REPO_COMMIT)
  expect(result.deny).toContain('src/a.ts:3 as-any')
  expect(seen).toEqual(['git -C /other/repo diff HEAD -U0 --no-color'])
})

test('[R5] once allowed, a clean named folder lets the commit run', async ($, on) => {
  on('tool.run', () => ({ result: 'tool ran' }))
  on('process.run', () => ({ value: { exitCode: 0, stdout: '', stderr: '' } }))
  expect(await $.tool.run(OTHER_REPO_COMMIT)).toEqual({ result: 'tool ran' })
})

test('[R5] once allowed, a named folder git cannot read denies the commit', async ($, on) => {
  on('tool.run', () => ({ result: 'tool ran' }))
  on('process.run', () => ({ value: NOT_A_REPOSITORY }))
  const result = await $.tool.run(OTHER_REPO_COMMIT)
  expect(result.deny).toContain('cannot inspect the diff in /other/repo before commit (fatal: not a git repository)')
})

test('[R5] once allowed, untracked files are read from the named folder', async ($, on) => {
  on('tool.run', () => ({ result: 'tool ran' }))
  on('process.run', ($, e) => {
    const listsThere = e.argv.includes('/other/repo') && e.argv.includes('ls-files')
    return { value: { exitCode: 0, stdout: listsThere ? 'src/new.ts\0' : '', stderr: '' } }
  })
  on('fs.read', ($, e) => ({ value: e.path === '/other/repo/src/new.ts' ? EVASION_LINE : '' }))
  const result = await $.tool.run({ tool: 'Bash', command: 'cd /other/repo && git add . && git commit -m "feat: x"' })
  expect(result.deny).toContain('src/new.ts:1 as-any')
})

test('[R5] once allowed, a folder under ~ is read from the home folder', async ($, on) => {
  on('tool.run', () => ({ result: 'tool ran' }))
  on('env.get', () => ({ value: '/Users/u' }))
  on('process.run', ($, e) => ({
    value: { exitCode: 0, stdout: e.argv.includes('/Users/u/work/repo') ? DIFF_WITH_EVASION : '', stderr: '' },
  }))
  const result = await $.tool.run({ tool: 'Bash', command: 'cd ~/work/repo && git commit -m "feat: x"' })
  expect(result.deny).toContain('src/a.ts:3 as-any')
})

test('[R5] once allowed, a commit in the session folder and other commands run git no more', async ($, on) => {
  on('tool.run', () => ({ result: 'tool ran' }))
  const seen: string[] = []
  on('process.run', ($, e) => {
    seen.push(e.argv.join(' '))
    return { value: { exitCode: 0, stdout: DIFF_WITH_EVASION, stderr: '' } }
  })
  expect(await $.tool.run({ tool: 'Bash', command: 'git commit -m "feat: x"' })).toEqual({ result: 'tool ran' })
  expect(await $.tool.run({ tool: 'Bash', command: 'git -C /other/repo status' })).toEqual({ result: 'tool ran' })
  expect(seen).toEqual([])
})

test('[R5] a commit in the session folder reads its diff as before', async ($, on) => {
  on('tool.call', () => ({ result: 'tool ran' }))
  const seen: string[] = []
  on('process.run', ($, e) => {
    seen.push(e.argv.join(' '))
    return { value: { exitCode: 0, stdout: '', stderr: '' } }
  })
  const result = await $.tool.call({ tool: 'Bash', command: 'git commit -m "feat: x"' })
  expect(result).toEqual({ result: 'tool ran' })
  expect(seen).toEqual(['git diff HEAD -U0 --no-color'])
})

test('no lint runs when the edit is not in the file', async ($, on) => {
  on('tool.call', () => TOOL_RESULT)
  on('fs.read', () => ({ value: 'unrelated' }))
  await $.tool.call(EDIT)
  expect(await storedRow($)).toBe('edited')
})

test('[R3] a lint that cannot start is reported once', async ($, on) => {
  on('tool.call', () => TOOL_RESULT)
  on('fs.read', () => ({ value: FILE_AFTER_EDIT }))
  on('process.run', () => {
    throw new Error('spawn sh ENOENT')
  })
  await $.tool.call(EDIT)
  const first = await storedRow($)
  expect(first).toContain('lint feedback failed (')
  expect(first).toContain('once per session')
  await $.tool.call(EDIT)
  expect(await storedRow($)).toBe('edited')
})

test('a note is delivered once, to its own tool call only', async ($, on) => {
  const run = { exitCode: 1, stdout: lintReport({ ruleId: 'eqeqeq', severity: 2, message: 'm', line: 2, column: 1 }), stderr: '' }
  expect(await editWith($, on, run)).toContain('eqeqeq')
  expect(await storedRow($)).toBe('edited')
})

test('waitForTimeout in a spec file is denied', async ($, on) => {
  on('tool.call', () => ({ result: 'tool ran' }))
  const denied = await $.tool.call({
    tool: 'Write',
    file_path: 'e2e/a.spec.ts',
    content: 'await page.waitForTimeout(500)',
  })
  expect(denied.deny).toContain('wait-for-timeout')
})

test('a clock wait in a test reaches the tool result Claude reads as a hint', async ($, on) => {
  on('tool.call', () => TOOL_RESULT)
  on('fs.read', () => ({ value: 'unrelated' }))
  await $.tool.call({
    tool: 'Edit',
    tool_use_id: 'toolu_1',
    file_path: '/repo/src/a.test.tsx',
    old_string: 'x',
    new_string: 'await waitFor(() => expect(x).toBe(1))',
  })
  const content = await storedRow($)
  expect(content).toContain('edited')
  expect(content).toContain('(wait-for) in /repo/src/a.test.tsx')
})

test('git add && git commit also scans untracked files', async ($, on) => {
  on('tool.call', () => ({ result: 'tool ran' }))
  on('process.run', ($, e) => {
    const argv = e.argv.join(' ')
    if (argv.startsWith('git ls-files')) return { value: { exitCode: 0, stdout: 'src/new.ts\0notes.md\0', stderr: '' } }
    return { value: { exitCode: 0, stdout: '', stderr: '' } }
  })
  on('fs.read', () => ({ value: 'const ok = 1\nconst bad = value as any\n' }))
  const result = await $.tool.call({ tool: 'Bash', command: 'git add . && git commit -m "feat: x"' })
  expect(result.deny).toContain('src/new.ts:2 as-any')
})

test('untracked files are not read when the commit does not stage them', async ($, on) => {
  on('tool.call', () => ({ result: 'tool ran' }))
  on('process.run', () => ({ value: { exitCode: 0, stdout: '', stderr: '' } }))
  const result = await $.tool.call({ tool: 'Bash', command: 'git commit -m "feat: x"' })
  expect(result).toEqual({ result: 'tool ran' })
})

test('a commit that stages more untracked code files than the scan reads is denied', async ($, on) => {
  on('tool.call', () => ({ result: 'tool ran' }))
  const names = Array.from({ length: 201 }, (_, i) => `src/f${i}.ts`).join('\0')
  on('process.run', ($, e) => ({
    value: { exitCode: 0, stdout: e.argv.includes('ls-files') ? names : '', stderr: '' },
  }))
  on('fs.read', () => ({ value: 'const ok = 1' }))
  const result = await $.tool.call({ tool: 'Bash', command: 'git add -A && git commit -m x' })
  expect(result.deny).toContain('untracked')
})

test('untracked paths are read NUL-separated, so unusual names are not mangled', async ($, on) => {
  on('tool.call', () => ({ result: 'tool ran' }))
  on('process.run', ($, e) => ({
    value: { exitCode: 0, stdout: e.argv.includes('ls-files') ? 'src/é ü.ts\0' : '', stderr: '' },
  }))
  on('fs.read', ($, e) => ({ value: e.path.endsWith('src/é ü.ts') ? 'const bad = x as any' : '' }))
  const result = await $.tool.call({ tool: 'Bash', command: 'git add -A && git commit -m x' })
  expect(result.deny).toContain('as-any')
})

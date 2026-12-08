import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  addedLines,
  evasionsInDiff,
  evasionsInToolCall,
  hookBypass,
  isGitCommit,
  parseDiff,
  weakeningReason,
} from './detect.js'

const ids = (hits) => hits.map((hit) => hit.id).sort()

test('addedLines ignores lines the edit did not add', () => {
  assert.deepEqual(addedLines('a\nb', 'a\nc\nb'), ['c'])
  assert.deepEqual(addedLines('x', 'x\nx'), ['x'])
  assert.deepEqual(addedLines(undefined, 'a'), ['a'])
})

test('Edit that adds each evasion is reported', () => {
  const cases = {
    'eslint-disable': '// eslint-disable-next-line no-console -- reason',
    'ts-ignore': '// @ts-ignore',
    'as-any': 'const a = b as any',
    'as-unknown-as': 'const a = b as unknown as Foo',
    'void-promise': '  void save()',
    'test-skip': "it.skip('x', () => {})",
  }
  for (const [id, line] of Object.entries(cases)) {
    const hits = evasionsInToolCall({ tool: 'Edit', file_path: 'src/a.ts', old_string: '', new_string: line })
    assert.deepEqual(ids(hits), [id], id)
  }
})

test('pre-existing evasion that the edit keeps is not blamed', () => {
  const kept = '// eslint-disable-next-line x -- old'
  const hits = evasionsInToolCall({
    tool: 'Edit',
    file_path: 'src/a.ts',
    old_string: kept,
    new_string: `${kept}\nconst ok = 1`,
  })
  assert.deepEqual(hits, [])
})

test('safe code and non-code files pass', () => {
  assert.deepEqual(evasionsInToolCall({ tool: 'Write', file_path: 'a.ts', content: 'void 0\nconst a = 1 as const' }), [])
  assert.deepEqual(evasionsInToolCall({ tool: 'Write', file_path: 'README.md', content: 'use eslint-disable never' }), [])
  assert.deepEqual(evasionsInToolCall({ tool: 'Read', file_path: 'a.ts' }), [])
})

test('Write and MultiEdit are scanned', () => {
  assert.deepEqual(ids(evasionsInToolCall({ tool: 'Write', file_path: 'a.tsx', content: 'x as any' })), ['as-any'])
  const multi = { tool: 'MultiEdit', file_path: 'a.ts', edits: [{ old_string: 'a', new_string: '// @ts-nocheck' }] }
  assert.deepEqual(ids(evasionsInToolCall(multi)), ['ts-ignore'])
})

test('diff scan reports file and new-file line number', () => {
  const diff = [
    'diff --git a/src/a.ts b/src/a.ts',
    '--- a/src/a.ts',
    '+++ b/src/a.ts',
    '@@ -1,0 +10,2 @@',
    '+const ok = 1',
    '+const bad = x as any',
    'diff --git a/README.md b/README.md',
    '--- a/README.md',
    '+++ b/README.md',
    '@@ -1,0 +1,1 @@',
    '+eslint-disable in docs',
    'diff --git a/gone.ts b/gone.ts',
    '--- a/gone.ts',
    '+++ /dev/null',
    '@@ -1,1 +0,0 @@',
    '-as any',
  ].join('\n')
  assert.equal(parseDiff(diff).length, 2)
  const hits = evasionsInDiff(diff)
  assert.deepEqual(hits.map((hit) => [hit.file, hit.line, hit.id]), [['src/a.ts', 11, 'as-any']])
})

test('git commit detection', () => {
  assert.equal(isGitCommit('git commit -m x'), true)
  assert.equal(isGitCommit('git add . && git commit -am x'), true)
  assert.equal(isGitCommit('git -C repo commit -m x'), true)
  assert.equal(isGitCommit('echo "git commit"'), false)
  assert.equal(isGitCommit('git log --oneline'), false)
})

test('git hook bypasses are named, and are not a weakening to ask about', () => {
  for (const [command, id] of [
    ['git commit --no-verify -m x', 'no-verify'],
    ['git push --no-verify', 'no-verify'],
    ['git commit -nm x', 'commit-n'],
    ['HUSKY=0 git commit -m x', 'husky-off'],
    ['SKIP=lint git commit -m x', 'skip-hooks'],
    ['git config core.hooksPath /dev/null', 'hooks-path'],
  ]) {
    assert.equal(hookBypass(command), id, command)
    assert.equal(weakeningReason({ tool: 'Bash', command }), null, command)
  }
  assert.equal(hookBypass('git push -n'), null)
  assert.equal(hookBypass('git commit -m "fix: x"'), null)
})

test('weakening: lint configuration edits that loosen a gate', () => {
  const edit = (file_path, old_string, new_string) => ({ tool: 'Edit', file_path, old_string, new_string })
  for (const call of [
    edit('/r/eslint.config.mjs', "'eqeqeq': 'error',", "'eqeqeq': 'off',"),
    edit('/r/eslint.config.mjs', 'rules: {', "rules: {\n  'no-console': 'warn',"),
    edit('/r/eslint.config.mjs', 'export default [', "export default [\n  { ignores: ['src/legacy/**'] },"),
    edit('/r/eslint.config.mjs', "rules: {\n  'eqeqeq': 'error',", 'rules: {'),
    edit('/r/eslint.config.mjs', 'rules: {', "rules: {\n  '@typescript-eslint/no-explicit-any': ['error', { ignoreRestArgs: true }],"),
    edit('/r/eslint.config.mjs', 'rules: {', "rules: {\n  'no-console': ['error', { allow: ['warn'] }],"),
    edit('/r/eslint.config.mjs', 'rules: {', "rules: {\n  'max-lines': ['error', { max: 900, skipComments: true }],"),
    edit('/r/vitest.config.ts', 'test: {', "test: {\n  exclude: ['src/slow/**'],"),
    edit('/r/.husky/pre-push', 'npm test', 'npm test || true'),
    edit('/r/.husky/pre-push', 'npm run lint\nnpm test', 'npm test'),
  ]) {
    assert.ok(weakeningReason(call), `${call.file_path}: ${call.new_string}`)
  }
  assert.ok(weakeningReason({ tool: 'Bash', command: "sed -i 's/error/off/' eslint.config.mjs" }))
  assert.equal(weakeningReason({ tool: 'Bash', command: 'cat eslint.config.mjs' }), null)
  assert.equal(weakeningReason(edit('src/a.ts', 'a', 'b')), null)
})

test('weakening: lint configuration edits that only add or tighten checks pass', () => {
  const edit = (file_path, old_string, new_string) => ({ tool: 'Edit', file_path, old_string, new_string })
  for (const call of [
    edit('/r/eslint.config.mjs', 'rules: {', "rules: {\n  'eqeqeq': 'error',"),
    edit('/r/eslint.config.mjs', "'no-console': 'warn',", "'no-console': 'error',"),
    edit('/r/eslint.config.mjs', "  { ignores: ['src/legacy/**'] },\n]", ']'),
    edit('/r/.husky/pre-push', 'npm test', 'npm run lint\nnpm test'),
    edit('/r/vitest.config.ts', '  },\n})', "    setupFiles: ['./setup.ts'],\n  },\n})"),
  ]) {
    assert.equal(weakeningReason(call), null, `${call.file_path}: ${call.new_string}`)
  }
})

test('weakening: a Write of lint configuration is compared with the file it replaces', () => {
  const write = (content) => ({ tool: 'Write', file_path: '/r/.husky/pre-push', content })
  assert.equal(weakeningReason(write('npm test'), ''), null)
  assert.equal(weakeningReason(write('npm run lint\nnpm test'), 'npm test'), null)
  assert.ok(weakeningReason(write('npm test'), 'npm run lint\nnpm test'))
  assert.ok(weakeningReason(write('exit 0'), ''))
  // An existing file that could not be read may be losing checks the guard cannot see.
  assert.ok(weakeningReason(write('npm test')))
})

test('weakening: tsconfig only when it loosens checking', () => {
  const edit = (new_string) => ({ tool: 'Edit', file_path: '/r/tsconfig.json', old_string: '', new_string })
  assert.ok(weakeningReason(edit('"strict": false')))
  assert.ok(weakeningReason(edit('"exclude": ["src"]')))
  assert.equal(weakeningReason(edit('"paths": { "@/*": ["./src/*"] }')), null)
})

test('test files: waitForTimeout is denied, other waits ask', async () => {
  const { slowTestReason } = await import('./detect.js')
  const write = (file_path, content) => ({ tool: 'Write', file_path, content })
  assert.deepEqual(ids(evasionsInToolCall(write('e2e/a.spec.ts', 'await page.waitForTimeout(500)'))), ['wait-for-timeout'])
  assert.deepEqual(evasionsInToolCall(write('src/a.ts', 'await page.waitForTimeout(500)')), [])
  for (const line of [
    'await waitFor(() => expect(x).toBe(1))',
    'await waitForElementToBeRemoved(el)',
    "await page.waitForLoadState('networkidle')",
    'await new Promise((r) => setTimeout(r, 10))',
    'vi.setConfig({ testTimeout: 60000 })',
    'await expect.poll(() => n).toBe(1)',
  ]) {
    assert.ok(slowTestReason(write('src/a.test.tsx', line)), line)
  }
  for (const line of ["await screen.findByText('x')", 'await page.waitForResponse(/api/)', 'await user.click(b)']) {
    assert.equal(slowTestReason(write('src/a.test.tsx', line)), null, line)
  }
  assert.equal(slowTestReason(write('src/a.tsx', 'await waitFor(() => 1)')), null)
})

test('commit diff denies waitForTimeout in test files only', () => {
  const diff = (path) => [`+++ b/${path}`, '@@ -0,0 +1,1 @@', '+await page.waitForTimeout(1)'].join('\n')
  assert.deepEqual(ids(evasionsInDiff(diff('e2e/a.spec.ts'))), ['wait-for-timeout'])
  assert.deepEqual(evasionsInDiff(diff('src/a.ts')), [])
})

// Bypasses found by auditing the guards with hostile input.
test('a TypeScript assertion split across lines is still reported', () => {
  const edit = (new_string) => ({ tool: 'Edit', file_path: 'src/a.ts', old_string: '', new_string })
  assert.deepEqual(ids(evasionsInToolCall(edit('const a = b as\n  any'))), ['as-any'])
  assert.deepEqual(ids(evasionsInToolCall(edit('const a = b as unknown\n  as Foo'))), ['as-unknown-as'])
  assert.equal(evasionsInToolCall(edit('const a = b as\n  const'))?.length, 0)
})

test('skipped or focused tests are reported through describe, test and fixme chains', () => {
  const line = (text) => evasionsInToolCall({ tool: 'Write', file_path: 'src/a.test.ts', content: text })
  for (const text of ['test.describe.only("x", () => {})', 'describe.skip.each([1])("x", () => {})', 'test.fixme("x", () => {})', 'it.concurrent.skip("x", () => {})', 'test.skip(isCI, "why")']) {
    assert.ok(line(text).some((hit) => hit.id === 'test-skip'), text)
  }
  assert.equal(line('it("skips nothing", () => {})').length, 0)
})

test('extensions match regardless of case', () => {
  assert.deepEqual(ids(evasionsInToolCall({ tool: 'Write', file_path: 'src/A.TS', content: 'x as any' })), ['as-any'])
})

test('git commit is recognised behind wrappers, subshells and bash -c', () => {
  for (const command of [
    'env FOO=1 git commit -m x',
    'FOO=1 git commit -m x',
    'time git commit -m x',
    'command git commit -m x',
    'sudo -E git commit -m x',
    '(cd repo && git commit -m x)',
    'bash -c "git commit -m x"',
    "sh -c 'git add . && git commit -m x'",
    'git --no-pager commit -m x',
    'git -c user.name=a commit -m x',
    'echo hi\ngit commit -m x',
  ]) {
    assert.equal(isGitCommit(command), true, command)
  }
  for (const command of ['git log --grep=commit', 'echo "git commit"', 'git status', 'npm run commit']) {
    assert.equal(isGitCommit(command), false, command)
  }
})

test('git hook bypasses survive abbreviation and -c core.hooksPath', () => {
  for (const command of [
    'git commit --no-verif -m x',
    'git commit --no-ve -m x',
    'git -c core.hooksPath=/dev/null commit -m x',
    'git commit -m x --no-verify',
  ]) {
    assert.notEqual(hookBypass(command), null, command)
  }
})

test('a commit that stages in the same command also scans untracked files', async () => {
  const { stagesInSameCommand } = await import('./detect.js')
  assert.equal(stagesInSameCommand('git add . && git commit -m x'), true)
  assert.equal(stagesInSameCommand('git add -A; git commit -m x'), true)
  assert.equal(stagesInSameCommand('git commit -m x'), false)
  assert.equal(stagesInSameCommand('git commit -am x'), false)
})

test('diff paths that git quotes are decoded, not skipped', () => {
  const diff = (target) => [`+++ ${target}`, '@@ -0,0 +1,1 @@', '+const bad = x as any'].join('\n')
  for (const [target, path] of [
    ['"b/\\303\\251.ts"', 'é.ts'],
    ['"b/with\\ttab.ts"', 'with\ttab.ts'],
    ['"b/quo\\"te.ts"', 'quo"te.ts'],
    ['b/my file.ts\t', 'my file.ts'],
  ]) {
    assert.deepEqual(evasionsInDiff(diff(target)).map((hit) => hit.file), [path], target)
  }
})

test('added lines that look like diff headers do not redirect the scan', () => {
  // The first added line is `++ b/README.md`, which a diff shows as `+++ b/README.md`.
  const diff = [
    '+++ b/src/a.ts',
    '@@ -0,0 +1,3 @@',
    '+++ b/README.md',
    '++@@ -0,0 +1 @@',
    '+const bad = x as any',
  ].join('\n')
  const hits = evasionsInDiff(diff)
  assert.deepEqual(hits.map((hit) => [hit.file, hit.line, hit.id]), [['src/a.ts', 3, 'as-any']])
  assert.deepEqual(parseDiff(diff).map((file) => file.path), ['src/a.ts'])
})

test('hunk counts keep removed lines and a /dev/null look-alike inside their hunk', () => {
  const diff = [
    '+++ b/src/a.ts',
    '@@ -4,2 +4,2 @@',
    '-old one',
    '-old two',
    '+++ /dev/null',
    '+const bad = x as any',
  ].join('\n')
  assert.deepEqual(evasionsInDiff(diff).map((hit) => [hit.file, hit.line]), [['src/a.ts', 5]])
})

// Where the commits of a command run, as one list: 'session' for the session folder, each folder the
// command names, and 'unknown' when a folder is only known once the command runs.
const SESSION = 'session'
const UNKNOWN = 'unknown'
async function commitsOf(command) {
  const { commitFolders } = await import('./detect.js')
  const { named, session, unknown } = commitFolders(command)
  return [...(session ? [SESSION] : []), ...named, ...(unknown ? [UNKNOWN] : [])]
}

test('[R5] commitFolders names the folder the commit runs in', async () => {
  for (const [command, folders] of [
    ['git commit -m x', [SESSION]],
    ['git -C /other/repo commit -m x', ['/other/repo']],
    ['git -C "/other repo" commit -m x', ['/other repo']],
    ["git -C '/other repo' commit -m x", ['/other repo']],
    ['FOO=1 git -C /other/repo commit -m x', ['/other/repo']],
    ['cd /other/repo && git commit -m x', ['/other/repo']],
    ['cd /other/repo; git add . && git commit -m x', ['/other/repo']],
    ['pushd /other/repo && git commit -m x', ['/other/repo']],
    ['cd ~/work/repo && git commit -m x', ['~/work/repo']],
    ["sh -c 'cd /other/repo && git commit -m x'", ['/other/repo']],
    // A relative move is taken from the folder before it; an absolute one replaces it.
    ['cd /other && cd repo && git commit -m x', ['/other/repo']],
    ['cd /other && git -C repo commit -m x', ['/other/repo']],
    ['cd /first && cd /second && git commit -m x', ['/second']],
    ['(cd packages/app && git commit -m x)', ['packages/app']],
  ]) {
    assert.deepEqual(await commitsOf(command), folders, command)
  }
})

test('[R5] commitFolders ignores a move that does not reach the commit', async () => {
  for (const command of [
    // The subshell ends before the commit, so the commit runs in the session folder.
    '(cd /other/repo && git status); git commit -m x',
    // `-C` of another git command.
    'git -C /other/repo log --oneline; git commit -m x',
    // Text inside the commit message.
    'git commit -m "cd /elsewhere first"',
  ]) {
    assert.deepEqual(await commitsOf(command), [SESSION], command)
  }
  assert.deepEqual(await commitsOf('git log --oneline'), [])
})

test('[R5] commitFolders names every commit of a command', async () => {
  for (const [command, folders] of [
    ['git commit -m a; cd /b && git commit -m b', [SESSION, '/b']],
    ['git -C /a commit -m a && git -C /b commit -m b', ['/a', '/b']],
    ['cd /a && git commit -m a && git commit --amend --no-edit', ['/a']],
    ["cd /a && git commit -m a; sh -c 'cd /b && git commit -m b'; git commit -m c", ['/a', '/b']],
  ]) {
    assert.deepEqual(await commitsOf(command), folders, command)
  }
})

test('[R5] commitFolders says so when a folder is only known once the command runs', async () => {
  for (const command of [
    'cd "$REPO" && git commit -m x',
    'git -C $REPO commit -m x',
    'cd `git rev-parse --show-toplevel` && git commit -m x',
    'cd $(git rev-parse --show-toplevel) && git commit -m x',
    // Another user's home needs the user database.
    'cd ~other/repo && git commit -m x',
    'cd /other/repo && cd - && git commit -m x',
    'pushd /other/repo && popd && git commit -m x',
  ]) {
    assert.deepEqual(await commitsOf(command), [UNKNOWN], command)
  }
  // The commit before the move is still known.
  assert.deepEqual(await commitsOf('git commit -m a; cd "$REPO" && git commit -m b'), [SESSION, UNKNOWN])
})

test('[R5] commitFolders reads quotes as the shell does', async () => {
  for (const [command, folders] of [
    // A separator inside quotes does not start a command.
    ['echo "done; cd /elsewhere" && git commit -m x', [SESSION]],
    ['cd /other/repo && git commit -m "fix (cd /elsewhere) && more"', ['/other/repo']],
    // Single quotes keep `$` literal, so the folder is known.
    ["cd '/odd/$name' && git commit -m x", ['/odd/$name']],
    ['cd /other\\ repo && git commit -m x', ['/other repo']],
    // A substitution elsewhere in the command leaves the folder known.
    ['echo $(date) && cd /other/repo && git commit -m x', ['/other/repo']],
    ['cd /other/repo && git commit -m "$(cat <<\'EOF\'\nfeat: x\nEOF\n)"', ['/other/repo']],
  ]) {
    assert.deepEqual(await commitsOf(command), folders, command)
  }
})

test('[R5] commitFolders does not read a comment or a here-document as commands', async () => {
  for (const [command, folders] of [
    // The rest of the line after `#` never runs.
    [': # note ; cd /elsewhere\ngit commit -m x', [SESSION]],
    ['# cd /elsewhere\ncd /other/repo && git commit -m x', ['/other/repo']],
    // `#` inside a word is not a comment.
    ['cd /other/repo#1 && git commit -m x', ['/other/repo#1']],
    // A here-document's lines are text for the command above them, and the walk goes on after them.
    ["cat > notes.txt <<'EOF'\nbuild; then deploy /srv/app\nEOF\ngit add . && git commit -m x", [SESSION]],
    ['cat <<EOF\nbuild; then deploy /srv/app\nEOF\ncd /other/repo && git commit -m x', ['/other/repo']],
    ['cat <<-EOF\n\tdeploy /srv/app\n\tEOF\ngit commit -m x', [SESSION]],
    // The commit's own here-document is its message.
    ["cd /other/repo && git commit -F - <<'EOF'\nfeat: x\nEOF", ['/other/repo']],
    ["git commit -F - <<'EOF'\nfeat: x\n\n- cd and git commit are named inside a line\nEOF", [SESSION]],
    ["git commit -F - <<'EOF'\nfeat: x\nEOF\ncd /b && git commit -m second", [SESSION, '/b']],
    // `<<<` is a here-string: it has no lines of its own. `<<` inside quotes is text.
    ['cat <<< "x"\ncd /other/repo && git commit -m x', ['/other/repo']],
    ['git commit -m "a << b"\ncd /b && git commit -m x', [SESSION, '/b']],
    // The word that ends it may come after a blank, and `<<- ` keeps its tabs rule.
    ['cat << EOF\ndeploy /srv/app\nEOF\ngit commit -m x', [SESSION]],
    ['cat <<- EOF\n\tdeploy /srv/app\n\tEOF\ngit commit -m x', [SESSION]],
    // Handed to one command of a pipeline, the lines are still its text.
    ["cat <<'EOF' | git commit -F -\nfeat: x\nEOF", [SESSION]],
    // Code in the lines is text: a function written there moves nothing.
    ["cat > a.js <<'EOF'\nfunction main() { return cd }\nmain()\nEOF\ngit add a.js && git commit -m x", [SESSION]],
    // A quoted end word and a command that keeps the lines: the shell expands nothing in them and
    // nothing runs them, whatever they say. `git` reads its message from them, and a substitution
    // that is nothing but `cat` turns them into one word.
    ["git commit -F - <<'EOF'\nfeat: x\n\ncd /tmp && git commit is what it ran\nEOF", [SESSION]],
    ['git commit -m "$(cat <<\'EOF\'\nfeat: x\n\ncd /tmp && git commit is what it ran\nEOF\n)"', [SESSION]],
    // A quoted pull request body that starts a line with the words is no commit in any folder.
    ['gh pr create --body "$(cat <<\'EOF\'\ngit commit now names its folder\nEOF\n)"', []],
  ]) {
    assert.deepEqual(await commitsOf(command), folders, command)
  }
})

test('[R5] commitFolders does not guess past a here-document it cannot follow', async () => {
  for (const [command, folders] of [
    // The lines may be a script: a shell runs them, or a command the walk does not know.
    ["bash <<'EOF'\ncd /b && git commit -m x\nEOF", [UNKNOWN]],
    ["timeout 5 bash <<'EOF'\ncd /b && git commit -m x\nEOF", [UNKNOWN]],
    ["deploy <<'EOF'\ncd /b && git commit -m x\nEOF", [UNKNOWN]],
    // Piped onward, what `cat` reads is what the next command gets.
    ["cat <<'EOF' | sh\ncd /b && git commit -m x\nEOF", [UNKNOWN]],
    // `cat` hands the lines on, quoted end word or not. To a file: what runs the file runs them.
    ["cat > run.sh <<'EOF'\ngit commit -m x\nEOF\ngit add . && git commit -m y", [SESSION, UNKNOWN]],
    ["cat > run.sh <<'EOF'\ncd /srv/app\nEOF\ngit add . && git commit -m x", [UNKNOWN]],
    ["cat > run.sh <<'EOF'\ncd /b && git commit -m x\nEOF\nbash run.sh", [UNKNOWN]],
    // To the pipe behind the group or the branch it stands in, or to a process substitution.
    ["{ cat <<'EOF'\ncd /b && git commit -m x\nEOF\n} | sh", [UNKNOWN]],
    ["if true; then cat <<'EOF'\ncd /b && git commit -m x\nEOF\nfi | sh", [UNKNOWN]],
    ["cat <<'EOF' > >(sh)\ncd /b && git commit -m x\nEOF", [UNKNOWN]],
    // Inside a substitution `cat` keeps them only as the one command there.
    ['echo "$(cat <<\'EOF\' | sh\ncd /b && git commit -m x\nEOF\n)"', [UNKNOWN]],
    ['echo "$({ cat <<\'EOF\'\ncd /b && git commit -m x\nEOF\n} | sh)"', [UNKNOWN]],
    // Never closed: the rest of the command is its lines, or the walk misread where it ends.
    ['cat <<EOF\ncd /b && git commit -m x', [UNKNOWN]],
    ["cat <<'EOF'\ncd /b && git commit -m x", [UNKNOWN]],
    // An end word without quotes: the shell expands the lines, so they are not plain text, and
    // lines that read as a move or a commit are not guessed past.
    ['cat > run.sh <<EOF\ngit commit -m x\nEOF\ngit add . && git commit -m y', [SESSION, UNKNOWN]],
    ['cat > run.sh <<EOF\ncd /srv/app\nEOF\ngit add . && git commit -m x', [UNKNOWN]],
    ['cat <<-EOF\n\tpushd /srv/app\n\tEOF\ngit commit -m x', [UNKNOWN]],
    ['git commit -F - <<EOF\nfeat: x\n\ncd /tmp && git commit is what it ran\nEOF', [SESSION, UNKNOWN]],
    // There a substitution in the lines runs, backticks too.
    ['cat <<EOF\nuse `git -C /x commit -m y` here\nEOF', [UNKNOWN]],
    // Inside a parameter expansion the shell reads `<<` as text, and what follows are commands.
    [`git commit -m \${x:-a<<b}\ncd /b\nb}\ngit commit -m y`, [SESSION, UNKNOWN]],
    // Inside brackets `<<` may be a shift, and what looked like its lines are commands.
    ['echo $((1<<2))\nexport X=1\n2\ngit commit -m x', [UNKNOWN]],
    ['echo $((1<<2))\ncd /b\n2\ngit commit -m x', [UNKNOWN]],
    // Behind an open `${` or `$[` the shell reads `<<` as text, whatever the lines say.
    [`echo \${x:-a <<b}\nrun-something\nb}\ngit commit -m x`, [UNKNOWN]],
    [`echo \${x:-a; b <<c}\nrun-something\nc}\ngit commit -m x`, [UNKNOWN]],
    ['echo $[1<<2]\nrun-something\n2]\ngit commit -m x', [UNKNOWN]],
    // The lines are read the way a command is: a move behind a reserved word, a wrapper or quotes
    // counts, and so does a variable that points git at another repository.
    ['cat <<EOF\nthen cd /b\nEOF\ngit commit -m x', [UNKNOWN]],
    ['cat <<EOF\ncommand cd /b\nEOF\ngit commit -m x', [UNKNOWN]],
    ['cat <<EOF\n"cd" /b\nEOF\ngit commit -m x', [UNKNOWN]],
    ['cat <<EOF\nexport GIT_DIR=/b/.git\nEOF\ngit commit -m x', [UNKNOWN]],
  ]) {
    assert.deepEqual(await commitsOf(command), folders, command)
  }
})

test('[R5] commitFolders does not trust a move that may not have run', async () => {
  for (const [command, folders] of [
    // Behind `&&` the move holds for the rest of its chain, which runs only if it did.
    ['git add . && cd /other/repo && git commit -m x', ['/other/repo']],
    ['test -d x &&\n  cd /b &&\n  git commit -m x', ['/b']],
    ['git add . && cd /b && echo $(date) && git commit -m x', ['/b']],
    ['git add . && cd /b && (git commit -m a)', ['/b']],
    // Once the chain ends, the move may or may not have happened.
    ['false && cd /other/repo; git commit -m x', [UNKNOWN]],
    ['cd /a; false && cd /b; git commit -m x', [UNKNOWN]],
    ['git add . && cd /b && git commit -m a; git commit -m b', ['/b', UNKNOWN]],
    ['git add . && cd /b && (git commit -m a); git commit -m b', ['/b', UNKNOWN]],
    ['git add . && cd /b; (true) && git commit -m x', [UNKNOWN]],
    ['git add . && cd /b || echo no; git commit -m x', [UNKNOWN]],
    // Behind `||` it runs only when the command before it failed.
    ['cd /a; true || cd /b; git commit -m x', [UNKNOWN]],
    // A pipeline or `&` runs it in a shell of its own.
    ['cd /a; cd /b | cat; git commit -m x', [UNKNOWN]],
    ['cd /a; cd /b & git commit -m x', [UNKNOWN]],
    // `cd dir || exit` leaves no doubt: the commit runs only after the move.
    ['cd /b || exit 1; git commit -m x', ['/b']],
    // A list sent to the background runs in a shell of its own, with every move in it.
    ['cd /a; cd /b && true & git commit -m x', [UNKNOWN]],
    ['cd /b && (true) & git commit -m x', [UNKNOWN]],
    ['git status & cd /b && git commit -m x', ['/b']],
    // `sh` reads `&>` as `&` and `>`, so a list that holds one may have been sent there.
    ['cd /b &>/dev/null && git commit -m x', [UNKNOWN]],
    ["sh -c 'cd /a && true &>/dev/null; cd sub && git commit -m x'", [UNKNOWN]],
    ['git add . &>/dev/null && cd /b && git commit -m x', ['/b']],
    ['cd /b && git commit -m x &>/dev/null', ['/b']],
    ['cd /b >/dev/null 2>&1 && git commit -m x', ['/b']],
  ]) {
    assert.deepEqual(await commitsOf(command), folders, command)
  }
})

test('[R5] commitFolders reads a quoted reserved word as a command name', async () => {
  for (const [command, folders] of [
    // `'done'` closes no loop, so the move is still inside it.
    ["while true; do 'done'; cd sub; git commit -m x; break; done", [UNKNOWN]],
    // `'!'` is a command that takes `cd /b` as words.
    ["'!' cd /b; git commit -m x", [SESSION]],
    ['"then" cd /b; git commit -m x', [SESSION]],
  ]) {
    assert.deepEqual(await commitsOf(command), folders, command)
  }
})

test('[R5] commitFolders does not guess where git runs when it is told apart from the shell', async () => {
  for (const command of [
    'git --git-dir=/b/.git --work-tree=/b commit -m x',
    'git --git-dir /b/.git commit -m x',
    'GIT_DIR=/b/.git git commit -m x',
    'env GIT_WORK_TREE=/b git commit -m x',
    'export GIT_DIR=/b/.git; git commit -m x',
    // Another index, object store or shared folder makes another commit than the one that was read.
    'GIT_INDEX_FILE=/tmp/index git commit -m x',
    'export GIT_COMMON_DIR=/b/.git; git commit -m x',
    'GIT_OBJECT_DIRECTORY=/b/.git/objects git commit -m x',
    // A setting does the same, passed as an option or through the environment.
    'git -c core.worktree=/b commit -m x',
    'git -c user.name=a -c CORE.WorkTree=/b commit -m x',
    'git -c core.bare=false commit -m x',
    'git -c include.path=/b/config commit -m x',
    'git --config-env=core.worktree=WT commit -m x',
    'git --config-env core.worktree=WT commit -m x',
    'GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=core.worktree GIT_CONFIG_VALUE_0=/b git commit -m x',
    // A setting whose name is computed may be one of them.
    'git -c "$SETTING" commit -m x',
  ]) {
    assert.deepEqual(await commitsOf(command), [UNKNOWN], command)
  }
  // Settings and variables that leave the repository alone are followed.
  for (const [command, folders] of [
    ['git -c user.name=a -c user.email=b commit -m x', [SESSION]],
    ['git -c commit.gpgsign=false -C /b commit -m x', ['/b']],
    ['git -c "user.name=$NAME" commit -m x', [SESSION]],
    ['GIT_AUTHOR_NAME=a GIT_COMMITTER_DATE=now git commit -m x', [SESSION]],
  ]) {
    assert.deepEqual(await commitsOf(command), folders, command)
  }
})

test('[R5] commitFolders follows a command substitution in quotes or backticks', async () => {
  for (const [command, folders] of [
    // The shell runs what stands in `$(...)` or between backticks, quoted or not.
    ['out="$(cd /x && git commit -m y 2>&1)"', ['/x']],
    ['echo "$(git -C /x commit -m y)"', ['/x']],
    ['echo "`cd /x; git commit -m y`"', ['/x']],
    ['echo `cd /x; git commit -m y`', ['/x']],
    ['echo `git -C /x commit -m y`', ['/x']],
    ['echo "$(echo "$(git -C /x commit -m y)")"', ['/x']],
    // It runs from where the shell stands, in a shell of its own: its moves end with it.
    ['cd /a && echo "$(cd sub && git commit -m y)"', ['/a/sub']],
    ['x="$(cd /x && pwd)"; git commit -m y', [SESSION]],
    // A folder computed inside it is no better known than one computed outside.
    ['echo "$(cd "$REPO" && git commit -m y)"', [UNKNOWN]],
    // Single quotes and a backslash keep `$(` and a backtick as text.
    ["echo '$(git -C /x commit -m y)'", []],
    ['echo "\\$(git -C /x commit -m y)"', []],
    ['git commit -m "docs: \\`git -C /x commit\\` reads /x"', [SESSION]],
    // A substitution ends where the shell ends it: a bracket or a backtick in the lines of a
    // here-document inside it is text, so a message may hold both.
    ['gh pr create --body "$(cat <<\'EOF\'\n1) (`cd dir && git commit`)\nEOF\n)"', []],
    ['git commit -m "$(cat <<\'EOF\'\nfeat: x\n\n1) use `git -C /x commit` :)\nEOF\n)"', [SESSION]],
    // What stands inside a substitution belongs to it: its own backticks run where it has moved.
    ['echo "$(cd /x && echo `git commit -m y`)"', ['/x']],
    // Backticks inside backticks are written with a backslash, and run like any other.
    ['echo `echo \\`cd /x; git commit -m y\\``', ['/x']],
    ['echo "`echo \\`cd /x; git commit -m y\\``"', ['/x']],
    // Inside double quotes the shell drops the backslash before a quote in a backticked run too.
    ['echo "`cd \\"/x\\" && git commit -m y`"', ['/x']],
    // Outside double quotes that backslash stays, and the quote behind it is part of the name.
    ['echo `cd \\"/x\\" && git commit -m y`', ['"/x"']],
    // A backslash that is text escapes nothing behind it: from single quotes, or doubled.
    ["echo '\\'\"$(git -C /x commit -m y)\"", ['/x']],
    ['echo \\\\"$(git -C /x commit -m y)"', ['/x']],
    ['echo "\\\\$(git -C /x commit -m y)"', ['/x']],
  ]) {
    assert.deepEqual(await commitsOf(command), folders, command)
  }
  assert.equal(isGitCommit('echo `git -C /x commit -m y`'), true)
})

test('[R5] a line joined with a backslash is one command', async () => {
  assert.deepEqual(await commitsOf('git -C /other/repo \\\n  commit -m x'), ['/other/repo'])
  assert.deepEqual(await commitsOf('cd /b && \\\n  git commit -m x'), ['/b'])
  assert.equal(isGitCommit('git \\\n  commit -m x'), true)
})

test('[R5] commitFolders follows a group and stays honest inside a branch or a loop', async () => {
  for (const [command, folders] of [
    // A group runs its commands in order, in the same shell.
    ['{ cd /b; git commit -m x; }', ['/b']],
    ['! git commit -m x', [SESSION]],
    // No move inside the branch or the loop: the folder is the one before it.
    ['if test -f x; then git commit -m x; fi', [SESSION]],
    ['cd /b && if test -f x; then git commit -m x; else git commit -m y; fi', ['/b']],
    ['for f in a b; do echo $f; done; git commit -m x', [SESSION]],
    ['while read -r line; do git commit -m "$line"; done', [SESSION]],
    // A move inside one may not happen, so the folder after it is not known.
    ['if cd /b; then git commit -m x; fi', [UNKNOWN]],
    ['if test -d /b; then cd /b; fi; git commit -m x', [UNKNOWN]],
    ['for d in /a /b; do (cd /x && git commit -m x); done', [UNKNOWN]],
    // A subshell inside a loop still ends: the commit after the loop is known again.
    ['for d in /a /b; do (cd /x && git status); done; git commit -m x', [SESSION]],
    // The `)` of a case pattern is not the end of a subshell: nothing after `case` is trusted.
    ['case $x in a) cd /b ;; esac; git commit -m x', [UNKNOWN]],
    // A function runs where it is called, not where it is written.
    ['commit() { git commit -m x; }; cd /b && commit', [UNKNOWN]],
    ['function go { cd /b; }; go; git commit -m x', [UNKNOWN]],
  ]) {
    assert.deepEqual(await commitsOf(command), folders, command)
  }
})

test('[R5] a commit behind a shell keyword or a login shell is still a commit', () => {
  for (const command of [
    'if cd /b; then git commit -m x; fi',
    'for d in a b; do git commit -m x; done',
    '{ git commit -m x; }',
    '! git commit -m x',
    'bash -lc "git commit -m x"',
  ]) {
    assert.equal(isGitCommit(command), true, command)
  }
  for (const command of ['if test -f commit; then git status; fi', "echo 'then git commit'"]) {
    assert.equal(isGitCommit(command), false, command)
  }
})

test('[R5] inHome spells out the home folder', async () => {
  const { inHome } = await import('./detect.js')
  assert.equal(inHome('~/work/repo', '/Users/u'), '/Users/u/work/repo')
  assert.equal(inHome('~', '/Users/u'), '/Users/u')
  assert.equal(inHome('/other/repo', '/Users/u'), '/other/repo')
  assert.equal(inHome('packages/app', undefined), 'packages/app')
  // Without a home folder the folder is not known.
  assert.equal(inHome('~/work/repo', undefined), null)
})

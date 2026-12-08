// Pure detectors for lint-guard. No Claude Code API here, so `node --test` can exercise them.

const CODE_FILE = /\.(?:[cm]?[jt]sx?|vue|svelte|astro)$/i

// A diagnostic hidden instead of fixed. Each pattern runs against one added line.
const EVASIONS = [
  { id: 'eslint-disable', re: /eslint-disable/, hint: 'fix the cause of the diagnostic' },
  { id: 'ts-ignore', re: /@ts-(?:ignore|nocheck)\b/, hint: 'fix the type error' },
  { id: 'as-any', re: /\bas\s+any\b/, hint: 'give the value a real type' },
  { id: 'as-unknown-as', re: /\bas\s+unknown\s+as\b/, hint: 'narrow the value instead of asserting it' },
  { id: 'void-promise', re: /^\s*void\s+(?!0\b)[A-Za-z_$]/, hint: 'await or handle the promise' },
  {
    id: 'test-skip',
    re: /\b(?:it|test|describe)(?:\.\w+)*\.(?:skip|only|fixme)\b|\bx(?:it|describe)\s*\(/,
    hint: 'fix or delete the test only when its behavior is confirmed wrong',
  },
]

const MULTILINE = new Set(['as-any', 'as-unknown-as'])

// Waiting on the clock in a test guesses when state settles. `waitForTimeout` is always a guess.
// The rest have legitimate uses (fake timers, a negative assertion), so the user decides.
const TEST_FILE = /\.(?:test|spec)\.[cm]?[jt]sx?$|(?:^|\/)(?:e2e|e2e-live|__tests__)\//i
const TEST_WAIT_DENIED = [
  {
    id: 'wait-for-timeout',
    re: /\bwaitForTimeout\s*\(/,
    hint: 'wait for an element or network condition, or release a deferred barrier',
  },
]
const TEST_WAIT_ASKED = [
  { id: 'wait-for', re: /\bwaitFor(?:ElementToBeRemoved)?\s*\(|\bwaitUntil\s*\(|expect\.poll\s*\(/ },
  { id: 'network-idle', re: /networkidle/ },
  { id: 'clock-wait', re: /\bsetTimeout\s*\(|\bsleep\s*\(/ },
  { id: 'raised-timeout', re: /\btestTimeout\b|\b(?:jest|vi|test)\.setTimeout\s*\(|\bvi\.setConfig\s*\(/ },
]

// Lint, test and hook configuration. Weakening these hides diagnostics for every file.
const GATE_CONFIG =
  /(?:^|\/)(?:eslint\.config\.[cm]?[jt]s|\.eslintrc(?:\.[\w]+)?|\.eslintignore|(?:vitest|jest)\.(?:config|workspace)[\w.-]*|\.lintstagedrc[\w.]*|lint-staged\.config[\w.]*|commitlint\.config[\w.]*|\.husky\/[^\s'"]+)$/
const GATE_CONFIG_IN_COMMAND =
  /eslint\.config\.[cm]?[jt]s|\.eslintrc|\.eslintignore|(?:vitest|jest)\.(?:config|workspace)|\.lintstagedrc|lint-staged\.config|commitlint\.config|\.husky\//
// A line that loosens a gate: a rule turned off or down, a path ignored, a step that cannot fail.
// Adding one asks the user; removing one tightens the gate. Adding a check never asks.
// Rule options (`['error', { allow: [...] }]`, `max: 900`) can loosen in ways no word list covers,
// so any severity followed by an options object counts.
const GATE_LOOSENING =
  /["'](?:off|warn)["']|:\s*\[?\s*[01]\b|\[\s*(?:["'](?:error|warn)["']|[012])\s*,\s*\{|\b(?:ignore|allow|skip|except)\w*|\bexclude\b|passWithNoTests|\bbail\b|testTimeout|\.(?:skip|only)\b|--no-[\w-]+|\|\|\s*(?:true|:)|\bexit\s+0\b/
const TSCONFIG = /(?:^|\/)tsconfig[\w.-]*\.json$/
const TSCONFIG_WEAKENING =
  /"(?:strict|noImplicit\w+|strict\w+|noUnchecked\w+|noUnused\w+)"\s*:\s*false|"(?:exclude|skipLibCheck|checkJs)"/

const BYPASSES = [
  { id: 'no-verify', re: /\bgit\s+(?:commit|push|merge|rebase|cherry-pick|am)\b[^|;&\n]*--no-ve\w*/ },
  { id: 'commit-n', re: /\bgit\s+commit\b[^|;&\n]*\s-[A-Za-z]*n[A-Za-z]*(?=\s|$)/ },
  { id: 'husky-off', re: /\bHUSKY\s*=\s*0\b/ },
  { id: 'skip-hooks', re: /\b(?:SKIP|HUSKY_SKIP_HOOKS)\s*=/ },
  { id: 'hooks-path', re: /\bgit\b[^|;&\n]*\bcore\.hooksPath\b/ },
]
const SHELL_WRITE = /\bsed\s+-[A-Za-z]*i|\bperl\s+-[A-Za-z]*i|\btee\b|>>?\s*\S|\b(?:mv|cp|rm)\s/

// The id of the git hook bypass in a shell command, or null.
export const hookBypass = (command) => BYPASSES.find((entry) => entry.re.test(command ?? ''))?.id ?? null

export const isCodeFile = (path) => CODE_FILE.test(path ?? '')
const isTestFile = (path) => TEST_FILE.test(path ?? '')

// Lines of `next` that `previous` does not already contain, so an untouched
// pre-existing match in a large edit is not blamed on the agent. Duplicates count.
export function addedLines(previous, next) {
  const budget = new Map()
  for (const line of (previous ?? '').split('\n')) budget.set(line, (budget.get(line) ?? 0) + 1)
  const added = []
  for (const line of (next ?? '').split('\n')) {
    const left = budget.get(line) ?? 0
    if (left > 0) budget.set(line, left - 1)
    else added.push(line)
  }
  return added
}

function findEvasions(lines, path = '') {
  const hits = []
  const rules = isTestFile(path) ? [...EVASIONS, ...TEST_WAIT_DENIED] : EVASIONS
  lines.forEach((text, index) => {
    for (const evasion of rules) {
      if (evasion.re.test(text)) hits.push({ id: evasion.id, hint: evasion.hint, line: index + 1, text: text.trim() })
    }
  })
  // A type assertion may break across lines (`as\n  any`), which no single-line pattern sees.
  const joined = lines.join('\n')
  for (const evasion of EVASIONS.filter((entry) => MULTILINE.has(entry.id))) {
    for (const match of joined.matchAll(new RegExp(evasion.re.source, 'g'))) {
      const line = joined.slice(0, match.index).split('\n').length
      if (!hits.some((hit) => hit.id === evasion.id && hit.line === line)) {
        hits.push({ id: evasion.id, hint: evasion.hint, line, text: lines[line - 1].trim() })
      }
    }
  }
  return hits
}

// Added lines per edit tool call; null when the call writes nothing this guard reads.
function addedByToolCall(e) {
  const path = e.file_path ?? e.notebook_path
  if (e.tool === 'Write') return { path, lines: addedLines('', e.content) }
  if (e.tool === 'Edit') return { path, lines: addedLines(e.old_string, e.new_string) }
  if (e.tool === 'MultiEdit') {
    const lines = (e.edits ?? []).flatMap((edit) => addedLines(edit.old_string, edit.new_string))
    return { path, lines }
  }
  return null
}

export function evasionsInToolCall(e) {
  const written = addedByToolCall(e)
  if (!written || !isCodeFile(written.path)) return []
  return findEvasions(written.lines, written.path).map((hit) => ({ ...hit, file: written.path }))
}

const SIMPLE_ESCAPES = { a: 7, b: 8, t: 9, n: 10, v: 11, f: 12, r: 13, '"': 34, '\\': 92 }

// The mod runtime has no Node globals such as `Buffer`, so UTF-8 bytes are decoded with
// ECMAScript's own `decodeURIComponent`; bytes that are not valid UTF-8 keep git's quoted form.
function utf8(bytes, quoted) {
  try {
    return decodeURIComponent(bytes.map((byte) => `%${byte.toString(16).padStart(2, '0')}`).join(''))
  } catch {
    return quoted
  }
}

// git quotes a path with non-ASCII bytes, tabs or quotes as a C string: "b/\303\251.ts".
// Everything inside the quotes is ASCII: each other byte is an octal escape.
function diffPath(target) {
  const raw = target.endsWith('\t') ? target.slice(0, -1) : target
  if (!raw.startsWith('"')) return raw.replace(/^b\//, '')
  const inner = raw.slice(1, -1)
  const bytes = []
  for (let at = 0; at < inner.length; at += 1) {
    const octal = /^\\([0-3][0-7]{2})/.exec(inner.slice(at, at + 4))
    if (octal) {
      bytes.push(parseInt(octal[1], 8))
      at += 3
    } else if (inner[at] === '\\' && inner[at + 1] in SIMPLE_ESCAPES) {
      bytes.push(SIMPLE_ESCAPES[inner[at + 1]])
      at += 1
    } else {
      bytes.push(inner.charCodeAt(at))
    }
  }
  return utf8(bytes, inner).replace(/^b\//, '')
}

// Added lines per file from `git diff -U0`, with the new-file line number of each.
export function parseDiff(diff) {
  const files = []
  let file = null
  let line = 0
  // Rows still owed to the current hunk. Inside a hunk every `+`/`-` row is content, even one
  // that reads `+++ b/other` (an added line `++ b/other`), so headers are only read outside it.
  let added = 0
  let removed = 0
  for (const row of diff.split('\n')) {
    if (added > 0 && row.startsWith('+')) {
      file?.added.push({ line, text: row.slice(1) })
      line += 1
      added -= 1
      continue
    }
    if (removed > 0 && row.startsWith('-')) {
      removed -= 1
      continue
    }
    if (row.startsWith('\\')) continue
    added = 0
    removed = 0
    if (row.startsWith('+++ ')) {
      const target = row.slice(4)
      file = target === '/dev/null' ? null : { path: diffPath(target), added: [] }
      if (file) files.push(file)
      continue
    }
    const hunk = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(row)
    if (hunk) {
      removed = hunk[1] === undefined ? 1 : Number(hunk[1])
      line = Number(hunk[2])
      added = hunk[3] === undefined ? 1 : Number(hunk[3])
    }
  }
  return files
}

export function evasionsInDiff(diff) {
  return parseDiff(diff)
    .filter((file) => isCodeFile(file.path))
    .flatMap((file) =>
      findEvasions(
        file.added.map((entry) => entry.text),
        file.path,
      ).map((hit) => ({
        ...hit,
        file: file.path,
        line: file.added[hit.line - 1].line,
      })),
    )
}

// `FOO=1 git commit`, `env`, `sudo`, `time` and the like in front of the command.
const ASSIGNMENT = /^(?:[A-Za-z_]\w*=\S*\s+)+/
const WRAPPER = /^(?:(?:env|command|time|sudo|nice|nohup|exec|builtin)(?:\s+-\S+(?:\s+\d+)?)*\s+)+/
const GIT_COMMIT = /^git\s+(?:-{1,2}[\w-]+(?:=\S*)?(?:\s+(?!commit\b)\S+)?\s+)*commit\b/
const SHELL_C = /-c\s+(['"])([\s\S]*?)\1/g

export function isGitCommit(command = '') {
  const inner = [...command.matchAll(SHELL_C)].map((match) => match[2])
  return [command, ...inner].some((text) =>
    text.split(/[;&|()\n]+/).some((segment) => {
      let rest = segment.trim()
      for (let next = ''; next !== rest; ) {
        next = rest
        rest = rest.replace(ASSIGNMENT, '').replace(WRAPPER, '')
      }
      return GIT_COMMIT.test(rest)
    }),
  )
}

// `git add . && git commit` stages after the guard runs, so new untracked files must be read too.
export const stagesInSameCommand = (command = '') => /\bgit\b[^;&|\n]*\badd\b/.test(command)

// One shell word with its quotes: quoted runs, escaped characters and plain text, with no blank
// space or command separator outside a quote.
const SHELL_WORD = String.raw`(?:'[^']*'|"(?:\\.|[^"\\])*"|\\.|[^\s'"\\;&|()])+`
// A comment to the end of its line (`#` where a word would start), one word, a subshell bracket, or a
// command separator. Blank space and a quote that never closes match nothing.
const SHELL_TOKEN = new RegExp(
  String.raw`(?<comment>#[^\n]*)|(?<word>${SHELL_WORD})|(?<bracket>[()])|(?<separator>[;&|\n])`,
  'gs',
)
const WORD_PIECE = /'(?<single>[^']*)'|"(?<double>(?:\\.|[^"\\])*)"|\\(?<escaped>.)|(?<plain>[^'"\\]+)/gs

// A shell command as its simple commands (lists of words) and the subshell brackets around them.
// Quotes are resolved, so the text of a commit message is one word and never reads as a command.
// A word that holds `$` or a backtick is `computed`: its value exists only when the command runs.
function shellParts(command) {
  const parts = []
  let words = []
  const endCommand = () => {
    if (words.length > 0) parts.push(words)
    words = []
  }
  for (const { groups } of command.matchAll(SHELL_TOKEN)) {
    if (groups.word !== undefined) words.push(shellWord(groups.word))
    if (groups.bracket !== undefined || groups.separator !== undefined) endCommand()
    if (groups.bracket !== undefined) parts.push(groups.bracket)
  }
  endCommand()
  return parts
}

// A word as the shell passes it on, quotes and backslashes resolved.
function shellWord(raw) {
  const word = { text: '', computed: false }
  for (const { groups } of raw.matchAll(WORD_PIECE)) {
    // Single quotes and a backslash keep `$` literal; everything else lets the shell expand it.
    const expandable = groups.double ?? groups.plain
    if (expandable !== undefined) word.computed ||= /[$`]/.test(expandable)
    word.text += pieceText(groups)
  }
  return word
}

function pieceText({ single, double, escaped, plain }) {
  if (double !== undefined) return double.replace(/\\(.)/gs, '$1')
  // A backslash before a line break joins the two lines.
  if (escaped !== undefined) return escaped === '\n' ? '' : escaped
  return single ?? plain
}

const WRAPPERS = new Set(['env', 'command', 'time', 'sudo', 'nice', 'nohup', 'exec', 'builtin'])
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash'])
const FOLDER_CHANGERS = new Set(['cd', 'pushd'])
// The folder is only known when the command runs (`cd "$REPO"`, `cd -`, `popd`).
const UNKNOWN = Symbol('unknown folder')

// The words of a simple command after `FOO=1`, `env`, `sudo -E`, `nice -n 10` and the like.
function withoutPrefix(words) {
  let at = 0
  while (at < words.length) {
    const { text } = words[at]
    if (/^[A-Z_]\w*=/i.test(text)) at += 1
    else if (WRAPPERS.has(text)) {
      at += 1
      while (at < words.length && (words[at].text.startsWith('-') || /^\d+$/.test(words[at].text))) at += 1
    } else break
  }
  return words.slice(at)
}

// Where the shell stands after moving from `current` to `target`. null is the session folder.
function moved(current, target) {
  const { text } = target
  if (target.computed || text === '-') return UNKNOWN
  if (text.startsWith('/') || text === '~' || text.startsWith('~/')) return text
  // `~user` needs the user database.
  if (text.startsWith('~') || current === UNKNOWN) return UNKNOWN
  if (current === null) return text
  return current.endsWith('/') ? `${current}${text}` : `${current}/${text}`
}

const HOME = { text: '~', computed: false }

function afterFolderChange(words, current) {
  const target = words.slice(1).find((word) => word.text === '-' || !word.text.startsWith('-'))
  return moved(current, target ?? HOME)
}

// Whether a git option before the subcommand takes the next word as its value, as `-c user.name=a` does.
function takesValue(option, value) {
  if (option === '-C') return true
  if (option.includes('=') || value === undefined) return false
  return !value.text.startsWith('-') && value.text !== 'commit'
}

// The folder `git <options> commit` runs in, or undefined when the words are another git command.
function gitCommitFolder(words, current) {
  let folder = current
  for (let at = 1; at < words.length; at += 1) {
    const { text } = words[at]
    if (!text.startsWith('-')) return text === 'commit' ? folder : undefined
    const value = words[at + 1]
    if (text === '-C') folder = value ? moved(folder, value) : UNKNOWN
    if (takesValue(text, value)) at += 1
  }
  return undefined
}

// The script a shell runs with `-c`, or undefined.
function shellScript(words) {
  const flag = words.findIndex((word, at) => at > 0 && /^-[a-z]*c$/.test(word.text))
  return flag < 0 ? undefined : words[flag + 1]?.text
}

// What one simple command does to the walk: the folder the shell stands in after it, and the folder
// of the commit it makes when it makes one.
function afterCommand(words, current) {
  const name = words[0]?.text
  if (FOLDER_CHANGERS.has(name)) return { folder: afterFolderChange(words, current) }
  if (name === 'popd') return { folder: UNKNOWN }
  if (name === 'git') {
    const commit = gitCommitFolder(words, current)
    if (commit !== undefined) return { folder: current, commit }
  }
  // The lines after `<<` are text for this command, and here they would read as commands of their
  // own. The folder is not guessed from there on.
  if (words.some((word) => word.text.includes('<<'))) return { folder: UNKNOWN, commit: UNKNOWN }
  const script = SHELLS.has(name) ? shellScript(words) : undefined
  if (script !== undefined) return { folder: current, commit: firstCommitFolder(script, current) }
  return { folder: current }
}

// The folder of the first commit in `command`, read from `start`; undefined when it holds no commit.
function firstCommitFolder(command, start) {
  let current = start
  // The folder outside each open subshell: a subshell's moves end with it.
  const outside = []
  for (const part of shellParts(command)) {
    if (part === '(') outside.push(current)
    else if (part === ')') current = outside.length > 0 ? outside.pop() : current
    else {
      const step = afterCommand(withoutPrefix(part), current)
      if (step.commit !== undefined) return step.commit
      current = step.folder
    }
  }
  return undefined
}

// The folder the command's commit runs in when the command itself moves there (`git -C dir commit`,
// `cd dir && git commit`), as written: absolute, `~/...`, or relative to the session folder.
// null when the commit runs in the session folder, or in one only known when the command runs.
export function commitDirectory(command = '') {
  const folder = firstCommitFolder(command, null)
  if (folder === undefined || folder === UNKNOWN) return null
  return folder
}

// `~` and `~/...` spelled out with the home folder; null when the home folder is not known.
export function inHome(directory, home) {
  if (directory !== '~' && !directory.startsWith('~/')) return directory
  return home ? `${home}${directory.slice(1)}` : null
}

// Lines an edit tool call takes out. A Write needs the file it replaces: `previous` is '' for a
// new file and undefined when it could not be read. null when the removed lines are unknown.
function removedByToolCall(e, previous) {
  if (e.tool === 'Edit') return addedLines(e.new_string, e.old_string)
  if (e.tool === 'MultiEdit') return (e.edits ?? []).flatMap((edit) => addedLines(edit.new_string, edit.old_string))
  if (e.tool === 'Write' && typeof previous === 'string') return addedLines(e.content, previous)
  return null
}

function gateLoosening(e, added, previous) {
  const loose = added.find((line) => GATE_LOOSENING.test(line))
  if (loose) return `adds "${loose.trim()}"`
  const removed = removedByToolCall(e, previous)
  if (!removed) return 'replaces a file it could not read first'
  // Brackets and blank lines move when a block is reshaped; they hold no check.
  const dropped = removed.find((line) => /\w/.test(line) && !GATE_LOOSENING.test(line))
  return dropped ? `removes "${dropped.trim()}"` : null
}

// Why a tool call should wait for the user, or null. Evasion is handled separately and denied.
export function weakeningReason(e, previous) {
  if (e.tool === 'Bash') {
    const command = e.command ?? ''
    const touched = GATE_CONFIG_IN_COMMAND.exec(command)
    if (touched && SHELL_WRITE.test(command)) return `shell command writes lint/test/hook configuration (${touched[0]})`
    return null
  }
  const written = addedByToolCall(e)
  if (!written?.path) return null
  if (GATE_CONFIG.test(written.path)) {
    const loosening = gateLoosening(e, written.lines, previous)
    return loosening ? `loosens lint/test/hook configuration (${written.path}): ${loosening}` : null
  }
  if (TSCONFIG.test(written.path) && written.lines.some((line) => TSCONFIG_WEAKENING.test(line))) {
    return `loosens TypeScript checking (${written.path})`
  }
  return null
}

// Waits in a test that the user should confirm: new lines only, test files only.
export function slowTestReason(e) {
  const written = addedByToolCall(e)
  if (!written || !isTestFile(written.path)) return null
  for (const line of written.lines) {
    const rule = TEST_WAIT_ASKED.find((entry) => entry.re.test(line))
    if (rule)
      return `test waits on the clock or raises a timeout (${rule.id}) in ${written.path}: prefer findBy*, a deferred barrier or fake timers`
  }
  return null
}

export function describeHits(hits) {
  return hits.map((hit) => `${hit.file}:${hit.line} ${hit.id} -> ${hit.hint}`).join('\n')
}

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

// A commit the text shows when it is cut at every separator, quotes unread. It also sees one behind
// a wrapper the walk below does not know (`xargs sh -c '...'`).
function readsAsCommit(command) {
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

// Either reading finds the commit: the walk also sees one behind `if`, `do`, `{`, `!`, a quoted
// command name or `bash -lc`.
export function isGitCommit(command = '') {
  if (readsAsCommit(command)) return true
  const { named, session, unknown } = commitFolders(command)
  return session || unknown || named.length > 0
}

// `git add . && git commit` stages after the guard runs, so new untracked files must be read too.
export const stagesInSameCommand = (command = '') => /\bgit\b[^;&|\n]+\badd\b/.test(command)

// One shell word with its quotes: quoted runs, a run between backticks, escaped characters and plain
// text, with no blank space, command separator or `<` outside a quote. `>&` and `&>` are
// redirections, not separators.
const TICK = '`'
const SHELL_WORD = String.raw`(?:'[^']*'|"(?:\\.|[^"\\])*"|${TICK}(?:\\.|[^${TICK}\\])*${TICK}|\\.|>&|&>|[^\s'"\\;&|()<])+`
// A comment to the end of its line (`#` where a word would start), a here-string (`<<<`, which has
// no lines of its own), the start of a here-document (`<<`, then `-` when its lines may start with
// tabs, then the word that ends it), one word, a subshell bracket, or a command separator. Blank
// space, a lone `<` and a quote that never closes match nothing.
const SHELL_TOKEN = String.raw`(?<comment>#[^\n]*)|<<<|<<(?<here>-?[ \t]*${SHELL_WORD})|(?<word>${SHELL_WORD})|(?<bracket>[()])|(?<separator>&&|\|\||\|&|[;&|\n])`
// The pieces a word is made of, each read in its own way.
const WORD_PIECE = new RegExp(
  [
    String.raw`'(?<single>[^']*)'`,
    String.raw`"(?<double>(?:\\.|[^"\\])*)"`,
    String.raw`${TICK}(?<ticked>(?:\\.|[^${TICK}\\])*)${TICK}`,
    String.raw`\\(?<escaped>.)`,
    // A backtick with no partner is plain text.
    String.raw`(?<plain>[^'"\\${TICK}]+|${TICK})`,
  ].join('|'),
  'gs',
)
// A backslash before a line break joins two lines and is no word of its own.
const JOINS_LINES = /^(?:\\\n)+$/
// A line break behind one of these goes on with the list: the next command still follows it.
const CONTINUES = new Set(['&&', '||', '|', '|&'])

// A shell command as its parts in order: simple commands and the subshell brackets around them.
// - A command is its words, the here-documents it opens, and the separators around it: `after` in
//   front and `end` behind, '' where a bracket or nothing stands. A bracket has `after` too.
// - Quotes are resolved, so the text of a commit message is one word and never reads as a command.
//   The lines of a here-document are text too, kept with the command they are handed to.
// - A word that holds `$` or a backtick is `computed`: its value exists only when the command runs.
//   The commands the shell runs to compute it (`$(...)`, backticks) are its `runs`.
function shellParts(command) {
  return readParts(command, 0, false).parts
}

// The parts of `command` from `from` on, and where the reading ended: at the end of the text, or,
// with `inBracket`, at the `)` that closes a bracket opened before `from`.
function readParts(command, from, inBracket) {
  // What the reading holds between tokens:
  // - `simple`: the command being read, or null between two commands.
  // - `after`: the separator since the last part, for the part that comes next.
  // - `depth`: how many brackets are open. `open`: a word left `${` or `$[` open.
  // - `opened`: the here-documents whose lines start after the next line break.
  const reading = { parts: [], simple: null, after: '', depth: 0, open: false, opened: [] }
  const token = new RegExp(SHELL_TOKEN, 'gs')
  token.lastIndex = from
  let end = command.length
  for (let match = token.exec(command); match !== null; match = token.exec(command)) {
    const { word, here, bracket, separator } = match.groups
    if (inBracket && bracket === ')' && reading.depth === 0) {
      end = match.index
      break
    }
    if (word !== undefined) addWord(reading, word)
    if (here !== undefined) openHereDocument(reading, here)
    if (bracket !== undefined) addBracket(reading, bracket)
    if (separator !== undefined) endCommand(reading, separator)
    if (separator === '\n') token.lastIndex = readHereDocuments(command, token.lastIndex, reading)
  }
  endCommand(reading, '')
  return { parts: reading.parts, end }
}

// The command being read. It starts with its first word or here-document and takes the separator
// in front of it.
function commandBeingRead(reading) {
  reading.simple ??= { words: [], here: [], after: takeAfter(reading) }
  return reading.simple
}

function takeAfter(reading) {
  const { after } = reading
  reading.after = ''
  return after
}

const count = (text, piece) => text.split(piece).length - 1
// More `${` than `}`, or `$[` than `]`: the expansion goes on past this word, and what is read next
// is still inside it.
const leavesOpen = (raw) => count(raw, '${') > count(raw, '}') || count(raw, '$[') > count(raw, ']')

function addWord(reading, raw) {
  if (JOINS_LINES.test(raw)) return
  commandBeingRead(reading).words.push(shellWord(raw))
  reading.open ||= leavesOpen(raw)
}

// `doubtful`: the shell may not take this `<<` for a here-document. Inside brackets it may be a
// shift (`$((1 << 2))`), and inside an open `${` or `$[` it is text (`${x:-a<<b}`).
function openHereDocument(reading, opening) {
  const document = hereDocument(opening, reading.depth > 0 || reading.open)
  commandBeingRead(reading).here.push(document)
  reading.opened.push(document)
}

function addBracket(reading, bracket) {
  endCommand(reading, '')
  reading.parts.push({ bracket, after: takeAfter(reading) })
  reading.depth = Math.max(0, reading.depth + (bracket === '(' ? 1 : -1))
}

// Ends the command being read, if there is one, with the separator behind it. '' is a bracket or
// the end of the text, and separates nothing.
function endCommand(reading, end) {
  if (reading.simple !== null) reading.parts.push({ ...reading.simple, end })
  reading.simple = null
  const continues = end === '\n' && CONTINUES.has(reading.after)
  if (end !== '' && !continues) reading.after = end
}

// Reads the lines of each opened here-document, the first from `from`, and gives the place after
// the last one. One that is never closed is doubtful: the walk may have misread where it ends.
function readHereDocuments(command, from, reading) {
  let next = from
  for (const document of reading.opened) {
    const lines = hereDocumentLines(command, next, document)
    document.text = lines.text
    document.doubtful ||= !lines.closed
    next = lines.next
  }
  reading.opened = []
  return next
}

// The here-document a `<<` opens, from the text behind it: `-` when its lines may start with tabs,
// then the word that ends it. `literal`: that word is quoted, so the shell expands nothing in the
// lines.
function hereDocument(opening, doubtful) {
  const ends = shellWord(opening.replace(/^-?[ \t]*/, ''))
  return { ends: ends.text, tabs: opening.startsWith('-'), literal: ends.quoted, doubtful, text: '' }
}

// The lines of a here-document that start at `from`, and the place after the line that ends it.
// Without that line the rest of the command is its text, as in a shell.
function hereDocumentLines(command, from, { ends, tabs }) {
  let at = from
  while (at < command.length) {
    const lineBreak = command.indexOf('\n', at)
    const end = lineBreak < 0 ? command.length : lineBreak
    const line = command.slice(at, end)
    // `<<-` lets the lines, the last one too, start with tabs.
    if ((tabs ? line.replace(/^\t+/, '') : line) === ends) {
      return { text: command.slice(from, at), next: Math.min(end + 1, command.length), closed: true }
    }
    at = end + 1
  }
  return { text: command.slice(from), next: command.length, closed: false }
}

// A word as the shell passes it on, quotes and backslashes resolved.
// - `quoted`: it holds a quote or a backslash, so the shell takes it as text and never as a
//   reserved word.
// - `splits`: it holds `&>` outside quotes. bash and zsh send both outputs to a file with it; `sh`
//   reads `&`, then `>`, and sends the list before it to the background.
// - `runs`: the commands the shell runs to compute it.
function shellWord(raw) {
  const word = { text: '', computed: false, quoted: false, splits: false, runs: [] }
  // The pieces side by side: a substitution may hold quotes of its own (`"$(cd "$dir" && ...)"`),
  // which this reading takes for the end of one piece and the start of the next.
  let live = ''
  for (const { groups } of raw.matchAll(WORD_PIECE)) {
    const piece = wordPiece(groups)
    word.text += piece.text
    live += piece.live
    word.quoted ||= groups.plain === undefined
    word.splits ||= groups.plain?.includes('&>') === true
  }
  // Behind a backslash, `$` and a backtick are text.
  word.computed = /[$`]/.test(live.replace(/\\./gs, ''))
  word.runs = substitutions(live)
  return word
}

// Without what the shell expands, and without the backslash that would shield the character
// behind it.
const withoutExpansion = (text) => text.replace(/[$`\\]/g, '')

// A character behind a backslash, or a run between two backticks.
const TICKED_RUN = /\\.|`(?:\\.|[^`\\])*`/gs
const quoteBehindBackslash = (pair, next) => (next === '"' ? next : pair)
// The text inside double quotes as the shell reads its backticked runs: there it drops the
// backslash before a double quote. Every other backslash stays for the shell that reads the run.
const withQuotesInRuns = (double) =>
  double.replace(TICKED_RUN, (run) => (run.startsWith('\\') ? run : run.replace(/\\(.)/gs, quoteBehindBackslash)))

// One piece of a word: its text as the shell passes it on, and its `live` text, where the shell
// expands every `$` and backtick that no backslash stands before. Single quotes and a backslash
// outside quotes make text of everything. Double quotes and backticks keep their backslashes: the
// shell that reads them decides what each one shields.
function wordPiece({ single, double, ticked, escaped, plain }) {
  if (single !== undefined) return { text: single, live: withoutExpansion(single) }
  if (double !== undefined) return { text: double.replace(/\\(.)/gs, '$1'), live: withQuotesInRuns(double) }
  if (ticked !== undefined) return { text: TICK + ticked + TICK, live: TICK + ticked + TICK }
  // A backslash before a line break joins the two lines.
  if (escaped !== undefined) return { text: escaped === '\n' ? '' : escaped, live: withoutExpansion(escaped) }
  return { text: plain, live: plain }
}

// What the shell runs for the text between two backticks: it drops a backslash before `\`, `$` or a
// backtick first, which is how backticks are written inside backticks.
const betweenTicks = (body) => body.replace(/\\([\\$`])/g, '$1')

// The commands a live text runs when the shell expands it: what stands in `$(...)` and between
// backticks. Whichever opens first holds everything up to its end, a substitution inside it too:
// that one is found when the outer one is walked. A character behind a backslash opens nothing.
function substitutions(live) {
  const bodies = []
  const opening = /\\.|\$\(|`/gs
  for (let match = opening.exec(live); match !== null; match = opening.exec(live)) {
    if (!match[0].startsWith('\\')) {
      const from = opening.lastIndex
      const ticked = match[0] === TICK
      const end = ticked ? closingTick(live, from) : readParts(live, from, true).end
      bodies.push(ticked ? betweenTicks(live.slice(from, end)) : live.slice(from, end))
      opening.lastIndex = end + 1
    }
  }
  return bodies
}

// Where the backtick opened before `from` closes, or the end of the text. One behind a backslash
// closes nothing.
function closingTick(text, from) {
  const closing = /\\.|`/gs
  closing.lastIndex = from
  for (let match = closing.exec(text); match !== null; match = closing.exec(text)) {
    if (match[0] === TICK) return match.index
  }
  return text.length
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

const SETTING_OPTIONS = new Set(['-c', '--config-env'])
const INLINE_SETTING = '--config-env='

// The name of the setting a git option passes (`-c name=value`, `--config-env name=VAR`,
// `--config-env=name=VAR`), or undefined for any other option.
function settingName(option, value) {
  const inline = option.startsWith(INLINE_SETTING) ? option.slice(INLINE_SETTING.length) : undefined
  const setting = inline ?? (SETTING_OPTIONS.has(option) ? value?.text : undefined)
  return setting?.split('=')[0]
}

// Settings that say where the repository is, or name a file that may say so. git reads a setting's
// name in any letter case.
const PLACES_REPOSITORY = /^(?:core\.(?:worktree|bare)|include(?:if\..*)?\.path)$/is

// Whether a git option points git at a repository the shell does not stand in: `--git-dir`,
// `--work-tree`, or a setting that does. A setting whose name is computed may be one of them.
function pointsGitElsewhere(option, value) {
  if (/^--(?:git-dir|work-tree)(?:=|$)/.test(option)) return true
  const name = settingName(option, value)
  return name !== undefined && (PLACES_REPOSITORY.test(name) || /[$`]/.test(name))
}

// The folder `git <options> commit` runs in, or undefined when the words are another git command.
function gitCommitFolder(words, current) {
  let folder = current
  let elsewhere = false
  let at = 1
  for (; at < words.length && words[at].text.startsWith('-'); at += 1) {
    const { text } = words[at]
    const value = words[at + 1]
    if (text === '-C') folder = value ? moved(folder, value) : UNKNOWN
    elsewhere ||= pointsGitElsewhere(text, value)
    if (takesValue(text, value)) at += 1
  }
  if (words[at]?.text !== 'commit') return undefined
  return elsewhere ? UNKNOWN : folder
}

// The script a shell runs with `-c`, or undefined.
function shellScript(words) {
  const flag = words.findIndex((word, at) => at > 0 && /^-[a-z]*c$/.test(word.text))
  return flag < 0 ? undefined : words[flag + 1]?.text
}

// What one simple command does to the walk: the folder the shell stands in after it, and the
// folders of the commits it makes.
function afterCommand(words, current) {
  const name = words[0]?.text
  if (FOLDER_CHANGERS.has(name)) return { folder: afterFolderChange(words, current), commits: [] }
  if (name === 'popd') return { folder: UNKNOWN, commits: [] }
  const commit = name === 'git' ? gitCommitFolder(words, current) : undefined
  if (commit !== undefined) return { folder: current, commits: [commit] }
  const script = SHELLS.has(name) ? shellScript(words) : undefined
  return { folder: current, commits: script === undefined ? [] : commitsIn(script, current) }
}

// A variable that says where git finds the repository, its index or its objects, or that passes
// settings, which can say the same. In front of a command, or behind `env` or `export`, git runs
// somewhere the shell never moved to.
const MOVES_GIT = /^GIT_(?:DIR|WORK_TREE|INDEX_FILE|COMMON_DIR|OBJECT_DIRECTORY|CONFIG\w*)=/
const movesGit = (part) => part.words?.some((word) => MOVES_GIT.test(word.text)) ?? false

// Whether lines, read as commands, move the shell or point git at another repository. The same walk
// reads them, so a move behind a reserved word, a wrapper or quotes counts. A function or a `case`
// in them does not: most here-documents are code or prose, and those are text there.
function readAsMove(text) {
  return walkThrough(text, null).walk.folder !== null || shellParts(text).some(movesGit)
}

const PIPES = new Set(['|', '|&'])
// Commands that read the lines handed to them and write none of them.
const KEEPS_LINES = new Set(['git', 'gh'])

// Whether the lines of a here-document are text and nothing more. The word that ends it is quoted,
// so the shell expands nothing in them, and the command that takes them keeps them: `git` and `gh`
// read them, and `cat` as the one command of a substitution (`alone`) turns them into a word
// (`-m "$(cat <<'EOF' ...)"`). Anywhere else `cat` hands them on: to a file that may be run, or to
// whatever reads the list it stands in.
function isPlainText(document, reader, { end, alone }) {
  if (!document.literal || document.doubtful || PIPES.has(end)) return false
  return KEEPS_LINES.has(reader) || (alone && reader === 'cat')
}

// What the here-documents of a command may hide, for the command named `reader`. `taker` holds the
// separator the command ends with, and whether it is the one command of a substitution. Lines that
// are not plain text may run: a shell reads them (`bash <<EOF`, `cat <<EOF | sh`), the shell
// expands them, or it does not take `<<` for a here-document at all.
// - `commits`: lines that read as a commit may run, in a folder the walk cannot see.
// - `follows`: false when the walk no longer knows where the shell stands: the lines read as a
//   move, or the here-document is a doubtful one.
function hiddenInHereDocuments(here, reader, taker) {
  const live = here.filter((document) => !isPlainText(document, reader, taker))
  return {
    commits: live.some((document) => isGitCommit(document.text)) ? [UNKNOWN] : [],
    follows: !live.some((document) => document.doubtful || readAsMove(document.text)),
  }
}

// Reserved words in front of a command, and how many branches or loops each opens or closes.
const RESERVED = new Map([
  ['{', 0],
  ['!', 0],
  ['then', 0],
  ['do', 0],
  ['else', 0],
  ['elif', 0],
  ['if', 1],
  ['while', 1],
  ['until', 1],
  ['for', 1],
  ['select', 1],
  ['fi', -1],
  ['done', -1],
])
// `for x in a b` holds words, not a command.
const HOLDS_WORDS = new Set(['for', 'select'])
// The walk does not follow the shell past these: the `)` of a `case` pattern closes no subshell,
// and a function runs where it is called, not where it is written.
const NOT_FOLLOWED = new Set(['case', 'function'])

// A reserved word is one only as written: quoted, it is a command name.
const reservedWord = (word) => (word === undefined || word.quoted ? undefined : word.text)

// The command behind the reserved words in front of it (`then git commit`, `{ cd dir`), with the
// branches and loops those words open, and whether the walk still follows the shell after it.
function behindReservedWords(words) {
  let rest = withoutPrefix(words)
  let opens = 0
  for (let name = reservedWord(rest[0]); RESERVED.has(name); name = reservedWord(rest[0])) {
    opens += RESERVED.get(name)
    rest = HOLDS_WORDS.has(name) ? [] : withoutPrefix(rest.slice(1))
  }
  return { rest, opens, follows: !NOT_FOLLOWED.has(rest[0]?.text) }
}

// A list that ends (`;`, a line break, `&`) or goes on with `||` or a pipe: what stood behind `&&`
// before it may not have run.
const endsChain = (separator) => separator !== '' && separator !== '&&'
// Behind one of these a new list starts.
const STARTS_LIST = new Set([';', '\n', '&'])

// Whether the move a command makes is where the shell stands afterwards. Not behind `||`, where it
// runs only if the command before it failed, and not in a pipeline, which runs it in a shell of its
// own.
const moveHolds = ({ after, end }) => after !== '||' && !PIPES.has(after) && !PIPES.has(end)

// A list sent to the background ran in a shell of its own, and every move in it ended there. The
// walk does not go back to where the list started: it says the folder is unknown.
const afterBackground = (walk) => (walk.folder === walk.listStart ? walk : { ...walk, folder: UNKNOWN })

// What the separator in front of a part says about the walk so far.
// - Behind `&`, the list before it went to the background.
// - Once a chain ends, a move behind `&&` in it may not have happened.
// - A new list starts where the shell stands.
function behindSeparator(walk, after) {
  const { folder } = after === '&' ? afterBackground(walk) : walk
  const lost = walk.tentative && endsChain(after)
  const stands = lost ? UNKNOWN : folder
  return {
    ...walk,
    folder: stands,
    tentative: walk.tentative && !lost,
    listStart: STARTS_LIST.has(after) ? stands : walk.listStart,
  }
}

// The walk after one simple command, and the folders of the commits the command makes. The walk:
// - `folder`: where the shell stands. `listStart`: where it stood when the list it reads began.
// - `branches`: how many `if`, `while` and `for` are open. A command inside one may run, or not, or
//   more than once, so a move there leaves the folder unknown.
// - `followed`: false once the text no longer tells where the shell stands.
// - `tentative`: true after a move behind `&&`. It holds for the rest of its chain, which runs only
//   if the move did.
// `alone`: the part is the one command of a substitution.
function afterPart(part, walk, alone) {
  const { rest, opens, follows } = behindReservedWords(part.words)
  const branches = Math.max(0, walk.branches + opens)
  const followed = walk.followed && follows && !movesGit(part)
  // What the shell runs to compute a word runs first, in a shell of its own, from where it stands.
  const ran = part.words.flatMap((word) => word.runs.flatMap((body) => commitsIn(body, walk.folder, true)))
  const step = afterCommand(rest, walk.folder)
  const hidden = hiddenInHereDocuments(part.here, rest[0]?.text, { end: part.end, alone })
  const commits = [...ran, ...step.commits, ...hidden.commits].map((commit) => (followed ? commit : UNKNOWN))
  const stays = { ...walk, branches, followed: followed && hidden.follows }
  const next = step.folder === walk.folder ? stays : afterMove(stays, step.folder, part)
  // `sh` reads `&>` as `&`, then `>`: the list up to here may have gone to the background.
  return { commits, walk: part.words.some((word) => word.splits) ? afterBackground(next) : next }
}

// The walk after a command that moves the shell to `folder`.
function afterMove(walk, folder, part) {
  const holds = walk.branches === 0 && moveHolds(part)
  return { ...walk, folder: holds ? folder : UNKNOWN, tentative: walk.tentative || (holds && part.after === '&&') }
}

// The commits of `command` and the walk after its last part, read from `start`. A folder is null
// (the session folder), a folder as written, or UNKNOWN. `substituted`: the command is what a
// substitution runs, so what it writes becomes a word.
function walkThrough(command, start, substituted = false) {
  const commits = []
  // The walk outside each open subshell: a subshell's moves end with it.
  const outside = []
  let walk = { folder: start, listStart: start, branches: 0, followed: true, tentative: false }
  let before
  const parts = shellParts(command)
  const alone = substituted && parts.length === 1
  for (const part of parts) {
    walk = behindSeparator(walk, part.after)
    if (part.bracket === '(') {
      outside.push({ folder: walk.folder, listStart: walk.listStart, tentative: walk.tentative })
      walk = { ...walk, listStart: walk.folder, tentative: false }
    } else if (part.bracket === ')') {
      // `name()` writes a function.
      walk = { ...walk, ...outside.pop(), followed: walk.followed && before?.bracket !== '(' }
    } else {
      const step = afterPart(part, walk, alone)
      commits.push(...step.commits)
      walk = step.walk
    }
    before = part
  }
  return { commits, walk }
}

// Where each commit in `command` runs, read from `start`.
function commitsIn(command, start, substituted = false) {
  return walkThrough(command, start, substituted).commits
}

// Where the commits of `command` run.
// - `named`: each folder the command itself moves to (`git -C dir commit`, `cd dir && git commit`),
//   as written: absolute, `~/...`, or relative to the session folder.
// - `session`: a commit runs in the session folder.
// - `unknown`: a commit runs in a folder that is only known once the command runs.
export function commitFolders(command = '') {
  const commits = commitsIn(command, null)
  return {
    named: [...new Set(commits.filter((folder) => typeof folder === 'string'))],
    session: commits.includes(null),
    unknown: commits.includes(UNKNOWN),
  }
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

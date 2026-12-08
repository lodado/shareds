// Pure helpers for post-edit lint feedback. The Claude Code calls live in register.js.

const MAX_LINES = 15

// 1-based inclusive line ranges the call wrote, found in the file as it is now.
// null when the call cannot be located (it failed, or the file changed again).
export function writtenRanges(e, content) {
  if (e.tool === 'Write') return [[1, Infinity]]
  const texts = e.tool === 'MultiEdit' ? (e.edits ?? []).map((edit) => edit.new_string) : [e.new_string]
  const ranges = []
  for (const text of texts) {
    if (!text) continue
    const at = content.indexOf(text)
    if (at < 0) return null
    const start = content.slice(0, at).split('\n').length
    ranges.push([start, start + text.split('\n').length - 1])
  }
  return ranges.length > 0 ? ranges : null
}

const overlaps = (message, ranges) => {
  const first = message.line ?? 1
  const last = message.endLine ?? first
  return ranges.some(([from, to]) => first <= to && last >= from)
}

// ESLint JSON output -> diagnostics on the lines this call wrote. A parse error (no ruleId)
// breaks the whole file, so it is always kept.
export function diagnosticsInRanges(stdout, ranges) {
  let report
  try {
    report = JSON.parse(stdout)
  } catch {
    return null
  }
  if (!Array.isArray(report)) return null
  return report
    .flatMap((file) => file.messages ?? [])
    .filter((message) => !ignoredNotice(message))
    .filter((message) => message.fatal || overlaps(message, ranges))
}

// ESLint 8 has no --no-warn-ignored; it reports an explicitly passed ignored file as this rule-less warning.
const ignoredNotice = (message) =>
  message.ruleId == null && !message.fatal && /^File ignored\b/.test(message.message ?? '')

// ESLint 8 reads a flat config only from the folder it starts in, so a monorepo session at the root lints a package
// file with the root eslintrc instead of the package's own config. Start where the package lint script would: the
// nearest folder above the file with a flat config, else the session folder.
const FROM_NEAREST_FLAT_CONFIG = `file=$2
case $file in /*) ;; *) file=$PWD/$file ;; esac
dir=\${file%/*}
while [ -n "$dir" ]; do
  for name in eslint.config.js eslint.config.mjs eslint.config.cjs eslint.config.ts eslint.config.mts eslint.config.cts; do
    if [ -f "$dir/$name" ]; then cd "$dir" && exec npx --no-install eslint --format json $1 "$file"; fi
  done
  dir=\${dir%/*}
done
exec npx --no-install eslint --format json $1 "$file"`

// --no-warn-ignored exists only in flat-config ESLint; eslintrc mode (ESLint 8) rejects it as an invalid option.
export const eslintArgs = (path, { legacy = false } = {}) => [
  'sh',
  '-c',
  FROM_NEAREST_FLAT_CONFIG,
  'lint-guard',
  legacy ? '' : '--no-warn-ignored',
  path,
]

export const rejectsWarnIgnored = (stderr) => /Invalid option '--(?:no-)?warn-ignored'/.test(stderr)

// Typed lint calls a value unsafe when TypeScript cannot resolve its type at all: the module the line imports is not
// written yet, or the program is still loading. That says nothing about the line, so it waits for the next full lint.
const UNSAFE_RULE = /(?:^|\/)no-unsafe-(?:argument|assignment|call|member-access|return)$/
const UNRESOLVED_TYPE = /\b(?:could not|cannot) be resolved\b|\berror typed\b|\bof type error\b|\ban error array\b/

// A parse error that names the TypeScript project instead of the syntax: typed lint could not load the file.
const SETUP_ERROR = /tsconfig|parserOptions\.project|project service|allowDefaultProject/i

const position = (message) => `${message.line ?? 1}:${message.column ?? 1}`

// Sorts what ESLint reported on the written lines by what Claude can do about it right now:
// `shown` needs a change by hand, `fixable` is left to `eslint --fix`, `pending` waits for types
// that do not resolve yet, and `setup` is a typed-lint setup error, not something the edit wrote.
export function triage(messages) {
  const sorted = { shown: [], fixable: [], pending: [], setup: [] }
  const rest = []
  for (const message of messages) {
    const text = message.message ?? ''
    if (message.fatal && message.ruleId == null && SETUP_ERROR.test(text)) sorted.setup.push(message)
    else if (UNSAFE_RULE.test(message.ruleId ?? '') && UNRESOLVED_TYPE.test(text)) sorted.pending.push(message)
    else rest.push(message)
  }
  // A fix that shares its position with a finding that needs a person joins that row instead of the count.
  const byHand = new Set(rest.filter((message) => !message.fix).map(position))
  const leftToFix = (message) => Boolean(message.fix) && !byHand.has(position(message))
  for (const message of rest) (leftToFix(message) ? sorted.fixable : sorted.shown).push(message)
  return sorted
}

const isError = (message) => message.severity === 2 || Boolean(message.fatal)

// One row per position: rules that report the same spot name one defect, so the row keeps the first
// message and lists every rule.
function rows(path, shown) {
  const groups = new Map()
  for (const message of shown) groups.set(position(message), [...(groups.get(position(message)) ?? []), message])
  return [...groups.values()].map((group) => {
    const [first] = group
    const level = group.some(isError) ? 'error' : 'warn'
    const rules = [...new Set(group.map((message) => message.ruleId ?? 'parse'))].join(', ')
    return `  ${path}:${first.line ?? 1}:${first.column ?? 1} ${level} ${first.message} (${rules})`
  })
}

// The note for one edit, or null when nothing in it needs Claude now. Setup errors are not in it:
// the caller says those once.
export function formatDiagnostics(path, messages) {
  const { shown, fixable, pending } = triage(messages)
  const listed = rows(path, shown)
  if (listed.length === 0 && fixable.length === 0) return null
  const lines = []
  if (listed.length > 0) {
    lines.push(
      `lint-guard: ESLint found ${listed.length} problem(s) on the lines you just wrote. Fix the cause, do not hide it.`,
      ...listed.slice(0, MAX_LINES),
    )
    if (listed.length > MAX_LINES) lines.push(`  ...and ${listed.length - MAX_LINES} more`)
    if (fixable.length > 0) lines.push(`  ${fixable.length} more that \`eslint --fix\` repairs.`)
  } else {
    lines.push(
      `lint-guard: ESLint found ${fixable.length} finding(s) on the lines you just wrote that \`eslint --fix\` repairs.`,
    )
  }
  if (pending.length > 0) {
    lines.push(`  ${pending.length} more wait for types that do not resolve yet; the next full lint decides them.`)
  }
  return lines.join('\n')
}

// No ESLint, no config, or npx refusing to download one: nothing in this project lints the file.
export const eslintUnavailable = (stderr) =>
  /could not determine executable|not found|no eslint configuration|couldn't find an eslint\.config|could not find config|enoent|no such file|npx canceled/i.test(
    stderr,
  )

// npm's warnings, ESLint's banner and stack frames stand before and after the line that says what failed.
const NOT_THE_REASON = /^(?:npm warn\b|Oops! Something went wrong|ESLint: \d|at\s)/i
const MAX_REASON = 240

export function failureReason(stderr = '') {
  const lines = stderr
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
  const reason = lines.find((line) => !NOT_THE_REASON.test(line)) ?? lines[0] ?? 'no output'
  return reason.length > MAX_REASON ? `${reason.slice(0, MAX_REASON)}...` : reason
}

// One failure reads differently in each file it hits. Paths and numbers are taken out, so two
// reports of it compare equal.
export const causeKey = (reason) =>
  reason
    .split(/\s+/)
    .map((word) => (word.includes('/') ? '<path>' : word.replace(/\d+/g, '0')))
    .join(' ')

import {
  commitDirectory,
  describeHits,
  evasionsInDiff,
  evasionsInToolCall,
  hookBypass,
  inHome,
  isCodeFile,
  isGitCommit,
  slowTestReason,
  stagesInSameCommand,
} from './detect.js'
import {
  causeKey,
  diagnosticsInRanges,
  eslintArgs,
  eslintUnavailable,
  failureReason,
  formatDiagnostics,
  rejectsWarnIgnored,
  triage,
  writtenRanges,
} from './lint.js'

const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit'])
const LINT_TIMEOUT_MS = 45_000

const EVASION_MESSAGE =
  'lint-guard: do not hide a diagnostic. Fix its cause. If an exception is truly needed, ask the user and let them approve it.'

const bypassMessage = (id) =>
  [
    `lint-guard: the command skips git hooks (${id}). Run it without that, and let the hooks check it.`,
    'If a hook fails, fix what it reports, even a failure that predates your change, then commit or push again.',
    'If a hook is slow because it checks the whole repo, change it to check only the changed files instead of skipping it.',
  ].join('\n')

// The folder the commit runs in when the command moves there itself (`git -C dir commit`,
// `cd dir && git commit`); null when it names none.
async function commitFolder($, command) {
  const directory = commitDirectory(command)
  if (!directory?.startsWith('~')) return directory
  return inHome(directory, await $.env.get('HOME'))
}

// What the commit would add in `folder` (null: the session folder), as one diff.
async function diffBeforeCommit($, command, folder) {
  const diff = await diffAgainstHead($, folder)
  return stagesInSameCommand(command) ? `${diff}\n${await untrackedAsDiff($, folder)}` : diff
}

// A commit in a folder the command names cannot land in a session folder that holds no repository,
// so a diff git cannot read there is no reason to refuse it. The named folder is read by
// guardAllowedCommit.
async function landsOnlyElsewhere($, command) {
  if (commitDirectory(command) === null) return false
  const inside = await $.process.run(['git', 'rev-parse', '--is-inside-work-tree'])
  return inside.exitCode !== 0
}

const gitIn = (folder, args) => (folder === null ? ['git', ...args] : ['git', '-C', folder, ...args])

// `git diff HEAD` also covers `git add . && git commit` in one command, where nothing is staged yet.
async function diffAgainstHead($, folder) {
  const head = await $.process.run(gitIn(folder, ['diff', 'HEAD', '-U0', '--no-color']))
  if (head.exitCode === 0) return head.stdout
  // First commit of a repository has no HEAD.
  const staged = await $.process.run(gitIn(folder, ['diff', '--cached', '-U0', '--no-color']))
  if (staged.exitCode === 0) return staged.stdout
  throw new Error(staged.stderr.trim() || 'git diff failed')
}

const MAX_UNTRACKED = 200

// New files `git add` is about to stage are not in `git diff HEAD`; read them as all-added.
async function untrackedAsDiff($, folder) {
  // NUL-separated: without -z git quotes unusual names, which would not open.
  const listed = await $.process.run(gitIn(folder, ['ls-files', '-z', '--others', '--exclude-standard']))
  if (listed.exitCode !== 0) throw new Error(listed.stderr.trim() || 'git ls-files failed')
  const files = listed.stdout.split('\0').filter(isCodeFile)
  if (files.length > MAX_UNTRACKED) {
    throw new Error(
      `${files.length} untracked code files exceed the ${MAX_UNTRACKED} the guard reads; commit in smaller steps`,
    )
  }
  const parts = []
  for (const file of files) {
    // git lists the names from the folder it ran in.
    const lines = (await $.fs.read(folder === null ? file : `${folder}/${file}`)).split('\n')
    parts.push(`+++ b/${file}`, `@@ -0,0 +1,${lines.length} @@`, ...lines.map((line) => `+${line}`))
  }
  return parts.join('\n')
}

async function guardToolCall($, e, next) {
  const hits = evasionsInToolCall(e)
  if (hits.length > 0) return { deny: `${EVASION_MESSAGE}\n${describeHits(hits)}` }

  // Denied, not asked: an approved prompt still ships code the hooks never checked.
  const bypass = e.tool === 'Bash' ? hookBypass(e.command) : null
  if (bypass) return { deny: bypassMessage(bypass) }

  // The session folder is read for every commit, whatever folder the command names: a `cd` the
  // shell skips (`false && cd dir; git commit`) leaves the commit here.
  if (e.tool === 'Bash' && isGitCommit(e.command)) {
    let diff = ''
    try {
      diff = await diffBeforeCommit($, e.command, null)
    } catch (error) {
      if (!(await landsOnlyElsewhere($, e.command))) {
        return { deny: `lint-guard: cannot inspect the diff before commit (${error.message})` }
      }
    }
    const committed = evasionsInDiff(diff)
    if (committed.length > 0) return { deny: `${EVASION_MESSAGE}\n${describeHits(committed)}` }
  }
  const result = await next(e)
  if (!EDIT_TOOLS.has(e.tool)) return result
  // A clock wait has legitimate uses (fake timers, a negative assertion), so Claude gets the hint
  // and decides; the user is not asked.
  const wait = slowTestReason(e)
  if (wait) addNote($, e, `lint-guard: ${wait}. Keep it only when no element, event or barrier marks the moment.`)
  return withLintFeedback($, e, result)
}

// The folder a command names for its commit is read here, when the call has been allowed and is
// about to run, and not before: git would run in a folder the session did not start in, and a
// repository's own configuration can make git run programs. Once the call is allowed, the command
// runs git there anyway.
async function guardAllowedCommit($, e, next) {
  if (!isGitCommit(e.command)) return next(e)
  const folder = await commitFolder($, e.command)
  if (folder === null) return next(e)
  let diff
  try {
    diff = await diffBeforeCommit($, e.command, folder)
  } catch (error) {
    return { deny: `lint-guard: cannot inspect the diff in ${folder} before commit (${error.message})` }
  }
  const committed = evasionsInDiff(diff)
  if (committed.length > 0) return { deny: `${EVASION_MESSAGE}\n${describeHits(committed)}` }
  return next(e)
}

// Queues ESLint findings on the lines this call wrote for what Claude reads back. Never blocks:
// the edit already happened, and a lint that cannot run must not look like a clean file.
async function withLintFeedback($, e, result) {
  const path = e.file_path
  if (!isCodeFile(path)) return result
  try {
    const content = await $.fs.read(path)
    const ranges = writtenRanges(e, content)
    if (!ranges) return result
    let run = await $.process.run(eslintArgs(path), { timeoutMs: LINT_TIMEOUT_MS })
    if (rejectsWarnIgnored(run.stderr))
      run = await $.process.run(eslintArgs(path, { legacy: true }), { timeoutMs: LINT_TIMEOUT_MS })
    const messages = diagnosticsInRanges(run.stdout, ranges)
    if (!messages) {
      addOnce($, e, notRunNote(run.stderr))
      return result
    }
    for (const { message } of triage(messages).setup) addOnce($, e, { cause: message, text: setupNote(message) })
    const found = formatDiagnostics(path, messages)
    if (found) addNote($, e, found)
    return result
  } catch (error) {
    const cause = String(error?.message ?? error)
    addOnce($, e, { cause, text: `lint-guard: lint feedback failed (${cause}).` })
    return result
  }
}

// Why ESLint gave no report. A project with no ESLint is not a failure, but saying nothing would
// read as a clean file.
function notRunNote(stderr) {
  const cause = failureReason(stderr)
  const text = eslintUnavailable(stderr)
    ? `lint-guard: no ESLint to run here (${cause}), so edits in this project get no lint feedback.`
    : `lint-guard: ESLint did not run (${cause}), so this edit was not linted.`
  return { cause, text }
}

function setupNote(message) {
  return `lint-guard: typed lint cannot load this file (${message}). This is the lint setup, not the edit: a tsconfig.json has to include the file, and ESLint has to start in the folder its config expects.`
}

// A lint that cannot run fails the same way on every edit, and repeating it buries what an edit
// itself got wrong. Each loop (the main one, each subagent) hears a cause once.
const saidCauses = new Set()

function addOnce($, e, { cause, text }) {
  const key = `${e.agentId ?? 'main'}\n${causeKey(cause)}`
  if (saidCauses.has(key)) return
  saidCauses.add(key)
  addNote($, e, `${text} Said once per session for this cause.`)
}

// Claude reads a tool's result from the `tool_result` row the session stores, not from what
// tool.call returns. A note is parked here by tool_use_id and joined to that row by session.append.
const pendingNotes = new Map()

function addNote($, e, note) {
  if (!e.tool_use_id) return $.ui.toast(note)
  const earlier = pendingNotes.get(e.tool_use_id)
  pendingNotes.set(e.tool_use_id, earlier === undefined ? note : `${earlier}\n\n${note}`)
}

async function joinNotes($, e, next) {
  if (e.door !== 'tool-result' || pendingNotes.size === 0) return next(e)
  const content = e.message.content.map((block) => {
    const note = block.type === 'tool_result' ? pendingNotes.get(block.tool_use_id) : undefined
    if (note === undefined) return block
    pendingNotes.delete(block.tool_use_id)
    return Array.isArray(block.content)
      ? { ...block, content: [...block.content, { type: 'text', text: note }] }
      : { ...block, content: `${block.content}\n\n${note}` }
  })
  return next({ ...e, message: { ...e.message, content } })
}

export function register(on) {
  // A throwing hook is skipped by default, which would silently switch the guard off.
  // Fail closed for the calls it guards; other tools are never held up by a guard bug.
  on('tool.call', { tool: ['Edit', 'Write', 'MultiEdit', 'Bash'] }, guardToolCall).catch(async ($, e, next) => {
    if (next.called) return next(e)
    return { deny: `lint-guard failed (${next.error.kind}), so this ${e.tool} call was not run` }
  })
  on('tool.run', { tool: 'Bash' }, guardAllowedCommit).catch(async ($, e, next) => {
    if (next.called) return next(e)
    return { deny: `lint-guard failed (${next.error.kind}), so this ${e.tool} call was not run` }
  })
  on('session.append', joinNotes)
}

// The one place `claude -p` is started. A call says what it needs (directory, prompt, session, mode, model, budget) and
// gets back plain data; the permission flags, the lean settings and the output parsing live here so no caller can
// forget them. The prompt goes in through standard input, never on the command line.

import type { Run } from '../exec/exec.ts'
import { programEnv } from '../exec/env.ts'
import { CommandError } from '../exec/exec.ts'
import { redact } from '../store/redact.ts'

// plan: reads only, writes a plan. build: may edit and run the repo's own tooling. text: answers a question, no
// repo is involved. qa: looks at screenshots (images are read with the Read tool) and judges them.
type AgentMode = 'plan' | 'build' | 'text' | 'qa'

// opusplan plans on the strongest model and builds on the cheaper one inside the same session.
const AGENT_MODELS = ['opusplan', 'opus', 'sonnet', 'haiku'] as const
export type AgentModel = (typeof AGENT_MODELS)[number]

export const DEFAULT_MODEL: AgentModel = 'opusplan'

const MODEL_NAMES: ReadonlySet<unknown> = new Set(AGENT_MODELS)

export const isAgentModel = (value: unknown): value is AgentModel => MODEL_NAMES.has(value)

export interface AgentCall {
  cwd: string
  prompt: string
  sessionId: string
  // The session exists already: continue it instead of starting it.
  resume: boolean
  mode: AgentMode
  model: AgentModel
  maxBudgetUsd: number
  timeoutMs: number
  signal?: AbortSignal
  // Run with the owner's own claude setup: their CLAUDE.md, skills, plugins, hooks and MCP servers, and the repository's.
  ownSetup?: boolean
  // A session the owner goes on with by hand keeps the run's restrictions and tool list, not only safe mode.
  limitedResume?: boolean
  // More environment for claude and the programs it starts.
  env?: Readonly<Record<string, string>>
}

export interface AgentResult {
  ok: boolean
  text: string
  costUsd: number
  // The reason the run stopped, as claude reports it ("success", "error_max_budget_usd", …).
  subtype: string
}

export type Agent = (call: AgentCall) => Promise<AgentResult>

export class AgentAborted extends Error {
  constructor() {
    super('the agent was stopped')
    this.name = 'AgentAborted'
  }
}

// `continued`: Ctrl+C, and the tab now has the session open for the owner. `ended`: the tab closed, or claude was
// stopped before it started, so there is no session in the tab to go on with.
export type TabStopReason = 'continued' | 'ended'

// The owner stopped the run in the terminal tab it ran in. Like a stop from Slack, with what the run had spent when
// claude still reported it.
export class AgentStoppedInTab extends AgentAborted {
  readonly costUsd: number | undefined
  readonly reason: TabStopReason

  constructor(costUsd: number | undefined, reason: TabStopReason) {
    super()
    this.name = 'AgentStoppedInTab'
    this.costUsd = costUsd
    this.reason = reason
  }
}

// A claude of the same session is running already, most likely the one the owner went on with in an Orca tab after a
// Ctrl+C. Two of them would write the same session and the same worktree, so the run did not start and spent nothing.
export class AgentSessionBusy extends Error {
  constructor() {
    super('a claude of this session is running already')
    this.name = 'AgentSessionBusy'
  }
}

const READ_TOOLS = ['Read', 'Glob', 'Grep']

// What a build may run without asking: edit files, run the repository's own checks, and commit. Anything else would
// need an answer, and nobody answers in a headless run. Programs that run whatever they are given (node, npx, npm,
// pnpm exec, pnpm dlx) and anything that talks to a remote (git push, gh) are deliberately not here.
const BUILD_TOOLS = [
  ...READ_TOOLS,
  'Edit',
  'Write',
  'Bash(pnpm lint)',
  'Bash(pnpm run lint)',
  'Bash(pnpm typecheck)',
  'Bash(pnpm run typecheck)',
  'Bash(pnpm type-check)',
  'Bash(pnpm run type-check)',
  'Bash(pnpm test:agent:*)',
  'Bash(pnpm run test:agent:*)',
  'Bash(pnpm test)',
  'Bash(pnpm test:*)',
  'Bash(pnpm run test)',
  'Bash(pnpm run test:*)',
  'Bash(pnpm build)',
  'Bash(pnpm run build)',
  'Bash(git status:*)',
  'Bash(git diff:*)',
  'Bash(git log:*)',
  'Bash(git add:*)',
  'Bash(git commit:*)',
  'Bash(ls:*)',
]

// Files that run on their own at a commit or on a server. A build that rewrote them could make the next commit, or the
// pull request, run anything, so a change there is for the owner to make.
const NEVER_CHANGED = ['Edit(.husky/**)', 'Write(.husky/**)', 'Edit(.github/**)', 'Write(.github/**)']

const MODE_TOOLS: Record<AgentMode, readonly string[]> = {
  plan: READ_TOOLS,
  build: BUILD_TOOLS,
  text: READ_TOOLS,
  qa: ['Read'],
}

const MODE_PERMISSION: Record<AgentMode, 'plan' | 'acceptEdits'> = {
  plan: 'plan',
  build: 'acceptEdits',
  text: 'plan',
  qa: 'plan',
}

// With the owner's own setup the model may use the owner's skills and start helpers, and in a headless run a tool that
// is not listed is refused, so both have to be.
const OWN_SETUP_TOOLS = ['Skill', 'Agent']

// Commands that reach a remote, the keychain or another program's windows. Only a second line of defence: with the
// owner's own setup the owner's settings are loaded, and a rule there such as `allow: ["Bash"]` lets every command run
// no matter what `--allowedTools` says (checked live, 2026-10-23). A deny rule beats an allow rule, but any program
// that runs what it is given gets around a list of names, so this is no boundary.
const OWN_SETUP_DENY = [
  'Bash(git push:*)',
  'Bash(git remote:*)',
  'Bash(gh:*)',
  'Bash(curl:*)',
  'Bash(wget:*)',
  'Bash(ssh:*)',
  'Bash(scp:*)',
  'Bash(security:*)',
  'Bash(osascript:*)',
]

function modeFlags(call: AgentCall): string[] {
  const own = call.ownSetup === true
  const tools = [...MODE_TOOLS[call.mode], ...(own ? OWN_SETUP_TOOLS : [])]
  const denied = [...(call.mode === 'build' ? NEVER_CHANGED : []), ...(own ? OWN_SETUP_DENY : [])]
  return [
    '--permission-mode',
    MODE_PERMISSION[call.mode],
    '--allowedTools',
    tools.join(','),
    ...(denied.length > 0 ? ['--disallowedTools', denied.join(',')] : []),
  ]
}

// `Bash(git commit:*)` is the tool `Bash`: the tools a mode may have, without their patterns.
const toolNames = (tools: readonly string[]): string[] => [
  ...new Set(tools.map((tool) => tool.split('(', 1)[0] ?? tool)),
]

// By default the run is cut off from the owner: `--safe-mode` loads no CLAUDE.md, plugin, hook, skill or MCP server, and
// `--restricted` ignores the settings files of the owner, the repository and the folder, removes every tool that runs
// commands except the ones named by `--tools`, and keeps the file tools inside the working folder. The owner's own
// settings matter here: `allow: ["Bash"]` in them made every command run despite the exact list below, in safe mode too
// (checked live, 2026-10-23). The runs that need the owner's skills ask for `ownSetup` and give that protection up.
export const setupFlags = (call: AgentCall): string[] =>
  call.ownSetup === true ? [] : ['--safe-mode', '--restricted', '--tools', toolNames(MODE_TOOLS[call.mode]).join(',')]

// `stream-json` prints every message as it comes, one JSON object a line, and ends with the same result object.
export function claudeArgs(call: AgentCall, output: 'json' | 'stream-json' = 'json'): string[] {
  return [
    '-p',
    '--output-format',
    output,
    ...(output === 'stream-json' ? ['--verbose'] : []),
    '--model',
    call.model,
    '--max-budget-usd',
    String(call.maxBudgetUsd),
    ...setupFlags(call),
    // Nobody answers a permission prompt here, so anything not allowed below is denied at once.
    '--permission-prompts',
    'none',
    ...modeFlags(call),
    ...(call.resume ? ['--resume', call.sessionId] : ['--session-id', call.sessionId]),
  ]
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

// The answer is one result object, or a list of events that ends with it. Secrets are removed before the text goes
// anywhere: it ends up in Slack and in the log.
export function parseAgentOutput(stdout: string): AgentResult | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(stdout)
  } catch {
    return null
  }
  return resultOf(Array.isArray(parsed) ? parsed : [parsed])
}

// The output of `--output-format stream-json`: one event a line. A line cut off by a stop is left out.
export function parseStreamOutput(text: string): AgentResult | null {
  const events = text.split('\n').flatMap((line): unknown[] => {
    try {
      return [JSON.parse(line)]
    } catch {
      return []
    }
  })
  return resultOf(events)
}

function resultOf(events: readonly unknown[]): AgentResult | null {
  const entry = events.findLast((event) => isRecord(event) && event.type === 'result')
  if (!isRecord(entry)) return null
  const subtype = typeof entry.subtype === 'string' ? entry.subtype : 'unknown'
  return {
    ok: entry.is_error !== true && subtype === 'success',
    text: redact(typeof entry.result === 'string' ? entry.result : ''),
    costUsd: typeof entry.total_cost_usd === 'number' ? entry.total_cost_usd : 0,
    subtype,
  }
}

// What claude says on standard error when the session id does not match what is on disk.
const ALREADY_IN_USE = /is already in use/i
const NOT_FOUND = /no conversation found/i

// A first call that died after claude saved the session, or a resume of a session that was never saved: the session on
// disk, not our bookkeeping, has the last word, so the call is made once more the other way.
export function switchedSession(call: AgentCall, stderr: string): AgentCall | undefined {
  if (!call.resume && ALREADY_IN_USE.test(stderr)) return { ...call, resume: true }
  if (call.resume && NOT_FOUND.test(stderr)) return { ...call, resume: false }
  return undefined
}

export function createClaudeAgent(run: Run): Agent {
  async function attempt(call: AgentCall, mayRetry: boolean): Promise<AgentResult> {
    // Read through a function: the signal can be aborted while the program runs.
    const wasStopped = (): boolean => call.signal?.aborted === true
    if (wasStopped()) throw new AgentAborted()
    try {
      const { stdout } = await run('claude', claudeArgs(call), {
        cwd: call.cwd,
        input: call.prompt,
        timeoutMs: call.timeoutMs,
        signal: call.signal,
        inheritEnv: programEnv,
        env: call.env ?? {},
      })
      const result = parseAgentOutput(stdout)
      if (result === null) return { ok: false, text: 'claude printed no result', costUsd: 0, subtype: 'no_result' }
      return result
    } catch (error) {
      if (wasStopped()) throw new AgentAborted()
      if (!(error instanceof CommandError)) throw error
      const switched = mayRetry ? switchedSession(call, error.stderr) : undefined
      if (switched !== undefined) return attempt(switched, false)
      // claude exits non-zero when a budget or turn limit stops it, but still reports the cost on standard output.
      const reported = parseAgentOutput(error.stdout)
      if (reported !== null) return { ...reported, ok: false }
      return { ok: false, text: error.message, costUsd: 0, subtype: 'process_failed' }
    }
  }
  return (call) => attempt(call, true)
}

import type { Agent, AgentCall, AgentResult } from '../agent/claude'
import type { Run } from '../exec/exec'
import type { PrState } from '../github/github'
import type { ItemEvent } from '../machine/machine'
import type { Issue, IssueComment, IssueTrackerPort } from '../ports/issue-tracker'
import type { QaInput, QaOutcome } from '../qa/qa'
import type { PrInfo, ReviewGate, ReviewMeta } from '../review/review'
import type { ItemMeta, Store } from '../store/store'
import type { ReviewGithub } from './review-work'
import type { WorkerConfig } from './worker'
import { Buffer } from 'node:buffer'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { AgentAborted, AgentSessionBusy, AgentStoppedInTab } from '../agent/claude'
import { CommandError } from '../exec/exec'
import { NO_HOOKS } from '../github/github'
import { createSqliteItemRepository } from '../infra/sqlite-item-repository'
import { worktreeNameFor } from '../orca/worktree'
import { CommentUncertain } from '../ports/issue-tracker'
import { mergeLockOf } from '../review/review'
import { createReviewItem } from '../review/start'
import {
  applyEvent,
  closeStore,
  createItems,
  getItem,
  itemKeyOf,
  listEvents,
  logEvent,
  openStore,
} from '../store/store'
import {
  beginRun,
  cardAt,
  countActiveRuns,
  endRun,
  getWorkspace,
  listRuns,
  pendingInstruction,
  RESTARTED_DETAIL,
  saveWorkspace,
  setPlan,
  setPrUrl,
  spentOnItem,
  STOPPED_DETAIL,
} from '../store/work'
import { createWorker, retriesLeft } from './worker'

const OWNER = 'UOWNER'
const PR_URL = 'https://github.com/acme/web-app/pull/7'
const THREAD = 'dm:D1:100.1'

const CONFIG: WorkerConfig = {
  maxTotal: 3,
  maxPerRepo: 1,
  maxCostPerItemUsd: 5,
  planBudgetUsd: 1,
  buildBudgetUsd: 2,
  qaBudgetUsd: 1,
  planTimeoutMs: 1000,
  buildTimeoutMs: 2000,
  maxAttempts: 2,
  prEnabled: false,
  ownSetup: true,
  baseOverrides: {},
}

// The time the worker sees, in milliseconds; a test moves it to let a pause pass.
const clock = { now: 1_000_000 }

const opened: Store[] = []
const temporaryDirs: string[] = []
afterEach(() => {
  for (const dir of temporaryDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
  clock.now = 1_000_000
  for (const store of opened.splice(0)) closeStore(store)
})

const ok = (text: string, costUsd = 0.3): AgentResult => ({ ok: true, text, costUsd, subtype: 'success' })

interface Rig {
  store: Store
  worker: ReturnType<typeof createWorker>
  calls: AgentCall[]
  commands: string[]
  // The extra environment of each command, by its line.
  envs: Map<string, Readonly<Record<string, string>>>
  posted: { text: string; blocks: readonly unknown[] | undefined; channel: string; threadTs: string | undefined }[]
  qaInputs: QaInput[]
  // Every command and agent call, in the order they happened.
  order: string[]
  openDmCalls: () => number
  // How many times the Slack thread of an item was read.
  threadReads: () => number
  // The messages each read of a thread was asked to keep, in order.
  threadFocus: (readonly string[])[]
  // The pull requests the worker asked the host about, in order.
  prAsks: string[]
  // What a review did on GitHub, in order: `readPr <url>`, `approve <url>`, `push <head>`, `merge <url> <oid>`, ...
  github: string[]
}

interface RigOptions {
  config?: Partial<WorkerConfig>
  agent?: (call: AgentCall, index: number) => Promise<AgentResult>
  failCommand?: string
  dirty?: boolean
  noRepo?: string
  postFails?: boolean
  // Posting to this channel fails; every other channel works.
  failChannel?: string
  // What `git merge-base` prints: the commit the branch started from.
  mergeBase?: string
  // The branch has no upstream (the host deleted it after the merge): comparing with it fails.
  noUpstream?: boolean
  // What the host says about each pull request, by address; open when not given. An Error is a failed question.
  prStates?: Readonly<Record<string, PrState | Error>>
  // The agent left no commit on top of the base.
  noCommit?: boolean
  // The branch the worktree is on after the agent ran; the worktree's own branch when not given.
  branchNow?: string
  // Runs when a command whose line contains the text is started, before it answers.
  onCommand?: { includes: string; run: (line: string) => void }
  // Runs inside the n-th post to Slack (counted from 0), before it answers.
  onPost?: { index: number; run: () => void }
  // How many times opening the DM channel fails before it works.
  openDmFailures?: number
  // What Visual QA answers; skipped when not given.
  qa?: (input: QaInput) => Promise<QaOutcome>
  // What GitHub says about the pull request under review, over an open one of a teammate.
  pr?: Partial<PrInfo>
  // What GitHub says about the checks of the pull request under review; passing, at the pushed commit, when not given.
  gate?: Partial<ReviewGate>
  // What GitHub says about the pull request at the n-th read (counted from 0), over `pr`.
  prByRead?: readonly Partial<PrInfo>[]
  // The GitHub calls of a review that fail.
  githubFails?: readonly (keyof ReviewGithub)[]
  // The commit a fixing agent leaves: `git rev-parse HEAD` prints it once a build ran and made a commit, and GitHub
  // shows it as the head once it was pushed.
  fixedHead?: string
  // Runs inside the read of the checks, before it answers.
  onGate?: () => void
  // Whether a claude of the asked session runs now (the owner's, after a Ctrl+C); never when not given.
  sessionBusy?: () => boolean
  // The merges in progress, as the buttons hold them.
  mergeLocks?: Set<string>
  // The issue tracker of the auto items.
  issues?: { tracker: IssueTrackerPort; reporters: readonly string[] }
  // What the commits of the branch touched, as `git log --name-only` prints it.
  touched?: string
  // The lines the commits added, as `git log -p` prints them.
  patch?: string
}

// The pull request a review item is about, and the commit at its head.
const PR_HEAD = 'a'.repeat(40)
// The commit the fixing agent of a review leaves on top of it.
const FIXED_HEAD = 'f'.repeat(40)
const REVIEW_PR = 'https://github.com/acme/web-app/pull/7'
const REVIEW: ReviewMeta = {
  prUrl: REVIEW_PR,
  slug: 'acme/web-app',
  number: 7,
  head: 'feature/login',
  base: 'develop',
  title: 'Add login',
  manual: false,
}
const OPEN_PR: PrInfo = {
  url: REVIEW_PR,
  state: 'OPEN',
  isDraft: false,
  author: 'teammate',
  reviewRequests: [],
  isCrossRepository: false,
  headRefName: 'feature/login',
  headRefOid: PR_HEAD,
  baseRefName: 'develop',
  title: 'Add login',
  body: 'please review',
}

// What `git log` prints of the commits: their files, or their lines.
const logOutput = (line: string, options: RigOptions): string =>
  line.includes('--name-only') ? options.touched ?? 'a.ts\n' : options.patch ?? '+const a = 1\n'

// What the commands of orca, git and gh print in the rig, as far as the worker reads them.
function commandOutput(line: string, args: readonly string[], options: RigOptions): string {
  if (line.includes('worktree create')) {
    const name = args[args.indexOf('--name') + 1] ?? 'x'
    const worktree = { id: `r::/wt/${name}`, path: `/wt/${name}`, branch: `refs/heads/${name}` }
    return JSON.stringify({ result: { worktree } })
  }
  if (line.startsWith('orca terminal create')) {
    const terminal = { handle: 'term_5b70a478-6623-408a-8919-d4eced9eb295', title: 'x' }
    return JSON.stringify({ result: { terminal } })
  }
  if (line.includes(' log ')) return logOutput(line, options)
  if (line.includes('merge-base')) return `${options.mergeBase ?? ''}\n`
  if (line.includes('symbolic-ref')) return `${options.branchNow ?? 'dispatch-a'}\n`
  if (line.includes('status --porcelain')) return options.dirty ? ' M a.ts\n' : ''
  if (line.includes('rev-list')) {
    // `@{upstream}..HEAD` is the unpushed-work check of a cleanup; `<base>..HEAD` is the commit check of a build.
    const nothingNew = line.includes('@{upstream}') || options.noCommit === true
    return nothingNew ? '0\n' : '1\n'
  }
  if (line.includes('pr create')) return `${PR_URL}\n`
  if (line.includes('remote get-url')) return 'https://github.com/acme/web-app.git\n'
  if (line.includes(' diff ')) return 'diff --git a/a.ts b/a.ts\n+const x = 1\n'
  return ''
}

function fakeGithub(options: RigOptions, calls: string[]): ReviewGithub {
  const answer = <T>(name: keyof ReviewGithub, line: string, value: T): Promise<T> => {
    calls.push(line)
    if (options.githubFails?.includes(name) === true) return Promise.reject(new Error(`${name} failed`))
    return Promise.resolve(value)
  }
  // The head of the pull request on GitHub: what the bot pushed, once it did.
  let head = PR_HEAD
  let reads = 0
  return {
    readPr: (url) => {
      reads += 1
      return answer('readPr', `readPr ${url}`, {
        ...OPEN_PR,
        headRefOid: head,
        ...options.pr,
        ...options.prByRead?.[reads - 1],
      })
    },
    readGate: (url) => {
      options.onGate?.()
      return answer('readGate', `readGate ${url}`, {
        state: 'OPEN',
        ci: 'pass',
        decision: '',
        headOid: head,
        ...options.gate,
      })
    },
    approve: (review, oid) => answer('approve', `approve ${review.prUrl} ${oid}`, undefined),
    merge: (url, oid) => answer('merge', `merge ${url} ${oid}`, undefined),
    push: (path, branch) => {
      const pushed = answer('push', `push ${path} ${branch}`, undefined)
      if (options.githubFails?.includes('push') !== true) head = options.fixedHead ?? head
      return pushed
    },
    ownerLogin: () => answer('ownerLogin', 'ownerLogin', 'owner-login'),
  }
}

function rig(options: RigOptions = {}): Rig {
  const store = openStore(':memory:')
  opened.push(store)
  const calls: AgentCall[] = []
  const commands: string[] = []
  const envs: Rig['envs'] = new Map()
  const posted: Rig['posted'] = []
  const qaInputs: QaInput[] = []
  const order: string[] = []
  let openDmCalls = 0
  let threadReads = 0
  const threadFocus: (readonly string[])[] = []
  const prAsks: string[] = []
  const github: string[] = []
  const run: Run = (file, args, runOptions) => {
    const line = `${file} ${args.join(' ')}`
    commands.push(line)
    envs.set(line, runOptions?.env ?? {})
    order.push(line)
    if (options.onCommand !== undefined && line.includes(options.onCommand.includes)) options.onCommand.run(line)
    if (options.failCommand !== undefined && line.includes(options.failCommand)) {
      return Promise.reject(new CommandError(file, 1, 'it failed'))
    }
    if (options.noUpstream === true && line.includes('@{upstream}')) {
      return Promise.reject(new CommandError(file, 128, 'no upstream configured'))
    }
    if (line.includes('rev-parse --verify refs/heads/')) {
      return Promise.resolve({ stdout: `${FIXED_HEAD}\n`, stderr: '' })
    }
    if (line.includes('rev-parse HEAD')) {
      const fixed = options.noCommit !== true && calls.some((call) => call.mode === 'build')
      return Promise.resolve({ stdout: `${fixed ? options.fixedHead ?? PR_HEAD : PR_HEAD}\n`, stderr: '' })
    }
    return Promise.resolve({ stdout: commandOutput(line, args, options), stderr: '' })
  }
  const agent: Agent = (call) => {
    calls.push(call)
    order.push('<agent>')
    return (options.agent ?? (() => Promise.resolve(ok('the plan'))))(call, calls.length - 1)
  }
  const worker = createWorker({
    store,
    run,
    agent,
    ownerId: OWNER,
    config: { ...CONFIG, ...options.config },
    slack: {
      openDm: () => {
        openDmCalls += 1
        const failuresLeft = options.openDmFailures ?? 0
        if (openDmCalls <= failuresLeft) return Promise.reject(new Error('conversations.open failed'))
        return Promise.resolve('D1')
      },
      postMessage: (args) => {
        if (options.postFails) return Promise.reject(new Error('slack is down'))
        if (options.failChannel === args.channel) return Promise.reject(new Error('not_in_channel'))
        if (options.onPost?.index === posted.length) options.onPost.run()
        posted.push({ text: args.text, blocks: args.blocks, channel: args.channel, threadTs: args.threadTs })
        return Promise.resolve({ channel: args.channel, ts: `${posted.length}.5` })
      },
    },
    repoPath: (repo) => Promise.resolve(repo === options.noRepo ? undefined : `/repos/${repo}`),
    loadThread: (_item, focus) => {
      threadReads += 1
      threadFocus.push(focus ?? [])
      return Promise.resolve('thread text')
    },
    newSessionId: () => '11111111-1111-4111-8111-111111111111',
    qa: (input) => {
      qaInputs.push(input)
      return (options.qa ?? (() => Promise.resolve({ status: 'skipped', reason: 'UI 파일 변경 없음', costUsd: 0 })))(
        input,
      )
    },
    now: () => clock.now,
    prState: (prUrl) => {
      prAsks.push(prUrl)
      const answer = options.prStates?.[prUrl] ?? 'open'
      return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer)
    },
    github: fakeGithub(options, github),
    sessionBusy: () => Promise.resolve(options.sessionBusy?.() === true),
    ...(options.mergeLocks === undefined ? {} : { mergeLocks: options.mergeLocks }),
    ...(options.issues === undefined ? {} : { issues: options.issues }),
  })
  return {
    store,
    worker,
    calls,
    commands,
    envs,
    order,
    posted,
    qaInputs,
    openDmCalls: () => openDmCalls,
    threadReads: () => threadReads,
    threadFocus,
    prAsks,
    github,
  }
}

const TO_PLANNING: ItemEvent[] = [{ type: 'triage', handled: false, confident: true }]
const TO_IMPLEMENTING: ItemEvent[] = [
  ...TO_PLANNING,
  { type: 'plan_ready', current: true },
  { type: 'approve', owner: true, card: 'plan', fresh: true },
]

function item(store: Store, repo: string, events: readonly ItemEvent[], n = 1): string {
  const thread = `${THREAD}${n}`
  createItems(store, thread, [repo], {
    source: 'dm',
    tasks: { [repo]: 'Fix it' },
    meta: { [repo]: { summary: 'Fix it', url: 'https://x.test/t' } },
  })
  const key = itemKeyOf(thread, repo)
  for (const event of events) applyEvent(store, key, event)
  return key
}

// An item with more in its meta than `item` gives: what the owner chose, or what the digest showed.
function itemWithMeta(store: Store, repo: string, events: readonly ItemEvent[], extra: ItemMeta): string {
  const thread = `${THREAD}7`
  // A mention, like the items a digest build starts from.
  createItems(store, thread, [repo], { meta: { [repo]: { summary: 'Fix it', url: 'https://x.test/t', ...extra } } })
  const key = itemKeyOf(thread, repo)
  for (const event of events) applyEvent(store, key, event)
  return key
}

// An item whose plan was approved, with a worktree, ready for its build.
function approvedInWorktree(r: Rig): string {
  const key = item(r.store, 'web-app', TO_IMPLEMENTING)
  saveWorkspace(r.store, key, {
    sessionId: '11111111-1111-4111-8111-111111111111',
    path: '/wt/a',
    branch: 'dispatch-a',
    baseRef: 'origin/develop',
  })
  setPlan(r.store, key, 'the plan')
  return key
}

const stageOf = (store: Store, key: string): string | undefined => getItem(store, key)?.stage

// The agent is called a few awaits after tick() returns, so a test that needs it running waits for the call.
async function until(condition: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 200 && !condition(); attempt += 1) {
    await new Promise((resolve) => {
      setImmediate(resolve)
    })
  }
  expect(condition()).toBe(true)
}

async function settle(r: Rig): Promise<void> {
  await r.worker.tick()
  await r.worker.idle()
}

function buttonIds(blocks: readonly unknown[] | undefined): string[] {
  return JSON.stringify(blocks ?? []).match(/item\.\w+:\d+/g) ?? []
}

describe('worker as an item that waits in planning', () => {
  it('to be planned: a worktree made from develop, a plan card posted, the item in planned', async () => {
    const r = rig()
    const key = item(r.store, 'web-app', TO_PLANNING)
    await settle(r)
    expect(stageOf(r.store, key)).toBe('planned')
    const workspace = getWorkspace(r.store, key)
    expect(workspace).toMatchObject({
      baseRef: 'origin/develop',
      plan: 'the plan',
      sessionId: '11111111-1111-4111-8111-111111111111',
    })
    expect(workspace?.path.startsWith('/wt/dispatch-')).toBe(true)
    expect(r.calls).toHaveLength(1)
    expect(r.calls[0]).toMatchObject({
      cwd: workspace?.path,
      mode: 'plan',
      model: 'opusplan',
      resume: false,
      maxBudgetUsd: 1,
    })
    expect(r.calls[0]?.prompt).toContain('repository web-app (branch base: origin/develop)')
    expect(r.posted).toHaveLength(1)
    expect(r.posted[0]?.text).toBe('플랜: web-app')
    expect(buttonIds(r.posted[0]?.blocks)).toStrictEqual(['item.approve_plan:1', 'item.reject:1'])
    expect(listRuns(r.store, key)).toMatchObject([
      { kind: 'plan', state: 'succeeded', costUsd: 0.3, detail: 'planned' },
    ])
    expect(r.commands.filter((c) => c.includes('workspace-status'))).toHaveLength(1)
  })

  it('to be failed with a retry card when the agent stops', async () => {
    const r = rig({
      agent: () => Promise.resolve({ ok: false, text: '', costUsd: 1, subtype: 'error_max_budget_usd' }),
    })
    const key = item(r.store, 'web-app', TO_PLANNING)
    await settle(r)
    expect(stageOf(r.store, key)).toBe('failed')
    expect(listRuns(r.store, key)[0]).toMatchObject({
      state: 'failed',
      costUsd: 1,
      detail: 'the agent stopped (error_max_budget_usd)',
    })
    expect(r.posted[0]?.text).toBe('실패: web-app')
    expect(buttonIds(r.posted[0]?.blocks)).toStrictEqual(['item.retry:0'])
  })

  it('to be failed when the agent answers with an empty plan', async () => {
    const r = rig({ agent: () => Promise.resolve(ok('  \n')) })
    const key = item(r.store, 'web-app', TO_PLANNING)
    await settle(r)
    expect(stageOf(r.store, key)).toBe('failed')
    expect(listRuns(r.store, key)[0]?.detail).toBe('the agent made no plan')
  })

  it('to be failed with the reason when the repo is not registered in Orca', async () => {
    const r = rig({ noRepo: 'web-app' })
    const key = item(r.store, 'web-app', TO_PLANNING)
    await settle(r)
    expect(stageOf(r.store, key)).toBe('failed')
    expect(listRuns(r.store, key)[0]?.detail).toBe('the repo web-app is not registered in Orca')
    expect(r.calls).toStrictEqual([])
  })

  it('to be failed when Slack is down while the plan card is posted', async () => {
    const r = rig({ postFails: true })
    const key = item(r.store, 'web-app', TO_PLANNING)
    await settle(r)
    expect(stageOf(r.store, key)).toBe('failed')
    expect(listEvents(r.store, { itemKey: key }).some((event) => event.type === 'notify_failed')).toBe(true)
    // The plan was written and paid for before the post failed: the run says so and the plan is kept for a retry.
    expect(listRuns(r.store, key)[0]).toMatchObject({ state: 'succeeded', costUsd: 0.3, detail: 'planned' })
    expect(getWorkspace(r.store, key)?.plan).toBe('the plan')
  })

  it('to be branched from main when the repo has no develop', async () => {
    const r = rig({ failCommand: 'refs/remotes/origin/develop' })
    const key = item(r.store, 'web-app', TO_PLANNING)
    await settle(r)
    expect(getWorkspace(r.store, key)?.baseRef).toBe('origin/main')
  })

  it('to be branched from the base the owner chose for that repo', async () => {
    const r = rig({ config: { baseOverrides: { 'web-app': 'stage' } } })
    const key = item(r.store, 'web-app', TO_PLANNING)
    await settle(r)
    expect(getWorkspace(r.store, key)?.baseRef).toBe('origin/stage')
  })
})

// An agent that works until it is stopped.
const hangAgent: NonNullable<RigOptions['agent']> = (call) =>
  new Promise((_resolve, reject) => {
    if (call.signal?.aborted === true) {
      reject(new AgentAborted())
      return
    }
    call.signal?.addEventListener('abort', () => {
      reject(new AgentAborted())
    })
  })

describe('worker as an owner who stops or changes a plan that is being made', () => {
  const hang = hangAgent

  it('to be a run that ended as stopped, with no card and no failure, when the agent is aborted', async () => {
    const r = rig({ agent: hang })
    const key = item(r.store, 'web-app', TO_PLANNING)
    await r.worker.tick()
    r.worker.abort(key)
    await r.worker.idle()
    expect(stageOf(r.store, key)).toBe('planning')
    expect(listRuns(r.store, key)[0]).toMatchObject({ state: 'failed', detail: STOPPED_DETAIL })
    expect(r.posted).toStrictEqual([])
    expect(retriesLeft(r.store, key, { maxAttempts: 1, maxCostPerItemUsd: 100 })).toBe(true)
  })

  it('to be made again by the next tick, from the owner request, in the same session', async () => {
    const r = rig({ agent: (_call, index) => Promise.resolve(ok(index === 0 ? 'first plan' : 'second plan')) })
    const key = item(r.store, 'web-app', TO_PLANNING)
    await settle(r)
    applyEvent(r.store, key, { type: 'revise', owner: true })
    logEvent(r.store, { itemKey: key, kind: 'inbound', type: 'revise_text', payload: { text: 'make it blue' } })
    expect(stageOf(r.store, key)).toBe('planning')
    await settle(r)
    expect(r.calls[1]?.prompt).toContain('asks for a change: make it blue')
    expect(r.calls[1]).toMatchObject({ resume: true, sessionId: '11111111-1111-4111-8111-111111111111' })
    expect(getWorkspace(r.store, key)?.plan).toBe('second plan')
    expect(stageOf(r.store, key)).toBe('planned')
    expect(r.posted).toHaveLength(2)
  })

  it('to be dropped without a card when the request arrives while the answer is already on its way', async () => {
    let release: (result: AgentResult) => void = (_result) => undefined
    const r = rig({
      agent: () =>
        new Promise((resolve) => {
          release = resolve
        }),
    })
    const key = item(r.store, 'web-app', TO_PLANNING)
    await r.worker.tick()
    await until(() => r.calls.length === 1)
    r.worker.abort(key)
    release(ok('old plan'))
    await r.worker.idle()
    expect(r.posted).toStrictEqual([])
    expect(getWorkspace(r.store, key)?.plan).toBe('')
    expect(listRuns(r.store, key)[0]).toMatchObject({ state: 'failed', detail: STOPPED_DETAIL, costUsd: 0.3 })
  })

  it('to be aborted for every running job on stop', async () => {
    const r = rig({ agent: hang })
    const a = item(r.store, 'web-app', TO_PLANNING, 1)
    const b = item(r.store, 'api-server', TO_PLANNING, 2)
    await r.worker.tick()
    await until(() => r.calls.length === 2)
    r.worker.stop()
    await r.worker.idle()
    expect([a, b].map((key) => listRuns(r.store, key)[0]?.detail)).toStrictEqual([STOPPED_DETAIL, STOPPED_DETAIL])
  })
})

describe('worker as an approved plan that waits in implementing', () => {
  function building(r: Rig, n = 1): string {
    const key = item(r.store, 'web-app', TO_IMPLEMENTING, n)
    saveWorkspace(r.store, key, {
      sessionId: '11111111-1111-4111-8111-111111111111',
      path: '/wt/a',
      branch: 'dispatch-a',
      baseRef: 'origin/develop',
    })
    setPlan(r.store, key, 'the plan')
    beginRun(r.store, key, 'plan', { registered: true, allowed: true, valid: true })
    endRun(r.store, listRuns(r.store, key)[0]?.id ?? 0, { type: 'finish', ok: true, valid: true }, { costUsd: 0.3 })
    return key
  }

  it('to be a local commit in shadow mode: item in pr_open, no push, a card with only a discard button', async () => {
    const r = rig({ agent: () => Promise.resolve(ok('Changed it.\nlint PASS\nRESULT: PASS')) })
    const key = building(r)
    await settle(r)
    expect(stageOf(r.store, key)).toBe('pr_open')
    expect(r.calls[0]).toMatchObject({ mode: 'build', resume: true, cwd: '/wt/a', maxBudgetUsd: 2 })
    expect(r.commands.some((c) => c.includes('push') || c.includes('pr create'))).toBe(false)
    expect(r.posted[0]?.text).toBe('구현 완료: web-app')
    expect(buttonIds(r.posted[0]?.blocks)).toStrictEqual(['item.cancel:0'])
    expect(getWorkspace(r.store, key)?.prUrl).toBeNull()
    expect(listRuns(r.store, key).at(-1)).toMatchObject({ kind: 'build', state: 'succeeded', detail: 'built' })
  })

  it('to be pushed and opened as a pull request against the base branch when PRs are enabled', async () => {
    const r = rig({ config: { prEnabled: true }, agent: () => Promise.resolve(ok('Done.\nRESULT: PASS')) })
    const key = building(r)
    await settle(r)
    expect(stageOf(r.store, key)).toBe('pr_open')
    expect(getWorkspace(r.store, key)?.prUrl).toBe(PR_URL)
    const create = r.commands.find((c) => c.startsWith('gh pr create')) ?? ''
    expect(create).toContain('--base develop --head dispatch-a')
    expect(create).toContain('Requested in Slack: https://x.test/t')
    expect(r.commands).toContain('git -C /wt/a push --set-upstream origin dispatch-a')
    expect(r.posted[0]?.text).toBe('PR 준비됨: web-app')
    expect(buttonIds(r.posted[0]?.blocks)).toStrictEqual(['item.merge:0', 'item.cancel:0'])
  })

  it('to be failed, with nothing pushed, when the report says FAIL', async () => {
    const r = rig({
      config: { prEnabled: true },
      agent: () => Promise.resolve(ok('tests red\nRESULT: FAIL tests are red')),
    })
    const key = building(r)
    await settle(r)
    expect(stageOf(r.store, key)).toBe('failed')
    expect(listRuns(r.store, key).at(-1)?.detail).toBe('tests are red')
    expect(r.commands.some((c) => c.includes('push'))).toBe(false)
  })

  it('to be failed when the report has no verdict', async () => {
    const r = rig({ agent: () => Promise.resolve(ok('all done, trust me')) })
    const key = building(r)
    await settle(r)
    expect(stageOf(r.store, key)).toBe('failed')
    expect(listRuns(r.store, key).at(-1)?.detail).toBe('the report has no RESULT line')
  })

  it('to be failed when the agent itself stopped, even if its text says PASS', async () => {
    const r = rig({
      agent: () => Promise.resolve({ ok: false, text: 'RESULT: PASS', costUsd: 2, subtype: 'error_max_turns' }),
    })
    const key = building(r)
    await settle(r)
    expect(stageOf(r.store, key)).toBe('failed')
    expect(listRuns(r.store, key).at(-1)).toMatchObject({ detail: 'the agent stopped (error_max_turns)', costUsd: 2 })
  })

  it('to be failed, with the commit kept, when the pull request cannot be opened', async () => {
    const r = rig({
      config: { prEnabled: true },
      failCommand: 'pr create',
      agent: () => Promise.resolve(ok('RESULT: PASS')),
    })
    const key = building(r)
    await settle(r)
    expect(stageOf(r.store, key)).toBe('failed')
    expect(listRuns(r.store, key).at(-1)).toMatchObject({ state: 'failed', costUsd: 0.3 })
    expect(getWorkspace(r.store, key)?.prUrl).toBeNull()
    // The commit stays where it is: nothing removed the worktree or moved the branch.
    expect(r.commands.filter((command) => /worktree rm|reset|checkout|branch -D/.test(command))).toStrictEqual([])
    expect(r.commands).toContain('git -C /wt/a push --set-upstream origin dispatch-a')
  })

  it('to be planned again from the failure, then built without it once the new plan is approved', async () => {
    const answers = [ok('RESULT: FAIL lint failed'), ok('1. fix the lint error first'), ok('RESULT: PASS')]
    const r = rig({ agent: (_call, index) => Promise.resolve(answers[index] ?? ok('')) })
    const key = building(r)
    await settle(r)
    expect(stageOf(r.store, key)).toBe('failed')
    applyEvent(r.store, key, { type: 'retry', owner: true, allowed: true })
    await settle(r)
    expect(stageOf(r.store, key)).toBe('planned')
    expect(r.calls[1]?.mode).toBe('plan')
    expect(r.calls[1]?.prompt).toContain('Make a new plan that avoids that failure.')
    expect(r.calls[1]?.prompt).toContain('\nlint failed\n</thread>')
    applyEvent(r.store, key, { type: 'approve', owner: true, card: 'plan', fresh: true })
    await settle(r)
    expect(stageOf(r.store, key)).toBe('pr_open')
    expect(r.calls[2]?.mode).toBe('build')
    expect(r.calls[2]?.prompt).not.toContain('lint failed')
    expect(r.calls[2]?.prompt).not.toContain('The last try failed')
  })
})

describe('worker as many items at once', () => {
  it('to be at most three runs at a time across repos', async () => {
    const r = rig({ agent: hangAgent })
    for (const [n, repo] of ['a', 'b', 'c', 'd'].entries()) item(r.store, repo, TO_PLANNING, n + 1)
    await r.worker.tick()
    expect(countActiveRuns(r.store)).toBe(3)
    await until(() => r.calls.length === 3)
    r.worker.stop()
    await r.worker.idle()
    expect(r.calls).toHaveLength(3)
  })

  it('to be one run at a time in the same repo, the second one on the next tick', async () => {
    const r = rig()
    const a = item(r.store, 'web-app', TO_PLANNING, 1)
    const b = item(r.store, 'web-app', TO_PLANNING, 2)
    await r.worker.tick()
    await r.worker.idle()
    expect([stageOf(r.store, a), stageOf(r.store, b)]).toStrictEqual(['planned', 'planning'])
    await settle(r)
    expect(stageOf(r.store, b)).toBe('planned')
  })

  it('to be a single run for an item however many ticks come while it works', async () => {
    const r = rig({ agent: hangAgent })
    const key = item(r.store, 'web-app', TO_PLANNING)
    await r.worker.tick()
    await r.worker.tick()
    await r.worker.tick()
    await until(() => r.calls.length === 1)
    expect(listRuns(r.store, key)).toHaveLength(1)
    r.worker.stop()
    await r.worker.idle()
    expect(r.calls).toHaveLength(1)
  })

  it('to be failed without calling the agent when the item already spent its money', async () => {
    const r = rig({ config: { maxCostPerItemUsd: 1 } })
    const key = item(r.store, 'web-app', TO_PLANNING)
    const run = beginRun(r.store, key, 'plan', { registered: true, allowed: true, valid: true })
    endRun(r.store, run.id, { type: 'finish', ok: true, valid: true }, { costUsd: 2 })
    expect(spentOnItem(r.store, key)).toBe(2)
    await settle(r)
    expect(stageOf(r.store, key)).toBe('failed')
    expect(r.calls).toStrictEqual([])
    expect(r.posted[0]?.text).toBe('실패: web-app')
  })
})

describe('worker as the cleanup of finished work', () => {
  function withWorkspace(r: Rig, events: readonly ItemEvent[]): string {
    const key = item(r.store, 'web-app', events)
    saveWorkspace(r.store, key, { sessionId: 's', path: '/wt/a', branch: 'dispatch-a', baseRef: 'origin/develop' })
    return key
  }

  it('to be forced off for a declined item, and only once', async () => {
    const r = rig({ dirty: true })
    const key = withWorkspace(r, [...TO_PLANNING, { type: 'reject', owner: true }])
    await settle(r)
    await settle(r)
    expect(r.commands.filter((c) => c.includes('worktree rm'))).toStrictEqual([
      'orca worktree rm --worktree path:/wt/a --force --json',
    ])
    expect(listEvents(r.store, { itemKey: key }).filter((event) => event.type === 'workspace_removed')).toHaveLength(1)
  })

  it('to be kept, and told once, for a merged item that still has unsaved work', async () => {
    const r = rig({ dirty: true })
    const key = withWorkspace(r, [
      ...TO_IMPLEMENTING,
      { type: 'built', ok: true },
      { type: 'merge', owner: true, ci: true, review: true },
    ])
    await settle(r)
    await settle(r)
    expect(r.commands.some((c) => c.includes('worktree rm'))).toBe(false)
    const kept = listEvents(r.store, { itemKey: key }).filter((event) => event.type === 'workspace_kept')
    expect(kept).toHaveLength(1)
    expect(JSON.parse(kept[0]?.payload ?? '{}')).toMatchObject({ reason: 'there are uncommitted changes' })
  })

  it('to be removed for a merged item although the host deleted its branch: the work is in the merged pull request', async () => {
    const r = rig({ noUpstream: true })
    withWorkspace(r, [
      ...TO_IMPLEMENTING,
      { type: 'built', ok: true },
      { type: 'merge', owner: true, ci: true, review: true },
    ])
    await settle(r)
    expect(r.commands.filter((c) => c.includes('worktree rm'))).toStrictEqual([
      'orca worktree rm --worktree path:/wt/a --json',
    ])
  })

  it('to be removed for a merged item when everything is saved', async () => {
    const r = rig()
    withWorkspace(r, [
      ...TO_IMPLEMENTING,
      { type: 'built', ok: true },
      { type: 'merge', owner: true, ci: true, review: true },
    ])
    await settle(r)
    expect(r.commands.filter((c) => c.includes('worktree rm'))).toStrictEqual([
      'orca worktree rm --worktree path:/wt/a --json',
    ])
  })

  it('to be skipped for a declined item that never got a workspace', async () => {
    const r = rig()
    item(r.store, 'web-app', [...TO_PLANNING, { type: 'reject', owner: true }])
    await settle(r)
    expect(r.commands).toStrictEqual([])
  })

  it('to be logged, not thrown, when the removal fails', async () => {
    const r = rig({ failCommand: 'worktree rm' })
    const key = withWorkspace(r, [...TO_PLANNING, { type: 'reject', owner: true }])
    await expect(settle(r)).resolves.toBeUndefined()
    expect(listEvents(r.store, { itemKey: key }).some((event) => event.type === 'cleanup_failed')).toBe(true)
  })
})

describe('retriesLeft as the budget of a failed item', () => {
  it('to be spent by failed runs but not by runs the owner stopped', () => {
    const r = rig()
    const key = item(r.store, 'web-app', TO_PLANNING)
    const fail = (detail: string): void => {
      const run = beginRun(r.store, key, 'plan', { registered: true, allowed: true, valid: true })
      endRun(r.store, run.id, { type: 'finish', ok: false, valid: true }, { detail })
    }
    fail('boom')
    expect(retriesLeft(r.store, key, { maxAttempts: 2, maxCostPerItemUsd: 100 })).toBe(true)
    const stopped = beginRun(r.store, key, 'plan', { registered: true, allowed: true, valid: true })
    endRun(r.store, stopped.id, { type: 'cancel' }, { detail: STOPPED_DETAIL })
    expect(retriesLeft(r.store, key, { maxAttempts: 2, maxCostPerItemUsd: 100 })).toBe(true)
    fail('boom again')
    expect(retriesLeft(r.store, key, { maxAttempts: 2, maxCostPerItemUsd: 100 })).toBe(false)
  })
})

const ADMITTED = { registered: true, allowed: true, valid: true }

// An item whose plan was approved, with the workspace and a plan run behind it.
function approved(r: Rig, n = 1, path = '/wt/a'): string {
  const key = item(r.store, 'web-app', TO_IMPLEMENTING, n)
  saveWorkspace(r.store, key, {
    sessionId: '11111111-1111-4111-8111-111111111111',
    path,
    branch: 'dispatch-a',
    baseRef: 'origin/develop',
  })
  setPlan(r.store, key, 'the plan')
  const run = beginRun(r.store, key, 'plan', ADMITTED)
  endRun(r.store, run.id, { type: 'finish', ok: true, valid: true }, { costUsd: 0.3 })
  return key
}

const pass = (): Promise<AgentResult> => Promise.resolve(ok('Done.\nRESULT: PASS'))

describe('worker as a plan asked for again by new tags in its thread', () => {
  const RETAG = 'The thread got 1 new message tagging the owner since your plan, marked [새 태그].'
  const retagRequest = (r: Rig, key: string): void => {
    applyEvent(r.store, key, { type: 'revise', owner: true })
    logEvent(r.store, {
      itemKey: key,
      kind: 'inbound',
      type: 'revise_text',
      payload: { text: `${RETAG} Read them and revise the plan.`, source: 'retag', tags: ['1730000500.000100'] },
    })
  }

  it('to revise the waiting plan in the same session, reading the thread with the new tags kept', async () => {
    const r = rig({ agent: (_call, index) => Promise.resolve(ok(index === 0 ? 'first plan' : 'second plan')) })
    const key = item(r.store, 'web-app', TO_PLANNING)
    await settle(r)
    retagRequest(r, key)
    await settle(r)
    expect(r.calls[1]?.prompt).toContain(`asks for a change: ${RETAG}`)
    expect(r.calls[1]).toMatchObject({ mode: 'plan', resume: true })
    expect(r.threadFocus).toStrictEqual([[], ['1730000500.000100']])
    expect(stageOf(r.store, key)).toBe('planned')
    expect(r.posted).toHaveLength(2)
  })

  it('to drop the first plan under way without a card, and make a first plan again rather than a revision', async () => {
    let release: (result: AgentResult) => void = (_result) => undefined
    const r = rig({
      agent: (_call, index) =>
        index === 0
          ? new Promise((resolve) => {
              release = resolve
            })
          : Promise.resolve(ok('plan with the tags')),
    })
    const key = item(r.store, 'web-app', TO_PLANNING)
    await r.worker.tick()
    await until(() => r.calls.length === 1)
    retagRequest(r, key)
    release(ok('plan without the tags'))
    // The first run has to end before the next tick can start another plan for the item.
    await r.worker.idle()
    await settle(r)
    expect(listRuns(r.store, key)[0]).toMatchObject({ state: 'failed', detail: STOPPED_DETAIL, costUsd: 0.3 })
    expect(r.calls).toHaveLength(2)
    expect(r.calls[1]?.prompt).not.toContain('asks for a change')
    expect(r.calls[1]?.prompt).toContain('Messages marked [새 태그] tagged the owner')
    expect(r.calls[0]?.prompt).not.toContain('[새 태그]')
    expect(r.threadFocus.at(-1)).toStrictEqual(['1730000500.000100'])
    expect(getWorkspace(r.store, key)?.plan).toBe('plan with the tags')
    expect(r.posted).toHaveLength(1)
  })
})

describe('worker as the owner who asks for a change while the plan card is being posted', () => {
  it('to be a plan the machine refuses as stale, made again at once from the request', async () => {
    let key = ''
    const r = rig({
      agent: (_call, index) => Promise.resolve(ok(index === 0 ? 'old plan' : 'new plan')),
      onPost: {
        index: 0,
        run: () => {
          applyEvent(r.store, key, { type: 'revise', owner: true })
          logEvent(r.store, { itemKey: key, kind: 'inbound', type: 'revise_text', payload: { text: 'make it blue' } })
          r.worker.abort(key)
        },
      },
    })
    key = item(r.store, 'web-app', TO_PLANNING)
    await settle(r)
    expect(stageOf(r.store, key)).toBe('planning')
    expect(listEvents(r.store, { itemKey: key }).find((event) => event.type === 'plan_ready')).toMatchObject({
      outcome: 'refused',
      reason: 'stale',
    })
    await settle(r)
    expect(stageOf(r.store, key)).toBe('planned')
    expect(r.calls[1]?.prompt).toContain('asks for a change: make it blue')
    expect(getWorkspace(r.store, key)?.plan).toBe('new plan')
    expect(r.posted.map((message) => message.text)).toStrictEqual(['플랜: web-app', '플랜: web-app'])
  })

  it('to be a request the next plan still answers: the refused plan did not use it up', async () => {
    let key = ''
    const r = rig({
      onPost: {
        index: 0,
        run: () => {
          applyEvent(r.store, key, { type: 'revise', owner: true })
          logEvent(r.store, { itemKey: key, kind: 'inbound', type: 'revise_text', payload: { text: 'bigger' } })
        },
      },
    })
    key = item(r.store, 'web-app', TO_PLANNING)
    await settle(r)
    expect(stageOf(r.store, key)).toBe('planning')
    expect(pendingInstruction(r.store, key)?.text).toBe('bigger')
  })
})

describe('worker as the owner who calls an item off while its pull request is made', () => {
  it('to be a declined item with no merge card when the reject comes during gh pr create', async () => {
    let key = ''
    const r = rig({
      config: { prEnabled: true },
      agent: pass,
      onCommand: {
        includes: 'gh pr create',
        run: () => {
          applyEvent(r.store, key, { type: 'reject', owner: true })
          r.worker.abort(key)
        },
      },
    })
    key = approved(r)
    await settle(r)
    expect(stageOf(r.store, key)).toBe('declined')
    expect(r.posted.map((message) => message.text)).not.toContain('PR 준비됨: web-app')
    const stopped = listEvents(r.store, { itemKey: key }).find((event) => event.type === 'built_after_stop')
    expect(JSON.parse(stopped?.payload ?? '{}')).toStrictEqual({ prUrl: PR_URL })
  })

  it('to be no pull request at all when the reject comes during the push', async () => {
    let key = ''
    const r = rig({
      config: { prEnabled: true },
      agent: pass,
      onCommand: {
        includes: 'push',
        run: () => {
          applyEvent(r.store, key, { type: 'reject', owner: true })
          r.worker.abort(key)
        },
      },
    })
    key = approved(r)
    await settle(r)
    expect(stageOf(r.store, key)).toBe('declined')
    expect(r.commands.some((command) => command.includes('pr create'))).toBe(false)
    expect(listRuns(r.store, key).at(-1)).toMatchObject({ state: 'failed', detail: STOPPED_DETAIL })
  })
})

describe('worker as a build that the agent says passed', () => {
  it('to be failed when the agent made no commit', async () => {
    const r = rig({ agent: pass, noCommit: true })
    const key = approved(r)
    await settle(r)
    expect(stageOf(r.store, key)).toBe('failed')
    expect(listRuns(r.store, key).at(-1)?.detail).toBe('the agent made no commit')
    expect(r.posted.map((message) => message.text)).toStrictEqual(['실패: web-app'])
  })

  it('to be failed when the agent moved to another branch, where nothing would be pushed', async () => {
    const r = rig({ agent: pass, branchNow: 'chore/footer' })
    const key = approved(r)
    await settle(r)
    expect(stageOf(r.store, key)).toBe('failed')
    expect(listRuns(r.store, key).at(-1)?.detail).toBe('the agent left the branch dispatch-a')
  })

  it('to be failed when changes were left uncommitted', async () => {
    const r = rig({ agent: pass, dirty: true })
    const key = approved(r)
    await settle(r)
    expect(stageOf(r.store, key)).toBe('failed')
    expect(listRuns(r.store, key).at(-1)?.detail).toBe('the agent left uncommitted changes in the worktree')
  })

  it('to be delivered without a second push or pull request when an earlier try already opened one', async () => {
    const r = rig({ config: { prEnabled: true }, agent: pass })
    const key = approved(r)
    setPrUrl(r.store, key, PR_URL)
    await settle(r)
    expect(stageOf(r.store, key)).toBe('pr_open')
    expect(r.commands.some((command) => command.includes('push') || command.includes('pr create'))).toBe(false)
    expect(JSON.stringify(r.posted[0]?.blocks)).toContain(`<${PR_URL}|PR 열기>`)
  })

  it('to be a pull request body with only the plan and report the owner was shown, and not the thread', async () => {
    const longPlan = Array.from({ length: 400 }, (_, i) => `step ${i}`).join('\n')
    const r = rig({ config: { prEnabled: true }, agent: () => Promise.resolve(ok('Report.\nRESULT: PASS')) })
    const key = approved(r)
    setPlan(r.store, key, longPlan)
    await settle(r)
    const create = r.commands.find((command) => command.startsWith('gh pr create')) ?? ''
    expect(create).toContain('step 0')
    expect(create).toContain('… (이하 생략)')
    expect(create).not.toContain('step 399')
    expect(create).not.toContain('thread text')
  })
})

describe('worker as the money an item may spend', () => {
  function spend(r: Rig, key: string, costUsd: number): void {
    const run = beginRun(r.store, key, 'plan', ADMITTED)
    endRun(r.store, run.id, { type: 'finish', ok: true, valid: true }, { costUsd })
  }

  it('to be a run that gets no more than what is left of the cap', async () => {
    const r = rig()
    const key = item(r.store, 'web-app', TO_PLANNING)
    spend(r, key, 4.5)
    await settle(r)
    expect(r.calls[0]?.maxBudgetUsd).toBe(0.5)
  })

  it('to be a failed item, with no agent run, when less than a run is left', async () => {
    const r = rig()
    const key = item(r.store, 'web-app', TO_PLANNING)
    spend(r, key, 4.9)
    await settle(r)
    expect(stageOf(r.store, key)).toBe('failed')
    expect(r.calls).toStrictEqual([])
    expect(buttonIds(r.posted[0]?.blocks)).toStrictEqual([])
  })

  it('to be a retry button only while there are tries and money left', async () => {
    const r = rig({ agent: () => Promise.resolve({ ok: false, text: '', costUsd: 0.1, subtype: 'error_max_turns' }) })
    const key = item(r.store, 'web-app', TO_PLANNING)
    spend(r, key, 4.5)
    await settle(r)
    expect(stageOf(r.store, key)).toBe('failed')
    expect(buttonIds(r.posted[0]?.blocks)).toStrictEqual(['item.retry:0'])
    spend(r, key, 0.3)
    expect(retriesLeft(r.store, key, CONFIG)).toBe(false)
  })

  it('to be charged its whole budget when a failed run reports no cost', async () => {
    const r = rig({
      agent: () => Promise.resolve({ ok: false, text: 'timed out', costUsd: 0, subtype: 'process_failed' }),
    })
    const key = item(r.store, 'web-app', TO_PLANNING)
    await settle(r)
    expect(listRuns(r.store, key)[0]?.costUsd).toBe(1)
    expect(spentOnItem(r.store, key)).toBe(1)
  })

  it('to be charged a part of its budget when the owner stopped it, so a revise loop meets the cap', async () => {
    const r = rig({ agent: hangAgent })
    const key = item(r.store, 'web-app', TO_PLANNING)
    await r.worker.tick()
    await until(() => r.calls.length === 1)
    r.worker.abort(key)
    await r.worker.idle()
    expect(listRuns(r.store, key)[0]).toMatchObject({ detail: STOPPED_DETAIL, costUsd: 0.25 })
  })

  it('to be charged what the agent reported when it had answered before it was stopped', async () => {
    let release: (result: AgentResult) => void = (_result) => undefined
    const r = rig({
      agent: () =>
        new Promise((resolve) => {
          release = resolve
        }),
    })
    const key = item(r.store, 'web-app', TO_PLANNING)
    await r.worker.tick()
    await until(() => r.calls.length === 1)
    r.worker.abort(key)
    release(ok('late plan', 0.6))
    await r.worker.idle()
    expect(listRuns(r.store, key)[0]).toMatchObject({ detail: STOPPED_DETAIL, costUsd: 0.6 })
  })

  it('to be a failure that does not use up the tries when it is a run the owner stopped or a restart called off', () => {
    const r = rig()
    const key = item(r.store, 'web-app', TO_PLANNING)
    for (const detail of [STOPPED_DETAIL, RESTARTED_DETAIL, STOPPED_DETAIL]) {
      const run = beginRun(r.store, key, 'plan', ADMITTED)
      endRun(r.store, run.id, { type: 'cancel' }, { detail })
    }
    expect(retriesLeft(r.store, key, { maxAttempts: 1, maxCostPerItemUsd: 100 })).toBe(true)
  })
})

describe('worker as Slack that cannot be reached for a moment', () => {
  it('to be able to post again after one failed attempt to open the DM channel', async () => {
    const r = rig({ openDmFailures: 1 })
    const key = item(r.store, 'web-app', TO_PLANNING)
    await settle(r)
    expect(r.openDmCalls()).toBe(2)
    expect(stageOf(r.store, key)).toBe('failed')
    expect(r.posted.map((message) => message.text)).toStrictEqual(['실패: web-app'])
  })
})

describe('worker as a worktree that cannot be removed', () => {
  it('to be tried again only after a pause, with one log row per try', async () => {
    const r = rig({ failCommand: 'worktree rm' })
    const key = item(r.store, 'web-app', [...TO_PLANNING, { type: 'reject', owner: true }])
    saveWorkspace(r.store, key, { sessionId: 's', path: '/wt/a', branch: 'b', baseRef: 'origin/develop' })
    const failures = (): number =>
      listEvents(r.store, { itemKey: key }).filter((event) => event.type === 'cleanup_failed').length
    await settle(r)
    await settle(r)
    await settle(r)
    expect(failures()).toBe(1)
    clock.now += 5 * 60_000
    await settle(r)
    expect(failures()).toBe(2)
  })
})

describe('worker as the first time an item gets a worktree', () => {
  it('to be commented with the Slack thread it came from', async () => {
    const r = rig()
    item(r.store, 'web-app', TO_PLANNING)
    await settle(r)
    const create = r.commands.find((command) => command.includes('worktree create')) ?? ''
    expect(create).toContain('--comment Slack: https://x.test/t')
    expect(create).not.toContain('--reference')
  })
})

const QA_PASSED: QaOutcome = { status: 'passed', reason: '', report: 'Looks right.', shots: 4, costUsd: 0.4 }

describe('worker as the Visual QA between the build and the pull request', () => {
  const withRoutes = (): Promise<AgentResult> =>
    Promise.resolve(ok('Changed it.\nQA-ROUTES: /settings /billing\nRESULT: PASS'))

  it('to be given the spec the build wrote, with its line left out of the report and the pull request', async () => {
    const withSpec = (): Promise<AgentResult> =>
      Promise.resolve(ok('Changed it.\nQA-SPEC: e2e/footer.spec.ts\nRESULT: PASS'))
    const r = rig({ config: { prEnabled: true }, agent: withSpec, qa: () => Promise.resolve(QA_PASSED) })
    approved(r)
    await settle(r)
    expect(r.qaInputs[0]?.spec).toBe('e2e/footer.spec.ts')
    expect(r.commands.find((line) => line.startsWith('gh pr create')) ?? '').not.toContain('QA-SPEC')
    expect(JSON.stringify(r.posted[0]?.blocks)).not.toContain('QA-SPEC')
  })

  it.each(['../outside.spec.ts', '/etc/x.spec.ts', '--config=x.spec.ts', 'run.sh'])(
    'to be no spec for the line QA-SPEC: %s, which would become an argument of a program',
    async (path) => {
      const bad = (): Promise<AgentResult> => Promise.resolve(ok(`Changed it.\nQA-SPEC: ${path}\nRESULT: PASS`))
      const r = rig({ agent: bad, qa: () => Promise.resolve(QA_PASSED) })
      approved(r)
      await settle(r)
      expect(r.qaInputs[0]?.spec).toBeNull()
    },
  )

  it('to be asked after the build, with the pages the build named, the plan, and what is left of the money', async () => {
    const r = rig({ agent: withRoutes, qa: () => Promise.resolve(QA_PASSED) })
    const key = approved(r)
    await settle(r)
    expect(stageOf(r.store, key)).toBe('pr_open')
    expect(r.qaInputs).toHaveLength(1)
    expect(r.qaInputs[0]).toMatchObject({
      itemKey: key,
      worktreePath: '/wt/a',
      baseRef: 'origin/develop',
      plan: 'the plan',
      routes: ['/settings', '/billing'],
      budgetUsd: 1,
    })
  })

  it('to be the home page when the build named no page', async () => {
    const r = rig({ agent: pass, qa: () => Promise.resolve(QA_PASSED) })
    approved(r)
    await settle(r)
    expect(r.qaInputs[0]?.routes).toStrictEqual(['/'])
  })

  it('to be given no more than what is left of the item money', async () => {
    const r = rig({ agent: pass, qa: () => Promise.resolve(QA_PASSED) })
    const key = approved(r)
    const run = beginRun(r.store, key, 'plan', ADMITTED)
    endRun(r.store, run.id, { type: 'finish', ok: true, valid: true }, { costUsd: 3.7 })
    await settle(r)
    // 5 allowed, 0.3 + 3.7 spent before, 0.3 for this build.
    expect(r.qaInputs[0]?.budgetUsd).toBeCloseTo(0.7, 5)
  })

  it('to be a pull request card and a run that both carry the result, with the cost of the build and the review together', async () => {
    const r = rig({ config: { prEnabled: true }, agent: withRoutes, qa: () => Promise.resolve(QA_PASSED) })
    const key = approved(r)
    await settle(r)
    expect(JSON.stringify(r.posted[0]?.blocks)).toContain('Visual QA 통과 (스크린샷 4장).')
    const create = r.commands.find((command) => command.startsWith('gh pr create')) ?? ''
    expect(create).toContain('## Visual QA\nVisual QA 통과 (스크린샷 4장).\nLooks right.')
    expect(create).not.toContain('QA-ROUTES')
    expect(listRuns(r.store, key).at(-1)).toMatchObject({ kind: 'build', state: 'succeeded' })
    expect(listRuns(r.store, key).at(-1)?.costUsd).toBeCloseTo(0.7, 5)
  })

  it('to show the screenshots of the spec in the pull request as a numbered flow', async () => {
    const picture = join(mkdtempSync(join(tmpdir(), 'qa-')), '01-목록.png')
    writeFileSync(picture, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    const qa = { ...QA_PASSED, files: [picture] }
    const r = rig({ config: { prEnabled: true }, agent: withRoutes, qa: () => Promise.resolve(qa) })
    approved(r)
    await settle(r)
    const create = r.commands.find((command) => command.startsWith('gh pr create')) ?? ''
    expect(create).toContain('## 화면 흐름')
    expect(create).toContain('| 1 목록 |')
    expect(r.commands.some((command) => command.includes('refs/heads/qa-shots/'))).toBe(true)
  })

  it('to open the pull request all the same when the screenshots cannot be uploaded', async () => {
    const qa = { ...QA_PASSED, files: ['/nowhere/01.png'] }
    const r = rig({ config: { prEnabled: true }, agent: withRoutes, qa: () => Promise.resolve(qa) })
    approved(r)
    await settle(r)
    const create = r.commands.find((command) => command.startsWith('gh pr create')) ?? ''
    expect(create).toContain('스크린샷을 올리지 못했어요.')
  })

  it('to be said as skipped, with the reason, when no screen changed', async () => {
    const r = rig({ agent: pass })
    approved(r)
    await settle(r)
    expect(JSON.stringify(r.posted[0]?.blocks)).toContain('Visual QA 건너뜀: UI 파일 변경 없음.')
  })

  it('to be a pull request that says the review failed, with the reason, when the review fails', async () => {
    const failedQa: QaOutcome = {
      status: 'failed',
      reason: '모바일에서 버튼이 겹침',
      report: 'Overlap.',
      shots: 4,
      costUsd: 0.5,
    }
    const r = rig({ config: { prEnabled: true }, agent: pass, qa: () => Promise.resolve(failedQa) })
    const key = approved(r)
    await settle(r)
    expect(stageOf(r.store, key)).toBe('pr_open')
    expect(listRuns(r.store, key).at(-1)).toMatchObject({ kind: 'build', state: 'succeeded' })
    expect(listRuns(r.store, key).at(-1)?.costUsd).toBeCloseTo(0.8, 5)
    const create = r.commands.find((command) => command.startsWith('gh pr create')) ?? ''
    expect(create).toContain(
      '## Visual QA\nVisual QA 실패 (PR은 그대로 올림).\n```text\n모바일에서 버튼이 겹침\n```\nOverlap.',
    )
    expect(JSON.stringify(r.posted[0]?.blocks)).toContain('Visual QA 실패 (PR은 그대로 올림). 모바일에서 버튼이 겹침')
  })

  it('to be a reason that is escaped in the card, fenced and cut in the pull request, and free of secrets', async () => {
    // built at run time so no token-shaped literal sits in the source
    const botToken = ['xoxb', '1234567890', 'abcdefABCDEF'].join('-')
    const failedQa: QaOutcome = {
      status: 'failed',
      reason: `at <anonymous> & <http://localhost:3000|x> ${botToken} \`\`\` ${'z'.repeat(2000)}`,
      report: `report with ${botToken}`,
      shots: 0,
      costUsd: 0.1,
    }
    const r = rig({ config: { prEnabled: true }, agent: pass, qa: () => Promise.resolve(failedQa) })
    approved(r)
    await settle(r)
    const card = JSON.stringify(r.posted[0]?.blocks)
    expect(card).toContain('at &lt;anonymous&gt; &amp; &lt;http://localhost:3000|x&gt;')
    expect(card).not.toContain('abcdefABCDEF')
    expect(card).not.toContain('z'.repeat(600))
    const create = r.commands.find((command) => command.startsWith('gh pr create')) ?? ''
    expect(create).not.toContain('abcdefABCDEF')
    expect(create).not.toContain('z'.repeat(600))
    expect(create).toContain("''' ")
  })

  it('to be a card that does not promise a pull request when pull requests are off', async () => {
    const failedQa: QaOutcome = { status: 'failed', reason: 'overlap', report: '', shots: 1, costUsd: 0.1 }
    const r = rig({ config: { prEnabled: false }, agent: pass, qa: () => Promise.resolve(failedQa) })
    const key = approved(r)
    await settle(r)
    expect(stageOf(r.store, key)).toBe('pr_open')
    const card = JSON.stringify(r.posted[0]?.blocks)
    expect(card).toContain('Visual QA 실패. overlap')
    expect(card).not.toContain('PR은 그대로 올림')
  })

  it('to be not asked when the build failed, or left no commit', async () => {
    const failing = rig({ agent: () => Promise.resolve(ok('RESULT: FAIL tests are red')) })
    approved(failing)
    await settle(failing)
    const noCommit = rig({ agent: pass, noCommit: true })
    approved(noCommit)
    await settle(noCommit)
    expect([failing.qaInputs, noCommit.qaInputs]).toStrictEqual([[], []])
  })

  it('to be stopped with the item when the owner calls it off during the review', async () => {
    let key = ''
    const r = rig({
      agent: pass,
      qa: () => {
        applyEvent(r.store, key, { type: 'reject', owner: true })
        r.worker.abort(key)
        return Promise.reject(new AgentAborted())
      },
    })
    key = approved(r)
    await settle(r)
    expect(stageOf(r.store, key)).toBe('declined')
    expect(listRuns(r.store, key).at(-1)).toMatchObject({ state: 'failed', detail: STOPPED_DETAIL })
    expect(r.posted).toStrictEqual([])
  })

  it('to be a failed item with the message when the review itself breaks', async () => {
    const r = rig({ agent: pass, qa: () => Promise.reject(new Error('browser is missing')) })
    const key = approved(r)
    await settle(r)
    expect(stageOf(r.store, key)).toBe('failed')
    expect(listRuns(r.store, key).at(-1)?.detail).toBe('browser is missing')
  })
})

describe('worker as the packages a new worktree lacks', () => {
  function worktreeWithLock(): string {
    const dir = mkdtempSync(join(tmpdir(), 'slack-dispatch-wt-'))
    temporaryDirs.push(dir)
    writeFileSync(join(dir, 'pnpm-lock.yaml'), 'lockfileVersion: 9\n')
    return dir
  }

  it('to be installed before the agent starts, in the worktree', async () => {
    const dir = worktreeWithLock()
    const r = rig({ agent: pass })
    const key = approved(r, 1, dir)
    await settle(r)
    expect(stageOf(r.store, key)).toBe('pr_open')
    expect(r.order.filter((line) => line === '<agent>' || line.startsWith('pnpm install')).slice(0, 2)).toStrictEqual([
      'pnpm install --frozen-lockfile --prefer-offline',
      '<agent>',
    ])
  })

  it('to be a failed item, with no agent run, when the install fails', async () => {
    const dir = worktreeWithLock()
    const r = rig({ agent: pass, failCommand: 'pnpm install' })
    const key = approved(r, 1, dir)
    await settle(r)
    expect(stageOf(r.store, key)).toBe('failed')
    expect(r.calls).toStrictEqual([])
    expect(listRuns(r.store, key).at(-1)?.detail).toContain('pnpm failed with exit code 1')
  })

  it('to be left alone when the worktree has its packages already', async () => {
    const dir = worktreeWithLock()
    mkdirSync(join(dir, 'node_modules'))
    const r = rig({ agent: pass })
    approved(r, 1, dir)
    await settle(r)
    expect(r.commands.some((command) => command.includes('install'))).toBe(false)
  })
})

describe('worker as the owner own claude setup', () => {
  it('to be used by the plan and by the build, with the same session', async () => {
    const r = rig({
      agent: (_call, index) => Promise.resolve(index === 0 ? ok('the plan') : ok('Done.\nRESULT: PASS')),
    })
    const key = item(r.store, 'web-app', TO_PLANNING)
    await settle(r)
    applyEvent(r.store, key, { type: 'approve', owner: true, card: 'plan', fresh: true })
    await settle(r)
    expect(r.calls.map((call) => [call.mode, call.ownSetup])).toStrictEqual([
      ['plan', true],
      ['build', true],
    ])
    expect(r.calls[1]).toMatchObject({ resume: true, sessionId: r.calls[0]?.sessionId })
  })

  it('to be left out of the plan and the build when the owner turned it off', async () => {
    const r = rig({
      config: { ownSetup: false },
      agent: (_call, index) => Promise.resolve(index === 0 ? ok('the plan') : ok('Done.\nRESULT: PASS')),
    })
    const key = item(r.store, 'web-app', TO_PLANNING)
    await settle(r)
    applyEvent(r.store, key, { type: 'approve', owner: true, card: 'plan', fresh: true })
    await settle(r)
    expect(r.calls.map((call) => call.ownSetup)).toStrictEqual([false, false])
  })
})

const DIGEST_ANALYSIS = {
  request: '푸터 링크 클릭해도 이동 안 함',
  cause: 'footer.tsx의 href 오타',
  plan: 'footer.tsx의 href 수정\n링크 이동 테스트 추가',
  recommend: true,
  why: '작고 분명함',
}

const APPROVE_PLAN: ItemEvent = { type: 'approve', owner: true, card: 'plan', fresh: true }

describe('worker as the model the owner chose in the digest', () => {
  it('to be the model of the plan and of the build, each in its own mode', async () => {
    const r = rig({
      agent: (_call, index) => Promise.resolve(index === 0 ? ok('the plan') : ok('Done.\nRESULT: PASS')),
    })
    const key = itemWithMeta(r.store, 'web-app', TO_PLANNING, { model: 'sonnet' })
    await settle(r)
    applyEvent(r.store, key, APPROVE_PLAN)
    await settle(r)
    expect(r.calls.map((call) => [call.mode, call.model])).toStrictEqual([
      ['plan', 'sonnet'],
      ['build', 'sonnet'],
    ])
  })

  it('to be plan mode for every model on offer, so a plan never edits files', async () => {
    for (const model of ['opusplan', 'opus', 'sonnet', 'haiku'] as const) {
      const r = rig()
      itemWithMeta(r.store, 'web-app', TO_PLANNING, { model })
      await settle(r)
      expect(r.calls.map((call) => [call.mode, call.model])).toStrictEqual([['plan', model]])
    }
  })

  it('to be opusplan when the owner chose nothing', async () => {
    const r = rig()
    item(r.store, 'web-app', TO_PLANNING)
    await settle(r)
    expect(r.calls[0]?.model).toBe('opusplan')
  })
})

describe('worker as an item the owner builds at once from the plan in the digest', () => {
  const direct: ItemMeta = { direct: true, model: 'haiku', analysis: DIGEST_ANALYSIS }
  // The worktree of `itemWithMeta` is made on a branch named after the item; the agent stays on it.
  const branchNow = worktreeNameFor(itemKeyOf(`${THREAD}7`, 'web-app'))

  it('to be planned without an agent: the digest plan is the plan, the item goes on to implementing', async () => {
    const r = rig()
    const key = itemWithMeta(r.store, 'web-app', TO_PLANNING, direct)
    await settle(r)
    expect(r.calls).toHaveLength(0)
    expect(stageOf(r.store, key)).toBe('implementing')
    expect(getWorkspace(r.store, key)?.plan).toBe(DIGEST_ANALYSIS.plan)
    expect(listRuns(r.store, key).map((run) => [run.kind, run.state, run.costUsd])).toStrictEqual([
      ['plan', 'succeeded', 0],
    ])
  })

  it('to be announced by a card with the plan, where it runs and a button that stops it', async () => {
    const r = rig()
    const key = itemWithMeta(r.store, 'web-app', TO_PLANNING, direct)
    await settle(r)
    expect(r.posted).toHaveLength(1)
    expect(r.posted[0]?.text).toBe('바로 구현 시작: web-app')
    const card = JSON.stringify(r.posted[0]?.blocks)
    expect(card).toContain('footer.tsx의 href 수정')
    expect(card).toContain('작업 위치: ')
    expect(buttonIds(r.posted[0]?.blocks)).toStrictEqual(['item.reject:1'])
    // A reply under it is answered with the progress, like a reply under a plan card.
    expect(cardAt(r.store, `${r.posted[0]?.channel}:1.5`)).toMatchObject({ itemKey: key, kind: 'plan' })
  })

  it('to be built even when the card cannot be posted, with the failure logged', async () => {
    const r = rig({ postFails: true })
    const key = itemWithMeta(r.store, 'web-app', TO_PLANNING, direct)
    await settle(r)
    expect(stageOf(r.store, key)).toBe('implementing')
    expect(listEvents(r.store, { itemKey: key }).some((event) => event.type === 'notify_failed')).toBe(true)
  })

  it('to be built next with the plan and what the digest showed, a new session and the chosen model', async () => {
    const r = rig({ branchNow, agent: () => Promise.resolve(ok('Done.\nRESULT: PASS')) })
    const key = itemWithMeta(r.store, 'web-app', TO_PLANNING, direct)
    await settle(r)
    await settle(r)
    expect(r.calls).toHaveLength(1)
    const call = r.calls[0]
    expect(call).toMatchObject({ mode: 'build', model: 'haiku', resume: false, ownSetup: true })
    expect(call?.sessionId).toBe(getWorkspace(r.store, key)?.sessionId)
    expect(call?.prompt).toContain('exactly this text):\nfooter.tsx의 href 수정\n링크 이동 테스트 추가')
    expect(call?.prompt).toContain(
      '<thread>\n요청사항:\n푸터 링크 클릭해도 이동 안 함\n\n원인:\nfooter.tsx의 href 오타\n</thread>',
    )
    expect(stageOf(r.store, key)).toBe('pr_open')
  })

  it('to be built without reading the Slack thread: what was written after the click must not reach the agent', async () => {
    const r = rig({ branchNow, agent: () => Promise.resolve(ok('Done.\nRESULT: PASS')) })
    itemWithMeta(r.store, 'web-app', TO_PLANNING, direct)
    await settle(r)
    await settle(r)
    expect(r.threadReads()).toBe(0)
    expect(r.calls[0]?.prompt).not.toContain('thread text')
  })

  it('to be charged nothing when it fails: it started no agent, and the later build has no session to resume', async () => {
    const r = rig({ failCommand: 'worktree create' })
    const key = itemWithMeta(r.store, 'web-app', TO_PLANNING, direct)
    await settle(r)
    expect(stageOf(r.store, key)).toBe('failed')
    expect(listRuns(r.store, key).map((run) => [run.state, run.costUsd])).toStrictEqual([['failed', 0]])
    expect(spentOnItem(r.store, key)).toBe(0)
  })

  it('to be stopped for nothing when the owner stops it while the workspace is made', async () => {
    const holder: { r?: Rig; key?: string } = {}
    const r = rig({
      onCommand: {
        includes: 'worktree create',
        run: () => {
          if (holder.r !== undefined && holder.key !== undefined) holder.r.worker.abort(holder.key)
        },
      },
    })
    holder.r = r
    const key = itemWithMeta(r.store, 'web-app', TO_PLANNING, direct)
    holder.key = key
    await settle(r)
    expect(listRuns(r.store, key).map((run) => [run.detail, run.costUsd])).toStrictEqual([[STOPPED_DETAIL, 0]])
    expect(r.calls).toHaveLength(0)
  })

  it('to be told what the last build got wrong when the owner retries, and to continue its session', async () => {
    const r = rig({
      branchNow,
      agent: (_call, index) =>
        Promise.resolve(index === 0 ? ok('Tried.\nRESULT: FAIL lint broke', 0.4) : ok('Done.\nRESULT: PASS')),
    })
    const key = itemWithMeta(r.store, 'web-app', TO_PLANNING, direct)
    await settle(r)
    await settle(r)
    expect(stageOf(r.store, key)).toBe('failed')
    applyEvent(r.store, key, { type: 'retry', owner: true, allowed: true })
    await settle(r)
    await settle(r)
    expect(r.calls).toHaveLength(2)
    expect(r.calls[1]?.prompt).toContain('lint broke')
    expect(r.calls[1]).toMatchObject({ mode: 'build', resume: true })
    expect(stageOf(r.store, key)).toBe('pr_open')
  })

  it('to be left alone when the owner calls the item off while its worktree is made', async () => {
    const holder: { store?: Store; key?: string } = {}
    const r = rig({
      onCommand: {
        includes: 'worktree create',
        run: () => {
          if (holder.store !== undefined && holder.key !== undefined) {
            applyEvent(holder.store, holder.key, { type: 'reject', owner: true })
          }
        },
      },
    })
    holder.store = r.store
    holder.key = itemWithMeta(r.store, 'web-app', TO_PLANNING, direct)
    await settle(r)
    await settle(r)
    expect(stageOf(r.store, holder.key)).toBe('declined')
    expect(r.calls).toHaveLength(0)
  })

  it('to be planned the usual way, in plan mode, when the digest gave no plan for the item', async () => {
    const r = rig()
    const key = itemWithMeta(r.store, 'web-app', TO_PLANNING, { direct: true })
    await settle(r)
    expect(r.calls.map((call) => call.mode)).toStrictEqual(['plan'])
    expect(stageOf(r.store, key)).toBe('planned')
  })

  it('to be planned the usual way for an item that was not started with build now', async () => {
    const r = rig()
    const key = itemWithMeta(r.store, 'web-app', TO_PLANNING, { direct: false, analysis: DIGEST_ANALYSIS })
    await settle(r)
    expect(r.calls.map((call) => call.mode)).toStrictEqual(['plan'])
    expect(stageOf(r.store, key)).toBe('planned')
  })
})

describe('worker as a run the owner stopped with Ctrl+C in its Orca tab', () => {
  it('to end the plan as an owner stop that uses no try, and fail the item with the card that lets the bot try again', async () => {
    const r = rig({ agent: () => Promise.reject(new AgentStoppedInTab(0.4, 'continued')) })
    const key = item(r.store, 'web-app', TO_PLANNING)
    await settle(r)
    expect(listRuns(r.store, key)).toMatchObject([{ state: 'failed', detail: STOPPED_DETAIL, costUsd: 0.4 }])
    expect(stageOf(r.store, key)).toBe('failed')
    expect(retriesLeft(r.store, key, { maxAttempts: 1, maxCostPerItemUsd: CONFIG.maxCostPerItemUsd })).toBe(true)
    expect(r.posted).toHaveLength(1)
    expect(JSON.stringify(r.posted[0]?.blocks)).toContain('Orca 탭에서 멈췄어요')
    expect(buttonIds(r.posted[0]?.blocks)).toStrictEqual(['item.retry:0'])
  })

  it('to charge a quarter of the build budget when claude was cut off before it said what it spent', async () => {
    const r = rig({ agent: () => Promise.reject(new AgentStoppedInTab(undefined, 'continued')) })
    const key = approvedInWorktree(r)
    await settle(r)
    expect(listRuns(r.store, key).at(-1)).toMatchObject({
      state: 'failed',
      detail: STOPPED_DETAIL,
      costUsd: CONFIG.buildBudgetUsd * 0.25,
    })
    expect(stageOf(r.store, key)).toBe('failed')
  })

  it('to start nothing, charge nothing and use no try while the owner still has the session open, and say what to close', async () => {
    const r = rig({ agent: () => Promise.reject(new AgentSessionBusy()) })
    const key = item(r.store, 'web-app', TO_PLANNING)
    await settle(r)
    expect(listRuns(r.store, key)).toMatchObject([{ state: 'failed', detail: STOPPED_DETAIL, costUsd: 0 }])
    expect(stageOf(r.store, key)).toBe('failed')
    expect(retriesLeft(r.store, key, { maxAttempts: 1, maxCostPerItemUsd: CONFIG.maxCostPerItemUsd })).toBe(true)
    expect(JSON.stringify(r.posted[0]?.blocks)).toContain('Orca 탭에서 이어 하던 Claude를 끝낸 뒤')
    expect(buttonIds(r.posted[0]?.blocks)).toStrictEqual(['item.retry:0'])
  })

  it('to leave the worktree as it is, no install and no agent, when the build finds the session still open', async () => {
    const r = rig({ sessionBusy: () => true })
    const key = approvedInWorktree(r)
    await settle(r)
    expect(r.commands.filter((line) => line.includes('install'))).toStrictEqual([])
    expect(r.calls).toStrictEqual([])
    expect(listRuns(r.store, key).at(-1)).toMatchObject({ state: 'failed', detail: STOPPED_DETAIL, costUsd: 0 })
    expect(JSON.stringify(r.posted[0]?.blocks)).toContain('Orca 탭에서 이어 하던 Claude를 끝낸 뒤')
  })

  it('to not offer the session in the tab when the tab closed and there is none to go on with', async () => {
    const r = rig({ agent: () => Promise.reject(new AgentStoppedInTab(undefined, 'ended')) })
    item(r.store, 'web-app', TO_PLANNING)
    await settle(r)
    const card = JSON.stringify(r.posted[0]?.blocks)
    expect(card).toContain('Orca 탭이 닫히거나 Claude가 시작하기 전에 멈춰서 run이 끝났어요')
    expect(card).not.toContain('이어서 직접 작업할 수 있어요')
  })
})

describe('worker as the thread the work came from', () => {
  const MENTION = 'slack:C09ABC:1730000000.000100'

  // An item that was asked for in a channel thread and whose plan was approved.
  function building(r: Rig, threadKey = MENTION): string {
    createItems(r.store, threadKey, ['web-app'], {
      meta: { 'web-app': { summary: 'Fix it', url: 'https://x.test/t' } },
    })
    const key = itemKeyOf(threadKey, 'web-app')
    for (const event of TO_IMPLEMENTING) applyEvent(r.store, key, event)
    saveWorkspace(r.store, key, {
      sessionId: '11111111-1111-4111-8111-111111111111',
      path: '/wt/a',
      branch: 'dispatch-a',
      baseRef: 'origin/develop',
    })
    setPlan(r.store, key, 'the plan')
    return key
  }

  const pass = (): Promise<AgentResult> => Promise.resolve(ok('Secret-looking report text.\nRESULT: PASS'))

  it('to be told, in that thread, that the work is done with the link of the pull request', async () => {
    const r = rig({ config: { prEnabled: true }, agent: pass })
    building(r)
    await settle(r)
    expect(r.posted.map((message) => [message.channel, message.threadTs, message.text])).toStrictEqual([
      ['D1', undefined, 'PR 준비됨: web-app'],
      ['C09ABC', '1730000000.000100', `구현을 마쳤어요. PR: ${PR_URL}`],
    ])
  })

  it('to be only fixed words and the address: nothing the agent wrote goes into a thread others may read', async () => {
    const r = rig({ config: { prEnabled: true }, agent: pass })
    building(r)
    await settle(r)
    expect(r.posted[1]?.text).not.toContain('Secret')
    expect(r.posted[1]?.blocks).toBeUndefined()
  })

  it('to be the DM message the owner typed when the request came from a DM', async () => {
    const r = rig({ config: { prEnabled: true }, agent: pass })
    building(r, 'dm:D7:1730000000.000200')
    await settle(r)
    expect(r.posted[1]).toMatchObject({ channel: 'D7', threadTs: '1730000000.000200' })
  })

  it('to be no reply when nothing was pushed, because there is no pull request to point to', async () => {
    const r = rig({ agent: pass })
    building(r)
    await settle(r)
    expect(r.posted.map((message) => message.text)).toStrictEqual(['구현 완료: web-app'])
  })

  it('to be told to the owner, with the build kept, when the thread cannot be written in', async () => {
    const r = rig({ config: { prEnabled: true }, failChannel: 'C09ABC', agent: pass })
    const key = building(r)
    await settle(r)
    expect(stageOf(r.store, key)).toBe('pr_open')
    expect(r.posted.map((message) => message.text)).toStrictEqual([
      'PR 준비됨: web-app',
      '원본 쓰레드에 완료 댓글을 달지 못했어요: not_in_channel',
    ])
    expect(listEvents(r.store, { itemKey: key }).some((event) => event.type === 'thread_reply_failed')).toBe(true)
  })

  it('to be no reply when the stored address could carry markup into the thread', async () => {
    const r = rig({ config: { prEnabled: true }, agent: pass })
    const key = building(r)
    // An address from an earlier try, kept in the workspace: it is used as it is, so it is checked before it is posted.
    setPrUrl(r.store, key, 'https://github.com/acme/web-app/pull/7|<!channel>')
    await settle(r)
    expect(r.posted.map((message) => message.channel)).toStrictEqual(['D1'])
  })

  it('to be no reply for a thread key that names no Slack thread', async () => {
    const r = rig({ config: { prEnabled: true }, agent: pass })
    building(r, 'cli:somewhere')
    await settle(r)
    expect(r.posted.map((message) => message.text)).toStrictEqual(['PR 준비됨: web-app'])
  })
})

describe('worker as the commit a build is told its branch started from', () => {
  const START = '00bae28a9c1d2e3f4a5b6c7d8e9f001122334455'

  it('to be the merge base of the branch and its base, so a script that tests what changed does not run every test', async () => {
    const r = rig({ mergeBase: START, agent: () => Promise.resolve(ok('Done.\nRESULT: PASS')) })
    approvedInWorktree(r)
    await settle(r)
    expect(r.commands).toContain('git -C /wt/a merge-base HEAD origin/develop')
    expect(r.calls[0]?.prompt).toContain(`pass ${START}, the commit this branch started from`)
  })

  it('to be left out of the prompt, and logged, when git cannot tell', async () => {
    const r = rig({ failCommand: 'merge-base', agent: () => Promise.resolve(ok('Done.\nRESULT: PASS')) })
    const key = approvedInWorktree(r)
    await settle(r)
    expect(r.calls[0]?.prompt).not.toContain('the commit this branch started from')
    expect(listEvents(r.store, { itemKey: key }).some((event) => event.type === 'base_commit_unknown')).toBe(true)
  })

  it.each(['', 'not-a-commit', '--upload-pack=x'])('to be left out of the prompt for the answer %j', async (answer) => {
    const r = rig({ mergeBase: answer, agent: () => Promise.resolve(ok('Done.\nRESULT: PASS')) })
    approvedInWorktree(r)
    await settle(r)
    expect(r.calls[0]?.prompt).not.toContain('the commit this branch started from')
  })
})

describe('worker as a pull request that is merged or closed on the host', () => {
  const PR = 'https://github.com/acme/web-app/pull/9'

  // An item waiting in pr_open with a pull request, like the build of an item leaves it.
  function waitingWithPr(r: Rig, n = 1, prUrl: string | null = PR): string {
    const key = item(r.store, 'web-app', [...TO_IMPLEMENTING, { type: 'built', ok: true }], n)
    saveWorkspace(r.store, key, {
      sessionId: 's',
      path: `/wt/${n}`,
      branch: `dispatch-${n}`,
      baseRef: 'origin/develop',
    })
    if (prUrl !== null) setPrUrl(r.store, key, prUrl)
    return key
  }

  it('to be merged, the board and the owner told, and the worktree removed in the same tick', async () => {
    const r = rig({ prStates: { [PR]: 'merged' } })
    const key = waitingWithPr(r)
    await settle(r)
    expect(stageOf(r.store, key)).toBe('merged')
    expect(r.posted.map((message) => message.text)).toStrictEqual([
      'PR이 머지된 걸 확인했어요: web-app. 워크트리는 정리할게요.',
    ])
    expect(r.commands).toContain('orca worktree rm --worktree path:/wt/1 --json')
    const found = listEvents(r.store, { itemKey: key }).find((event) => event.type === 'pr_merged_on_host')
    expect(JSON.parse(found?.payload ?? '{}')).toStrictEqual({ prUrl: PR })
    expect(r.commands.some((line) => line.includes('--workspace-status completed'))).toBe(true)
  })

  it('to be declined when it was closed without a merge, and the worktree thrown away', async () => {
    const r = rig({ prStates: { [PR]: 'closed' } })
    const key = waitingWithPr(r)
    await settle(r)
    expect(stageOf(r.store, key)).toBe('declined')
    expect(r.posted.map((message) => message.text)).toStrictEqual([
      'PR이 머지 없이 닫힌 걸 확인했어요: web-app. 워크트리는 정리할게요.',
    ])
    expect(r.commands).toContain('orca worktree rm --worktree path:/wt/1 --force --json')
  })

  it('to be left alone while the pull request is open, and not asked again for ten minutes', async () => {
    const r = rig()
    const key = waitingWithPr(r)
    await settle(r)
    await settle(r)
    expect(r.prAsks).toStrictEqual([PR])
    clock.now += 9 * 60_000
    await settle(r)
    expect(r.prAsks).toHaveLength(1)
    clock.now += 61_000
    await settle(r)
    expect(r.prAsks).toStrictEqual([PR, PR])
    expect(stageOf(r.store, key)).toBe('pr_open')
    expect(r.posted).toStrictEqual([])
  })

  it('to be logged, and asked again after the pause, when the host cannot be asked', async () => {
    const r = rig({ prStates: { [PR]: new Error('gh is not logged in') } })
    const key = waitingWithPr(r)
    await settle(r)
    expect(stageOf(r.store, key)).toBe('pr_open')
    const failed = listEvents(r.store, { itemKey: key }).filter((event) => event.type === 'pr_state_failed')
    expect(failed).toHaveLength(1)
    await settle(r)
    expect(r.prAsks).toHaveLength(1)
    clock.now += 10 * 60_000 + 1
    await settle(r)
    expect(r.prAsks).toHaveLength(2)
  })

  it('to be only the items waiting in pr_open that are asked about, and only those with a pull request', async () => {
    const r = rig({ prStates: { [PR]: 'merged' } })
    waitingWithPr(r, 1, null)
    // Items in other stages that keep an address (a plan that waits, a build that failed) are not asked about.
    const planned = item(r.store, 'web-app', [...TO_PLANNING, { type: 'plan_ready', current: true }], 2)
    const failed = item(r.store, 'web-app', [...TO_IMPLEMENTING, { type: 'built', ok: false }], 3)
    for (const key of [planned, failed]) {
      saveWorkspace(r.store, key, { sessionId: 's', path: '/wt/x', branch: 'dispatch-x', baseRef: 'origin/develop' })
      setPrUrl(r.store, key, PR)
    }
    await r.worker.tick()
    expect(r.prAsks).toStrictEqual([])
    expect([stageOf(r.store, planned), stageOf(r.store, failed)]).toStrictEqual(['planned', 'failed'])
  })

  it('to be each item asked about on its own, with the merged one finished and the open one left', async () => {
    const other = 'https://github.com/acme/web-app/pull/10'
    const r = rig({ prStates: { [PR]: 'merged', [other]: 'open' } })
    const first = waitingWithPr(r, 1, PR)
    const second = waitingWithPr(r, 2, other)
    await settle(r)
    expect([stageOf(r.store, first), stageOf(r.store, second)]).toStrictEqual(['merged', 'pr_open'])
  })
})

const REVIEW_KEY = itemKeyOf('pr:acme/web-app/7', 'web-app')
const REVIEW_BRANCH = worktreeNameFor(REVIEW_KEY)
const REVIEW_THREAD = 'https://example.slack.com/archives/C1/p1'
const FINDINGS = JSON.stringify({
  summary: '로그인 검증이 빠졌어요',
  findings: [
    { severity: 'major', file: 'a.ts', line: 3, issue: '빈 비밀번호를 받아요', fix: '검사를 넣어요' },
    { severity: 'nit', file: 'b.ts', issue: '이름이 모호해요', fix: '바꿔요' },
  ],
})

// The review agent finds `findings`; the fixing agent answers with `fixText`.
const reviewAgent =
  (fixText = 'fixed 1\nUNFIXED: 2\nRESULT: PASS', findings = FINDINGS) =>
  (call: AgentCall): Promise<AgentResult> =>
    Promise.resolve(ok(call.mode === 'plan' ? findings : fixText))

function reviewRig(options: RigOptions = {}): Rig {
  return rig({ agent: reviewAgent(), branchNow: REVIEW_BRANCH, fixedHead: FIXED_HEAD, ...options })
}

function reviewItem(r: Rig, review: ReviewMeta = REVIEW): string {
  const started = createReviewItem(
    r.store,
    {
      repo: 'web-app',
      review,
      summary: 'PR 리뷰: Add login',
      url: REVIEW_THREAD,
      source: 'mention',
      at: '1',
    },
    () => true,
  )
  if (started.kind !== 'started') throw new Error('the review item was not made')
  return started.key
}

const pushes = (r: Rig): string[] => r.github.filter((call) => call.startsWith('push '))
const approvals = (r: Rig): string[] => r.github.filter((call) => call.startsWith('approve '))
const merges = (r: Rig): string[] => r.github.filter((call) => call.startsWith('merge '))
const blocksText = (r: Rig, index: number): string => JSON.stringify(r.posted[index]?.blocks ?? [])

describe('worker as a review item in planning', () => {
  it('to be reviewed on Sonnet in a worktree at the pull request head, then sent on to the fix', async () => {
    const r = reviewRig()
    const key = reviewItem(r)
    await settle(r)
    expect(stageOf(r.store, key)).toBe('implementing')
    expect(r.calls).toHaveLength(1)
    expect(r.calls[0]).toMatchObject({ mode: 'plan', model: 'sonnet', resume: false })
    expect(r.calls[0]?.prompt).toContain('+const x = 1')
    expect(r.calls[0]?.prompt).toContain('please review')
    expect(r.commands.filter((c) => c.includes('worktree create') && c.includes('origin/develop'))).toHaveLength(1)
    expect(
      r.commands.filter((c) => c.includes('fetch origin +refs/heads/feature/login:refs/remotes/origin/feature/login')),
    ).toHaveLength(1)
    expect(r.commands.filter((c) => c.endsWith('reset --hard refs/remotes/origin/feature/login'))).toHaveLength(1)
    expect(getWorkspace(r.store, key)?.baseRef).toBe(PR_HEAD)
    expect(JSON.parse(getWorkspace(r.store, key)?.plan ?? '{}')).toMatchObject({ findings: [{ id: 1 }, { id: 2 }] })
    // Nothing reached the pull request or the owner yet.
    expect(pushes(r)).toHaveLength(0)
    expect(approvals(r)).toHaveLength(0)
    expect(r.posted).toHaveLength(0)
  })

  it('to reset nothing in the worktree of an earlier try while its session is still open, and say what to close', async () => {
    const r = reviewRig({ sessionBusy: () => true })
    const key = reviewItem(r)
    saveWorkspace(r.store, key, { sessionId: 's', path: '/wt/review', branch: 'dispatch-r', baseRef: 'origin/develop' })
    await settle(r)
    expect(r.commands.filter((line) => line.includes('reset --hard') || line.includes('fetch'))).toStrictEqual([])
    expect(r.calls).toStrictEqual([])
    expect(stageOf(r.store, key)).toBe('failed')
    expect(listRuns(r.store, key).at(-1)).toMatchObject({ detail: STOPPED_DETAIL, costUsd: 0 })
  })

  it('to fix nothing while the session of the review is still open', async () => {
    let busy = false
    const r = reviewRig({ sessionBusy: () => busy })
    const key = reviewItem(r)
    await settle(r)
    expect(stageOf(r.store, key)).toBe('implementing')
    busy = true
    await settle(r)
    expect(r.calls.map((call) => call.mode)).toStrictEqual(['plan'])
    expect(stageOf(r.store, key)).toBe('failed')
    expect(listRuns(r.store, key).at(-1)).toMatchObject({ detail: STOPPED_DETAIL, costUsd: 0 })
  })

  it('to be declined with a note to the owner and no agent when the pull request was merged already', async () => {
    const r = reviewRig({ pr: { state: 'MERGED' } })
    const key = reviewItem(r)
    await settle(r)
    expect(stageOf(r.store, key)).toBe('declined')
    expect(r.calls).toHaveLength(0)
    expect(r.posted.map((post) => post.text)).toStrictEqual([`리뷰하기 전에 PR이 이미 머지됐어요: ${REVIEW_PR}`])
  })

  it("to fail, charged nothing and with no agent, when the pull request is the owner's own", async () => {
    const r = reviewRig({ pr: { author: 'owner-login' } })
    const key = reviewItem(r)
    await settle(r)
    expect(stageOf(r.store, key)).toBe('failed')
    expect(r.calls).toHaveLength(0)
    expect(listRuns(r.store, key)).toMatchObject([{ state: 'failed', costUsd: 0, detail: '내가 올린 PR이에요' }])
  })

  it('to fail with no worktree and no agent when the clone Orca knows has another origin', async () => {
    const r = reviewRig()
    const key = reviewItem(r, { ...REVIEW, prUrl: 'https://github.com/other/web-app/pull/7', slug: 'other/web-app' })
    await settle(r)
    expect(stageOf(r.store, key)).toBe('failed')
    expect(r.commands.filter((c) => c.includes('worktree create'))).toHaveLength(0)
    expect(r.calls).toHaveLength(0)
  })

  it('to be charged nothing when the worktree cannot be made, since no agent ran', async () => {
    const r = reviewRig({ failCommand: 'worktree create' })
    const key = reviewItem(r)
    await settle(r)
    expect(stageOf(r.store, key)).toBe('failed')
    expect(r.calls).toHaveLength(0)
    expect(listRuns(r.store, key)).toMatchObject([{ state: 'failed', costUsd: 0 }])
  })
})

describe('worker as a review item whose findings are being fixed', () => {
  it('to push the fixes once, approve once after the push, and wait in pr_open with the approved commit', async () => {
    const r = reviewRig()
    const key = reviewItem(r)
    await settle(r)
    await settle(r)
    expect(stageOf(r.store, key)).toBe('pr_open')
    expect(r.calls[1]).toMatchObject({ mode: 'build', model: 'sonnet', resume: true })
    expect(r.calls[1]?.prompt).toContain('1. [major] a.ts:3 - 빈 비밀번호를 받아요')
    // The pull request's hooks do not run in its commits.
    expect(r.calls[1]?.env).toStrictEqual(NO_HOOKS)
    const path = getWorkspace(r.store, key)?.path ?? ''
    expect(pushes(r)).toStrictEqual([`push ${path} feature/login`])
    // The approval names the commit that was pushed, and comes after GitHub was asked again.
    expect(approvals(r)).toStrictEqual([`approve ${REVIEW_PR} ${FIXED_HEAD}`])
    expect(r.github.slice(r.github.indexOf(pushes(r)[0] ?? ''))).toStrictEqual([
      `push ${path} feature/login`,
      `readPr ${REVIEW_PR}`,
      'ownerLogin',
      `approve ${REVIEW_PR} ${FIXED_HEAD}`,
    ])
    expect(getItem(r.store, key)?.meta.review).toMatchObject({
      pushedOid: FIXED_HEAD,
      pushedAt: clock.now,
      unfixed: [2],
    })
    expect(getWorkspace(r.store, key)?.prUrl).toBe(REVIEW_PR)
    // Visual QA looked at the fixes against the findings, from the pull request's head.
    expect(r.qaInputs).toHaveLength(1)
    expect(r.qaInputs[0]?.baseRef).toBe(PR_HEAD)
    expect(r.qaInputs[0]?.plan).toContain('빈 비밀번호를 받아요')
    expect(r.posted).toHaveLength(0)
  })

  it.each([
    ['the major finding is left', 'UNFIXED: 1\nRESULT: PASS'],
    ['the agent did not say what it left', 'did it\nRESULT: PASS'],
  ])('to push and approve nothing and be declined with one report when %s', async (_name, fixText) => {
    const r = reviewRig({ agent: reviewAgent(fixText) })
    const key = reviewItem(r)
    await settle(r)
    await settle(r)
    expect(stageOf(r.store, key)).toBe('declined')
    expect(pushes(r)).toHaveLength(0)
    expect(approvals(r)).toHaveLength(0)
    expect(r.posted).toHaveLength(1)
    expect(r.posted[0]?.text).toBe('리뷰했지만 머지하지 않았어요: web-app')
    expect(blocksText(r, 0)).toContain('고치지 못한 blocker·major 지적이 1개 남았어요')
    expect(blocksText(r, 0)).toContain(REVIEW_THREAD)
  })

  it('to push and approve nothing when Visual QA failed', async () => {
    const r = reviewRig({
      qa: () => Promise.resolve({ status: 'failed', reason: '버튼이 사라졌어요', report: '', shots: 1, costUsd: 0.1 }),
    })
    const key = reviewItem(r)
    await settle(r)
    await settle(r)
    expect(stageOf(r.store, key)).toBe('declined')
    expect(pushes(r)).toHaveLength(0)
    expect(approvals(r)).toHaveLength(0)
    expect(blocksText(r, 0)).toContain('Visual QA 실패: 버튼이 사라졌어요')
  })

  it('to approve without a fix run or a push when the review found nothing', async () => {
    const r = reviewRig({ agent: reviewAgent('unused', JSON.stringify({ summary: '좋아요', findings: [] })) })
    const key = reviewItem(r)
    await settle(r)
    await settle(r)
    expect(stageOf(r.store, key)).toBe('pr_open')
    expect(r.calls).toHaveLength(1)
    expect(pushes(r)).toHaveLength(0)
    expect(approvals(r)).toHaveLength(1)
  })

  it('to approve the head as it was, without a push or Visual QA, when only nits were found and none committed', async () => {
    const nits = JSON.stringify({
      summary: '',
      findings: [{ severity: 'nit', file: 'b.ts', issue: '이름', fix: '바꿔요' }],
    })
    const r = reviewRig({ agent: reviewAgent('nothing to change\nUNFIXED: none\nRESULT: PASS', nits), noCommit: true })
    const key = reviewItem(r)
    await settle(r)
    await settle(r)
    expect(stageOf(r.store, key)).toBe('pr_open')
    expect(pushes(r)).toHaveLength(0)
    expect(approvals(r)).toStrictEqual([`approve ${REVIEW_PR} ${PR_HEAD}`])
    expect(r.qaInputs).toHaveLength(0)
  })

  it('to push and approve nothing when a major finding is said to be fixed but no commit was made', async () => {
    const r = reviewRig({ agent: reviewAgent('done\nUNFIXED: none\nRESULT: PASS'), noCommit: true })
    const key = reviewItem(r)
    await settle(r)
    await settle(r)
    expect(stageOf(r.store, key)).toBe('declined')
    expect(pushes(r)).toHaveLength(0)
    expect(approvals(r)).toHaveLength(0)
    expect(blocksText(r, 0)).toContain('blocker·major 지적이 1개인데 고친 커밋이 없어요 (수정은 PR에 올리지 않았어요)')
  })

  // Reads of the pull request: 0 by the review, 1 right before the push, 2 right before the approval.
  it('to push and approve nothing when another commit reached the pull request during the fix', async () => {
    const r = reviewRig({ prByRead: [{}, { headRefOid: 'c'.repeat(40) }] })
    const key = reviewItem(r)
    await settle(r)
    await settle(r)
    expect(stageOf(r.store, key)).toBe('declined')
    expect(pushes(r)).toHaveLength(0)
    expect(approvals(r)).toHaveLength(0)
    expect(blocksText(r, 0)).toContain('수정하는 동안 PR에 다른 커밋이 올라왔어요 (수정은 PR에 올리지 않았어요)')
  })

  it('to approve nothing, and say the fixes are on the pull request, when it was closed right after the push', async () => {
    const r = reviewRig({ prByRead: [{}, {}, { state: 'CLOSED' }] })
    const key = reviewItem(r)
    await settle(r)
    await settle(r)
    expect(stageOf(r.store, key)).toBe('declined')
    expect(pushes(r)).toHaveLength(1)
    expect(approvals(r)).toHaveLength(0)
    expect(blocksText(r, 0)).toContain('수정하는 동안 PR이 닫혔어요 (수정은 PR에 올렸지만 승인하지 않았어요)')
  })

  it('to fail with nothing pushed when the agent left uncommitted changes', async () => {
    const r = reviewRig({ dirty: true })
    const key = reviewItem(r)
    await settle(r)
    await settle(r)
    expect(stageOf(r.store, key)).toBe('failed')
    expect(pushes(r)).toHaveLength(0)
    expect(approvals(r)).toHaveLength(0)
    expect(listRuns(r.store, key).at(-1)?.detail).toBe('the agent left uncommitted changes in the worktree')
  })

  it('to fail without an approval when the push is refused', async () => {
    const r = reviewRig({ githubFails: ['push'] })
    const key = reviewItem(r)
    await settle(r)
    await settle(r)
    expect(stageOf(r.store, key)).toBe('failed')
    expect(pushes(r)).toHaveLength(1)
    expect(approvals(r)).toHaveLength(0)
    expect(listRuns(r.store, key).at(-1)?.detail).toBe('push failed')
  })
})

describe('worker as an approved review waiting in pr_open', () => {
  async function approved(options: RigOptions = {}): Promise<{ r: Rig; key: string }> {
    const r = reviewRig(options)
    const key = reviewItem(r)
    await settle(r)
    await settle(r)
    expect(stageOf(r.store, key)).toBe('pr_open')
    return { r, key }
  }

  it('to wait while CI may not have started, then merge the approved commit once and tell the owner', async () => {
    const { r, key } = await approved()
    await settle(r)
    expect(merges(r)).toHaveLength(0)
    expect(stageOf(r.store, key)).toBe('pr_open')
    clock.now += 5 * 60_000
    await settle(r)
    expect(merges(r)).toStrictEqual([`merge ${REVIEW_PR} ${FIXED_HEAD}`])
    expect(stageOf(r.store, key)).toBe('merged')
    expect(r.posted.map((post) => post.text)).toStrictEqual(['리뷰하고 머지했어요: web-app'])
    clock.now += 5 * 60_000
    await settle(r)
    expect(merges(r)).toHaveLength(1)
  })

  it('to ask GitHub at most every two minutes', async () => {
    const { r } = await approved()
    const gates = (): number => r.github.filter((call) => call.startsWith('readGate ')).length
    await settle(r)
    await settle(r)
    expect(gates()).toBe(1)
    clock.now += 2 * 60_000
    await settle(r)
    expect(gates()).toBe(2)
  })

  it.each([
    ['a new commit came', { headOid: 'c'.repeat(40) }, 'PR에 새 커밋이 올라와서 멈췄어요'],
    ['CI failed', { ci: 'fail' as const }, 'CI가 실패했어요'],
    ['a reviewer asked for changes', { decision: 'CHANGES_REQUESTED' }, '변경 요청 리뷰가 남아 있어요'],
  ])('to merge nothing and be declined with the reason when %s', async (_name, gate, reason) => {
    const { r, key } = await approved({ gate })
    clock.now += 5 * 60_000
    await settle(r)
    expect(merges(r)).toHaveLength(0)
    expect(stageOf(r.store, key)).toBe('declined')
    expect(r.posted).toHaveLength(1)
    expect(blocksText(r, 0)).toContain(`${reason}. 내 승인은 PR에 남아 있어요.`)
  })

  it('to be declined with the reason when the merge is refused', async () => {
    const { r, key } = await approved({ githubFails: ['merge'] })
    clock.now += 5 * 60_000
    await settle(r)
    expect(merges(r)).toHaveLength(1)
    expect(stageOf(r.store, key)).toBe('declined')
    expect(blocksText(r, 0)).toContain('머지하지 못했어요: merge failed')
  })

  it('to stay in pr_open, with nothing said, when GitHub does not answer', async () => {
    const { r, key } = await approved({ githubFails: ['readGate'] })
    clock.now += 5 * 60_000
    await settle(r)
    expect(stageOf(r.store, key)).toBe('pr_open')
    expect(r.posted).toHaveLength(0)
    expect(listEvents(r.store, { itemKey: key }).filter((event) => event.type === 'pr_state_failed')).toHaveLength(1)
  })

  it('to be declined with the reason when GitHub has not answered for longer than CI gets', async () => {
    const { r, key } = await approved({ githubFails: ['readGate'] })
    clock.now += 6 * 60 * 60_000 + 1
    await settle(r)
    expect(stageOf(r.store, key)).toBe('declined')
    expect(r.posted).toHaveLength(1)
    expect(blocksText(r, 0)).toContain('GitHub에서 PR 상태를 읽지 못했어요. 내 승인은 PR에 남아 있어요.')
  })

  it('to merge nothing and say nothing when the owner declined it while GitHub was being asked', async () => {
    const decline = { run: (): void => {} }
    const { r, key } = await approved({ onGate: () => decline.run() })
    decline.run = () => applyEvent(r.store, key, { type: 'reject', owner: true })
    clock.now += 5 * 60_000
    await settle(r)
    expect(merges(r)).toHaveLength(0)
    expect(stageOf(r.store, key)).toBe('declined')
    expect(r.posted).toHaveLength(0)
  })

  it('to merge nothing while a button holds the merge of the item', async () => {
    const locks = new Set<string>()
    const { r, key } = await approved({ mergeLocks: locks })
    locks.add(mergeLockOf(key))
    clock.now += 5 * 60_000
    await settle(r)
    expect(merges(r)).toHaveLength(0)
    expect(stageOf(r.store, key)).toBe('pr_open')
  })

  it('to follow a merge made on GitHub without merging again, and say the bot did not merge it', async () => {
    const { r, key } = await approved({ gate: { state: 'MERGED' } })
    await settle(r)
    expect(merges(r)).toHaveLength(0)
    expect(stageOf(r.store, key)).toBe('merged')
    expect(r.posted.map((post) => post.text)).toStrictEqual(['리뷰하고 머지했어요: web-app'])
    expect(blocksText(r, 0)).toContain('참고: GitHub에서 직접 머지됐어요 (봇이 머지하지 않았어요)')
  })
})

const REPORTER = 'acc-reporter'
const TICKET_URL = 'https://x.atlassian.net/browse/PROJ-123'
const SLACK_URL = 'https://acme.slack.com/archives/C042/p1700000000123456'
const MINUTE = 60_000
const PR_COMMENT = `수정 PR을 올렸습니다: ${PR_URL}. 아직 머지 전입니다.`

interface FakeIssues {
  issues: { tracker: IssueTrackerPort; reporters: readonly string[] }
  comments: IssueComment[]
  added: string[]
  // What the ticket says now, over how it was made.
  now: Partial<Issue>
}

function fakeIssues(addComment?: () => Promise<void>): FakeIssues {
  const comments: IssueComment[] = []
  const added: string[] = []
  const now: Partial<Issue> = {}
  const tracker: IssueTrackerPort = {
    assignedToMe: () => Promise.resolve([]),
    findIssue: (key) =>
      Promise.resolve({
        key,
        project: 'PROJ',
        summary: 'button is grey',
        description: 'make it blue',
        status: 'To Do',
        priority: null,
        url: `https://x.atlassian.net/browse/${key}`,
        updatedAt: new Date(0),
        reporterId: REPORTER,
        creatorId: REPORTER,
        assigneeId: 'acc-owner',
        done: false,
        createdAt: new Date(0),
        ...now,
      }),
    commentsOf: () => Promise.resolve([...comments]),
    addComment: async (key, text) => {
      await addComment?.()
      added.push(`${key} ${text}`)
    },
    changelogOf: () => Promise.resolve([]),
    myAccountId: () => Promise.resolve('acc-owner'),
  }
  return { issues: { tracker, reporters: [REPORTER] }, comments, added, now }
}

const reply = (id: string): IssueComment => ({
  id,
  authorId: REPORTER,
  updateAuthorId: REPORTER,
  text: 'more',
  createdAt: new Date(0),
})

function autoItem(store: Store, ageMs = 10 * MINUTE, slack = true): string {
  return createSqliteItemRepository(store).createTriaged(
    {
      sourceKey: 'jira:PROJ-123',
      repo: 'web-app',
      meta: {
        summary: '[PROJ-123] button is grey',
        url: 'https://x.atlassian.net/browse/PROJ-123',
        auto: {
          issueKey: 'PROJ-123',
          createdAt: new Date(clock.now - ageMs).toISOString(),
          ...(slack
            ? { slackThread: 'C042:1699999999.000100', slackTs: '1700000000.123456', slackUrl: SLACK_URL }
            : {}),
        },
      },
    },
    { handled: false, confident: true },
  )
}

function autoRig(verdict = 'VERDICT: BUILD', options: RigOptions = {}, fake = fakeIssues()) {
  const r = rig({
    issues: fake.issues,
    config: { prEnabled: true },
    agent: (call) => Promise.resolve(ok(call.mode === 'plan' ? `the plan\n${verdict}` : 'Done.\nRESULT: PASS')),
    // The branch of the worktree the rig makes for the ticket.
    branchNow: worktreeNameFor('jira:PROJ-123#web-app'),
    ...options,
  })
  return { r, fake }
}

const prCard = (r: Rig): string =>
  JSON.stringify(r.posted.find((message) => message.text.startsWith('PR 준비됨'))?.blocks ?? [])

const outside = (r: Rig) => r.posted.filter((message) => message.channel !== 'D1')

// The plan, then the build it approved itself.
async function deliver(r: Rig): Promise<void> {
  await settle(r)
  await settle(r)
}

describe('worker as a ticket handled without a click', () => {
  it('to wait in planning, taking no run, until ten minutes after the ticket', async () => {
    const { r } = autoRig()
    const key = autoItem(r.store, 9 * MINUTE)
    await settle(r)
    expect([stageOf(r.store, key), r.calls.length, listRuns(r.store, key).length]).toStrictEqual(['planning', 0, 0])
    clock.now += MINUTE
    await settle(r)
    expect(r.calls[0]?.mode).toBe('plan')
  })

  it('to be built and opened as a pull request with no plan card at all', async () => {
    const { r, fake } = autoRig()
    const key = autoItem(r.store)
    await deliver(r)
    expect(stageOf(r.store, key)).toBe('pr_open')
    expect(r.posted.filter((message) => message.channel === 'D1').map((message) => message.text)).toStrictEqual([
      '바로 구현 시작: web-app',
      'PR 준비됨: web-app',
    ])
    expect(r.calls[0]?.prompt).toContain('VERDICT:')
    expect(r.calls[0]?.prompt).toContain('make it blue')
    expect(r.commands.find((line) => line.startsWith('gh pr create'))).toContain('--title [slack] [PROJ-123]')
    expect(fake.added).toStrictEqual([`PROJ-123 ${PR_COMMENT}`])
    expect(outside(r)).toMatchObject([{ channel: 'C042', threadTs: '1699999999.000100', text: PR_COMMENT }])
  })

  it('to post only on Jira when the Slack address is unknown', async () => {
    const { r, fake } = autoRig()
    autoItem(r.store, 10 * MINUTE, false)
    await deliver(r)
    expect(fake.added).toHaveLength(1)
    expect(outside(r)).toStrictEqual([])
  })

  it.each([
    'VERDICT: NOT_A_BUG by design',
    'VERDICT: UNCLEAR no steps',
    'VERDICT: OTHER_REPO the API',
    'no verdict here',
  ])('to wait with one plan card and nothing said outside for %j', async (verdict) => {
    const { r, fake } = autoRig(verdict)
    const key = autoItem(r.store)
    await deliver(r)
    expect(stageOf(r.store, key)).toBe('planned')
    expect(r.posted.map((message) => [message.channel, message.text])).toStrictEqual([['D1', '플랜: web-app']])
    expect(fake.added).toStrictEqual([])
  })

  it('to wait with a card when the owner asked for a change, whatever the revised plan says', async () => {
    const { r } = autoRig('VERDICT: UNCLEAR')
    const key = autoItem(r.store)
    await settle(r)
    applyEvent(r.store, key, { type: 'revise', owner: true })
    logEvent(r.store, { itemKey: key, kind: 'inbound', type: 'revise_text', payload: { text: 'do it' } })
    await settle(r)
    expect(stageOf(r.store, key)).toBe('planned')
    expect(r.posted.map((message) => message.text)).toStrictEqual(['플랜: web-app', '플랜: web-app'])
  })

  it('to run every agent without the owner setup, while a normal item gets the setting', async () => {
    const { r } = autoRig()
    autoItem(r.store)
    await deliver(r)
    expect(r.calls.map((call) => [call.mode, call.ownSetup, call.limitedResume])).toStrictEqual([
      ['plan', false, true],
      ['build', false, true],
    ])
    const normal = rig({ issues: fakeIssues().issues })
    item(normal.store, 'web-app', TO_PLANNING)
    await settle(normal)
    expect(normal.calls[0]?.ownSetup).toBe(true)
    expect(normal.calls[0]?.limitedResume).toBeUndefined()
    expect(normal.calls[0]?.prompt).not.toContain('VERDICT')
  })

  const published = (r: Rig) => r.commands.filter((line) => line.includes(' push ') || line.includes('pr create'))

  it.each([
    '.husky/pre-push\n',
    'package.json\n',
    'packages/a/package.json\n',
    'pnpm-lock.yaml\n',
    '.npmrc\n',
    '.yarnrc.yml\n',
    'pnpm-workspace.yaml\n',
    '.gitlab-ci.yml\n',
    'Dockerfile\n',
    'vercel.json\n',
    '.GitHub/workflows/ci.yml\n',
  ])('to push nothing when a commit touched %j, and say a retry cannot help', async (touched) => {
    const { r } = autoRig('VERDICT: BUILD', { touched })
    const key = autoItem(r.store)
    await deliver(r)
    expect(stageOf(r.store, key)).toBe('failed')
    expect(published(r)).toStrictEqual([])
    expect(JSON.stringify(r.posted.at(-1)?.blocks)).toContain('다시 시도해도')
    expect(buttonIds(r.posted.at(-1)?.blocks)).toStrictEqual([])
  })

  it('to check what is pushed against the commit the worktree started from, not a ref code could move', async () => {
    const { r } = autoRig()
    const key = autoItem(r.store)
    await deliver(r)
    expect(getItem(r.store, key)?.meta.auto?.baseSha).toBe(PR_HEAD)
    const checks = r.commands.filter((line) => line.includes(' log '))
    expect(checks.length).toBeGreaterThan(1)
    for (const line of checks) {
      expect(line).toContain('--no-replace-objects')
      expect(line).toContain(`${PR_HEAD}..${FIXED_HEAD}`)
    }
    expect(r.commands.find((line) => line.includes(' push '))).toContain(`${FIXED_HEAD}:refs/heads/`)
  })

  it('to push nothing when the commit the worktree started from is not known', async () => {
    const { r } = autoRig()
    const key = autoItem(r.store)
    await settle(r)
    r.store.db.prepare("UPDATE items SET meta = json_remove(meta, '$.auto.baseSha') WHERE key = ?").run(key)
    await settle(r)
    expect(stageOf(r.store, key)).toBe('failed')
    expect(published(r)).toStrictEqual([])
  })

  it('to push with the repository hooks off and build without them', async () => {
    const { r } = autoRig()
    autoItem(r.store)
    await deliver(r)
    const push = r.commands.find((line) => line.includes(' push ')) ?? ''
    expect(r.envs.get(push)).toMatchObject(NO_HOOKS)
    expect(r.calls[1]?.env).toStrictEqual(NO_HOOKS)
  })

  it.each([
    ['an AWS access key', `AKIA${'A'.repeat(16)}`],
    ['a private key block', `-----BEGIN RSA ${'PRIVATE'} KEY-----`],
    ['a JWT', ['eyJhbGciOiJ9', 'eyJzdWIiOiJ9', 'c2lnbmF0dXJl'].join('.')],
    ['an Atlassian API token', `ATATT3${'x'.repeat(30)}`],
    ['a GitHub token', `ghp_${'a'.repeat(36)}`],
  ])('to push nothing when a commit added %s, without repeating it', async (_name, secret) => {
    const { r } = autoRig('VERDICT: BUILD', { patch: `+const key = '${secret}'\n` })
    const key = autoItem(r.store)
    await deliver(r)
    expect(stageOf(r.store, key)).toBe('failed')
    expect(published(r)).toStrictEqual([])
    expect(JSON.stringify([r.posted, listEvents(r.store)])).not.toContain(secret)
  })

  it('to push when a secret was only removed', async () => {
    const { r } = autoRig('VERDICT: BUILD', { patch: `-AKIA${'A'.repeat(16)}\n+fine\n` })
    const key = autoItem(r.store)
    await deliver(r)
    expect(stageOf(r.store, key)).toBe('pr_open')
  })

  it('to put no plan, report or QA output in the pull request, and all of it on the card', async () => {
    const { r } = autoRig('VERDICT: BUILD', {
      agent: (call) =>
        Promise.resolve(ok(call.mode === 'plan' ? 'PLANWORDS\nVERDICT: BUILD' : 'REPORTWORDS\nRESULT: PASS')),
      qa: () => Promise.resolve({ status: 'failed', reason: 'QAREASON', report: 'QAREPORT', shots: 1, costUsd: 0 }),
    })
    autoItem(r.store)
    await deliver(r)
    const created = r.commands.find((line) => line.startsWith('gh pr create')) ?? ''
    expect(created).toContain('PROJ-123')
    expect(created).toContain('https://x.atlassian.net/browse/PROJ-123')
    expect(created).toContain('Visual QA 실패')
    expect(created).not.toMatch(/PLANWORDS|REPORTWORDS|QAREASON|QAREPORT/)
    const card = prCard(r)
    for (const words of ['PLANWORDS', 'REPORTWORDS', 'QAREASON', 'QAREPORT']) expect(card).toContain(words)
    expect(r.qaInputs[0]?.unreviewed).toBe(true)
  })

  it('to build from a prompt that says nobody reviewed the plan', async () => {
    const { r } = autoRig()
    autoItem(r.store)
    await deliver(r)
    expect(r.calls[1]?.prompt).toContain('Nobody reviewed')
    expect(r.calls[1]?.prompt).not.toContain('approved your plan')
  })

  it('to treat a damaged auto mark as auto: failed, no agent, never the owner setup', async () => {
    const r = rig()
    const key = item(r.store, 'web-app', TO_PLANNING)
    r.store.db
      .prepare("UPDATE items SET meta = json_set(meta, '$.auto', json('{\"issueKey\":1}')) WHERE key = ?")
      .run(key)
    await settle(r)
    expect(stageOf(r.store, key)).toBe('failed')
    expect(r.calls).toStrictEqual([])
    expect(spentOnItem(r.store, key)).toBe(0)
  })

  it.each<[string, Partial<Issue>]>([
    ['somebody else created it', { creatorId: 'acc-other' }],
    ['it was given to somebody else', { assigneeId: 'acc-other' }],
    ['it is done', { done: true }],
  ])('to make no plan and charge nothing when %s', async (_name, patch) => {
    const { r, fake } = autoRig()
    const key = autoItem(r.store)
    Object.assign(fake.now, patch)
    await settle(r)
    expect(stageOf(r.store, key)).toBe('failed')
    expect([r.calls.length, spentOnItem(r.store, key), outside(r).length]).toStrictEqual([0, 0, 0])
  })

  it.each<[string, Partial<Issue>]>([
    ['it was given to somebody else', { assigneeId: 'acc-other' }],
    ['it is done', { done: true }],
  ])('to push nothing when %s while it was built', async (_name, patch) => {
    const { r, fake } = autoRig()
    const key = autoItem(r.store)
    await settle(r)
    Object.assign(fake.now, patch)
    await settle(r)
    expect(stageOf(r.store, key)).toBe('failed')
    expect(published(r)).toStrictEqual([])
    expect(outside(r)).toStrictEqual([])
    expect(fake.added).toStrictEqual([])
  })

  it('to show the verdict on the card and keep its line out of the stored plan', async () => {
    const { r } = autoRig('VERDICT: NOT_A_BUG by design')
    const key = autoItem(r.store)
    await settle(r)
    expect(getWorkspace(r.store, key)?.plan).toBe('the plan')
    expect(JSON.stringify(r.posted[0]?.blocks?.[2])).toContain('NOT_A_BUG by design')
  })

  // An item as after a crash between the move to pr_open and the comments.
  const inPrOpen = async (events: readonly string[] = []) => {
    const made = autoRig()
    const key = autoItem(made.r.store)
    await settle(made.r)
    setPrUrl(made.r.store, key, PR_URL)
    applyEvent(made.r.store, key, { type: 'built', ok: true })
    for (const type of events) logEvent(made.r.store, { itemKey: key, kind: 'system', type, payload: {} })
    return { ...made, key }
  }

  it('to send on a later tick the comments a crash kept from being sent, once', async () => {
    const { r, fake } = await inPrOpen()
    await settle(r)
    await settle(r)
    expect(fake.added).toStrictEqual([`PROJ-123 ${PR_COMMENT}`])
    expect(outside(r)).toHaveLength(1)
  })

  it.each(['uncertain', 'failed', 'attempting'])('to send no Jira comment logged as %s', async (state) => {
    const { r, fake, key } = await inPrOpen([`auto_jira_comment_${state}`])
    await settle(r)
    await settle(r)
    expect(fake.added).toStrictEqual([])
    expect(outside(r)).toHaveLength(1)
    const told = r.posted.filter((message) => message.channel === 'D1' && message.text.includes('Jira'))
    expect(told).toHaveLength(state === 'attempting' ? 1 : 0)
    expect(listEvents(r.store, { itemKey: key }).map((event) => event.type)).toContain(
      `auto_jira_comment_${state === 'attempting' ? 'uncertain' : state}`,
    )
  })

  it('to log that it is about to send before it sends', async () => {
    const logged: string[] = []
    let store: Store | undefined
    const fake = fakeIssues(() => {
      logged.push(...(store === undefined ? [] : listEvents(store).map((event) => event.type)))
      return Promise.resolve()
    })
    const { r } = autoRig('VERDICT: BUILD', {}, fake)
    store = r.store
    autoItem(r.store)
    await deliver(r)
    expect(logged).toContain('auto_jira_comment_attempting')
  })

  it.each(['.github/workflows/ci.yml\n', 'a.ts\n".github/x.yml"\n'])(
    'to push nothing and fail when a commit touched %j',
    async (touched) => {
      const { r, fake } = autoRig('VERDICT: BUILD', { touched })
      const key = autoItem(r.store)
      await deliver(r)
      expect(stageOf(r.store, key)).toBe('failed')
      expect(r.commands.filter((line) => line.includes(' push ') || line.includes('pr create'))).toStrictEqual([])
      expect(r.posted.map((message) => message.text)).toStrictEqual(['바로 구현 시작: web-app', '실패: web-app'])
      expect(fake.added).toStrictEqual([])
    },
  )

  it('to leave a normal item free to change .github', async () => {
    const r = rig({ config: { prEnabled: true }, agent: pass, touched: '.github/workflows/ci.yml\n' })
    const key = approved(r)
    await settle(r)
    expect(stageOf(r.store, key)).toBe('pr_open')
  })

  it('to leave exactly one Jira comment when a retry runs after the pull request exists', async () => {
    const { r, fake } = autoRig()
    const key = autoItem(r.store)
    await settle(r)
    setPrUrl(r.store, key, PR_URL)
    await settle(r)
    expect(fake.added).toHaveLength(1)
  })

  it('to say nothing a second time when the comments were logged as sent', async () => {
    const { r, fake } = autoRig()
    const key = autoItem(r.store)
    for (const type of ['auto_jira_comment_sent', 'auto_thread_reply_sent']) {
      logEvent(r.store, { itemKey: key, kind: 'system', type, payload: {} })
    }
    await deliver(r)
    expect(fake.added).toStrictEqual([])
    expect(outside(r)).toStrictEqual([])
  })

  it('to reply in Slack although Jira failed, and tell the owner once', async () => {
    const fake = fakeIssues(() => Promise.reject(new CommentUncertain()))
    const { r } = autoRig('VERDICT: BUILD', {}, fake)
    const key = autoItem(r.store)
    await deliver(r)
    await settle(r)
    expect(outside(r)).toHaveLength(1)
    expect(r.posted.filter((message) => message.text.includes('Jira'))).toMatchObject([{ channel: 'D1' }])
    expect(listEvents(r.store, { itemKey: key }).map((event) => event.type)).toContain('auto_jira_comment_uncertain')
  })

  it('to comment on Jira although the Slack reply failed, and tell the owner', async () => {
    const { r, fake } = autoRig('VERDICT: BUILD', { failChannel: 'C042' })
    autoItem(r.store)
    await deliver(r)
    expect(fake.added).toHaveLength(1)
    expect(r.posted.at(-1)).toMatchObject({ channel: 'D1' })
    expect(r.posted.at(-1)?.text).toContain('댓글')
  })

  it('to say on the pull request card that the reporter commented after the plan', async () => {
    const fake = fakeIssues()
    fake.comments.push(reply('10'))
    const { r } = autoRig('VERDICT: BUILD', {}, fake)
    const key = autoItem(r.store)
    await settle(r)
    expect(getItem(r.store, key)?.meta.auto?.lastCommentId).toBe('10')
    fake.comments.push(reply('11'))
    await settle(r)
    expect(prCard(r)).toContain('새 코멘트')
  })

  it('to say nothing of comments when none came since the plan', async () => {
    const fake = fakeIssues()
    fake.comments.push(reply('10'))
    const { r } = autoRig('VERDICT: BUILD', {}, fake)
    autoItem(r.store)
    await deliver(r)
    expect(prCard(r)).not.toContain('새 코멘트')
  })

  it('to be failed, never planned on an empty text, without the tracker', async () => {
    const r = rig()
    const key = autoItem(r.store)
    await settle(r)
    expect(stageOf(r.store, key)).toBe('failed')
    expect(r.calls).toStrictEqual([])
  })
})

describe('worker as the owner who is told what is done on a ticket', () => {
  const cards = (r: Rig, title: string) => r.posted.filter((message) => message.text.startsWith(title))
  const shown = (message: Rig['posted'][number] | undefined) => JSON.stringify(message?.blocks)

  it('to send one start card for an approved build, with the ticket, the thread and a stop button', async () => {
    const { r } = autoRig()
    autoItem(r.store)
    await deliver(r)
    await settle(r)
    const start = cards(r, '바로 구현 시작')
    expect(start).toHaveLength(1)
    expect(start[0]?.channel).toBe('D1')
    for (const words of [TICKET_URL, SLACK_URL, 'the plan', '/wt/']) expect(shown(start[0])).toContain(words)
    expect(buttonIds(start[0]?.blocks)).toStrictEqual([expect.stringContaining('item.reject')])
    expect(shown(cards(r, 'PR 준비됨')[0])).toContain(TICKET_URL)
    expect(shown(cards(r, 'PR 준비됨')[0])).toContain(PR_URL)
  })

  it('to build although the start card could not be sent', async () => {
    const { r } = autoRig('VERDICT: BUILD', {
      onPost: {
        index: 0,
        run: () => {
          throw new Error('slack is down')
        },
      },
    })
    const key = autoItem(r.store)
    await deliver(r)
    expect(stageOf(r.store, key)).toBe('pr_open')
    expect(listEvents(r.store, { itemKey: key }).map((event) => event.type)).toContain('notify_failed')
  })

  it('to name the ticket on the plan card and the failed card', async () => {
    const { r } = autoRig('VERDICT: UNCLEAR')
    autoItem(r.store)
    await settle(r)
    expect(shown(r.posted[0])).toContain(TICKET_URL)
    const failing = autoRig('VERDICT: BUILD', { dirty: true })
    autoItem(failing.r.store)
    await deliver(failing.r)
    expect(shown(cards(failing.r, '실패')[0])).toContain(TICKET_URL)
  })

  it('to send no start card for a normal item', async () => {
    const r = rig({ agent: pass })
    approved(r)
    await settle(r)
    expect(cards(r, '바로 구현 시작')).toStrictEqual([])
  })
})

describe('worker as a ticket tagged again in Slack', () => {
  const RECHECK_KEY = 'jira:PROJ-123:1700000005.000100#web-app'
  const TAG_URL = 'https://acme.slack.com/archives/C042/p1700000005000100?thread_ts=1700000000.000100'

  function recheckItem(store: Store): string {
    return createSqliteItemRepository(store).createTriaged(
      {
        sourceKey: 'jira:PROJ-123:1700000005.000100',
        repo: 'web-app',
        meta: {
          summary: '[PROJ-123] button is grey',
          url: TICKET_URL,
          auto: {
            issueKey: 'PROJ-123',
            createdAt: new Date(clock.now).toISOString(),
            slackThread: 'C042:1700000000.000100',
            slackTs: '1700000005.000100',
            slackUrl: TAG_URL,
            recheck: { text: 'PROJ-123 is still grey, please check' },
          },
        },
      },
      { handled: false, confident: true },
    )
  }

  const recheckRig = (verdict = 'VERDICT: BUILD') => {
    const made = autoRig(verdict, { branchNow: worktreeNameFor(RECHECK_KEY) })
    made.fake.now.done = true
    return made
  }

  it('to plan at once a done ticket, with the tag as data and the recheck rule', async () => {
    const { r } = recheckRig()
    recheckItem(r.store)
    await settle(r)
    const prompt = r.calls[0]?.prompt ?? ''
    expect(r.calls[0]?.mode).toBe('plan')
    expect(prompt).toMatch(/<thread>[\s\S]*PROJ-123 is still grey[\s\S]*<\/thread>/)
    expect(prompt).toContain('already be fixed in the base branch')
    expect(prompt).toContain('not BUILD')
  })

  it('to name the tag message by its heading, so a later report after it changes nothing', async () => {
    const { r } = recheckRig()
    recheckItem(r.store)
    await settle(r)
    const prompt = r.calls[0]?.prompt ?? ''
    expect(prompt.match(/이 티켓을 다시 태그한 Slack 글/g)).toHaveLength(2)
    expect(prompt).not.toContain('last part of the data block')
  })

  it('to build a done ticket, open the pull request and answer in the thread of the tag', async () => {
    const { r, fake } = recheckRig()
    const key = recheckItem(r.store)
    await deliver(r)
    expect(stageOf(r.store, key)).toBe('pr_open')
    expect(fake.added).toStrictEqual([`PROJ-123 ${PR_COMMENT}`])
    expect(outside(r)).toMatchObject([{ channel: 'C042', threadTs: '1700000000.000100', text: PR_COMMENT }])
    const first = JSON.stringify(r.posted[0]?.blocks)
    expect(first).toContain('새 태그')
    expect(first).toContain(TAG_URL)
  })

  it('to send only the plan card, with the tag, when the verdict is not BUILD', async () => {
    const { r, fake } = recheckRig('VERDICT: NOT_A_BUG fixed already')
    const key = recheckItem(r.store)
    await deliver(r)
    expect(stageOf(r.store, key)).toBe('planned')
    expect([outside(r), fake.added]).toStrictEqual([[], []])
    expect(r.posted).toHaveLength(1)
    expect(JSON.stringify(r.posted[0]?.blocks)).toContain(TAG_URL)
  })

  it('to keep the other checks: a ticket handed over fails before any agent', async () => {
    const { r, fake } = recheckRig()
    fake.now.assigneeId = 'acc-2'
    const key = recheckItem(r.store)
    await settle(r)
    expect([stageOf(r.store, key), r.calls.length]).toStrictEqual(['failed', 0])
  })

  it('to leave a done ticket of an ordinary auto item failing, with no recheck rule', async () => {
    const { r, fake } = autoRig()
    fake.now.done = true
    const key = autoItem(r.store)
    await settle(r)
    expect([stageOf(r.store, key), r.calls.length]).toStrictEqual(['failed', 0])
    const plain = autoRig()
    autoItem(plain.r.store)
    await settle(plain.r)
    expect(plain.r.calls[0]?.prompt).not.toContain('already be fixed')
  })
})

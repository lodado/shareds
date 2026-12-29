// The part that does the work. Each tick looks at the store: an item in `planning` gets a plan, an item in
// `implementing` gets built, and a finished or declined item gets its worktree cleaned up. What to start, how much
// it may cost, whether a plan is still current and whether a build left a commit are all decided by code; the agent
// only writes the plan and the change, and its own report is taken as its word. Items run in parallel, within the
// caps.

import type { Agent, AgentModel, AgentResult, TabStopReason } from '../agent/claude.ts'
import type { BuildInput } from '../agent/prompts.ts'
import type { TicketRef } from '../cards/cards.ts'
import type { DigestMessage } from '../digest/digest.ts'
import type { Run } from '../exec/exec.ts'
import type { PrState } from '../github/github.ts'
import type { IssueTrackerPort } from '../ports/issue-tracker.ts'
import type { QaOutcome, RunQa } from '../qa/qa.ts'
import type { SlackClient } from '../slack/client.ts'
import type { ItemRow, Store } from '../store/store.ts'
import type { WorkspaceRow } from '../store/work.ts'
import type { ReviewGithub, ReviewKit } from './review-work.ts'
import { AgentAborted, AgentSessionBusy, AgentStoppedInTab, DEFAULT_MODEL } from '../agent/claude.ts'
import {
  buildPrompt,
  parseBuildResult,
  parseQaRoutes,
  parseQaSpec,
  planPrompt,
  RECHECK_HEADING,
  replanPrompt,
  revisePrompt,
  splitVerdict,
  withVerdict,
} from '../agent/prompts.ts'
import {
  buildDirectStartCard,
  buildFailedCard,
  buildPlanCard,
  buildPrCard,
  shownPlan,
  shownReport,
} from '../cards/cards.ts'
import { NO_HOOKS, openPr, pushBranch, pushCheckedCommit } from '../github/github.ts'
import { publishShots, shotTable } from '../github/shots.ts'
import {
  commitProblem,
  committedFiles,
  committedLines,
  createWorktree,
  installDependencies,
  removeWorktree,
  resolveBaseBranch,
  setWorkspaceStatus,
  statusForStage,
  worktreeNameFor,
} from '../orca/worktree.ts'
import { CommentUncertain } from '../ports/issue-tracker.ts'
import { clip, escapeMrkdwn } from '../slack/blocks.ts'
import { redact } from '../store/redact.ts'
import { applyEvent, getItem, issueCard, listItems, logEvent, setAutoMeta } from '../store/store.ts'
import {
  beginRun,
  cleanupKeys,
  countActiveRuns,
  endRun,
  getWorkspace,
  hasLogged,
  listRuns,
  pendingInstruction,
  RESTARTED_DETAIL,
  saveWorkspace,
  setCardSlackRef,
  setPlan,
  setPrUrl,
  spentOnItem,
  STOPPED_DETAIL,
} from '../store/work.ts'
import { assertStillAssigned, newestReporterComment, readAutoIssue } from '../usecases/ingest-issues.ts'
import { prepareMockup } from './mockup.ts'
import { checkReviewMerge, fixJob, REVIEW_CHECK_MS, reviewJob } from './review-work.ts'
import { ensureSessionFree } from './session-free.ts'

export interface WorkerConfig {
  maxTotal: number
  maxPerRepo: number
  // Money one item may spend over all its runs. A run gets at most what is left of it.
  maxCostPerItemUsd: number
  planBudgetUsd: number
  buildBudgetUsd: number
  // At most what Visual QA may spend on one item.
  qaBudgetUsd: number
  // Each repository's design mockup checkout, by repository name.
  mockupDirs?: Readonly<Record<string, string>>
  planTimeoutMs: number
  buildTimeoutMs: number
  // Failed runs an item may have before the owner can no longer retry it.
  maxAttempts: number
  // Whether a finished build is pushed and opened as a pull request. Off: the work stays a local commit.
  prEnabled: boolean
  // Whether the plan and the build run with the owner's own claude setup (skills, CLAUDE.md, plugins, hooks, MCP).
  ownSetup: boolean
  // Per-repo base branch, for a repo that does not branch from develop, main or master.
  baseOverrides: Readonly<Record<string, string>>
}

export interface WorkerDeps {
  store: Store
  // Starts orca, git and gh.
  run: Run
  agent: Agent
  slack: Pick<SlackClient, 'openDm' | 'postMessage'>
  ownerId: string
  config: WorkerConfig
  // Where the repo lives on this machine, or undefined when Orca does not know it.
  repoPath: (repo: string) => Promise<string | undefined>
  // The text of the thread an item came from, cleaned; empty for a DM item.
  // The text of the item's thread; the messages in `focus` are kept and marked even when the thread is cut.
  loadThread: (item: ItemRow, focus?: readonly string[]) => Promise<string>
  newSessionId: () => string
  // Looks at the pages a build changed before its pull request is opened.
  qa: RunQa
  // Milliseconds since the epoch, for the pause between two tries to clean up.
  now: () => number
  // Where a pull request stands on the host; it can be merged or closed there without this service.
  prState: (prUrl: string) => Promise<PrState>
  // What a review of somebody else's pull request reads and changes there.
  github: ReviewGithub
  // The merges in progress, the same set the buttons hold, so a merge and a decline never cross.
  mergeLocks?: Set<string>
  // Whether a claude of the session runs now (the owner's, in an Orca tab after a Ctrl+C); not asked when not given.
  sessionBusy?: (sessionId: string) => Promise<boolean>
  // Where the tickets of auto items are read and commented on, and whose comments count.
  issues?: { tracker: IssueTrackerPort; reporters: readonly string[] }
}

export interface Worker {
  // Starts what can start now. Returns once the jobs are launched, not when they are done.
  tick: () => Promise<void>
  // Stops the agent working on the item, if any.
  abort: (itemKey: string) => void
  // Resolves when no job is running.
  idle: () => Promise<void>
  stop: () => void
}

// A run below this is not worth starting: claude would stop before it did anything.
const MIN_RUN_BUDGET_USD = 0.25
// What a run the owner stopped is charged, as a part of its budget: what it cost is unknown, and a revise loop must
// still run into the spending cap.
const STOPPED_CHARGE = 0.25
const STOPPED_IN_TAB: Readonly<Record<TabStopReason, string>> = {
  continued:
    'Orca 탭에서 멈췄어요. 같은 탭에서 세션을 이어서 직접 작업할 수 있어요. 봇에게 다시 맡기려면 카드의 다시 시도를 눌러요.',
  ended:
    'Orca 탭이 닫히거나 Claude가 시작하기 전에 멈춰서 run이 끝났어요. 봇에게 다시 맡기려면 카드의 다시 시도를 눌러요.',
}
const SESSION_BUSY =
  '같은 Claude 세션이 아직 열려 있어서 시작하지 않았어요. Orca 탭에서 이어 하던 Claude를 끝낸 뒤 카드의 다시 시도를 눌러요.'
const CLEANUP_RETRY_MS = 5 * 60_000
// How often an open pull request is asked about. Only the items waiting in pr_open are, so this stays a few calls.
const PR_CHECK_MS = 10 * 60_000
const BRANCH_PREFIX = /^origin\//
const TITLE_LENGTH = 70
// Comments and links are added to a ticket after it is made, so the plan of an auto item waits for them.
const AUTO_PLAN_DELAY_MS = 10 * 60_000
const REASON_LENGTH = 500

type Kind = 'plan' | 'build'

// Everything a running job needs to know about itself.
export interface RunInfo {
  item: ItemRow
  kind: Kind
  runId: number
  budget: number
  signal: AbortSignal
  // Set as soon as the agent has answered, so every way out of the job charges what the run really cost.
  costUsd?: number
  // A run that starts no agent and so cannot cost anything: even its failure is charged nothing.
  free?: boolean
}

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error))

const isRealFailure = (run: { state: string; detail: string }): boolean =>
  run.state === 'failed' && run.detail !== STOPPED_DETAIL && run.detail !== RESTARTED_DETAIL

const remainingBudget = (store: Store, itemKey: string, config: WorkerConfig): number =>
  config.maxCostPerItemUsd - spentOnItem(store, itemKey)

// A retry needs a failed item to have tries left and enough money left for a run to start.
export function retriesLeft(
  store: Store,
  itemKey: string,
  config: Pick<WorkerConfig, 'maxAttempts' | 'maxCostPerItemUsd'>,
): boolean {
  const failed = listRuns(store, itemKey).filter(isRealFailure)
  const remaining = config.maxCostPerItemUsd - spentOnItem(store, itemKey)
  return failed.length < config.maxAttempts && remaining >= MIN_RUN_BUDGET_USD
}

// What went wrong since the last plan that worked: the failure a new plan or build has to avoid. Older failures and
// runs the owner stopped are not shown to an agent.
function lastFailure(store: Store, itemKey: string): string {
  const runs = listRuns(store, itemKey)
  const lastPlan = runs.findLast((run) => run.kind === 'plan' && run.state === 'succeeded')
  const since = runs.filter((run) => run.id > (lastPlan?.id ?? 0) && isRealFailure(run))
  return since.at(-1)?.detail ?? ''
}

// What went wrong in the last build of an item that builds the plan from the digest. Such an item has no plan step that
// takes the failure in, so the next build is told directly.
function lastBuildFailure(store: Store, itemKey: string): string {
  const failed = listRuns(store, itemKey).filter((run) => run.kind === 'build' && isRealFailure(run))
  return failed.at(-1)?.detail ?? ''
}

const isAuto = (item: ItemRow): boolean => item.meta.auto !== undefined || item.meta.autoBroken === true

// A refusal another try would only repeat: the card gets no retry button.
class FinalFailure extends Error {}

// The ticket of an auto item, as its cards name it.
function ticketOf(item: ItemRow): { ticket?: TicketRef } {
  const { auto } = item.meta
  if (auto === undefined) return {}
  const link = auto.recheck === undefined ? 'threadUrl' : 'retagUrl'
  const thread = auto.slackUrl === undefined ? {} : { [link]: auto.slackUrl }
  return { ticket: { title: item.meta.summary ?? auto.issueKey, url: item.meta.url ?? '', ...thread } }
}

// Nobody approved the input of an auto item, so its agents never get the owner's MCP servers, plugins or hooks.
const ownSetupOf = (item: ItemRow, config: WorkerConfig): boolean => !isAuto(item) && config.ownSetup

const resumeLimitOf = (item: ItemRow): { limitedResume?: true } =>
  item.meta.auto === undefined ? {} : { limitedResume: true }

const modelOf = (item: ItemRow): AgentModel => item.meta.model ?? DEFAULT_MODEL

// The owner started the item with "build now": the plan is the one the owner typed, or else the one the digest showed.
const digestPlanOf = (item: ItemRow): string | undefined =>
  item.meta.direct === true ? item.meta.ownPlan ?? item.meta.analysis?.plan : undefined

// A session exists once an earlier run of the item was billed; before that there is nothing to resume. The runner
// switches by itself if the session on disk says otherwise.
const sessionStarted = (store: Store, itemKey: string): boolean =>
  listRuns(store, itemKey).some((run) => run.costUsd > 0)

interface Job {
  controller: AbortController
  done: Promise<void>
}

interface Ctx {
  deps: WorkerDeps
  jobs: Map<string, Job>
  channel: () => Promise<string>
  // When an item whose worktree could not be removed may be tried again.
  cleanupRetryAt: Map<string, number>
  // When an item with an open pull request may be asked about next.
  prCheckAt: Map<string, number>
  mergeLocks: Set<string>
}

async function post(ctx: Ctx, message: DigestMessage): Promise<string> {
  const channel = await ctx.channel()
  const sent = await ctx.deps.slack.postMessage({ channel, text: message.text, blocks: message.blocks })
  return `${sent.channel}:${sent.ts}`
}

// Keeps Orca's board in step with the item. The board is a convenience, so a failure is logged and nothing more.
async function syncBoard(ctx: Ctx, itemKey: string): Promise<void> {
  const item = getItem(ctx.deps.store, itemKey)
  const workspace = getWorkspace(ctx.deps.store, itemKey)
  const status = item === undefined ? undefined : statusForStage(item.stage)
  if (workspace === undefined || status === undefined) return
  try {
    await setWorkspaceStatus(ctx.deps.run, workspace.path, status)
  } catch (error) {
    logEvent(ctx.deps.store, {
      itemKey,
      kind: 'system',
      type: 'board_sync_failed',
      payload: { error: errorText(error) },
    })
  }
}

async function ensureWorkspace(ctx: Ctx, item: ItemRow): Promise<WorkspaceRow> {
  const { store, run, config } = ctx.deps
  const existing = getWorkspace(store, item.key)
  if (existing !== undefined) return existing
  const repoPath = await ctx.deps.repoPath(item.repo)
  if (repoPath === undefined) throw new Error(`the repo ${item.repo} is not registered in Orca`)
  const baseRef = await resolveBaseBranch(run, repoPath, config.baseOverrides[item.repo])
  const url = item.meta.url ?? ''
  const worktree = await createWorktree(run, {
    repoPath,
    name: worktreeNameFor(item.key),
    baseRef,
    comment: url === '' ? undefined : `Slack: ${url}`,
  })
  // Before any agent runs there: code in the worktree can move origin/<base>, but not what was written down here.
  if (item.meta.auto !== undefined) {
    const head = await run('git', ['-C', worktree.path, 'rev-parse', 'HEAD'])
    setAutoMeta(store, item.key, { baseSha: head.stdout.trim() })
  }
  return saveWorkspace(store, item.key, {
    sessionId: ctx.deps.newSessionId(),
    path: worktree.path,
    branch: worktree.branch,
    baseRef,
  })
}

// Tells the owner an item failed. The item is already marked failed, so a Slack outage only costs the message.
async function tellFailed(ctx: Ctx, item: ItemRow, reason: string, final = false): Promise<void> {
  const { store, config } = ctx.deps
  const card = buildFailedCard({
    itemKey: item.key,
    repo: item.repo,
    reason: clip(reason, REASON_LENGTH),
    canRetry: retriesLeft(store, item.key, config),
    retryCannotHelp: final,
    ...ticketOf(item),
  })
  try {
    await post(ctx, card)
  } catch (error) {
    logEvent(store, { itemKey: item.key, kind: 'system', type: 'notify_failed', payload: { error: errorText(error) } })
  }
}

async function failItem(ctx: Ctx, itemKey: string, reason: string, final = false): Promise<void> {
  const { store } = ctx.deps
  const item = getItem(store, itemKey)
  if (item === undefined) return
  // A plan that cannot be made is called off; a build that cannot be finished reports that it did not succeed.
  const event = item.stage === 'planning' ? ({ type: 'abort' } as const) : ({ type: 'built', ok: false } as const)
  applyEvent(store, itemKey, event)
  await tellFailed(ctx, item, reason, final)
}

// Ends the run as failed and fails the item. A run that cost nothing the agent reported (a timeout, a crash) is
// charged its whole budget, because what it spent is unknown.
function chargedFor(info: RunInfo, result: AgentResult | undefined): number {
  if (info.free === true) return 0
  const known = result?.costUsd ?? info.costUsd ?? 0
  return known > 0 ? known : info.budget
}

async function failRun(
  ctx: Ctx,
  info: RunInfo,
  result: AgentResult | undefined,
  reason: string,
  final = false,
): Promise<void> {
  const costUsd = chargedFor(info, result)
  endRun(ctx.deps.store, info.runId, { type: 'finish', ok: false, valid: true }, { costUsd, detail: reason })
  await failItem(ctx, info.item.key, reason, final)
}

// The thread of the item. An auto item's is its ticket, and what the plan was made from is remembered.
async function planThread(ctx: Ctx, item: ItemRow, focus: readonly string[]): Promise<string> {
  const { auto } = item.meta
  if (auto === undefined) return ctx.deps.loadThread(item, focus)
  const { issues } = ctx.deps
  if (issues === undefined) throw new Error('Jira 설정이 없어서 티켓을 읽을 수 없어요')
  const tagged = auto.recheck !== undefined
  const read = await readAutoIssue(issues.tracker, auto.issueKey, issues.reporters, undefined, tagged)
  setAutoMeta(ctx.deps.store, item.key, {
    ...(auto.slackTs === undefined ? read.slack : {}),
    ...(read.lastCommentId === undefined ? {} : { lastCommentId: read.lastCommentId }),
  })
  if (auto.recheck === undefined) return read.text
  return `${read.text}\n\n${RECHECK_HEADING}:\n${auto.recheck.text}`
}

// The prompt for a plan: the first plan, one that answers the owner's requests, or one that avoids the last failure.
function planText(ctx: Ctx, item: ItemRow, workspace: WorkspaceRow, thread: string): string {
  const { store } = ctx.deps
  const asked = pendingInstruction(store, item.key)
  // A request for a plan not written yet (new tags while the first one was under way) is answered by a first plan.
  if (asked !== undefined && workspace.plan !== '') return revisePrompt(asked.text, thread)
  if (workspace.plan !== '') return replanPrompt(thread, lastFailure(store, item.key))
  return planPrompt({
    repo: item.repo,
    base: workspace.baseRef,
    thread,
    task: item.task,
    ownPlan: item.meta.ownPlan ?? '',
    newTags: (asked?.tags.length ?? 0) > 0,
  })
}

// The plan as it is kept and, for an auto item, what its last line said of the ticket.
function readPlan(item: ItemRow, text: string): { plan: string; verdict?: string; build: boolean } {
  if (item.meta.auto === undefined) return { plan: text, build: false }
  const { plan, verdict, reason } = splitVerdict(text)
  const why = reason === '' ? '' : ` ${reason}`
  return { plan, verdict: `${verdict}${why}`, build: verdict === 'BUILD' }
}

async function finishPlan(ctx: Ctx, info: RunInfo, result: AgentResult, answeredRequest: number): Promise<void> {
  const { store } = ctx.deps
  const { item, signal } = info
  // The plan answers an older request when the owner stopped it or asked for another change while it was written.
  const outdated = (): boolean => signal.aborted || (pendingInstruction(store, item.key)?.id ?? 0) !== answeredRequest
  if (outdated()) {
    endRun(store, info.runId, { type: 'cancel' }, { costUsd: result.costUsd, detail: STOPPED_DETAIL })
    return
  }
  const { plan, verdict, build } = readPlan(item, result.text)
  setPlan(store, item.key, plan)
  endRun(store, info.runId, { type: 'finish', ok: true, valid: true }, { costUsd: result.costUsd, detail: 'planned' })
  // An auto item is built with no click only when the plan says to and the owner never asked to change it.
  if (build && !hasLogged(store, item.key, 'revise_text')) {
    applyEvent(store, item.key, { type: 'plan_ready', current: true })
    applyEvent(store, item.key, { type: 'approve', owner: true, card: 'plan', fresh: true })
    await syncBoard(ctx, item.key)
    return
  }
  const cardId = issueCard(store, item.key, 'plan')
  // Read again: the plan step may have found the Slack thread of the ticket.
  const fresh = getItem(store, item.key) ?? item
  const card = {
    itemKey: item.key,
    cardId,
    repo: item.repo,
    plan,
    threadUrl: item.meta.url ?? '',
    ...ticketOf(fresh),
    ...(verdict === undefined ? {} : { verdict }),
  }
  const ref = await post(ctx, buildPlanCard(card))
  setCardSlackRef(store, cardId, ref)
  // Posting took time. If a request came meanwhile the machine refuses this plan as stale and the item plans again.
  applyEvent(store, item.key, { type: 'plan_ready', current: !outdated() })
  await syncBoard(ctx, item.key)
}

// The plan the owner approved from the digest is the plan: no agent writes another, and the item goes straight on to its
// build. Nothing is billed, so a stop costs nothing either.
async function directPlanJob(ctx: Ctx, info: RunInfo, plan: string): Promise<void> {
  const { store } = ctx.deps
  const { item } = info
  info.costUsd = 0
  info.free = true
  const workspace = await ensureWorkspace(ctx, item)
  if (info.signal.aborted) throw new AgentAborted()
  setPlan(store, item.key, plan)
  endRun(store, info.runId, { type: 'finish', ok: true, valid: true }, { costUsd: 0, detail: 'plan from the digest' })
  applyEvent(store, item.key, { type: 'plan_ready', current: true })
  const started = applyEvent(store, item.key, { type: 'approve', owner: true, card: 'plan', fresh: true })
  // The owner may have called the item off while the workspace was made: the machine refused both events.
  if (started.outcome.kind !== 'moved') return
  await announceDirectStart(ctx, item, workspace, plan)
  await syncBoard(ctx, item.key)
}

// The card of a build that starts at once: the plan, where it runs, and the button that stops it. Replies under it
// answer with the progress, like under a plan card. Only a convenience for the owner, so a Slack outage is logged.
async function announceDirectStart(ctx: Ctx, item: ItemRow, workspace: WorkspaceRow, plan: string): Promise<void> {
  const { store } = ctx.deps
  const cardId = issueCard(store, item.key, 'plan')
  try {
    const ref = await post(
      ctx,
      buildDirectStartCard({
        itemKey: item.key,
        cardId,
        repo: item.repo,
        plan,
        threadUrl: item.meta.url ?? '',
        path: workspace.path,
        branch: workspace.branch,
        ...ticketOf(item),
      }),
    )
    setCardSlackRef(store, cardId, ref)
  } catch (error) {
    logEvent(store, { itemKey: item.key, kind: 'system', type: 'notify_failed', payload: { error: errorText(error) } })
  }
}

// What the review jobs share with the rest of the worker.
const kitOf = (ctx: Ctx): ReviewKit => ({
  deps: ctx.deps,
  post: (message) => post(ctx, message),
  notifyOwner: (item, text) => notifyOwner(ctx, item, text),
  failRun: (info, result, reason) => failRun(ctx, info, result, reason),
  syncBoard: (itemKey) => syncBoard(ctx, itemKey),
  checkVisually: (info, workspace, result, asked) => checkVisually(ctx, info, workspace, result, asked),
  assertActive: (info) => {
    assertActive(ctx, info)
  },
  locks: ctx.mergeLocks,
})

async function planJob(ctx: Ctx, info: RunInfo): Promise<void> {
  const { store, agent, config } = ctx.deps
  const { item } = info
  if (item.meta.review !== undefined) {
    await reviewJob(kitOf(ctx), info, item.meta.review)
    return
  }
  const digestPlan = digestPlanOf(item)
  if (digestPlan !== undefined) {
    await directPlanJob(ctx, info, digestPlan)
    return
  }
  const workspace = await ensureWorkspace(ctx, item)
  const asked = pendingInstruction(store, item.key)
  // An auto item's ticket is checked again here; nothing is spent when it no longer passes.
  info.free = item.meta.auto !== undefined
  const thread = await planThread(ctx, item, asked?.tags ?? [])
  info.free = false
  const answeredRequest = asked?.id ?? 0
  const prompt = planText(ctx, item, workspace, thread)
  const result = await agent({
    cwd: workspace.path,
    prompt:
      item.meta.auto === undefined ? prompt : withVerdict(prompt, { recheck: item.meta.auto.recheck !== undefined }),
    sessionId: workspace.sessionId,
    resume: sessionStarted(store, item.key),
    mode: 'plan',
    model: modelOf(item),
    maxBudgetUsd: info.budget,
    timeoutMs: config.planTimeoutMs,
    signal: info.signal,
    ownSetup: ownSetupOf(item, config),
    ...resumeLimitOf(item),
  })
  info.costUsd = result.costUsd
  if (!result.ok || result.text.trim() === '') {
    const reason = result.ok ? 'the agent made no plan' : `the agent stopped (${result.subtype}) ${result.text}`.trim()
    await failRun(ctx, info, result, reason)
    return
  }
  await finishPlan(ctx, info, result, answeredRequest)
}

function sourceLine(item: ItemRow): string {
  const url = item.meta.url ?? ''
  return url === '' ? '' : `Requested in Slack: ${url}\n\n`
}

const QA_STATUS: Record<QaOutcome['status'], string> = { passed: '통과', failed: '실패', skipped: '건너뜀' }

interface QaNote {
  status: QaOutcome['status']
  // One fixed line for the card and the pull request.
  line: string
  // Why the review failed, cut and with secrets removed; empty when it did not fail. It comes from the review agent or
  // from the tail of a test run, so it is never put into a message or a pull request as it is.
  reason: string
  // The reviewer's report, empty when QA was skipped.
  detail: string
  // The screenshots to show in the pull request.
  files?: readonly string[]
}

// A failed review does not stop the pull request: the owner reads the pull request anyway, so the failure goes into it
// with its reason instead of ending the item. With pull requests off, the commit stays local and the line says so by
// not promising one.
function qaNote(qa: QaOutcome, prEnabled: boolean): QaNote {
  if (qa.status === 'skipped') {
    return { status: qa.status, line: `Visual QA 건너뜀: ${qa.reason}.`, reason: '', detail: '' }
  }
  if (qa.status === 'failed') {
    return {
      status: qa.status,
      line: `Visual QA 실패${prEnabled ? ' (PR은 그대로 올림)' : ''}.`,
      reason: clip(redact(qa.reason), REASON_LENGTH),
      detail: redact(qa.report),
      ...(qa.files === undefined ? {} : { files: qa.files }),
    }
  }
  const files = qa.files === undefined ? {} : { files: qa.files }
  return {
    status: qa.status,
    line: `Visual QA 통과 (스크린샷 ${qa.shots}장).`,
    reason: '',
    detail: qa.report,
    ...files,
  }
}

// The line of the Slack card: the reason is escaped, because test output has `<`, `>` and `&` in it.
const qaCardLine = (qa: QaNote): string => (qa.reason === '' ? qa.line : `${qa.line} ${escapeMrkdwn(qa.reason)}`)

// Only what the owner was shown in Slack goes into the pull request, so a long plan cannot publish a tail nobody read.
function prBody(item: ItemRow, workspace: WorkspaceRow, report: string, qa: QaNote): string {
  const review = qa.detail === '' ? '' : `\n${shownReport(qa.detail)}`
  const reason = qa.reason === '' ? '' : `\n\`\`\`text\n${qa.reason.replaceAll('```', "'''")}\n\`\`\``
  return `${sourceLine(item)}## Plan\n${shownPlan(workspace.plan)}\n\n## Report\n${shownReport(
    report,
  )}\n\n## Visual QA\n${qa.line}${reason}${review}`
}

// Nobody read what an auto item's agents wrote, so the words of its pull request are fixed; the one exception, at the
// owner's request, is the screen flow added below them. The plan, the report and Visual QA are on the card in the DM.
const autoPrBody = (item: ItemRow, issueKey: string, qa: QaNote): string =>
  `${issueKey}: ${
    item.meta.url ?? ''
  }\n\n## 검사\n구현 에이전트가 저장소의 검사를 통과했다고 보고했어요. 서비스가 다시 돌리지는 않았고, 커밋과 push의 git 훅은 껐어요.\n\n## Visual QA\nVisual QA ${
    QA_STATUS[qa.status]
  }.`

// The item must still be waiting for its build, and the owner must not have stopped it; checked again before each
// step that cannot be undone.
function assertActive(ctx: Ctx, info: RunInfo): void {
  const stage = getItem(ctx.deps.store, info.item.key)?.stage
  if (info.signal.aborted || stage !== 'implementing') throw new AgentAborted()
}

// What runs by itself, on the server or on the next machine that installs, with secrets at hand: CI and deploy
// settings, git hooks, and what decides what a package manager fetches and runs. Nobody read an auto item's change.
// Names are compared in lower case, as the file system of the owner's machine does.
const GUARDED_FOLDERS: ReadonlySet<string> = new Set([
  '.github',
  '.husky',
  '.circleci',
  '.gitlab',
  '.buildkite',
  '.dispatch-mockup',
])
const GUARDED_NAMES: ReadonlySet<string> = new Set([
  'package.json',
  'package-lock.json',
  'npm-shrinkwrap.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  '.pnpmfile.cjs',
  'yarn.lock',
  'bun.lock',
  'bun.lockb',
  'cargo.lock',
  'gemfile.lock',
  'poetry.lock',
  'uv.lock',
  'pipfile.lock',
  'composer.lock',
  'go.sum',
  '.npmrc',
])
const GUARDED_AT_ROOT: ReadonlySet<string> = new Set([
  '.gitlab-ci.yml',
  'dockerfile',
  'docker-compose.yml',
  'docker-compose.yaml',
  'compose.yml',
  'compose.yaml',
  'vercel.json',
  'netlify.toml',
  'jenkinsfile',
  '.travis.yml',
  'azure-pipelines.yml',
  'bitbucket-pipelines.yml',
])

function isGuarded(file: string): boolean {
  const parts = file.toLowerCase().split('/')
  const name = parts.at(-1) ?? ''
  const [top = ''] = parts
  // The folder itself too: a link with its name would stand for one.
  if (GUARDED_FOLDERS.has(top) || parts.slice(0, -1).includes('.yarn')) return true
  if (parts.length === 1 && GUARDED_AT_ROOT.has(name)) return true
  return GUARDED_NAMES.has(name) || name.startsWith('.yarnrc')
}

// The commit of the branch that may be pushed: everything since the worktree was made was looked at.
async function checkedCommit(run: Run, workspace: WorkspaceRow, baseSha: string | undefined): Promise<string> {
  if (baseSha === undefined) throw new FinalFailure('워크트리를 만든 커밋을 알 수 없어서 push하지 않았어요.')
  const found = await run('git', ['-C', workspace.path, 'rev-parse', '--verify', `refs/heads/${workspace.branch}`])
  const head = found.stdout.trim()
  const range = `${baseSha}..${head}`
  const guarded = (await committedFiles(run, workspace.path, range)).find((file) => isGuarded(file))
  if (guarded !== undefined) {
    throw new FinalFailure(`커밋이 CI·훅·패키지 설정(${guarded})을 바꿔서 push하지 않았어요.`)
  }
  const added = await committedLines(run, workspace.path, range)
  // The hit is not repeated anywhere.
  if (redact(added) !== added) throw new FinalFailure('커밋에 비밀 값처럼 보이는 문자열이 있어서 push하지 않았어요.')
  return head
}

// Everything that is checked right before the push of an auto item, and the push itself.
async function pushAutoBranch(ctx: Ctx, info: RunInfo, workspace: WorkspaceRow): Promise<void> {
  const { run } = ctx.deps
  const { issues } = ctx.deps
  const auto = getItem(ctx.deps.store, info.item.key)?.meta.auto
  if (auto === undefined || issues === undefined) throw new Error('Jira 설정이 없어서 티켓을 확인할 수 없어요')
  const commit = await checkedCommit(run, workspace, auto.baseSha)
  await assertStillAssigned(issues.tracker, auto.issueKey, auto.recheck !== undefined)
  assertActive(ctx, info)
  await pushCheckedCommit(run, workspace.path, commit, workspace.branch, workspace.baseRef)
}

// The flow table of the pull request, empty when there is nothing to show. A failed upload does not stop the pull
// request: it says so instead.
async function flowSection(ctx: Ctx, info: RunInfo, workspace: WorkspaceRow, qa: QaNote): Promise<string> {
  if (qa.files === undefined || qa.files.length === 0) return ''
  try {
    const { steps, omitted } = await publishShots(ctx.deps.run, {
      worktreePath: workspace.path,
      branch: workspace.branch,
      files: qa.files,
      signal: info.signal,
      beforePush: () => assertActive(ctx, info),
    })
    const mockupExpected = ctx.deps.config.mockupDirs?.[info.item.repo] !== undefined
    return `\n\n${shotTable(steps, { omitted, mockupExpected })}`
  } catch (error) {
    if (info.signal.aborted || error instanceof AgentAborted) throw new AgentAborted()
    logEvent(ctx.deps.store, {
      itemKey: info.item.key,
      kind: 'system',
      type: 'shots_publish_failed',
      payload: { error: errorText(error) },
    })
    return '\n\n## 화면 흐름\n스크린샷을 올리지 못했어요.'
  }
}

// Pushes the branch and opens the pull request, when the worker is allowed to. Otherwise the commit stays local.
async function deliver(
  ctx: Ctx,
  info: RunInfo,
  workspace: WorkspaceRow,
  report: string,
  qa: QaNote,
): Promise<string | null> {
  const { store, run, config } = ctx.deps
  if (!config.prEnabled) return null
  // An earlier try got as far as opening the pull request.
  if (workspace.prUrl !== null) return workspace.prUrl
  const { auto } = info.item.meta
  assertActive(ctx, info)
  if (auto === undefined) await pushBranch(run, workspace.path, workspace.branch, workspace.baseRef)
  else await pushAutoBranch(ctx, info, workspace)
  const flow = await flowSection(ctx, info, workspace, qa)
  assertActive(ctx, info)
  const url = await openPr(run, {
    worktreePath: workspace.path,
    base: workspace.baseRef.replace(BRANCH_PREFIX, ''),
    head: workspace.branch,
    title: `[slack] ${clip(info.item.meta.summary ?? info.item.repo, TITLE_LENGTH)}`,
    body: `${
      auto === undefined ? prBody(info.item, workspace, report, qa) : autoPrBody(info.item, auto.issueKey, qa)
    }${flow}`,
  })
  setPrUrl(store, info.item.key, url)
  return url
}

// `slack:<channel>:<thread>` is a mention in a channel and `dm:<channel>:<message>` a request typed to the bot; both
// name the thread the owner wrote in.
const ORIGIN_THREAD = /^(?:slack|dm):([A-Z0-9]+):(\d+\.\d+)(?::\d+\.\d+)?$/

const urlIsSafeToPost = (url: string): boolean => /^https:\/\/[^\s<>|]+$/.test(url)

const autoComment = (prUrl: string): string => `수정 PR을 올렸습니다: ${prUrl}. 아직 머지 전입니다.`

// Sends one comment of an auto item unless it was tried before. That a send is about to be made is written down first:
// after a crash in between, whether it arrived is unknown, so it is not sent again. A failure is told to the owner.
async function sendOnce(
  ctx: Ctx,
  item: ItemRow,
  kind: { type: string; where: string },
  send: () => Promise<unknown>,
): Promise<void> {
  const { store } = ctx.deps
  const sent = `${kind.type}_sent`
  const uncertain = `${kind.type}_uncertain`
  const failed = `${kind.type}_failed`
  if ([sent, uncertain, failed].some((type) => hasLogged(store, item.key, type))) return
  const attempting = `${kind.type}_attempting`
  try {
    if (hasLogged(store, item.key, attempting)) throw new CommentUncertain()
    logEvent(store, { itemKey: item.key, kind: 'system', type: attempting, payload: {} })
    await send()
    logEvent(store, { itemKey: item.key, kind: 'system', type: sent, payload: {} })
  } catch (error) {
    const unknown = error instanceof CommentUncertain
    logEvent(store, {
      itemKey: item.key,
      kind: 'system',
      type: unknown ? uncertain : failed,
      payload: { error: errorText(error) },
    })
    const said = unknown
      ? `${kind.where} 댓글이 달렸는지 알 수 없어요. 다시 보내지 않으니 직접 확인해 주세요.`
      : `${kind.where} 댓글을 달지 못했어요: ${escapeMrkdwn(clip(redact(errorText(error)), REASON_LENGTH))}`
    await notifyOwner(ctx, item, `${escapeMrkdwn(item.meta.auto?.issueKey ?? item.key)}: ${said}`)
  }
}

// The fixed comment on the ticket and, when its Slack message is known, in that thread.
async function commentOnAutoItem(ctx: Ctx, item: ItemRow, prUrl: string): Promise<void> {
  const { auto } = item.meta
  if (auto === undefined) return
  const text = autoComment(prUrl)
  await sendOnce(ctx, item, { type: 'auto_jira_comment', where: 'Jira' }, async () => {
    if (ctx.deps.issues === undefined) throw new Error('Jira 설정이 없어요')
    await ctx.deps.issues.tracker.addComment(auto.issueKey, text, prUrl)
  })
  const [channel, threadTs] = auto.slackThread?.split(':') ?? []
  if (channel === undefined || threadTs === undefined) return
  await sendOnce(ctx, item, { type: 'auto_thread_reply', where: 'Slack 쓰레드' }, () =>
    ctx.deps.slack.postMessage({ channel, text, threadTs }),
  )
}

// What the pull request card says when the reporter wrote more after the plan was made.
async function newCommentNotice(ctx: Ctx, item: ItemRow): Promise<string | undefined> {
  const { auto } = item.meta
  const { issues, store } = ctx.deps
  if (auto === undefined || issues === undefined) return undefined
  try {
    const newest = await newestReporterComment(issues.tracker, auto.issueKey, issues.reporters)
    if (newest === undefined || Number(newest) <= Number(auto.lastCommentId ?? 0)) return undefined
    return '구현을 시작한 뒤 보고자의 새 코멘트가 달렸어요. 머지 전에 확인해 주세요.'
  } catch (error) {
    logEvent(store, {
      itemKey: item.key,
      kind: 'system',
      type: 'issue_comments_failed',
      payload: { error: errorText(error) },
    })
    return undefined
  }
}

// Says in the thread the work came from that it is done, with the link of the pull request. Only fixed words and the
// address are sent: that thread may be read by other people, so nothing the agent wrote goes there. A failure is
// logged and told to the owner, because the bot may not be allowed to write in that channel.
async function replyInOrigin(ctx: Ctx, item: ItemRow, prUrl: string | null): Promise<void> {
  if (prUrl === null || !urlIsSafeToPost(prUrl)) return
  if (item.meta.auto !== undefined) {
    await commentOnAutoItem(ctx, item, prUrl)
    return
  }
  const match = ORIGIN_THREAD.exec(item.threadKey)
  const channel = match?.[1]
  const threadTs = match?.[2]
  if (channel === undefined || threadTs === undefined) return
  const { store, slack } = ctx.deps
  try {
    await slack.postMessage({ channel, text: `구현을 마쳤어요. PR: ${prUrl}`, threadTs })
    logEvent(store, { itemKey: item.key, kind: 'system', type: 'thread_reply_sent', payload: { channel, threadTs } })
  } catch (error) {
    logEvent(store, {
      itemKey: item.key,
      kind: 'system',
      type: 'thread_reply_failed',
      payload: { error: errorText(error) },
    })
    await notifyOwner(
      ctx,
      item,
      `원본 쓰레드에 완료 댓글을 달지 못했어요: ${escapeMrkdwn(clip(redact(errorText(error)), REASON_LENGTH))}`,
    )
  }
}

// A plain message to the owner, for what is not a card. A Slack outage only costs the message.
async function notifyOwner(ctx: Ctx, item: ItemRow, text: string): Promise<void> {
  const { store, slack } = ctx.deps
  try {
    const { ticket } = ticketOf(item)
    const about = ticket === undefined ? '' : `\n${ticket.url}`
    await slack.postMessage({ channel: await ctx.channel(), text: `${text}${about}` })
  } catch (error) {
    logEvent(store, { itemKey: item.key, kind: 'system', type: 'notify_failed', payload: { error: errorText(error) } })
  }
}

async function finishBuild(ctx: Ctx, info: RunInfo, result: AgentResult, report: string, qa: QaNote): Promise<void> {
  const { store } = ctx.deps
  // Read again: the Slack address of an auto item may have been found while it was built.
  const item = getItem(store, info.item.key) ?? info.item
  const workspace = getWorkspace(store, item.key)
  if (workspace === undefined) throw new Error(`item ${item.key} has no workspace`)
  assertActive(ctx, info)
  const prUrl = await deliver(ctx, info, workspace, report, qa)
  endRun(
    store,
    info.runId,
    { type: 'finish', ok: true, valid: true },
    { costUsd: info.costUsd ?? result.costUsd, detail: 'built' },
  )
  const applied = applyEvent(store, item.key, { type: 'built', ok: true })
  if (applied.outcome.kind !== 'moved') {
    // The owner called the item off while the pull request was being opened; nothing is announced for it.
    logEvent(store, { itemKey: item.key, kind: 'system', type: 'built_after_stop', payload: { prUrl: prUrl ?? '' } })
    return
  }
  await syncBoard(ctx, item.key)
  try {
    const notice = await newCommentNotice(ctx, item)
    const details = [
      { heading: '플랜', text: workspace.plan },
      { heading: 'Visual QA 보고', text: qa.detail },
    ].filter((detail) => detail.text !== '')
    const card = {
      itemKey: item.key,
      repo: item.repo,
      prUrl,
      report,
      qa: qaCardLine(qa),
      ...ticketOf(item),
      ...(item.meta.auto === undefined ? {} : { details }),
    }
    await post(ctx, buildPrCard(notice === undefined ? card : { ...card, notice }))
  } catch (error) {
    logEvent(store, { itemKey: item.key, kind: 'system', type: 'notify_failed', payload: { error: errorText(error) } })
  }
  await replyInOrigin(ctx, item, prUrl)
}

// Visual QA of what the build changed, before anything is pushed. It gets what is left of the item's money.
function checkVisually(
  ctx: Ctx,
  info: RunInfo,
  workspace: WorkspaceRow,
  result: AgentResult,
  asked: { routes: readonly string[]; spec: string | null },
): Promise<QaOutcome> {
  const { store, config } = ctx.deps
  const left = config.maxCostPerItemUsd - spentOnItem(store, info.item.key) - result.costUsd
  return ctx.deps.qa({
    itemKey: info.item.key,
    worktreePath: workspace.path,
    baseRef: workspace.baseRef,
    plan: workspace.plan,
    routes: asked.routes.length > 0 ? asked.routes : ['/'],
    spec: asked.spec,
    budgetUsd: Math.min(config.qaBudgetUsd, left),
    signal: info.signal,
    ...(info.item.meta.auto === undefined ? {} : { unreviewed: true }),
  })
}

const COMMIT_ID = /^[0-9a-f]{7,40}$/

// The commit the branch started from. A script of the repository that tests only what changed against a base is given
// this one: the remote branch may have moved, and a base that differs from the branch makes such a script run every
// test. A hint for the agent, so failing to find it is logged and nothing more.
async function startingCommit(ctx: Ctx, itemKey: string, workspace: WorkspaceRow): Promise<string | undefined> {
  try {
    const { stdout } = await ctx.deps.run('git', ['-C', workspace.path, 'merge-base', 'HEAD', workspace.baseRef])
    const commit = stdout.trim()
    if (COMMIT_ID.test(commit)) return commit
    throw new Error('git merge-base printed no commit')
  } catch (error) {
    logEvent(ctx.deps.store, {
      itemKey,
      kind: 'system',
      type: 'base_commit_unknown',
      payload: { error: errorText(error) },
    })
    return undefined
  }
}

// What the owner read next to the plan in the digest. Not the Slack thread: anything written there after the owner's click
// must not reach the agent, and the thread is read again at every try.
function digestContextOf(item: ItemRow): string {
  const analysis = item.meta.analysis
  if (analysis === undefined) return ''
  return `요청사항:\n${analysis.request}\n\n원인:\n${analysis.cause}`
}

// A build that continues the plan's session has the plan and the thread already. One that follows the digest's plan has
// no session yet, so it gets the plan and the thread in its prompt.
async function buildInput(ctx: Ctx, item: ItemRow, workspace: WorkspaceRow): Promise<BuildInput> {
  const { store } = ctx.deps
  const base = await startingCommit(ctx, item.key, workspace)
  const common = { branch: workspace.branch, ...(base === undefined ? {} : { base }) }
  if (digestPlanOf(item) === undefined) {
    const unreviewed = item.meta.auto === undefined ? {} : { unreviewed: true }
    return { ...common, lastFailure: lastFailure(store, item.key), ...unreviewed }
  }
  return {
    ...common,
    lastFailure: lastBuildFailure(store, item.key),
    direct: { plan: workspace.plan, context: digestContextOf(item) },
  }
}

async function buildAndDeliver(ctx: Ctx, info: RunInfo, workspace: WorkspaceRow): Promise<void> {
  const { store, run, agent, config } = ctx.deps
  const { item } = info
  const result = await agent({
    cwd: workspace.path,
    prompt: buildPrompt(await buildInput(ctx, item, workspace)),
    sessionId: workspace.sessionId,
    resume: sessionStarted(store, item.key),
    mode: 'build',
    model: modelOf(item),
    maxBudgetUsd: info.budget,
    timeoutMs: config.buildTimeoutMs,
    signal: info.signal,
    ownSetup: ownSetupOf(item, config),
    ...resumeLimitOf(item),
    // Nobody read an auto item's plan: a commit made by its build runs no hook of the repository.
    ...(item.meta.auto === undefined ? {} : { env: NO_HOOKS }),
  })
  info.costUsd = result.costUsd
  const verdict = parseBuildResult(result.text)
  if (!result.ok || !verdict.ok) {
    await failRun(ctx, info, result, result.ok ? verdict.reason : `the agent stopped (${result.subtype})`)
    return
  }
  // The report is the agent's word. What code can check is that it really left a commit and a clean tree.
  const problem = await commitProblem(run, workspace.path, workspace.baseRef, workspace.branch)
  if (problem !== undefined) {
    await failRun(ctx, info, result, problem)
    return
  }
  const asked = parseQaRoutes(verdict.report)
  const spec = parseQaSpec(asked.report)
  const qa = await checkVisually(ctx, info, workspace, result, { routes: asked.routes, spec: spec.spec })
  info.costUsd = result.costUsd + qa.costUsd
  try {
    await finishBuild(ctx, info, result, spec.report, qaNote(qa, config.prEnabled))
  } catch (error) {
    if (error instanceof AgentAborted) throw error
    // The build passed but the push or the pull request did not; the commit is still in the worktree.
    await failRun(ctx, info, undefined, errorText(error), error instanceof FinalFailure)
  }
}

// The mockup is extra: a build goes on without it, and the pull request then shows its screens alone.
async function layMockup(ctx: Ctx, item: ItemRow, worktreePath: string): Promise<void> {
  const mockup = ctx.deps.config.mockupDirs?.[item.repo]
  if (mockup === undefined) return
  try {
    await prepareMockup(ctx.deps.run, mockup, worktreePath)
  } catch (error) {
    logEvent(ctx.deps.store, {
      itemKey: item.key,
      kind: 'system',
      type: 'mockup_failed',
      payload: { error: errorText(error) },
    })
  }
}

async function buildJob(ctx: Ctx, info: RunInfo): Promise<void> {
  const { store, run } = ctx.deps
  const { item } = info
  if (item.meta.review !== undefined) {
    await fixJob(kitOf(ctx), info, item.meta.review)
    return
  }
  const workspace = getWorkspace(store, item.key)
  if (workspace === undefined) throw new Error(`item ${item.key} has no workspace`)
  await ensureSessionFree(ctx.deps, workspace.sessionId)
  // Once per try: the owner hears which ticket is being built, with a button that stops it.
  if (item.meta.auto !== undefined) await announceDirectStart(ctx, item, workspace, workspace.plan)
  // The worktree has the repository's files but not its installed packages; the build and the QA both need them.
  await installDependencies(run, workspace.path, info.signal)
  await layMockup(ctx, item, workspace.path)
  await buildAndDeliver(ctx, info, workspace)
}

// The owner pressed Ctrl+C in the tab the run was in, or closed it: an owner's stop, so no try is used up. After a
// Ctrl+C the session is theirs to go on with in that tab. The item fails like a run that could not finish, with the card
// that lets the bot try again.
async function stoppedInTab(ctx: Ctx, info: RunInfo, stop: AgentStoppedInTab): Promise<void> {
  const { store } = ctx.deps
  const charged = info.free === true ? 0 : stop.costUsd ?? info.costUsd ?? info.budget * STOPPED_CHARGE
  endRun(store, info.runId, { type: 'cancel' }, { costUsd: charged, detail: STOPPED_DETAIL })
  await failItem(ctx, info.item.key, STOPPED_IN_TAB[stop.reason])
}

// The session is still open somewhere, most likely in the tab where the owner went on after a Ctrl+C. Nothing ran, so
// nothing is charged and no try is used; the card says what to close before trying again.
async function sessionBusy(ctx: Ctx, info: RunInfo): Promise<void> {
  endRun(ctx.deps.store, info.runId, { type: 'cancel' }, { costUsd: info.costUsd ?? 0, detail: STOPPED_DETAIL })
  await failItem(ctx, info.item.key, SESSION_BUSY)
}

async function runJob(ctx: Ctx, info: RunInfo): Promise<void> {
  const { store } = ctx.deps
  try {
    if (info.item.meta.autoBroken === true) {
      info.free = true
      await failRun(ctx, info, undefined, '저장된 자동 처리 정보를 읽을 수 없어요.', true)
      return
    }
    await (info.kind === 'plan' ? planJob(ctx, info) : buildJob(ctx, info))
  } catch (error) {
    if (error instanceof AgentStoppedInTab) {
      await stoppedInTab(ctx, info, error)
      return
    }
    if (error instanceof AgentSessionBusy) {
      await sessionBusy(ctx, info)
      return
    }
    if (error instanceof AgentAborted) {
      const costUsd = info.costUsd ?? info.budget * STOPPED_CHARGE
      endRun(store, info.runId, { type: 'cancel' }, { costUsd, detail: STOPPED_DETAIL })
      return
    }
    await failRun(ctx, info, undefined, errorText(error))
  }
}

function hasRoom(ctx: Ctx, repo: string): boolean {
  const { store, config } = ctx.deps
  return countActiveRuns(store) < config.maxTotal && countActiveRuns(store, repo) < config.maxPerRepo
}

function launch(ctx: Ctx, item: ItemRow, kind: Kind, budget: number): void {
  const { store } = ctx.deps
  const run = beginRun(store, item.key, kind, { registered: true, allowed: true, valid: true })
  if (run.state !== 'running') return
  const controller = new AbortController()
  const info: RunInfo = { item, kind, runId: run.id, budget, signal: controller.signal }
  const done = runJob(ctx, info)
    .catch((error: unknown) => {
      // A job that crashed must not keep its slot: the run is called off, and the item stays where it was.
      logEvent(store, { itemKey: item.key, kind: 'system', type: 'job_crashed', payload: { error: errorText(error) } })
      endRun(store, run.id, { type: 'cancel' }, { costUsd: info.costUsd ?? budget, detail: 'the job crashed' })
    })
    .finally(() => {
      ctx.jobs.delete(item.key)
    })
  ctx.jobs.set(item.key, { controller, done })
}

async function startOne(ctx: Ctx, item: ItemRow, kind: Kind): Promise<void> {
  const { store, config } = ctx.deps
  const remaining = remainingBudget(store, item.key, config)
  if (remaining < MIN_RUN_BUDGET_USD) {
    await failItem(ctx, item.key, `비용 상한($${config.maxCostPerItemUsd})에 거의 다 왔어요.`)
    return
  }
  if (!hasRoom(ctx, item.repo)) return
  launch(ctx, item, kind, Math.min(kind === 'plan' ? config.planBudgetUsd : config.buildBudgetUsd, remaining))
}

// An auto item whose ticket is too new stays in planning and takes no run. A ticket tagged again is not new.
const tooNew = (ctx: Ctx, item: ItemRow): boolean => {
  const { auto } = item.meta
  if (auto === undefined || auto.recheck !== undefined) return false
  return ctx.deps.now() < Date.parse(auto.createdAt) + AUTO_PLAN_DELAY_MS
}

async function startReady(ctx: Ctx, stage: 'planning' | 'implementing'): Promise<void> {
  for (const item of listItems(ctx.deps.store, { stage })) {
    if (!ctx.jobs.has(item.key) && !tooNew(ctx, item))
      await startOne(ctx, item, stage === 'planning' ? 'plan' : 'build')
  }
}

// What the host says about the pull request of an item that waits in pr_open. A merge made there (or a close) is the
// fact, so the item follows it: merged items and closed ones are cleaned up like any other. Asked about every ten
// minutes per item, and a failed question is only logged and asked again later.
async function checkPullRequest(ctx: Ctx, item: ItemRow, prUrl: string): Promise<void> {
  const { store } = ctx.deps
  let state: PrState
  try {
    state = await ctx.deps.prState(prUrl)
  } catch (error) {
    logEvent(store, {
      itemKey: item.key,
      kind: 'system',
      type: 'pr_state_failed',
      payload: { error: errorText(error) },
    })
    return
  }
  if (state === 'open') return
  const event =
    state === 'merged'
      ? ({ type: 'merge', owner: true, ci: true, review: true } as const)
      : ({ type: 'reject', owner: true } as const)
  if (applyEvent(store, item.key, event).outcome.kind !== 'moved') return
  logEvent(store, { itemKey: item.key, kind: 'system', type: `pr_${state}_on_host`, payload: { prUrl } })
  await syncBoard(ctx, item.key)
  const said = state === 'merged' ? 'PR이 머지된 걸 확인했어요' : 'PR이 머지 없이 닫힌 걸 확인했어요'
  await notifyOwner(ctx, item, `${said}: ${item.repo}. 워크트리는 정리할게요.`)
}

async function syncPullRequests(ctx: Ctx): Promise<void> {
  const { store } = ctx.deps
  const now = ctx.deps.now()
  for (const item of listItems(store, { stage: 'pr_open' })) {
    const prUrl = getWorkspace(store, item.key)?.prUrl ?? null
    // A build that was only committed locally has no pull request to ask about.
    if (prUrl === null || ctx.jobs.has(item.key) || (ctx.prCheckAt.get(item.key) ?? 0) > now) continue
    const review = item.meta.review
    ctx.prCheckAt.set(item.key, now + (review === undefined ? PR_CHECK_MS : REVIEW_CHECK_MS))
    await (review === undefined ? checkPullRequest(ctx, item, prUrl) : checkReviewMerge(kitOf(ctx), item, review))
  }
}

// Comments a crash kept from being sent: the item is in pr_open with its pull request and nothing says they were tried.
async function sweepComments(ctx: Ctx): Promise<void> {
  const { store } = ctx.deps
  for (const item of listItems(store, { stage: 'pr_open' })) {
    if (item.meta.auto === undefined || ctx.jobs.has(item.key)) continue
    const prUrl = getWorkspace(store, item.key)?.prUrl ?? null
    if (prUrl !== null && urlIsSafeToPost(prUrl)) await commentOnAutoItem(ctx, item, prUrl)
  }
}

async function cleanOne(ctx: Ctx, item: ItemRow, workspace: WorkspaceRow): Promise<void> {
  const { store, run } = ctx.deps
  try {
    const removal = await removeWorktree(run, workspace.path, {
      discard: item.stage === 'declined',
      merged: item.stage === 'merged',
    })
    ctx.cleanupRetryAt.delete(item.key)
    logEvent(store, {
      itemKey: item.key,
      kind: 'system',
      type: removal.removed ? 'workspace_removed' : 'workspace_kept',
      payload: { path: workspace.path, reason: removal.reason ?? '' },
    })
  } catch (error) {
    // Tried again after a pause, so a program that keeps failing does not add a log row every tick.
    ctx.cleanupRetryAt.set(item.key, ctx.deps.now() + CLEANUP_RETRY_MS)
    logEvent(store, { itemKey: item.key, kind: 'system', type: 'cleanup_failed', payload: { error: errorText(error) } })
  }
}

// A declined item's worktree is thrown away; a merged one is only removed when nothing in it is unsaved.
async function cleanUp(ctx: Ctx, stage: 'declined' | 'merged'): Promise<void> {
  const { store } = ctx.deps
  const due = cleanupKeys(store, stage).filter(
    (key) => !ctx.jobs.has(key) && (ctx.cleanupRetryAt.get(key) ?? 0) <= ctx.deps.now(),
  )
  for (const key of due) {
    const item = getItem(store, key)
    const workspace = getWorkspace(store, key)
    if (item !== undefined && workspace !== undefined) await cleanOne(ctx, item, workspace)
  }
}

export function createWorker(deps: WorkerDeps): Worker {
  let dm: Promise<string> | null = null
  // Only a success is remembered: a failed attempt must not break posting for the rest of the process.
  const channel = (): Promise<string> => {
    dm ??= deps.slack.openDm(deps.ownerId).catch((error: unknown) => {
      dm = null
      throw error
    })
    return dm
  }
  const ctx: Ctx = {
    deps,
    jobs: new Map(),
    channel,
    cleanupRetryAt: new Map(),
    prCheckAt: new Map(),
    mergeLocks: deps.mergeLocks ?? new Set(),
  }
  return {
    async tick() {
      await startReady(ctx, 'planning')
      await startReady(ctx, 'implementing')
      await sweepComments(ctx)
      // Before the cleanup, so a pull request merged on the host is cleaned up in the same tick.
      await syncPullRequests(ctx)
      await cleanUp(ctx, 'declined')
      await cleanUp(ctx, 'merged')
    },
    abort(itemKey) {
      ctx.jobs.get(itemKey)?.controller.abort()
    },
    async idle() {
      while (ctx.jobs.size > 0) await Promise.all([...ctx.jobs.values()].map((job) => job.done))
    },
    stop() {
      for (const job of ctx.jobs.values()) job.controller.abort()
    },
  }
}

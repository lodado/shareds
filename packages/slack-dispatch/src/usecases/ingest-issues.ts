// One pass over the issue tracker: the open issues assigned to the owner that changed in the window become items, the
// same kind a Slack mention makes. They then wait for the next digest, which shows them with their analysis and plan
// and the same approve buttons. A ticket reported by one of the chosen accounts is the exception: it goes straight to
// its plan. Depends on ports only; the tracker and the store are passed in.

import type { Issue, IssueComment, IssueTrackerPort } from '../ports/issue-tracker.ts'
import type { ItemRepositoryPort } from '../ports/item-repository.ts'
import type { RouteConfig } from '../route/route.ts'
import type { SlackClient, SlackMessage } from '../slack/client.ts'
import { routeThread } from '../route/route.ts'
import { clip } from '../slack/blocks.ts'
import { cleanSlackText, extractLinks } from '../slack/text.ts'

export interface IssueIngestDeps {
  tracker: IssueTrackerPort
  items: ItemRepositoryPort
  route: RouteConfig
  // Which repos a tracker project is about, such as { PROJ: ['web-app'] }. Tried before the text rules.
  projectRepos?: Readonly<Record<string, readonly string[]>>
  // Which new tickets are handled without a click. Left out, none are.
  auto?: AutoIntake
}

interface AutoIntake {
  // Account ids; empty turns it off.
  reporters: readonly string[]
  repo: string
  maxPerDay: number
  now: () => Date
}

export interface IssueIngestOptions {
  since: Date
  until?: Date
  maxIssues?: number
}

export interface IssueIngestSummary {
  issues: number
  // The items a person has to choose.
  created: number
  // The items handled without a click; left out when there are none.
  autoCreated?: number
  alreadyKnown: number
  failed: number
}

const SUMMARY_LENGTH = 200
const UNROUTED = 'unrouted'
const URGENT_PRIORITIES: ReadonlySet<string> = new Set(['highest', 'blocker', 'critical', 'urgent'])

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error))

// `jira:<key>` is the item of the ticket itself; `jira:<key>:<tag ts>` one made when a new Slack tag asked about it.
export const issueSourceKey = (key: string, tagTs?: string): string =>
  tagTs === undefined ? `jira:${key}` : `jira:${key}:${tagTs}`

export function parseIssueSourceKey(sourceKey: string): string | null {
  const match = /^jira:([A-Z][A-Z0-9_]*-\d+)(?::\d+\.\d+)?$/.exec(sourceKey)
  return match?.[1] ?? null
}

function routeIssue(issue: Issue, deps: IssueIngestDeps): { repo: string; reason: string } {
  const fromProject = deps.projectRepos?.[issue.project]?.find((repo) => deps.route.knownRepos.includes(repo))
  if (fromProject !== undefined) return { repo: fromProject, reason: `Jira 프로젝트 ${issue.project}: ${fromProject}` }
  const text = `${issue.summary}\n${issue.description}`
  const found = routeThread({ text, links: extractLinks(text) }, deps.route)
  if (found.repo !== null) return { repo: found.repo, reason: found.reason }
  return { repo: UNROUTED, reason: `Jira 프로젝트 ${issue.project}에 연결된 레포 없음 (.env JIRA_PROJECT_REPOS)` }
}

const BACKEND_TITLE = /\[BE\]/i

const TRUSTED_FIELDS: ReadonlySet<string> = new Set(['summary', 'description', 'reporter'])

// Why an issue is not the words of a chosen account alone, or undefined when it is. Nobody reads an auto item before an
// agent does, so who made it and who ever changed its text both count.
async function distrust(
  tracker: IssueTrackerPort,
  issue: Issue,
  reporters: readonly string[],
): Promise<string | undefined> {
  const { reporterId } = issue
  if (reporterId === null || !reporters.includes(reporterId)) return '보고자가 정해 둔 사람이 아니에요'
  if (issue.creatorId !== reporterId) return '만든 사람과 보고자가 달라요'
  const edits = await tracker.changelogOf(issue.key)
  const outsider = edits.some(
    (edit) => !reporters.includes(edit.authorId) && edit.fields.some((field) => TRUSTED_FIELDS.has(field)),
  )
  return outsider ? '정해 두지 않은 사람이 제목·본문·보고자를 바꿨어요' : undefined
}

// Why the issue is no longer the owner's to work on. A ticket tagged again is often done already; that is allowed there.
async function notOpenWork(tracker: IssueTrackerPort, issue: Issue, allowDone = false): Promise<string | undefined> {
  if (issue.done && !allowDone) return '이미 완료된 티켓이에요'
  return issue.assigneeId === (await tracker.myAccountId()) ? undefined : '담당자가 더는 내가 아니에요'
}

// Asked again right before a push: the ticket may have been closed or handed over while it was built.
export async function assertStillAssigned(
  tracker: IssueTrackerPort,
  issueKey: string,
  allowDone = false,
): Promise<void> {
  const issue = await tracker.findIssue(issueKey)
  if (issue === null) throw new Error(`the issue ${issueKey} cannot be read`)
  const problem = await notOpenWork(tracker, issue, allowDone)
  if (problem !== undefined) throw new Error(`${issueKey}: ${problem}`)
}

const startOfDay = (now: Date): Date => {
  const day = new Date(now)
  day.setHours(0, 0, 0, 0)
  return day
}

// A ticket that was only updated in the window does not start by itself: it has to be made in it.
async function autoRepoOf(issue: Issue, deps: IssueIngestDeps, since: Date): Promise<string | null> {
  const { auto } = deps
  if (auto === undefined || issue.reporterId === null || !auto.reporters.includes(issue.reporterId)) return null
  if (!deps.route.knownRepos.includes(auto.repo) || BACKEND_TITLE.test(issue.summary)) return null
  if (issue.createdAt.getTime() < since.getTime()) return null
  if (deps.items.autoItemsSince(startOfDay(auto.now())) >= auto.maxPerDay) return null
  try {
    return (await distrust(deps.tracker, issue, auto.reporters)) === undefined ? auto.repo : null
  } catch (error) {
    // What cannot be checked is not trusted: the ticket waits for the owner like any other.
    deps.items.log({ type: 'issue_changelog_failed', payload: { issue: issue.key, error: errorText(error) } })
    return null
  }
}

const PERMALINK = /https:\/\/[\w.-]+\.slack\.com\/archives\/([A-Z0-9]+)\/p(\d{10})(\d{6})(?:\?[^\s<>|)"']*)?/
const THREAD_TS = /[?&]thread_ts=(\d+\.\d+)/

interface SlackAddress {
  slackThread: string
  slackTs: string
  slackUrl: string
}

// The first Slack message linked in the description or, after it, in the reporter's comments.
function slackAddressOf(issue: Issue, comments: readonly IssueComment[]): SlackAddress | undefined {
  const text = [issue.description, ...comments.map((comment) => comment.text)].join('\n')
  const [link, channel, seconds, micros] = PERMALINK.exec(text) ?? []
  if (link === undefined || channel === undefined) return undefined
  const ts = `${seconds}.${micros}`
  return { slackThread: `${channel}:${THREAD_TS.exec(link)?.[1] ?? ts}`, slackTs: ts, slackUrl: link }
}

// Only what the reporter wrote: anybody may comment on a ticket, and nobody approves this text before an agent reads it.
async function reporterComments(
  tracker: IssueTrackerPort,
  issue: Issue,
  reporters: readonly string[],
): Promise<IssueComment[]> {
  const { reporterId } = issue
  if (reporterId === null || !reporters.includes(reporterId)) return []
  const comments = await tracker.commentsOf(issue.key)
  return comments.filter((comment) => comment.authorId === reporterId && comment.updateAuthorId === reporterId)
}

// The comments are extra here: when they cannot be read the item is made anyway, and a later poll looks again.
async function findSlackAddress(
  deps: IssueIngestDeps,
  issue: Issue,
  reporters: readonly string[],
): Promise<SlackAddress | undefined> {
  try {
    return slackAddressOf(issue, await reporterComments(deps.tracker, issue, reporters))
  } catch (error) {
    deps.items.log({ type: 'issue_comments_failed', payload: { issue: issue.key, error: errorText(error) } })
    return slackAddressOf(issue, [])
  }
}

async function ingestIssue(
  deps: IssueIngestDeps,
  issue: Issue,
  since: Date,
): Promise<'created' | 'autoCreated' | 'alreadyKnown'> {
  const sourceKey = issueSourceKey(issue.key)
  if (deps.items.isKnown(sourceKey)) return 'alreadyKnown'
  const autoRepo = await autoRepoOf(issue, deps, since)
  const { repo, reason } =
    autoRepo === null ? routeIssue(issue, deps) : { repo: autoRepo, reason: `Jira 자동 처리: ${autoRepo}` }
  const slack = autoRepo === null ? undefined : await findSlackAddress(deps, issue, deps.auto?.reporters ?? [])
  const auto = { issueKey: issue.key, createdAt: issue.createdAt.toISOString(), ...slack }
  const itemKey = deps.items.createTriaged(
    {
      sourceKey,
      repo,
      meta: {
        summary: clip(`[${issue.key}] ${issue.summary}`, SUMMARY_LENGTH),
        url: issue.url,
        route: reason,
        urgent: URGENT_PRIORITIES.has((issue.priority ?? '').toLowerCase()),
        ...(autoRepo === null ? {} : { auto }),
      },
    },
    { handled: false, confident: autoRepo !== null },
  )
  deps.items.log({
    itemKey,
    type: 'issue_seen',
    payload: { issue: issue.key, status: issue.status, priority: issue.priority, repo, reason },
  })
  return autoRepo === null ? 'created' : 'autoCreated'
}

// A ticket often gets its Slack link a little after it was made.
async function fillSlackAddresses(deps: IssueIngestDeps): Promise<void> {
  const reporters = deps.auto?.reporters ?? []
  for (const { itemKey, issueKey } of deps.items.autoItemsWithoutSlack()) {
    try {
      const issue = await deps.tracker.findIssue(issueKey)
      if (issue === null) continue
      const slack = slackAddressOf(issue, await reporterComments(deps.tracker, issue, reporters))
      if (slack !== undefined) deps.items.setSlackAddress(itemKey, slack)
    } catch (error) {
      deps.items.log({ itemKey, type: 'issue_comments_failed', payload: { error: errorText(error) } })
    }
  }
}

export async function ingestIssues(deps: IssueIngestDeps, options: IssueIngestOptions): Promise<IssueIngestSummary> {
  const issues = await deps.tracker.assignedToMe({
    since: options.since,
    ...(options.until === undefined ? {} : { until: options.until }),
    ...(options.maxIssues === undefined ? {} : { maxResults: options.maxIssues }),
  })
  const summary: IssueIngestSummary = { issues: issues.length, created: 0, alreadyKnown: 0, failed: 0 }
  for (const issue of issues) {
    try {
      const outcome = await ingestIssue(deps, issue, options.since)
      summary[outcome] = (summary[outcome] ?? 0) + 1
    } catch (error) {
      summary.failed += 1
      deps.items.log({
        type: 'issue_failed',
        payload: { issue: issue.key, error: errorText(error) },
      })
    }
  }
  await fillSlackAddresses(deps)
  return summary
}

const MAX_ISSUE_CHARS = 8000
const CUT = '\n… (이후 내용 생략)'

const headOf = (issue: Issue): string => {
  const priority = issue.priority === null ? '' : `, 우선순위: ${issue.priority}`
  return `[Jira ${issue.key}] ${issue.summary}\n상태: ${issue.status}${priority}`
}

const cutTo = (text: string, maxChars: number): string =>
  text.length > maxChars ? `${text.slice(0, Math.max(0, maxChars))}${CUT}` : text

// The text of the issue an item came from, shaped for an agent prompt, like a Slack thread's text.
export async function loadIssueText(
  tracker: IssueTrackerPort,
  sourceKey: string,
  maxChars = MAX_ISSUE_CHARS,
): Promise<string> {
  const key = parseIssueSourceKey(sourceKey)
  if (key === null) return ''
  const issue = await tracker.findIssue(key)
  if (issue === null) return ''
  return cutTo(`${headOf(issue)}\n${issue.description}`, maxChars)
}

export interface AutoIssueText {
  text: string
  lastCommentId?: string
  slack?: SlackAddress
}

// The newest comment of the reporter; comment ids grow with time.
export async function newestReporterComment(
  tracker: IssueTrackerPort,
  issueKey: string,
  reporters: readonly string[],
): Promise<string | undefined> {
  const issue = await tracker.findIssue(issueKey)
  if (issue === null) return undefined
  return (await reporterComments(tracker, issue, reporters)).at(-1)?.id
}

// The text of an auto item, read only while the ticket still passes every check: the issue and what its reporter
// commented. Later comments correct what is expected, so a long description is cut before them; of comments too long by
// themselves the oldest go first. A `tagged` item was chosen by a configured user's tag, so whose ticket it is does not
// matter and it may be done.
export async function readAutoIssue(
  tracker: IssueTrackerPort,
  issueKey: string,
  reporters: readonly string[],
  maxChars = MAX_ISSUE_CHARS,
  tagged = false,
): Promise<AutoIssueText> {
  const issue = await tracker.findIssue(issueKey)
  if (issue === null) throw new Error(`the issue ${issueKey} cannot be read`)
  const distrusted = tagged ? undefined : await distrust(tracker, issue, reporters)
  const problem = distrusted ?? (await notOpenWork(tracker, issue, tagged))
  if (problem !== undefined) throw new Error(`${issueKey}: ${problem}`)
  const comments = await reporterComments(tracker, issue, reporters)
  const head = headOf(issue)
  const said = comments.map((comment) => `- ${comment.text}`).join('\n')
  const block = said === '' ? '' : `\n\n보고자 코멘트 (오래된 순, 뒤의 것이 앞을 고쳐요):\n${said.slice(-maxChars)}`
  const description = cutTo(issue.description, maxChars - head.length - block.length)
  const lastCommentId = comments.at(-1)?.id
  const slack = slackAddressOf(issue, comments)
  return {
    text: `${head}\n${description}${block}`,
    ...(lastCommentId === undefined ? {} : { lastCommentId }),
    ...(slack === undefined ? {} : { slack }),
  }
}

// Where a message that tagged the owner again is. What it says and who wrote it are read from Slack.
export interface RecheckTag {
  channelId: string
  // The root of its thread, or the message itself when the address does not say.
  threadTs: string
  ts: string
  permalink: string
}

export interface RecheckDeps {
  tracker: IssueTrackerPort
  items: ItemRepositoryPort
  slack: Pick<SlackClient, 'threadReplies'>
  ownerId: string
  knownRepos: readonly string[]
  // Whose tags count, and the settings of the auto items; any of them empty turns it off.
  slackUsers: readonly string[]
  reporters: readonly string[]
  repo: string
  maxPerDay: number
  now: () => Date
}

export type Recheck =
  | { kind: 'made'; itemKey: string }
  // This very tag made an item before.
  | { kind: 'exists'; itemKey: string }
  | { kind: 'refused'; reason: string }

// What the intake and the retag script call.
export interface TagRecheck {
  users: readonly string[]
  run: (tag: RecheckTag) => Promise<Recheck>
}

const TAG_KEY = /(?<![\w-])[A-Z][A-Z0-9_]*-\d+\b/g
// Each key costs a few requests to the tracker.
const MAX_TAG_KEYS = 5
const MAX_TAG_CHARS = 4000
// While an item is here its work is not settled: a second one would do the same thing beside it.
const BUSY_STAGES: ReadonlySet<string> = new Set(['planning', 'planned', 'implementing', 'pr_open'])

const refused = (reason: string): Recheck => ({ kind: 'refused', reason })

function recheckOff(deps: RecheckDeps): string | undefined {
  if (deps.slackUsers.length === 0 || deps.reporters.length === 0 || deps.repo === '') return '설정이 꺼져 있어요'
  return deps.knownRepos.includes(deps.repo) ? undefined : `Orca에 ${deps.repo} 레포가 없어요`
}

const mentions = (text: string, userId: string): boolean =>
  text.includes(`<@${userId}>`) || text.includes(`<@${userId}|`)

interface TagMessage {
  tag: RecheckTag
  text: string
  replies: readonly SlackMessage[]
}

// The message as Slack has it now, with its whole thread, or why it does not count.
async function readTagMessage(deps: RecheckDeps, asked: RecheckTag): Promise<TagMessage | string> {
  let { threadTs } = asked
  let replies = await deps.slack.threadReplies(asked.channelId, threadTs)
  let message = replies.find((reply) => reply.ts === asked.ts)
  // A reply's address may not name its thread; the message does.
  if (message?.threadTs && message.threadTs !== threadTs) {
    threadTs = message.threadTs
    replies = await deps.slack.threadReplies(asked.channelId, threadTs)
    message = replies.find((reply) => reply.ts === asked.ts)
  }
  if (message === undefined) return '글을 찾을 수 없어요'
  if (message.botId !== null) return '프로그램이 올린 글이에요'
  if (message.user === null || !deps.slackUsers.includes(message.user)) return '정해 둔 Slack 사용자의 글이 아니에요'
  if (!mentions(message.text, deps.ownerId)) return '나를 태그한 글이 아니에요'
  return { tag: { ...asked, threadTs }, text: message.text, replies }
}

// The owner is on it already. A later note of the owner that tags the owner is a tag, not an answer.
const answered = (deps: RecheckDeps, { tag, replies }: TagMessage): boolean =>
  replies.some(
    (reply) => reply.user === deps.ownerId && Number(reply.ts) > Number(tag.ts) && !mentions(reply.text, deps.ownerId),
  )

// The tag of a configured user vouches for the ticket, whoever wrote it. It may be done and need not be new.
async function recheckProblem(deps: RecheckDeps, issue: Issue): Promise<string | undefined> {
  if (BACKEND_TITLE.test(issue.summary)) return '[BE] 티켓이에요'
  return notOpenWork(deps.tracker, issue, true)
}

// The first of the tickets that passes, or why the last one did not.
async function trustedTicket(deps: RecheckDeps, keys: readonly string[]): Promise<Issue | string> {
  let why = '글에 Jira 티켓 키가 없어요'
  for (const key of keys) {
    try {
      const issue = await deps.tracker.findIssue(key)
      const problem = issue === null ? '티켓을 읽을 수 없어요' : await recheckProblem(deps, issue)
      if (issue !== null && problem === undefined) return issue
      why = `${key}: ${problem}`
    } catch (error) {
      deps.items.log({ type: 'issue_recheck_failed', payload: { issue: key, error: errorText(error) } })
      why = `${key}: 티켓을 확인하지 못했어요`
    }
  }
  return why
}

// Why the items there are, or the day's limits, say no.
function recheckLimit(deps: RecheckDeps, tag: RecheckTag, issueKey: string): string | undefined {
  const inThread = deps.items.itemsOfSource(`slack:${tag.channelId}:${tag.threadTs}`)
  if (inThread.some((item) => BUSY_STAGES.has(item.stage))) return '이 쓰레드의 항목이 진행 중이에요'
  const own = deps.items.itemsOfSource(issueSourceKey(issueKey))
  if (own.some((item) => BUSY_STAGES.has(item.stage))) return `${issueKey}: 진행 중인 항목이 있어요`
  const today = startOfDay(deps.now())
  const again = issueSourceKey(issueKey, '')
  if (own.some((item) => item.sourceKey.startsWith(again) && Date.parse(item.createdAt) >= today.getTime())) {
    return `${issueKey}: 오늘 이미 다시 확인했어요`
  }
  return deps.items.autoItemsSince(today) >= deps.maxPerDay ? '오늘 자동 처리 상한을 다 썼어요' : undefined
}

// The limits, the item and its triage are one write: they hold when the item is made, and a failure leaves no item
// that would pass for the answer to this tag.
function makeRecheck(deps: RecheckDeps, { tag, text }: TagMessage, issue: Issue): Recheck {
  return deps.items.atomically(() => {
    const limit = recheckLimit(deps, tag, issue.key)
    if (limit !== undefined) return refused(limit)
    const auto = {
      issueKey: issue.key,
      createdAt: issue.createdAt.toISOString(),
      slackThread: `${tag.channelId}:${tag.threadTs}`,
      slackTs: tag.ts,
      slackUrl: tag.permalink,
      recheck: { text: clip(cleanSlackText(text), MAX_TAG_CHARS) },
    }
    const itemKey = deps.items.createTriaged(
      {
        sourceKey: issueSourceKey(issue.key, tag.ts),
        repo: deps.repo,
        meta: {
          summary: clip(`[${issue.key}] ${issue.summary}`, SUMMARY_LENGTH),
          url: issue.url,
          route: `Jira 다시 확인: ${deps.repo}`,
          urgent: URGENT_PRIORITIES.has((issue.priority ?? '').toLowerCase()),
          auto,
        },
      },
      { handled: false, confident: true },
    )
    deps.items.closeWaiting(issueSourceKey(issue.key))
    deps.items.log({ itemKey, type: 'issue_recheck', payload: { issue: issue.key, repo: deps.repo, tag: tag.ts } })
    return { kind: 'made', itemKey }
  })
}

// What a readable tag comes to. The item an earlier look made of this tag is answered first, whatever has changed since.
async function judgeTag(deps: RecheckDeps, message: TagMessage, keys: readonly string[]): Promise<Recheck> {
  for (const key of keys) {
    const sourceKey = issueSourceKey(key, message.tag.ts)
    if (deps.items.isKnown(sourceKey)) return { kind: 'exists', itemKey: `${sourceKey}#${deps.repo}` }
  }
  if (answered(deps, message)) return refused('태그 뒤에 내가 답했어요')
  const issue = await trustedTicket(deps, keys)
  return typeof issue === 'string' ? refused(issue) : makeRecheck(deps, message, issue)
}

// A configured user tagged the owner again about a ticket that exists: whoever wrote the ticket, it is handled like an auto item.
export async function recheckTag(deps: RecheckDeps, asked: RecheckTag): Promise<Recheck> {
  const off = recheckOff(deps)
  if (off !== undefined) return refused(off)
  let message: TagMessage | string
  try {
    message = await readTagMessage(deps, asked)
  } catch (error) {
    deps.items.log({ type: 'issue_recheck_failed', payload: { tag: asked.ts, error: errorText(error) } })
    return refused('쓰레드를 읽지 못했어요')
  }
  if (typeof message === 'string') return refused(message)
  const keys = [...new Set(message.text.match(TAG_KEY))].slice(0, MAX_TAG_KEYS)
  const result = await judgeTag(deps, message, keys)
  if (result.kind === 'refused' && keys.length > 0) {
    deps.items.log({ type: 'issue_recheck_refused', payload: { tag: asked.ts, reason: result.reason } })
  }
  return result
}

// The recheck as the intake and the script call it; the repos are asked for at each tag.
export function createTagRecheck(
  deps: Omit<RecheckDeps, 'knownRepos'> & { knownRepos: () => readonly string[] },
): TagRecheck {
  return { users: deps.slackUsers, run: (tag) => recheckTag({ ...deps, knownRepos: deps.knownRepos() }, tag) }
}

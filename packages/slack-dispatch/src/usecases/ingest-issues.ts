// One pass over the issue tracker: the open issues assigned to the owner that changed in the window become items, the
// same kind a Slack mention makes. They then wait for the next digest, which shows them with their analysis and plan
// and the same approve buttons. A ticket reported by one of the chosen accounts is the exception: it goes straight to
// its plan. Depends on ports only; the tracker and the store are passed in.

import type { Issue, IssueComment, IssueTrackerPort } from '../ports/issue-tracker.ts'
import type { ItemRepositoryPort } from '../ports/item-repository.ts'
import type { RouteConfig } from '../route/route.ts'
import { routeThread } from '../route/route.ts'
import { clip } from '../slack/blocks.ts'
import { extractLinks } from '../slack/text.ts'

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
  created: number
  alreadyKnown: number
  failed: number
}

const SUMMARY_LENGTH = 200
const UNROUTED = 'unrouted'
const URGENT_PRIORITIES: ReadonlySet<string> = new Set(['highest', 'blocker', 'critical', 'urgent'])

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error))

export const issueSourceKey = (key: string): string => `jira:${key}`

export function parseIssueSourceKey(sourceKey: string): string | null {
  const match = /^jira:([A-Z][A-Z0-9_]*-\d+)$/.exec(sourceKey)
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

// A ticket that was only updated in the window does not start by itself: it has to be made in it.
function autoRepoOf(issue: Issue, deps: IssueIngestDeps, since: Date): string | null {
  const { auto } = deps
  if (auto === undefined || issue.reporterId === null || !auto.reporters.includes(issue.reporterId)) return null
  if (!deps.route.knownRepos.includes(auto.repo) || BACKEND_TITLE.test(issue.summary)) return null
  if (issue.createdAt.getTime() < since.getTime()) return null
  const today = new Date(auto.now().getTime())
  today.setHours(0, 0, 0, 0)
  return deps.items.autoItemsSince(today) < auto.maxPerDay ? auto.repo : null
}

const PERMALINK = /https:\/\/[\w.-]+\.slack\.com\/archives\/([A-Z0-9]+)\/p(\d{10})(\d{6})(?:\?[^\s<>|)"']*)?/
const THREAD_TS = /[?&]thread_ts=(\d+\.\d+)/

interface SlackAddress {
  slackThread: string
  slackTs: string
}

// The first Slack message linked in the description or, after it, in the reporter's comments.
function slackAddressOf(issue: Issue, comments: readonly IssueComment[]): SlackAddress | undefined {
  const text = [issue.description, ...comments.map((comment) => comment.text)].join('\n')
  const [link, channel, seconds, micros] = PERMALINK.exec(text) ?? []
  if (link === undefined || channel === undefined) return undefined
  const ts = `${seconds}.${micros}`
  return { slackThread: `${channel}:${THREAD_TS.exec(link)?.[1] ?? ts}`, slackTs: ts }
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
  return comments.filter((comment) => comment.authorId === reporterId)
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

async function ingestIssue(deps: IssueIngestDeps, issue: Issue, since: Date): Promise<'created' | 'alreadyKnown'> {
  const sourceKey = issueSourceKey(issue.key)
  if (deps.items.isKnown(sourceKey)) return 'alreadyKnown'
  const autoRepo = autoRepoOf(issue, deps, since)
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
  return 'created'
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
      summary[await ingestIssue(deps, issue, options.since)] += 1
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

// The text of an auto item: the issue and what its reporter commented. Later comments correct what is expected, so a
// long description is cut before them; of comments too long by themselves the oldest go first.
export async function readAutoIssue(
  tracker: IssueTrackerPort,
  issueKey: string,
  reporters: readonly string[],
  maxChars = MAX_ISSUE_CHARS,
): Promise<AutoIssueText> {
  const issue = await tracker.findIssue(issueKey)
  if (issue === null) throw new Error(`the issue ${issueKey} cannot be read`)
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

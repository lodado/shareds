// IssueTrackerPort on the Jira Cloud REST API v3, on the built-in fetch. Answers are checked for their shape before
// anything else sees them, and no error carries the token.

import type { Issue, IssueComment, IssueEdit, IssueQuery, IssueTrackerPort } from '../ports/issue-tracker.ts'
import { Buffer } from 'node:buffer'
import { CommentUncertain } from '../ports/issue-tracker.ts'

export interface JiraCredentials {
  // https://your-site.atlassian.net, with no trailing slash needed.
  baseUrl: string
  email: string
  apiToken: string
}

export interface JiraOptions {
  // Extra JQL joined with AND, such as `project = PROJ`.
  extraJql?: string
  fetchImpl?: typeof fetch
  sleep?: (ms: number) => Promise<void>
  maxRetries?: number
}

class JiraApiError extends Error {
  readonly status: number

  constructor(what: string, status: number) {
    super(`jira ${what} failed with HTTP ${status}`)
    this.name = 'JiraApiError'
    this.status = status
  }
}

const FIELDS = ['summary', 'description', 'status', 'priority', 'project', 'updated', 'reporter', 'creator', 'assignee', 'created']
const DEFAULT_MAX_RESULTS = 50
const DEFAULT_RETRIES = 3
const DEFAULT_RETRY_MS = 2000
// A server that does not answer must not hold the poll or a job for ever.
const REQUEST_TIMEOUT_MS = 30_000
const COMMENT_PAGE = 100
// Far more than a real issue has; stops a server that never says it is done.
const MAX_COMMENT_PAGES = 100
const ISSUE_KEY = /^[A-Z][A-Z0-9_]*-\d+$/

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const str = (value: unknown): string => (typeof value === 'string' ? value : '')

const pad = (n: number): string => String(n).padStart(2, '0')
// JQL takes "yyyy-MM-dd HH:mm" in the user's own time zone; this machine's zone is assumed to be the same.
const jqlDate = (d: Date): string =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`

export function assignedJql(query: IssueQuery, extraJql = ''): string {
  const parts = ['assignee = currentUser()', 'statusCategory != Done', `updated >= "${jqlDate(query.since)}"`]
  if (query.until !== undefined) parts.push(`updated < "${jqlDate(query.until)}"`)
  if (extraJql.trim() !== '') parts.push(`(${extraJql.trim()})`)
  return `${parts.join(' AND ')} ORDER BY updated ASC`
}

// Atlassian Document Format to plain text: text nodes joined, block nodes on their own lines.
const BLOCKS = new Set(['paragraph', 'heading', 'listItem', 'codeBlock', 'blockquote', 'rule', 'tableRow'])
function textWithLink(node: Record<string, unknown>): string {
  const written = str(node.text)
  const marks: unknown[] = Array.isArray(node.marks) ? node.marks : []
  const link = marks.find((mark) => isRecord(mark) && mark.type === 'link')
  const href = isRecord(link) && isRecord(link.attrs) ? str(link.attrs.href) : ''
  return href === '' || href === written ? written : `${written} (${href})`
}

export function adfToText(node: unknown): string {
  if (typeof node === 'string') return node
  if (!isRecord(node)) return ''
  if (node.type === 'text') return textWithLink(node)
  // A pasted link, such as a Slack permalink, is a card that holds only its address.
  if (node.type === 'inlineCard') return str(isRecord(node.attrs) ? node.attrs.url : '')
  if (node.type === 'hardBreak') return '\n'
  if (node.type === 'mention') return str(isRecord(node.attrs) ? node.attrs.text : '')
  const inner = Array.isArray(node.content) ? node.content.map(adfToText).join('') : ''
  return BLOCKS.has(str(node.type)) ? `${inner}\n` : inner
}

const dateOr0 = (value: unknown): Date => {
  const date = new Date(str(value))
  return Number.isNaN(date.getTime()) ? new Date(0) : date
}

const accountOf = (value: unknown): string => (isRecord(value) ? str(value.accountId) : '')

function parseComment(raw: unknown): IssueComment {
  if (!isRecord(raw) || str(raw.id) === '') throw new Error('jira comments: an entry has no id')
  return {
    id: str(raw.id),
    authorId: accountOf(raw.author),
    updateAuthorId: accountOf(raw.updateAuthor),
    text: adfToText(raw.body).trim(),
    createdAt: dateOr0(raw.created),
  }
}

// The comment as ADF: the text, with the address in it written as a link.
function commentBody(text: string, url: string): unknown {
  const at = text.indexOf(url)
  const plain = (part: string): { type: string; text: string }[] => (part === '' ? [] : [{ type: 'text', text: part }])
  const content =
    at < 0 || url === ''
      ? plain(text)
      : [
          ...plain(text.slice(0, at)),
          { type: 'text', text: url, marks: [{ type: 'link', attrs: { href: url } }] },
          ...plain(text.slice(at + url.length)),
        ]
  return { type: 'doc', version: 1, content: [{ type: 'paragraph', content }] }
}

const isDone = (status: unknown): boolean =>
  isRecord(status) && isRecord(status.statusCategory) && status.statusCategory.key === 'done'

// One entry of a changelog. A field is named by its id when it has one.
function parseEdit(raw: unknown): IssueEdit {
  const entry = isRecord(raw) ? raw : {}
  const items: unknown[] = Array.isArray(entry.items) ? entry.items : []
  return {
    authorId: accountOf(entry.author),
    fields: items.flatMap((item) => (isRecord(item) ? [(str(item.fieldId) || str(item.field)).toLowerCase()] : [])),
  }
}

export function parseIssue(raw: unknown, baseUrl: string): Issue | null {
  if (!isRecord(raw) || !isRecord(raw.fields)) return null
  const key = str(raw.key)
  if (!ISSUE_KEY.test(key)) return null
  const fields = raw.fields
  const project = isRecord(fields.project) ? str(fields.project.key) : key.split('-')[0] ?? ''
  return {
    key,
    project,
    summary: str(fields.summary),
    description: adfToText(fields.description).trim(),
    status: isRecord(fields.status) ? str(fields.status.name) : '',
    priority: isRecord(fields.priority) ? str(fields.priority.name) || null : null,
    url: `${baseUrl}/browse/${key}`,
    updatedAt: dateOr0(fields.updated),
    reporterId: accountOf(fields.reporter) || null,
    creatorId: accountOf(fields.creator) || null,
    assigneeId: accountOf(fields.assignee) || null,
    done: isDone(fields.status),
    createdAt: dateOr0(fields.created),
  }
}

function retryDelayMs(response: Response): number {
  const seconds = Number(response.headers.get('retry-after'))
  if (!Number.isFinite(seconds) || seconds <= 0) return DEFAULT_RETRY_MS
  return seconds * 1000
}

function issuesOf(body: unknown): unknown[] {
  if (!isRecord(body) || !Array.isArray(body.issues)) return []
  return body.issues
}

const stripTrailingSlashes = (url: string): string => {
  let end = url.length
  while (end > 0 && url[end - 1] === '/') end -= 1
  return url.slice(0, end)
}

const basicAuth = (email: string, token: string): string => {
  const pair = `${email}:${token}`
  return `Basic ${Buffer.from(pair).toString('base64')}`
}

export function createJiraIssueTracker(credentials: JiraCredentials, options: JiraOptions = {}): IssueTrackerPort {
  const baseUrl = stripTrailingSlashes(credentials.baseUrl)
  const fetchImpl = options.fetchImpl ?? fetch
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
  const maxRetries = options.maxRetries ?? DEFAULT_RETRIES
  const auth = basicAuth(credentials.email, credentials.apiToken)

  async function call(what: string, path: string, init: RequestInit = {}): Promise<Response> {
    for (let attempt = 0; ; attempt += 1) {
      const response = await fetchImpl(`${baseUrl}${path}`, {
        ...init,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        headers: { Authorization: auth, Accept: 'application/json', 'Content-Type': 'application/json' },
      })
      if (response.status !== 429 || attempt >= maxRetries) return response
      await sleep(retryDelayMs(response))
    }
  }

  async function commentPage(key: string, startAt: number): Promise<{ comments: unknown[]; total: number }> {
    const path = `/rest/api/3/issue/${key}/comment?startAt=${startAt}&maxResults=${COMMENT_PAGE}&orderBy=created`
    const response = await call('comments', path)
    if (!response.ok) throw new JiraApiError('comments', response.status)
    const body: unknown = await response.json()
    if (!isRecord(body) || !Array.isArray(body.comments) || typeof body.total !== 'number') {
      throw new Error('jira comments: the answer has no list of comments')
    }
    return { comments: body.comments, total: body.total }
  }

  async function changelogPage(key: string, startAt: number): Promise<{ values: unknown[]; total: number }> {
    const path = `/rest/api/3/issue/${key}/changelog?startAt=${startAt}&maxResults=${COMMENT_PAGE}`
    const response = await call('changelog', path)
    if (!response.ok) throw new JiraApiError('changelog', response.status)
    const body: unknown = await response.json()
    if (!isRecord(body) || !Array.isArray(body.values) || typeof body.total !== 'number') {
      throw new Error('jira changelog: the answer has no list of changes')
    }
    return { values: body.values, total: body.total }
  }

  return {
    changelogOf: async (key) => {
      if (!ISSUE_KEY.test(key)) throw new RangeError('not an issue key')
      const found: IssueEdit[] = []
      for (let page = 0; page < MAX_COMMENT_PAGES; page += 1) {
        const { values, total } = await changelogPage(key, found.length)
        found.push(...values.map(parseEdit))
        if (found.length >= total) return found
        if (values.length === 0) break
      }
      throw new Error('jira changelog: not all of the history could be read')
    },
    myAccountId: async () => {
      const response = await call('myself', '/rest/api/3/myself')
      if (!response.ok) throw new JiraApiError('myself', response.status)
      const id = accountOf(await response.json())
      if (id === '') throw new Error('jira myself: the answer names no account')
      return id
    },
    commentsOf: async (key) => {
      if (!ISSUE_KEY.test(key)) throw new RangeError('not an issue key')
      const found: IssueComment[] = []
      for (let page = 0; page < MAX_COMMENT_PAGES; page += 1) {
        const { comments, total } = await commentPage(key, found.length)
        found.push(...comments.map(parseComment))
        if (comments.length === 0 || found.length >= total) break
      }
      return found
    },
    addComment: async (key, text, url) => {
      if (!ISSUE_KEY.test(key)) throw new RangeError('not an issue key')
      let response: Response
      try {
        // `call` sends again only after a 429, which says the request was not taken.
        response = await call('comment', `/rest/api/3/issue/${key}/comment`, {
          method: 'POST',
          body: JSON.stringify({ body: commentBody(text, url) }),
        })
      } catch {
        throw new CommentUncertain()
      }
      if (response.status >= 500) throw new CommentUncertain()
      if (!response.ok) throw new JiraApiError('comment', response.status)
    },
    assignedToMe: async (query) => {
      const response = await call('search', '/rest/api/3/search/jql', {
        method: 'POST',
        body: JSON.stringify({
          jql: assignedJql(query, options.extraJql),
          fields: FIELDS,
          maxResults: query.maxResults ?? DEFAULT_MAX_RESULTS,
        }),
      })
      if (!response.ok) throw new JiraApiError('search', response.status)
      const issues = issuesOf(await response.json())
      return issues.flatMap((raw) => {
        const issue = parseIssue(raw, baseUrl)
        return issue === null ? [] : [issue]
      })
    },
    findIssue: async (key) => {
      if (!ISSUE_KEY.test(key)) return null
      const response = await call('issue', `/rest/api/3/issue/${key}?fields=${FIELDS.join(',')}`)
      if (response.status === 404 || response.status === 403) return null
      if (!response.ok) throw new JiraApiError('issue', response.status)
      return parseIssue(await response.json(), baseUrl)
    },
  }
}

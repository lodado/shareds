// The cards the owner decides on after the digest: the plan, the finished PR, and a failure. Like the digest, only
// pure functions live here — what a click does belongs to the interaction handler.

import type { ActionElement, Block, DigestMessage } from '../digest/digest.ts'
import { clip, escapeMrkdwn, firstAction, fitText, matchAction, sourceLink } from '../slack/blocks.ts'

type ItemAction = 'approve_plan' | 'reject' | 'merge' | 'retry' | 'cancel' | 'review' | 'plan'

// Slack limits: 3000 characters per section, 150 per button value.
const SECTION_TEXT_LIMIT = 3000
const VALUE_LIMIT = 150
const TITLE_LIMIT = 100
// The report shares its section with a line above it.
const REPORT_LIMIT = 2500

// Shown between the plan and the buttons, because a reply in the thread is the only way to ask for a change.
const REVISE_HINT =
  '*✏️ 플랜을 고치고 싶으면* 이 메시지의 *스레드에 답글*로 지시를 적어 주세요. 같은 세션이 플랜을 고쳐서 새 카드로 다시 보내요.'

const ITEM_ACTIONS: ReadonlySet<string> = new Set([
  'approve_plan',
  'reject',
  'merge',
  'retry',
  'cancel',
  'review',
  'plan',
])

const ACTION_PATTERN = /^item\.(approve_plan|reject|merge|retry|cancel|review|plan):(\d+)$/

const section = (text: string): Block => ({ type: 'section', text: { type: 'mrkdwn', text } })

const context = (text: string): Block => ({ type: 'context', elements: [{ type: 'mrkdwn', text }] })

function button(
  action: ItemAction,
  cardId: number,
  itemKey: string,
  label: string,
  style?: 'primary' | 'danger',
): ActionElement {
  if (itemKey.length > VALUE_LIMIT) throw new RangeError(`item key is longer than ${VALUE_LIMIT}`)
  return {
    type: 'button',
    action_id: `item.${action}:${cardId}`,
    text: { type: 'plain_text', text: label },
    ...(style ? { style } : {}),
    value: itemKey,
  }
}

// The part of the text that fits a section once it is escaped for Slack, cut at whole lines. Escaping makes text
// longer, so the cut is made on the raw text and shortened until the escaped form fits.
function fitEscaped(text: string, limit: number): string {
  let room = limit
  for (;;) {
    const shown = fitText(text, room)
    const overflow = escapeMrkdwn(shown).length - limit
    if (overflow <= 0 || room <= 0) return shown
    room -= overflow
  }
}

// What the owner is shown of a plan or a report. The pull request body is cut the same way, so nothing the owner
// did not see gets published.
export const shownPlan = (plan: string): string => fitEscaped(plan, SECTION_TEXT_LIMIT)

export const shownReport = (report: string): string => fitEscaped(report, REPORT_LIMIT)

// The ticket an auto item is about: every card of one names it, so the owner knows which work a message is about.
export interface TicketRef {
  // Its key and title.
  title: string
  url: string
  // The Slack thread the ticket links, when known.
  threadUrl?: string
  // The new tag that started another look at the ticket, when one did.
  retagUrl?: string
}

const LINKABLE = /^https:\/\/[^\s<>|]+$/

function ticketBlocks(ticket: TicketRef | undefined): Block[] {
  if (ticket === undefined) return []
  const title = escapeMrkdwn(clip(ticket.title, TITLE_LIMIT * 2)).replaceAll('|', '¦')
  const link = LINKABLE.test(ticket.url) ? `<${ticket.url}|${title}>` : title
  const thread =
    ticket.threadUrl !== undefined && LINKABLE.test(ticket.threadUrl) ? ` · <${ticket.threadUrl}|Slack 쓰레드>` : ''
  const retag =
    ticket.retagUrl !== undefined && LINKABLE.test(ticket.retagUrl)
      ? `\n새 태그로 티켓을 다시 확인해요 · <${ticket.retagUrl}|새 태그 보기>`
      : ''
  return [section(`${link}${thread}${retag}`)]
}

export interface PlanCardInput {
  ticket?: TicketRef
  // Why the plan waits, shown above it so a long plan cannot push it out of sight.
  verdict?: string
  itemKey: string
  cardId: number
  repo: string
  plan: string
  threadUrl: string
}

export function buildPlanCard(input: PlanCardInput): DigestMessage {
  const title = `플랜: ${clip(input.repo, TITLE_LIMIT)}`
  const source = input.ticket === undefined ? sourceLink(input.threadUrl) : ''
  const verdict = input.verdict === undefined ? '' : `*판정: ${escapeMrkdwn(clip(input.verdict, 300))}*\n`
  const blocks: Block[] = [
    { type: 'header', text: { type: 'plain_text', text: title } },
    ...ticketBlocks(input.ticket),
    section(`${verdict}${escapeMrkdwn(fitEscaped(input.plan, SECTION_TEXT_LIMIT - verdict.length))}`),
    section(REVISE_HINT),
    {
      type: 'actions',
      block_id: `plan:${input.cardId}`,
      elements: [
        button('approve_plan', input.cardId, input.itemKey, '승인하고 구현 시작', 'primary'),
        button('reject', input.cardId, input.itemKey, '기각', 'danger'),
      ],
    },
    ...(source === '' ? [] : [context(source)]),
  ]
  return { text: title, blocks }
}

export interface DirectStartCardInput {
  ticket?: TicketRef
  itemKey: string
  cardId: number
  repo: string
  // The plan the owner read in the digest, which is what gets built.
  plan: string
  threadUrl: string
  // Where the work happens, shown so the owner can open it.
  path: string
  branch: string
}

const PROGRESS_HINT = '진행 상황이 궁금하면 이 메시지의 스레드에 답글로 물어보세요. 끝나면 DM에 새 메시지로 알려드려요.'

// A build that starts without a plan step has no plan card, and so no button to stop it: this card has one.
export function buildDirectStartCard(input: DirectStartCardInput): DigestMessage {
  const title = `바로 구현 시작: ${clip(input.repo, TITLE_LIMIT)}`
  const source = input.ticket === undefined ? sourceLink(input.threadUrl) : ''
  const where = `작업 위치: \`${input.path.replaceAll('`', "'")}\`\n브랜치: \`${input.branch.replaceAll('`', "'")}\``
  const blocks: Block[] = [
    { type: 'header', text: { type: 'plain_text', text: title } },
    ...ticketBlocks(input.ticket),
    section(escapeMrkdwn(shownPlan(input.plan))),
    context(`${where}\n${PROGRESS_HINT}`),
    {
      type: 'actions',
      block_id: `direct:${input.cardId}`,
      elements: [button('reject', input.cardId, input.itemKey, '기각 (구현 중단)', 'danger')],
    },
    ...(source === '' ? [] : [context(source)]),
  ]
  return { text: title, blocks }
}

export interface PrCardInput {
  ticket?: TicketRef
  // More to read than the report, such as what a pull request of an auto item leaves out.
  details?: readonly { heading: string; text: string }[]
  itemKey: string
  repo: string
  // The pull request, or null when the worker was told not to open one and only committed locally.
  prUrl: string | null
  // What the build reported, as the owner should read it.
  report: string
  // One line on Visual QA: that it passed, or why it was skipped.
  qa: string
  // Something the owner should look at before merging.
  notice?: string
}

function prCardBody(input: PrCardInput): { head: string; buttons: ActionElement[]; note: string } {
  if (input.prUrl === null) {
    return {
      head: '로컬 커밋만 만들었어요. PR은 열지 않는 모드예요.',
      buttons: [button('cancel', 0, input.itemKey, '폐기 (워크트리 삭제)', 'danger')],
      note: `${input.qa} 폐기하면 워크트리를 지워요. 커밋은 브랜치에 남을 수 있어요.`,
    }
  }
  return {
    head: `<${input.prUrl}|PR 열기>`,
    buttons: [
      button('merge', 0, input.itemKey, '머지', 'primary'),
      button('cancel', 0, input.itemKey, '기각', 'danger'),
    ],
    note: `${input.qa} 머지는 CI와 리뷰가 통과했을 때만 되고, 기각해도 열린 PR은 GitHub에서 직접 닫아야 해요.`,
  }
}

export function buildPrCard(input: PrCardInput): DigestMessage {
  const title = `${input.prUrl === null ? '구현 완료' : 'PR 준비됨'}: ${clip(input.repo, TITLE_LIMIT)}`
  const body = prCardBody(input)
  const blocks: Block[] = [
    { type: 'header', text: { type: 'plain_text', text: title } },
    ...ticketBlocks(input.ticket),
    section(`${body.head}\n${escapeMrkdwn(shownReport(input.report))}`),
    ...(input.details ?? []).map(({ heading, text }) => section(`*${heading}*\n${escapeMrkdwn(shownReport(text))}`)),
    { type: 'actions', block_id: `pr:${input.itemKey}`.slice(0, 255), elements: body.buttons },
    context(input.notice === undefined ? body.note : `${input.notice}\n${body.note}`),
  ]
  return { text: title, blocks }
}

export interface FailedCardInput {
  ticket?: TicketRef
  // Set when another try would end the same way, so no button is offered.
  retryCannotHelp?: boolean
  itemKey: string
  repo: string
  reason: string
  // Whether another try is still within the budget.
  canRetry: boolean
}

// A failed item is left where it is until the owner retries it; there is no way to call it off, because nothing runs.
export function buildFailedCard(input: FailedCardInput): DigestMessage {
  const title = `실패: ${clip(input.repo, TITLE_LIMIT)}`
  const blocks: Block[] = [
    { type: 'header', text: { type: 'plain_text', text: title } },
    ...ticketBlocks(input.ticket),
    section(escapeMrkdwn(fitEscaped(input.reason, SECTION_TEXT_LIMIT))),
  ]
  if (input.retryCannotHelp === true) {
    blocks.push(context('다시 시도해도 결과가 같아서 버튼이 없어요. 워크트리에서 직접 확인해 주세요.'))
  } else if (input.canRetry) {
    blocks.push({
      type: 'actions',
      block_id: `failed:${input.itemKey}`.slice(0, 255),
      elements: [button('retry', 0, input.itemKey, '다시 시도', 'primary')],
    })
  } else {
    blocks.push(context('다시 시도할 수 없어요: 재시도 횟수나 비용 한도를 다 썼어요.'))
  }
  return { text: title, blocks }
}

export interface RetagCardInput {
  // The item under way in the thread: the button names it, and the pull request link is kept with it.
  itemKey: string
  // The words of the notice, already escaped where they came from Slack.
  text: string
  // Whether the new tag carries a pull request link the owner could have reviewed.
  canReview: boolean
  // Whether the item still waits for the owner's choice, so a plan can be made from the thread as it is now.
  canPlan?: boolean
}

// The notice that the owner was tagged again in a thread whose item is under way. With a pull request link in the new
// tag, it has a button that sends that pull request to the review flow; for an item that still waits in a digest, one
// that makes its plan from the whole thread, the new tags included.
export function buildRetagCard(input: RetagCardInput): DigestMessage {
  const buttons = [
    ...(input.canPlan === true ? [button('plan', 0, input.itemKey, '이 내용으로 플랜 짜기', 'primary')] : []),
    ...(input.canReview
      ? [button('review', 0, input.itemKey, 'PR 리뷰하고 머지', input.canPlan === true ? undefined : 'primary')]
      : []),
  ]
  if (buttons.length === 0) return { text: input.text, blocks: [section(input.text)] }
  const notes = [
    ...(input.canPlan === true
      ? ['플랜은 새 태그까지 쓰레드 전체를 읽고 짜요. 구현은 플랜 카드에서 승인해야 시작돼요.']
      : []),
    ...(input.canReview ? ['리뷰하고 지적한 점을 고쳐 올린 뒤, 조건이 맞으면 머지하고 결과를 DM으로 알려드려요.'] : []),
  ]
  return {
    text: input.text,
    blocks: [
      section(input.text),
      { type: 'actions', block_id: `retag:${input.itemKey}`.slice(0, 255), elements: buttons },
      context(notes.join('\n')),
    ],
  }
}

interface ReviewReportFinding {
  id: number
  severity: string
  file: string
  line: number | null
  issue: string
  fixed: boolean
}

export interface ReviewReportInput {
  repo: string
  prUrl: string
  title: string
  // The Slack message the request came from; empty for a request typed to the bot.
  threadUrl: string
  merged: boolean
  // Why it was not merged; empty when it was.
  reason: string
  summary: string
  findings: readonly ReviewReportFinding[]
}

const MAX_SHOWN_FINDINGS = 15
const FINDING_TEXT_LIMIT = 160
const SEVERITY_LABEL: Readonly<Record<string, string>> = { blocker: '🔴', major: '🟠', minor: '🟡', nit: '⚪' }

function findingLine(finding: ReviewReportFinding): string {
  const where = finding.line === null ? finding.file : `${finding.file}:${finding.line}`
  const mark = finding.fixed ? '고침' : '안 고침'
  const label = SEVERITY_LABEL[finding.severity] ?? '🟠'
  return `${label} ${finding.id}. [${mark}] \`${clip(where, 80).replaceAll('`', "'")}\` ${clip(
    finding.issue,
    FINDING_TEXT_LIMIT,
  )}`
}

function findingsText(findings: readonly ReviewReportFinding[]): string {
  if (findings.length === 0) return '지적한 점 없음'
  const shown = findings.slice(0, MAX_SHOWN_FINDINGS).map(findingLine)
  const more = findings.length > MAX_SHOWN_FINDINGS ? [`… 외 ${findings.length - MAX_SHOWN_FINDINGS}개`] : []
  return [`지적 ${findings.length}개 (고침 ${findings.filter((f) => f.fixed).length}개)`, ...shown, ...more].join('\n')
}

// What the owner reads when a review is over: merged or stopped and why, what the review found and what was fixed,
// the pull request and where in Slack it was asked for. Everything from GitHub, the agent or Slack is escaped.
export function buildReviewReport(input: ReviewReportInput): DigestMessage {
  const verdict = input.merged ? '리뷰하고 머지했어요' : '리뷰했지만 머지하지 않았어요'
  const title = `${verdict}: ${clip(input.repo, TITLE_LIMIT)}`
  const label = input.merged ? '참고' : '멈춘 이유'
  const reason = input.reason === '' ? '' : `\n${label}: ${escapeMrkdwn(clip(input.reason, 300))}`
  const head = `<${input.prUrl}|${escapeMrkdwn(
    clip(input.title === '' ? 'PR 열기' : input.title, TITLE_LIMIT),
  )}>${reason}`
  const summary = input.summary === '' ? '' : `\n${escapeMrkdwn(clip(input.summary, 600))}`
  const where = input.threadUrl === '' ? 'Slack 위치: 없음 (DM으로 요청)' : `<${input.threadUrl}|Slack 쓰레드로 가기>`
  const blocks: Block[] = [
    { type: 'header', text: { type: 'plain_text', text: clip(title, 150) } },
    section(`${head}${summary}`),
    section(escapeMrkdwn(fitEscaped(findingsText(input.findings), SECTION_TEXT_LIMIT))),
    context(where),
  ]
  return { text: title, blocks }
}

export type ParsedItemAction =
  | { ok: true; action: ItemAction; cardId: number; itemKey: string }
  | { ok: false; error: string }

const isItemAction = (value: string): value is ItemAction => ITEM_ACTIONS.has(value)

// The value of the button is untrusted, like every part of a click: the handler checks the item it names.
export function parseItemAction(payload: unknown): ParsedItemAction {
  const first = firstAction(payload)
  if (!first.ok) return first
  const matched = matchAction(first.actionId, ACTION_PATTERN, isItemAction, 'an item action')
  if (!matched.ok) return matched
  if (typeof first.value !== 'string' || first.value === '' || first.value.length > VALUE_LIMIT) {
    return { ok: false, error: 'the button has no item' }
  }
  return { ok: true, action: matched.action, cardId: Number(matched.id), itemKey: first.value }
}

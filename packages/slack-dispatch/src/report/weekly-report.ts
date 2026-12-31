// Another program on this machine writes one report a week into a folder, and this sends it to the owner. A job that
// stopped says nothing by itself, and nobody misses a message they had forgotten about, so a week without a report is
// told as well. The two are apart on purpose: a program that did not run cannot be the one that says so.
//
// The folder holds `<YYYY-MM-DD>.json`, named after the Monday the week began on in local time, with the message in
// `text`; and `last-error.txt` when the program failed.

import type { SlackClient } from '../slack/client.ts'
import type { Store } from '../store/store.ts'
import { accessSync, constants, existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { clip, escapeMrkdwn, fitText } from '../slack/blocks.ts'
import { redact } from '../store/redact.ts'
import { hasSystemEvent, logEvent } from '../store/store.ts'

export const WEEKLY_REPORT_LOOK_MS = 10 * 60_000

// A report that is not there from this hour of the Monday on is worth a message.
const DUE_HOUR = 12
// But not at the first look: a machine that just started or woke up has a clock far past noon, and the other program
// has not had its turn yet.
const LOOKS_BEFORE_TELLING = 4
const TEXT_LIMIT = 3500
const ERROR_LIMIT = 300

const SENT = 'weekly_report_sent'
const MISSING = 'weekly_report_missing'
const UNUSABLE = 'weekly_report_unusable'

export interface WeeklyReportDeps {
  dir: string
  store: Store
  slack: Pick<SlackClient, 'openDm' | 'postMessage'>
  ownerId: string
  now: () => Date
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const mondayOf = (at: Date): Date => new Date(at.getFullYear(), at.getMonth(), at.getDate() - ((at.getDay() + 6) % 7))

// The message in the file, or null when there is no file or nothing in it that can be sent.
function readMessage(path: string): string | null {
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'))
    const text = isRecord(parsed) ? parsed.text : null
    return typeof text === 'string' && text.trim() !== '' ? text : null
  } catch {
    return null
  }
}

function fitMessage(text: string): string {
  if (text.length <= TEXT_LIMIT) return text
  // Whole lines are kept, and of a line longer than the message that would be nothing, so such a line is broken up.
  return fitText(text.replaceAll(/[^\n]{1000}/g, '$&\n'), TEXT_LIMIT)
}

// What the other program left about this week, ready to be shown, or null when it left nothing.
function lastError(dir: string, monday: Date): string | null {
  const path = join(dir, 'last-error.txt')
  try {
    // An error from a week before says nothing about this one.
    if (statSync(path).mtime < monday) return null
    const error = clip(redact(readFileSync(path, 'utf8')), ERROR_LIMIT)
    return error === '' ? null : escapeMrkdwn(error)
  } catch {
    return existsSync(path) ? 'last-error.txt를 읽지 못했어요' : null
  }
}

function canOpen(dir: string): boolean {
  try {
    accessSync(dir, constants.R_OK | constants.X_OK)
    return true
  } catch {
    return false
  }
}

function troubleText(type: string, dir: string, file: string, monday: Date): string {
  const week = `이번 주(${monday.getMonth() + 1}/${monday.getDate()})`
  const error = lastError(dir, monday)
  const why = error === null ? '' : ` 마지막 오류: ${error}`
  if (type === UNUSABLE) return `${week} 보고 파일은 있는데 보낼 글을 읽지 못했어요 (${file}).${why}`
  if (why !== '') return `${week} 보고가 아직 없어요.${why}`
  if (!canOpen(dir))
    return `${week} 보고가 없어요. WEEKLY_REPORT_DIR에 적은 폴더를 열지 못했어요 (${escapeMrkdwn(dir)}).`
  return `${week} 보고가 아직 없어요. 오류 기록도 없어서, 보고를 만드는 예약 작업이 돌지 않았을 수 있어요.`
}

// One look at the folder; the caller repeats it every WEEKLY_REPORT_LOOK_MS.
export function createWeeklyReport(deps: WeeklyReportDeps): () => Promise<void> {
  const { dir, store, slack, ownerId, now } = deps
  // What Slack took since the start. The event log holds it as well, unless the disk is full, and then this is what
  // keeps the same message from going out at every look.
  const taken = new Set<string>()
  let seen = { trouble: '', looks: 0, at: 0 }

  // By the file and not by the time it was sent: midnight, a flight and a wrong clock all move that into another week.
  const wasTold = (type: string, file: string): boolean =>
    taken.has(`${type} ${file}`) || hasSystemEvent(store, type, { file })

  const tell = async (type: string, file: string, text: string): Promise<void> => {
    await slack.postMessage({ channel: await slack.openDm(ownerId), text })
    // Only after Slack took it, so a message that failed is sent at the next look.
    taken.add(`${type} ${file}`)
    logEvent(store, { kind: 'system', type, payload: { file } })
  }

  return async () => {
    const at = now()
    const monday = mondayOf(at)
    const file = `${monday.toLocaleDateString('sv-SE')}.json` // sv-SE writes a local date as YYYY-MM-DD
    if (wasTold(SENT, file)) return
    const path = join(dir, file)
    const text = readMessage(path)
    if (text !== null) {
      await tell(SENT, file, fitMessage(text))
      return
    }
    const type = existsSync(path) ? UNUSABLE : MISSING
    const due = new Date(monday)
    due.setHours(DUE_HOUR)
    if (at < due || wasTold(type, file)) return
    const trouble = `${type} ${file}`
    // The look right after a sleep counts but does not tell: the other program woke up at the same moment.
    const slept = at.getTime() - seen.at > 2 * WEEKLY_REPORT_LOOK_MS
    seen = { trouble, looks: seen.trouble === trouble ? seen.looks + 1 : 1, at: at.getTime() }
    if (seen.looks < LOOKS_BEFORE_TELLING || slept) return
    await tell(type, file, troubleText(type, dir, file, monday))
  }
}

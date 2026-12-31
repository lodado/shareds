// Another program on this machine writes one report a week into a folder, and this sends it to the owner. A job that
// stopped says nothing by itself, and nobody misses a message they had forgotten about, so a week without a report is
// told as well. The two are apart on purpose: a program that did not run cannot be the one that says so.
//
// The folder holds `<YYYY-MM-DD>.json`, named after the Monday the week began on in local time, with the message in
// `text`; and `last-error.txt` when the program failed.

import type { SlackClient } from '../slack/client.ts'
import type { Store } from '../store/store.ts'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { clip, escapeMrkdwn, fitText } from '../slack/blocks.ts'
import { lastSystemEventAt, logEvent } from '../store/store.ts'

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

function whyMissing(dir: string, file: string, monday: Date): string {
  if (existsSync(join(dir, file))) return `파일은 있는데 보낼 글을 읽지 못했어요 (${file}).`
  const errorPath = join(dir, 'last-error.txt')
  // An error from a week before says nothing about this one.
  if (!existsSync(errorPath) || statSync(errorPath).mtime < monday) {
    return '오류 기록도 없어서, 보고를 만드는 예약 작업이 돌지 않았을 수 있어요.'
  }
  return `마지막 오류: ${escapeMrkdwn(clip(readFileSync(errorPath, 'utf8'), ERROR_LIMIT))}`
}

// One look at the folder; the caller repeats it every WEEKLY_REPORT_LOOK_MS.
export function createWeeklyReport(deps: WeeklyReportDeps): () => Promise<void> {
  const { dir, store, slack, ownerId, now } = deps
  let missed = { week: 0, looks: 0 }

  const tell = async (type: string, text: string): Promise<void> => {
    await slack.postMessage({ channel: await slack.openDm(ownerId), text })
    // Only after Slack took it, so a message that failed is sent at the next look.
    logEvent(store, { kind: 'system', type, payload: {} })
  }

  return async () => {
    const at = now()
    const monday = mondayOf(at)
    const toldThisWeek = (type: string): boolean => {
      const told = lastSystemEventAt(store, type)
      return told !== null && told >= monday
    }
    if (toldThisWeek(SENT)) return
    const file = `${monday.toLocaleDateString('sv-SE')}.json` // sv-SE writes a local date as YYYY-MM-DD
    const text = readMessage(join(dir, file))
    if (text !== null) {
      await tell(SENT, fitText(text, TEXT_LIMIT))
      return
    }
    const due = new Date(monday)
    due.setHours(DUE_HOUR)
    if (at < due || toldThisWeek(MISSING)) return
    const week = monday.getTime()
    missed = { week, looks: missed.week === week ? missed.looks + 1 : 1 }
    if (missed.looks < LOOKS_BEFORE_TELLING) return
    const day = `${monday.getMonth() + 1}/${monday.getDate()}`
    await tell(MISSING, `이번 주(${day}) 보고가 아직 없어요. ${whyMissing(dir, file, monday)}`)
  }
}

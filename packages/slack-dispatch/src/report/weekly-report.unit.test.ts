import type { Store } from '../store/store'
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { closeStore, listEvents, openStore } from '../store/store'
import { createWeeklyReport } from './weekly-report'

const OWNER = 'U_OWNER'
// 2027-01-04 is a Monday. Local time everywhere, like the program that names the files.
const monday = (hour: number, minute = 0): Date => new Date(2027, 0, 4, hour, minute)

const stores: Store[] = []
const folders: string[] = []
afterEach(() => {
  for (const store of stores.splice(0)) closeStore(store)
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true })
})

interface Rig {
  posted: { channel: string; text: string }[]
  // One look at the folder at this moment.
  lookAt: (at: Date) => Promise<void>
  // The service stops and starts again on the same store.
  restart: () => void
  put: (name: string, content: string, writtenAt?: Date) => void
  failNextPost: () => void
  recorded: () => string[]
}

function rig(): Rig {
  const dir = mkdtempSync(join(tmpdir(), 'weekly-report-'))
  folders.push(dir)
  let clock = monday(0)
  let broken = false
  const store = openStore(':memory:', { now: () => clock })
  stores.push(store)
  const posted: Rig['posted'] = []
  const start = (): (() => Promise<void>) =>
    createWeeklyReport({
      dir,
      store,
      ownerId: OWNER,
      now: () => clock,
      slack: {
        openDm: (userId) => Promise.resolve(`DM_${userId}`),
        postMessage: ({ channel, text }) => {
          if (broken) {
            broken = false
            return Promise.reject(new Error('slack is down'))
          }
          posted.push({ channel, text })
          return Promise.resolve({ channel, ts: '1.1' })
        },
      },
    })
  let look = start()
  return {
    posted,
    lookAt: async (at) => {
      clock = at
      await look()
    },
    restart: () => {
      look = start()
    },
    put: (name, content, writtenAt) => {
      writeFileSync(join(dir, name), content)
      if (writtenAt !== undefined) utimesSync(join(dir, name), writtenAt, writtenAt)
    },
    failNextPost: () => {
      broken = true
    },
    recorded: () => listEvents(store).map((event) => event.type),
  }
}

const report = (text: string): string => JSON.stringify({ text })
// The looks of an ordinary Monday: every ten minutes from the hour on.
async function looksFrom(r: Rig, hour: number, count: number): Promise<void> {
  for (let n = 0; n < count; n += 1) await r.lookAt(monday(hour, n * 10))
}

describe('createWeeklyReport as the owner whose report was written', () => {
  it('to be one DM with the text as it was written, and none at the next looks or after a restart', async () => {
    const r = rig()
    r.put('2027-01-04.json', report('*점수판*\n새 기기 12'))
    await r.lookAt(monday(9, 5))
    await r.lookAt(monday(9, 15))
    r.restart()
    await r.lookAt(monday(13))
    expect(r.posted).toStrictEqual([{ channel: `DM_${OWNER}`, text: '*점수판*\n새 기기 12' }])
    expect(r.recorded()).toStrictEqual(['weekly_report_sent'])
  })

  it('to be the file named after the Monday the week began on, up to the last minute of Sunday', async () => {
    const r = rig()
    r.put('2027-01-04.json', report('first week'))
    r.put('2027-01-11.json', report('second week'))
    await r.lookAt(new Date(2027, 0, 10, 23, 59))
    expect(r.posted.map(({ text }) => text)).toStrictEqual(['first week'])
    await r.lookAt(new Date(2027, 0, 11, 0, 0))
    expect(r.posted.map(({ text }) => text)).toStrictEqual(['first week', 'second week'])
  })

  it('to be cut after a whole line, and said to be cut, when it is too long for one message', async () => {
    const r = rig()
    r.put('2027-01-04.json', report(Array.from({length: 500}).fill('ten chars.').join('\n')))
    await r.lookAt(monday(9, 5))
    const lines = (r.posted[0]?.text ?? '').split('\n')
    expect(lines.pop()).toBe('… (이하 생략)')
    expect(new Set(lines)).toStrictEqual(new Set(['ten chars.']))
    expect(r.posted[0]?.text.length).toBeLessThanOrEqual(3500)
  })

  it('to be sent at the next look when Slack did not take it, and not recorded as sent before', async () => {
    const r = rig()
    r.put('2027-01-04.json', report('text'))
    r.failNextPost()
    await expect(r.lookAt(monday(9, 5))).rejects.toThrow('slack is down')
    expect(r.recorded()).toStrictEqual([])
    await r.lookAt(monday(9, 15))
    expect(r.posted.map(({ text }) => text)).toStrictEqual(['text'])
  })
})

describe('createWeeklyReport as the owner whose report did not come', () => {
  it('to be silence until noon, however many looks found nothing', async () => {
    const r = rig()
    await looksFrom(r, 11, 6)
    await r.lookAt(monday(11, 59))
    expect(r.posted).toStrictEqual([])
  })

  it('to be one DM at the fourth look past noon, not at the third, and no second one that week', async () => {
    const r = rig()
    await looksFrom(r, 12, 3)
    expect(r.posted).toStrictEqual([])
    await r.lookAt(monday(12, 30))
    expect(r.posted).toHaveLength(1)
    expect(r.posted[0]?.text).toContain('1/4')
    await looksFrom(r, 13, 6)
    r.restart()
    await looksFrom(r, 15, 6)
    expect(r.posted).toHaveLength(1)
    expect(r.recorded()).toStrictEqual(['weekly_report_missing'])
  })

  it('to be told again the week after, and again not before the fourth look', async () => {
    const r = rig()
    await looksFrom(r, 12, 4)
    for (let n = 0; n < 3; n += 1) await r.lookAt(new Date(2027, 0, 11, 12, n * 10))
    expect(r.posted).toHaveLength(1)
    await r.lookAt(new Date(2027, 0, 11, 12, 30))
    expect(r.posted).toHaveLength(2)
    expect(r.posted[1]?.text).toContain('1/11')
  })

  it('to be half an hour of looks for a Mac that was asleep since the morning', async () => {
    const r = rig()
    await looksFrom(r, 9, 2)
    // Opened at two: the clock is far past noon, but the other program had no chance to run yet.
    await r.lookAt(monday(14))
    r.put('2027-01-04.json', report('late but here'))
    await r.lookAt(monday(14, 10))
    expect(r.posted.map(({ text }) => text)).toStrictEqual(['late but here'])
  })

  it('to be the report as well when it comes after the owner was told', async () => {
    const r = rig()
    await looksFrom(r, 12, 4)
    r.put('2027-01-04.json', report('here after all'))
    await r.lookAt(monday(12, 40))
    expect(r.posted).toHaveLength(2)
    expect(r.posted[1]?.text).toBe('here after all')
  })

  it('to be the error the other program left this week, shown as text', async () => {
    const r = rig()
    r.put('last-error.txt', '통계 서버가 거절했습니다(401) <!channel>\n', monday(9))
    await looksFrom(r, 12, 4)
    expect(r.posted[0]?.text).toContain('마지막 오류: 통계 서버가 거절했습니다(401) &lt;!channel&gt;')
  })

  it.each([
    ['there is no error at all', undefined],
    ['the only error is from the week before', new Date(2027, 0, 3, 23, 59)],
  ])('to be told that the job may not have run when %s', async (_when, writtenAt) => {
    const r = rig()
    if (writtenAt !== undefined) r.put('last-error.txt', 'old trouble', writtenAt)
    await looksFrom(r, 12, 4)
    expect(r.posted[0]?.text).toContain('돌지 않았을 수 있어요')
    expect(r.posted[0]?.text).not.toContain('old trouble')
  })

  it.each([
    ['is not JSON', '{'],
    ['has no text', '{"week":"2027-01-04"}'],
    ['has an empty text', '{"text":" "}'],
  ])('to be told that the file cannot be used when it %s', async (_what, content) => {
    const r = rig()
    r.put('2027-01-04.json', content)
    await looksFrom(r, 12, 4)
    expect(r.posted).toHaveLength(1)
    expect(r.posted[0]?.text).toContain('파일은 있는데')
  })
})

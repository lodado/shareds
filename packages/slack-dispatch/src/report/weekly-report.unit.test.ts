import type { Store } from '../store/store'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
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
  for (const folder of folders.splice(0)) {
    // One test takes the permission away.
    if (existsSync(folder)) chmodSync(folder, 0o700)
    rmSync(folder, { recursive: true, force: true })
  }
})

interface Rig {
  dir: string
  posted: { channel: string; text: string }[]
  // One look at the folder at this moment. Slack may answer a little later than that.
  lookAt: (at: Date, answeredAt?: Date) => Promise<void>
  // The service stops and starts again on the same store.
  restart: () => void
  put: (name: string, content: string, writtenAt?: Date) => void
  failNextPost: () => void
  // The database can still be read, but nothing can be saved in it, as on a full disk.
  stopSaving: () => void
  recorded: () => string[]
}

function rig(): Rig {
  const dir = mkdtempSync(join(tmpdir(), 'weekly-report-'))
  folders.push(dir)
  let clock = monday(0)
  let answered: Date | undefined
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
          clock = answered ?? clock
          return Promise.resolve({ channel, ts: '1.1' })
        },
      },
    })
  let look = start()
  return {
    dir,
    posted,
    lookAt: async (at, answeredAt) => {
      clock = at
      answered = answeredAt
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
    stopSaving: () => {
      store.db.exec('PRAGMA query_only = ON')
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

  it('to be the text unchanged when it just fits, even as one long line', async () => {
    const r = rig()
    r.put('2027-01-04.json', report('x'.repeat(3500)))
    await r.lookAt(monday(9, 5))
    expect(r.posted[0]?.text).toBe('x'.repeat(3500))
  })

  it('to be the start of the text, said to be cut, when one line is longer than a whole message', async () => {
    const r = rig()
    r.put('2027-01-04.json', report('x'.repeat(5000)))
    await r.lookAt(monday(9, 5))
    const text = r.posted[0]?.text ?? ''
    expect(text.replaceAll('\n', '')).toMatch(/^x{3000,}… \(이하 생략\)$/)
    expect(text.length).toBeLessThanOrEqual(3500)
  })

  it('to be one DM when it cannot be saved that Slack took it', async () => {
    const r = rig()
    r.put('2027-01-04.json', report('text'))
    r.stopSaving()
    await expect(r.lookAt(monday(9, 5))).rejects.toThrow('readonly')
    await r.lookAt(monday(9, 15))
    expect(r.posted).toHaveLength(1)
  })

  it('to be the next report too when Slack took the one of Sunday night after midnight', async () => {
    const r = rig()
    r.put('2027-01-04.json', report('first week'))
    r.put('2027-01-11.json', report('second week'))
    await r.lookAt(new Date(2027, 0, 10, 23, 59, 58), new Date(2027, 0, 11, 0, 0, 1))
    await r.lookAt(new Date(2027, 0, 11, 9, 5))
    expect(r.posted.map(({ text }) => text)).toStrictEqual(['first week', 'second week'])
  })

  it('to be no second copy when it is Sunday again, as after a flight west', async () => {
    const r = rig()
    r.put('2026-12-28.json', report('first week'))
    r.put('2027-01-04.json', report('second week'))
    await r.lookAt(new Date(2026, 11, 28, 9, 5))
    // Nine on Monday where it was sent is still Sunday afternoon where the machine is started again.
    await r.lookAt(monday(9, 5), new Date(2027, 0, 3, 16, 5))
    r.restart()
    await r.lookAt(new Date(2027, 0, 3, 16, 15))
    await r.lookAt(monday(0, 5))
    expect(r.posted.map(({ text }) => text)).toStrictEqual(['first week', 'second week'])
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

  it('to be told not at the look right after a sleep, but at the one after it', async () => {
    const r = rig()
    await looksFrom(r, 12, 3)
    // Asleep until six, and both programs wake up at the same moment.
    await r.lookAt(monday(18))
    expect(r.posted).toStrictEqual([])
    await r.lookAt(monday(18, 10))
    expect(r.posted).toHaveLength(1)
  })

  it('to be told at the next look when Slack did not take it, and not recorded as told before', async () => {
    const r = rig()
    await looksFrom(r, 12, 3)
    r.failNextPost()
    await expect(r.lookAt(monday(12, 30))).rejects.toThrow('slack is down')
    expect(r.recorded()).toStrictEqual([])
    await r.lookAt(monday(12, 40))
    expect(r.recorded()).toStrictEqual(['weekly_report_missing'])
  })

  it('to be told although the clock once ran months ahead', async () => {
    const r = rig()
    for (let n = 0; n < 4; n += 1) await r.lookAt(new Date(2027, 2, 1, 12, n * 10))
    await looksFrom(r, 12, 4)
    expect(r.posted).toHaveLength(2)
    expect(r.posted[1]?.text).toContain('1/4')
  })

  it('to be told of a file that cannot be used as well, once, when it comes after that', async () => {
    const r = rig()
    await looksFrom(r, 12, 4)
    r.put('2027-01-04.json', '{')
    await looksFrom(r, 13, 3)
    expect(r.posted).toHaveLength(1)
    await r.lookAt(monday(13, 30))
    expect(r.posted).toHaveLength(2)
    expect(r.posted[1]?.text).toContain('파일은 있는데')
    await looksFrom(r, 14, 6)
    expect(r.posted).toHaveLength(2)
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

  it('to be the error cut short, with a token taken out before the cut', async () => {
    // Built at run time, so no token-shaped literal sits in the source.
    const token = ['ghp', 'a1'.repeat(18)].join('_')
    const r = rig()
    r.put('last-error.txt', `${'x'.repeat(280)} ${token} ${'y'.repeat(2000)}`, monday(9))
    await looksFrom(r, 12, 4)
    const [, error] = (r.posted[0]?.text ?? '').split('마지막 오류: ')
    expect(error).toBe(`${'x'.repeat(280)} [REDACTED] yyyyyyy…`)
    expect(error).toHaveLength(300)
  })

  it('to be told all the same when the error cannot be read', async () => {
    const r = rig()
    const path = join(r.dir, 'last-error.txt')
    mkdirSync(path)
    utimesSync(path, monday(9), monday(9))
    await looksFrom(r, 12, 4)
    expect(r.posted).toHaveLength(1)
    expect(r.posted[0]?.text).toContain('last-error.txt를 읽지 못했어요')
  })

  it.each([
    ['there is no error at all', null, monday(9)],
    ['the only error is from the week before', 'old trouble', new Date(2027, 0, 3, 23, 59)],
    ['the error is blank', ' \n', monday(9)],
  ])('to be told that the job may not have run when %s', async (_when, error, writtenAt) => {
    const r = rig()
    if (error !== null) r.put('last-error.txt', error, writtenAt)
    await looksFrom(r, 12, 4)
    expect(r.posted[0]?.text).toContain('돌지 않았을 수 있어요')
    expect(r.posted[0]?.text).not.toContain('마지막 오류')
  })

  it.each([
    ['is not there', (dir: string) => rmSync(dir, { recursive: true })],
    ['cannot be opened', (dir: string) => chmodSync(dir, 0o600)],
  ])('to be told to look at the setting when the folder %s', async (_what, spoil) => {
    const r = rig()
    r.put('2027-01-04.json', report('out of reach'))
    spoil(r.dir)
    await looksFrom(r, 12, 4)
    expect(r.posted).toHaveLength(1)
    expect(r.posted[0]?.text).toContain(`WEEKLY_REPORT_DIR에 적은 폴더를 열지 못했어요 (${r.dir})`)
  })

  it.each([
    ['is not JSON', '{'],
    ['has no text', '{"week":"2027-01-04"}'],
    ['has an empty text', '{"text":" "}'],
  ])('to be told that the file cannot be used when it %s', async (_what, content) => {
    const r = rig()
    r.put('2027-01-04.json', content)
    r.put('last-error.txt', 'the disk is full', monday(9))
    await looksFrom(r, 12, 4)
    expect(r.posted).toHaveLength(1)
    expect(r.posted[0]?.text).toContain('파일은 있는데')
    expect(r.posted[0]?.text).toContain('마지막 오류: the disk is full')
  })
})

import type { Run } from '../exec/exec'
import { describe, expect, it } from 'vitest'
import { publishShots, shotTable } from './shots'

function fakeGit(remote = 'https://github.com/acme/web-app.git') {
  const calls: { args: string; input?: string }[] = []
  let blobs = 0
  const run: Run = (_file, args, options) => {
    const line = args.join(' ')
    calls.push({ args: line, ...(options?.input === undefined ? {} : { input: options.input }) })
    if (line.includes('hash-object')) blobs += 1
    const answers = { 'hash-object': `blob${blobs}`, mktree: 'tree1', 'commit-tree': 'commit1', 'get-url': remote }
    const stdout = Object.entries(answers).find(([command]) => line.includes(command))?.[1] ?? ''
    return Promise.resolve({ stdout, stderr: '' })
  }
  return { run, calls }
}

const FILES = ['/qa/02-저장 실패.png', '/qa/01-목록|<열기>.png', '/qa/01-목록|<열기>.mockup.png']

describe('publishShots as the screenshots of a pull request', () => {
  it('to push them in step order to a branch of their own, under names that are only numbers', async () => {
    const { run, calls } = fakeGit()
    const steps = await publishShots(run, { worktreePath: '/wt', branch: 'lodado/fix', files: FILES })
    expect(calls.find((call) => call.args.includes('mktree'))?.input).toBe(
      '100644 blob blob1\t01.png\n100644 blob blob2\t01.mockup.png\n100644 blob blob3\t02.png\n',
    )
    expect(calls.at(-1)?.args).toContain('push origin +commit1:refs/heads/qa-shots/lodado/fix')
    expect(steps).toStrictEqual([
      {
        title: '목록 열기',
        image: 'https://github.com/acme/web-app/blob/commit1/01.png?raw=true',
        mockup: 'https://github.com/acme/web-app/blob/commit1/01.mockup.png?raw=true',
      },
      { title: '저장 실패', image: 'https://github.com/acme/web-app/blob/commit1/02.png?raw=true' },
    ])
  })

  it('to read a repository address written for SSH', async () => {
    const { run } = fakeGit('git@github.com:acme/web-app.git')
    const [step] = await publishShots(run, { worktreePath: '/wt', branch: 'b', files: ['/qa/a.png'] })
    expect(step?.image).toBe('https://github.com/acme/web-app/blob/commit1/01.png?raw=true')
  })
})

describe('shotTable as the flow in a pull request', () => {
  it('to be one numbered row per step, the screen beside the mockup', () => {
    const table = shotTable([
      { title: '목록', image: 'https://x/1', mockup: 'https://x/2' },
      { title: '', image: 'https://x/3' },
    ])
    expect(table).toContain('| 1 목록 | <img src="https://x/1" width="360"> | <img src="https://x/2" width="360"> |')
    expect(table).toContain('| 2 | <img src="https://x/3" width="360"> | 없음 |')
  })
})

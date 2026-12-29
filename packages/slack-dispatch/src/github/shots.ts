// The screenshots of a change, shown in its pull request as the flow they were taken in. GitHub has no way to attach
// a picture through its API, so they are pushed to a branch of their own that holds nothing else and no history.

import type { Run } from '../exec/exec.ts'
import { basename } from 'node:path'
import { NO_HOOKS } from './github.ts'

export interface Step {
  title: string
  image: string
  mockup?: string
}

const MOCKUP = /\.mockup\.png$/i
const REPOSITORY = /github\.com[:/]([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/
const PUSH_TIMEOUT_MS = 180_000

// The file name is written by an agent: only letters, digits and plain punctuation reach the pull request.
const titleOf = (name: string): string =>
  name
    .replace(/\.png$/i, '')
    .replace(/^\d+[-_ ]*/, '')
    .replaceAll(/[^\p{L}\p{N} ._-]+/gu, ' ')
    .trim()
    .slice(0, 60)

export async function publishShots(
  run: Run,
  input: { worktreePath: string; branch: string; files: readonly string[] },
): Promise<Step[]> {
  const git = async (args: readonly string[], stdin?: string): Promise<string> => {
    const { stdout } = await run('git', ['-C', input.worktreePath, ...args], {
      timeoutMs: PUSH_TIMEOUT_MS,
      env: NO_HOOKS,
      ...(stdin === undefined ? {} : { input: stdin }),
    })
    return stdout.trim()
  }
  const byName = new Map(input.files.map((file) => [basename(file), file]))
  const screens = [...byName.keys()].filter((name) => !MOCKUP.test(name)).sort((a, b) => a.localeCompare(b))
  const entries: string[] = []
  const steps: { title: string; image: string; mockup?: string }[] = []
  const add = async (file: string, as: string): Promise<string> => {
    entries.push(`100644 blob ${await git(['hash-object', '-w', '--', file])}\t${as}\n`)
    return as
  }
  for (const [index, name] of screens.entries()) {
    const number = String(index + 1).padStart(2, '0')
    const image = await add(byName.get(name) ?? '', `${number}.png`)
    const mockupFile = byName.get(name.replace(/\.png$/i, '.mockup.png'))
    const mockup = mockupFile === undefined ? undefined : await add(mockupFile, `${number}.mockup.png`)
    steps.push({ title: titleOf(name), image, ...(mockup === undefined ? {} : { mockup }) })
  }
  const [, owner, repo] = REPOSITORY.exec(await git(['remote', 'get-url', 'origin'])) ?? []
  if (owner === undefined || repo === undefined) throw new Error('origin is not a GitHub repository')
  const tree = await git(['mktree'], entries.join(''))
  const commit = await git(['commit-tree', tree, '-m', `screenshots of ${input.branch}`])
  // The branch is this service's own; a later try replaces what an earlier one put there.
  await git(['push', 'origin', `+${commit}:refs/heads/qa-shots/${input.branch}`])
  const url = (name: string): string => `https://github.com/${owner}/${repo}/blob/${commit}/${name}?raw=true`
  return steps.map(({ title, image, mockup }) => ({
    title,
    image: url(image),
    ...(mockup === undefined ? {} : { mockup: url(mockup) }),
  }))
}

const picture = (url: string): string => `<img src="${url}" width="360">`

export function shotTable(steps: readonly Step[]): string {
  const rows = steps.map(
    ({ title, image, mockup }, index) =>
      `| ${[String(index + 1), title].filter(Boolean).join(' ')} | ${picture(image)} | ${
        mockup === undefined ? '없음' : picture(mockup)
      } |`,
  )
  return ['## 화면 흐름', '', '| 단계 | 구현 | 목업 |', '| --- | --- | --- |', ...rows].join('\n')
}

import type { Run } from '../exec/exec.ts'
// The screenshots of a change, shown in its pull request as the flow they were taken in. GitHub has no way to attach
// a picture through its API, so they are pushed to a branch of their own that holds nothing else and no history.

import { Buffer } from 'node:buffer'
import { lstatSync, readFileSync } from 'node:fs'
import { basename } from 'node:path'
import { redact } from '../store/redact.ts'
import { NO_HOOKS } from './github.ts'

export interface Step {
  title: string
  image: string
  mockup?: string
}

const MOCKUP = /\.mockup\.png$/i
const REPOSITORY = /github\.com[:/]([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/
const PUSH_TIMEOUT_MS = 180_000
export const MAX_STEPS = 12
const MAX_SHOT_BYTES = 8 * 1024 * 1024
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

// The files come from a spec an agent wrote: a link would publish whatever it points at.
function isPicture(file: string): boolean {
  const info = lstatSync(file)
  if (!info.isFile() || info.size > MAX_SHOT_BYTES) return false
  return readFileSync(file).subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)
}

// The screens of the first steps and their mockups; a pair is never split.
export function stepsOf(files: readonly string[]): { screen: string; mockup?: string }[] {
  const byName = new Map(files.map((file) => [basename(file), file]))
  const names = [...byName.keys()].filter((name) => !MOCKUP.test(name)).sort((a, b) => a.localeCompare(b))
  return names.map((name) => {
    const mockup = byName.get(name.replace(/\.png$/i, '.mockup.png'))
    return { screen: byName.get(name) ?? '', ...(mockup === undefined ? {} : { mockup }) }
  })
}

// The file name is written by an agent: only letters, digits and plain punctuation reach the pull request.
const titleOf = (name: string): string =>
  redact(name.replace(/\.png$/i, '').replace(/^\d+[-_ ]*/, ''))
    .replaceAll(/[^\p{L}\p{N} _-]+/gu, ' ')
    .trim()
    .slice(0, 60)

export async function publishShots(
  run: Run,
  input: {
    worktreePath: string
    branch: string
    files: readonly string[]
    signal?: AbortSignal
    // Throws when the owner has called the item off.
    beforePush?: () => void
  },
): Promise<{ steps: Step[]; omitted: number }> {
  const git = async (args: readonly string[], stdin?: string): Promise<string> => {
    const { stdout } = await run('git', ['-C', input.worktreePath, ...args], {
      timeoutMs: PUSH_TIMEOUT_MS,
      env: NO_HOOKS,
      ...(input.signal === undefined ? {} : { signal: input.signal }),
      ...(stdin === undefined ? {} : { input: stdin }),
    })
    return stdout.trim()
  }
  const all = stepsOf(input.files).filter(({ screen }) => isPicture(screen))
  const entries: string[] = []
  const steps: { title: string; image: string; mockup?: string }[] = []
  const add = async (file: string, as: string): Promise<string> => {
    entries.push(`100644 blob ${await git(['hash-object', '-w', '--no-filters', '--', file])}\t${as}\n`)
    return as
  }
  for (const [index, { screen, mockup }] of all.slice(0, MAX_STEPS).entries()) {
    const number = String(index + 1).padStart(2, '0')
    const image = await add(screen, `${number}.png`)
    const beside = mockup !== undefined && isPicture(mockup) ? await add(mockup, `${number}.mockup.png`) : undefined
    steps.push({ title: titleOf(basename(screen)), image, ...(beside === undefined ? {} : { mockup: beside }) })
  }
  if (steps.length === 0) throw new Error('no screenshot is a PNG file')
  const [, owner, repo] = REPOSITORY.exec(await git(['remote', 'get-url', 'origin'])) ?? []
  if (owner === undefined || repo === undefined) throw new Error('origin is not a GitHub repository')
  const tree = await git(['mktree'], entries.join(''))
  const commit = await git(['commit-tree', tree, '-m', `screenshots of ${input.branch}`])
  input.beforePush?.()
  // The branch is this service's own; a later try replaces what an earlier one put there.
  await git(['push', 'origin', `+${commit}:refs/heads/qa-shots/${input.branch}`])
  const url = (name: string): string => `https://github.com/${owner}/${repo}/blob/${commit}/${name}?raw=true`
  const published = steps.map(({ title, image, mockup }) => ({
    title,
    image: url(image),
    ...(mockup === undefined ? {} : { mockup: url(mockup) }),
  }))
  return { steps: published, omitted: all.length - published.length }
}

const picture = (url: string): string => `<img src="${url}" width="360">`

export function shotTable(steps: readonly Step[], notes: { omitted?: number; mockupExpected?: boolean } = {}): string {
  const rows = steps.map(
    ({ title, image, mockup }, index) =>
      `| ${[String(index + 1), title].filter(Boolean).join(' ')} | ${picture(image)} | ${
        mockup === undefined ? '없음' : picture(mockup)
      } |`,
  )
  const after = [
    ...((notes.omitted ?? 0) > 0 ? [`${notes.omitted}단계는 표에서 뺐어요.`] : []),
    ...(notes.mockupExpected === true && steps.every((step) => step.mockup === undefined)
      ? ['목업 화면은 찍지 못했어요.']
      : []),
  ]
  return [
    '## 화면 흐름',
    '',
    '| 단계 | 구현 | 목업 |',
    '| --- | --- | --- |',
    ...rows,
    ...after.flatMap((line) => ['', line]),
  ].join('\n')
}

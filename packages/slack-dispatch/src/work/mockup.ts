// The design mockup of a repository, laid into the worktree so a build can read it and photograph it beside its own
// screens. It is a copy of the mockup repository's default branch, never part of a commit.

import type { Run } from '../exec/exec.ts'
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'

export const MOCKUP_FOLDER = '.dispatch-mockup'
const TIMEOUT_MS = 180_000

export async function prepareMockup(run: Run, mockupRepo: string, worktreePath: string): Promise<void> {
  const git = async (repo: string, args: readonly string[]): Promise<string> =>
    (await run('git', ['-C', repo, ...args], { timeoutMs: TIMEOUT_MS })).stdout.trim()
  await git(mockupRepo, ['fetch', 'origin'])
  const exclude = await git(worktreePath, ['rev-parse', '--path-format=absolute', '--git-path', 'info/exclude'])
  const known = existsSync(exclude) ? readFileSync(exclude, 'utf8') : ''
  if (!known.split('\n').includes(`${MOCKUP_FOLDER}/`)) {
    mkdirSync(dirname(exclude), { recursive: true })
    appendFileSync(exclude, `\n${MOCKUP_FOLDER}/\n`)
  }
  const folder = join(worktreePath, MOCKUP_FOLDER)
  rmSync(folder, { recursive: true, force: true })
  mkdirSync(folder, { recursive: true })
  const archive = `${folder}.tar`
  try {
    await git(mockupRepo, ['archive', '--format=tar', `--output=${archive}`, 'origin/HEAD'])
    await run('tar', ['-xf', archive, '-C', folder], { timeoutMs: TIMEOUT_MS })
  } finally {
    rmSync(archive, { force: true })
  }
}

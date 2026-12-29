import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { run } from '../exec/exec'
import { prepareMockup } from './mockup'

const folder = () => mkdtempSync(join(tmpdir(), 'mockup-'))
const git = async (cwd: string, ...args: string[]): Promise<string> =>
  (await run('git', ['-C', cwd, '-c', 'user.email=a@b.c', '-c', 'user.name=a', ...args])).stdout

describe('prepareMockup as the design mockup beside a build', () => {
  it('to be the files of the mockup default branch, unseen by git, and the same when laid again', async () => {
    const origin = folder()
    await git(origin, 'init', '-q', '-b', 'main')
    writeFileSync(join(origin, 'index.html'), '<h1>mockup</h1>')
    await git(origin, 'add', '.')
    await git(origin, 'commit', '-qm', 'mockup')
    const clone = folder()
    await git(clone, 'clone', '-q', origin, '.')
    const work = folder()
    await git(work, 'init', '-q')
    await prepareMockup(run, clone, work)
    await prepareMockup(run, clone, work)
    expect(readFileSync(join(work, '.dispatch-mockup/index.html'), 'utf8')).toBe('<h1>mockup</h1>')
    expect(await git(work, 'status', '--porcelain')).toBe('')
  })
})

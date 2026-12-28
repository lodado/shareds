// Runs the "tagged again about a ticket" check once for a message that was already seen, with the real settings and the
// service's store; the running service picks the item up. Prints only what it did.
//   pnpm --filter @lodado/slack-dispatch retag "<slack permalink>"

import process from 'node:process'
import { loadConfig, loadJiraSettings, loadTokens } from '../src/config/config.ts'
import { run } from '../src/exec/exec.ts'
import { createJiraIssueTracker } from '../src/infra/jira.ts'
import { createSqliteItemRepository } from '../src/infra/sqlite-item-repository.ts'
import { recheckLinked } from '../src/ingest/ingest.ts'
import { listRepos } from '../src/orca/repos.ts'
import { createSlackClient } from '../src/slack/client.ts'
import { redact } from '../src/store/redact.ts'
import { closeStore, openStore } from '../src/store/store.ts'
import { createTagRecheck } from '../src/usecases/ingest-issues.ts'

const link = process.argv[2]

async function retag(permalink: string): Promise<string> {
  const config = loadConfig(process.env)
  const jira = await loadJiraSettings(process.env, run)
  if (jira === null) throw new Error('Jira is not configured')
  const slack = createSlackClient(await loadTokens(process.env, run))
  const ownerId = config.ownerId ?? (await slack.authUserId())
  const repos = (await listRepos(run)).map((repo) => repo.name)
  const store = openStore(config.dbPath)
  try {
    const recheck = createTagRecheck({
      tracker: createJiraIssueTracker(jira, { extraJql: jira.extraJql }),
      items: createSqliteItemRepository(store),
      knownRepos: () => repos,
      slackUsers: config.jiraAutoSlackUsers,
      reporters: config.jiraAutoReporters,
      repo: config.jiraAutoRepo,
      maxPerDay: config.jiraAutoMaxPerDay,
      now: () => new Date(),
    })
    const result = await recheckLinked({ slack, ownerId, recheck: recheck.run }, permalink)
    if (result.kind === 'refused') return `refused: ${result.reason}`
    return `${result.kind === 'made' ? 'made' : 'already made'}: ${result.itemKey}`
  } finally {
    closeStore(store)
  }
}

if (link === undefined) {
  process.stderr.write('usage: retag <slack permalink>\n')
  process.exit(1)
}
try {
  process.stdout.write(`${await retag(link)}\n`)
} catch (error) {
  process.stderr.write(`retag failed: ${redact(error instanceof Error ? error.message : String(error))}\n`)
  process.exit(1)
}

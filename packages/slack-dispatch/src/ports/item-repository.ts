// The port the work-intake use cases store items through. It speaks in the domain's words (a source, a repo, a
// triage), not in tables; the SQLite adapter in infra/sqlite-item-repository.ts is the one real implementation.

import type { ItemMeta } from '../store/store.ts'

interface NewIntakeItem {
  // Where the work came from, such as `jira:PROJ-123`. One source may become several items, one per repo.
  sourceKey: string
  repo: string
  meta: ItemMeta
}

interface IntakeLog {
  itemKey?: string
  type: string
  payload: Record<string, unknown>
}

export interface ItemRepositoryPort {
  // Whether any item was already made from this source.
  isKnown: (sourceKey: string) => boolean
  // The items of this source and of the later ones made from it (`<sourceKey>:<tag ts>`).
  itemsOfSource: (sourceKey: string) => { sourceKey: string; stage: string; createdAt: string }[]
  // Declines the items of this source itself that still wait for the owner: another item took the same work over.
  closeWaiting: (sourceKey: string) => void
  // Makes the item and records the triage in one step. Returns the new item's key.
  // `confident` lets the item go on to its plan without waiting for the owner.
  createTriaged: (item: NewIntakeItem, triage: { handled: boolean; confident?: boolean }) => string
  // How many auto items were made at or after this moment.
  autoItemsSince: (since: Date) => number
  // The auto items still under way whose Slack message is not known yet.
  autoItemsWithoutSlack: () => { itemKey: string; issueKey: string }[]
  setSlackAddress: (itemKey: string, address: { slackThread: string; slackTs: string; slackUrl?: string }) => void
  log: (entry: IntakeLog) => void
  // Runs `work`, which must not wait for anything, as one write: all of it is kept or none, and nobody writes between.
  atomically: <T>(work: () => T) => T
}

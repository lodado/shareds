// ItemRepositoryPort on the SQLite store. Items from an outside source are made as mentions: work somebody else asked
// for, which waits for the owner's approval in a digest, the same as a Slack mention.

import type { Stage } from '../machine/machine.ts'
import type { ItemRepositoryPort } from '../ports/item-repository.ts'
import type { Store } from '../store/store.ts'
import {
  applyEvent,
  countAutoItemsSince,
  createItems,
  itemKeyOf,
  itemsOfThread,
  listAutoItems,
  logEvent,
  setAutoMeta,
} from '../store/store.ts'

const FINISHED: ReadonlySet<Stage> = new Set(['merged', 'skipped', 'declined'])

export function createSqliteItemRepository(store: Store): ItemRepositoryPort {
  return {
    isKnown: (sourceKey) => itemsOfThread(store, sourceKey).length > 0,
    // Both steps take their own transaction, as the Slack intake does; a crash between them leaves an `ingested` item
    // that the next pass sees as known, the same as for a mention.
    createTriaged: (item, triage) => {
      createItems(store, item.sourceKey, [item.repo], { source: 'mention', meta: { [item.repo]: item.meta } })
      const key = itemKeyOf(item.sourceKey, item.repo)
      // Policy: outside work waits for the owner's approval unless the owner chose beforehand to skip it (auto items).
      applyEvent(store, key, { type: 'triage', handled: triage.handled, confident: triage.confident === true })
      return key
    },
    autoItemsSince: (since) => countAutoItemsSince(store, since),
    autoItemsWithoutSlack: () =>
      listAutoItems(store).flatMap((item) => {
        const { auto } = item.meta
        if (auto === undefined || auto.slackTs !== undefined || FINISHED.has(item.stage)) return []
        return [{ itemKey: item.key, issueKey: auto.issueKey }]
      }),
    setSlackAddress: (itemKey, address) => {
      setAutoMeta(store, itemKey, address)
    },
    log: (entry) => {
      logEvent(store, {
        ...(entry.itemKey === undefined ? {} : { itemKey: entry.itemKey }),
        kind: entry.itemKey === undefined ? 'system' : 'inbound',
        type: entry.type,
        payload: entry.payload,
      })
    },
  }
}

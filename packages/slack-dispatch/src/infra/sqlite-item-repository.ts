// ItemRepositoryPort on the SQLite store. Items from an outside source are made as mentions: work somebody else asked
// for, which waits for the owner's approval in a digest, the same as a Slack mention.

import type { Stage } from '../machine/machine.ts'
import type { ItemRepositoryPort } from '../ports/item-repository.ts'
import type { Store } from '../store/store.ts'
import {
  applyEvent,
  closeTaggedTwins,
  countAutoItemsSince,
  createItems,
  inTransaction,
  itemKeyOf,
  itemsOfSlackThread,
  listAutoItems,
  logEvent,
  setAutoMeta,
} from '../store/store.ts'

// The stages an auto item is in before its pull request.
const BEFORE_PR: ReadonlySet<Stage> = new Set(['ingested', 'notified', 'planning', 'planned', 'implementing'])

export function createSqliteItemRepository(store: Store): ItemRepositoryPort {
  return {
    isKnown: (sourceKey) => itemsOfSlackThread(store, sourceKey).length > 0,
    itemsOfSource: (sourceKey) =>
      itemsOfSlackThread(store, sourceKey).map(({ threadKey, stage, createdAt }) => ({
        sourceKey: threadKey,
        stage,
        createdAt,
      })),
    atomically: (work) => inTransaction(store, work),
    closeWaiting: (sourceKey) => {
      for (const { key, threadKey, stage } of itemsOfSlackThread(store, sourceKey)) {
        if (threadKey !== sourceKey || stage !== 'notified') continue
        applyEvent(store, key, { type: 'reject', owner: true })
        logEvent(store, { itemKey: key, kind: 'system', type: 'auto_duplicate_closed', payload: { sourceKey } })
      }
    },
    // On its own each step takes its own transaction, as the Slack intake does; a crash between them leaves an
    // `ingested` item that the next pass sees as known, the same as for a mention. A recheck wraps both in one.
    createTriaged: (item, triage) => {
      createItems(store, item.sourceKey, [item.repo], { source: 'mention', meta: { [item.repo]: item.meta } })
      const key = itemKeyOf(item.sourceKey, item.repo)
      // Policy: outside work waits for the owner's approval unless the owner chose beforehand to skip it (auto items).
      applyEvent(store, key, { type: 'triage', handled: triage.handled, confident: triage.confident === true })
      const { slackThread, slackTs } = item.meta.auto ?? {}
      if (slackThread !== undefined && slackTs !== undefined) closeTaggedTwins(store, { slackThread, slackTs })
      return key
    },
    autoItemsSince: (since) => countAutoItemsSince(store, since),
    autoItemsWithoutSlack: () =>
      listAutoItems(store).flatMap((item) => {
        const { auto } = item.meta
        if (auto === undefined || auto.slackTs !== undefined || !BEFORE_PR.has(item.stage)) return []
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

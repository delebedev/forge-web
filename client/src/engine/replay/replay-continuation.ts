import { localStore, type PageStorage } from '@shared/browser-storage'

/** A position in a replay journal: its last event, and how many batches and responses it holds. */
export interface ReplayBase {
  seq: number
  batches: number
  responses: number
}

/**
 * Where a match's upload stands on the server, kept beyond the page: `acked`, the prefix the
 * server acknowledged (none: nothing); `pending`, the prefixes requests in flight commit if they
 * arrived, newest first.
 */
export interface DeliveryRecord {
  acked?: ReplayBase
  pending?: ReplayBase[]
}

export interface DeliveryRecords {
  read(matchId: string): DeliveryRecord | null
  write(matchId: string, record: DeliveryRecord): void
}

export const ZERO_BASE: ReplayBase = { seq: 0, batches: 0, responses: 0 }

/** `base` moved by `by`, or back by it when `sign` is -1. */
export const offsetBase = (base: ReplayBase, by: ReplayBase, sign = 1): ReplayBase => ({
  seq: base.seq + sign * by.seq,
  batches: base.batches + sign * by.batches,
  responses: base.responses + sign * by.responses,
})
const KEY = 'forgeweb:replay-delivery'
/** A tab plays one match at a time; a few cover reloads and a match the next one replaced. */
const MAX_RECORDS = 8

function isBase(value: unknown): value is ReplayBase {
  const base = value as ReplayBase | null
  return (
    typeof base === 'object' &&
    base !== null &&
    [base.seq, base.batches, base.responses].every((n) => Number.isSafeInteger(n) && n >= 0)
  )
}

/** Delivery records of the most recent few matches in `storage`, newest last. */
export function storedDeliveryRecords(storage: PageStorage = localStore): DeliveryRecords {
  const load = (): [string, DeliveryRecord][] => {
    try {
      const parsed: unknown = JSON.parse(storage.getItem(KEY) ?? '[]')
      return Array.isArray(parsed)
        ? parsed.filter(
            (entry): entry is [string, DeliveryRecord] =>
              Array.isArray(entry) && typeof entry[0] === 'string',
          )
        : []
    } catch {
      return []
    }
  }
  return {
    read(matchId) {
      const record = load().find(([id]) => id === matchId)?.[1]
      return record
        ? {
            ...(isBase(record.acked) ? { acked: record.acked } : {}),
            pending: Array.isArray(record.pending) ? record.pending.filter(isBase) : [],
          }
        : null
    },
    write(matchId, record) {
      const entries = load().filter(([id]) => id !== matchId)
      entries.push([matchId, record])
      storage.setItem(KEY, JSON.stringify(entries.slice(-MAX_RECORDS)))
    },
  }
}

export const deliveryRecords = storedDeliveryRecords()

const same = (a: ReplayBase, b: ReplayBase) =>
  a.seq === b.seq && a.batches === b.batches && a.responses === b.responses

/**
 * Where the stored journal may end, most likely first: what requests in flight committed, else
 * the acknowledged prefix. Empty when the tab knows nothing of the match's journal.
 */
export function storedBases(record: DeliveryRecord | null): ReplayBase[] {
  if (!record) {
    return []
  }
  const bases = [...(record.pending ?? []), record.acked ?? ZERO_BASE]
  return bases.filter((base, index) => bases.findIndex((other) => same(other, base)) === index)
}

/**
 * The record while a request that would end the journal at `pending` is in flight. Ends the tab
 * has not confirmed stay: an earlier page's request may still be the one that arrived.
 */
export function inFlight(known: DeliveryRecord, pending: ReplayBase): DeliveryRecord {
  const earlier = (known.pending ?? []).filter((base) => !same(base, pending))
  return { ...known, pending: [pending, ...earlier].slice(0, 4) }
}

import { afterEach, beforeEach, expect, it } from 'bun:test'
import { pastedDeckId } from '@shared/cards/pasted-deck-id'
import {
  IndexedDbSavedMatches,
  SAVED_MATCH_TTL_MS,
  SavedMatchReplaced,
  type SavedMatchMeta,
} from './saved-match'

/** The part of IndexedDB the saved match uses, with connections the test can close as a browser does. */
class FakeIndexedDb {
  readonly stores = new Map<string, Map<string, unknown>>()
  readonly connections: { closed: boolean }[] = []
  /** Transactions to fail with this error name before the next one works. */
  failures: string[] = []

  open() {
    const connection = {
      closed: false,
      createObjectStore: (name: string) => this.stores.set(name, new Map()),
      close: () => {
        connection.closed = true
      },
      transaction: () => {
        if (connection.closed) {
          throw new DOMException('The database connection is closing.', 'InvalidStateError')
        }
        const failure = this.failures.shift()
        if (failure) {
          throw new DOMException('Internal error.', failure)
        }
        const tx = { objectStore: (name: string) => this.store(name) } as Record<string, unknown>
        setTimeout(() => (tx['oncomplete'] as (() => void) | undefined)?.(), 5)
        return tx
      },
    }
    this.connections.push(connection)
    const req = this.request(connection)
    if (this.stores.size === 0) {
      queueMicrotask(() => (req['onupgradeneeded'] as (() => void) | undefined)?.())
    }
    return req
  }

  closeConnections() {
    this.connections.forEach((connection) => (connection.closed = true))
  }

  private request(result: unknown): Record<string, unknown> {
    const req: Record<string, unknown> = { result }
    setTimeout(() => (req['onsuccess'] as (() => void) | undefined)?.(), 0)
    return req
  }

  private store(name: string) {
    const rows = this.stores.get(name)!
    return {
      get: (key: unknown) => this.request(rows.get(JSON.stringify(key))),
      getAll: () => this.request([...rows.values()]),
      put: (value: unknown, key: unknown) => rows.set(JSON.stringify(key), structuredClone(value)),
      delete: (key: unknown) => rows.delete(JSON.stringify(key)),
      clear: () => rows.clear(),
    }
  }
}

const meta = (attemptId: string): SavedMatchMeta => ({
  attemptId,
  config: { execution: 'browser', attemptId, matchId: `match-${attemptId}` },
  startedAt: SAVED_MATCH_TTL_MS,
  savedAt: SAVED_MATCH_TTL_MS,
  turn: 1,
  checkpoint: null,
})
const bytes = (value: number) => new Uint8Array([value])

const globals = globalThis as { indexedDB?: unknown; IDBKeyRange?: unknown }
const previous = { indexedDB: globals.indexedDB, IDBKeyRange: globals.IDBKeyRange }
let db: FakeIndexedDb
let saved: IndexedDbSavedMatches

beforeEach(() => {
  db = new FakeIndexedDb()
  globals.indexedDB = db
  globals.IDBKeyRange = { bound: () => null }
  saved = new IndexedDbSavedMatches()
})
afterEach(() => {
  Object.assign(globals, previous)
})

it('keeps saving a match after the browser closes its connection', async () => {
  await saved.begin(meta('a'), [bytes(1)])
  db.closeConnections()
  await saved.append('a', 1, bytes(2))
  db.closeConnections()
  await saved.update({ ...meta('a'), turn: 4 })
  db.closeConnections()

  const loaded = await saved.load()
  expect(loaded).toMatchObject({ attemptId: 'a', turn: 4 })
  expect(loaded!.inputs).toEqual([bytes(1), bytes(2)])
})

it('saves the next match, and forgets a finished one, on a connection closed before it', async () => {
  await saved.begin(meta('a'), [bytes(1)])
  db.closeConnections()
  await saved.remove('a')
  expect(await saved.load()).toBeNull()

  db.closeConnections()
  await saved.begin(meta('b'), [])
  expect(await saved.load()).toMatchObject({ attemptId: 'b', inputs: [] })
})

it('a storage error costs one retry; a second one fails that write only', async () => {
  await saved.begin(meta('a'), [])
  db.failures = ['UnknownError']
  await saved.append('a', 0, bytes(1))

  db.failures = ['UnknownError', 'UnknownError']
  const failure = await saved.append('a', 1, bytes(2)).catch((error: unknown) => error)
  expect(failure).toMatchObject({ name: 'UnknownError' })

  await saved.begin(meta('b'), [])
  expect(await saved.load()).toMatchObject({ attemptId: 'b' })
})

it('a database emptied with its connection is a storage failure, not a replaced match', async () => {
  await saved.begin(meta('a'), [])
  db.closeConnections()
  db.stores.clear()
  const failure = await saved.append('a', 0, bytes(1)).catch((error: unknown) => error)
  expect(failure).toMatchObject({ name: 'InvalidStateError' })

  await saved.begin(meta('b'), [])
  expect(await saved.load()).toMatchObject({ attemptId: 'b' })
})

it('a match replaced while its connection was closed is still a replaced match', async () => {
  await saved.begin(meta('b'), [])
  db.closeConnections()
  const failure = await saved.append('a', 0, bytes(1)).catch((error: unknown) => error)
  expect(failure).toBeInstanceOf(SavedMatchReplaced)
  expect(await saved.load()).toMatchObject({ attemptId: 'b' })
})

it('a match another page replaced is not retried', async () => {
  await saved.begin(meta('b'), [])
  const failure = await saved.append('a', 0, bytes(1)).catch((error: unknown) => error)
  expect(failure).toBeInstanceOf(SavedMatchReplaced)
  expect(db.connections).toHaveLength(1)
})

it('a match an older release saved loses the deck name in its pasted deck id', async () => {
  const old = meta('a')
  old.config = { ...old.config, deckId: 'pasted:My secret brew', seat1Deck: '60 Forest' }
  await saved.begin(old, [])
  expect((await saved.load())!.config.deckId).toBe(pastedDeckId('60 Forest'))
})

import { afterEach, beforeEach, expect, it, spyOn } from 'bun:test'
import { localStore } from '@shared/browser-storage'
import * as analytics from '@shared/observability/analytics'
import { pastedDeckId } from '@shared/cards/pasted-deck-id'
import { GreMatchSaver } from './gre-match-saver'
import { isSaveShort } from './saved-match-retirement'
import {
  IndexedDbSavedMatches,
  SAVED_MATCH_TTL_MS,
  SavedMatchReplaced,
  type SavedMatchMeta,
} from './saved-match'

type FakeRange = { attemptId: string }

/** The part of IndexedDB the saved match uses, with connections the test can close as a browser does. */
class FakeIndexedDb {
  readonly stores = new Map<string, Map<string, unknown>>()
  readonly connections: { closed: boolean }[] = []
  /** Transactions to fail with this error name before the next one works. */
  failures: string[] = []
  holdNextRead: ((release: () => void) => void) | null = null
  aborted = 0
  /** A full browser: it stores nothing, and still deletes. */
  full = false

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
        let completes: ReturnType<typeof setTimeout> | undefined
        const tx = {
          objectStore: (name: string) => this.store(name),
          abort: () => {
            this.aborted++
            clearTimeout(completes)
            ;(tx['onabort'] as (() => void) | undefined)?.()
          },
        } as Record<string, unknown>
        Object.defineProperty(tx, 'oncomplete', {
          set: (listener: () => void) => {
            completes = setTimeout(listener, 0)
          },
        })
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

  /** The deployed v1 writer: overwrite `current`, clear `inputs`; do not touch other `meta` keys. */
  legacyBegin(meta: SavedMatchMeta, inputs: Uint8Array[]) {
    this.stores.get('meta')!.set(JSON.stringify('current'), structuredClone(meta))
    const oldInputs = this.stores.get('inputs')!
    oldInputs.clear()
    inputs.forEach((bytes, index) =>
      oldInputs.set(JSON.stringify([meta.attemptId, index]), structuredClone(bytes)),
    )
  }

  legacyRemove(attemptId: string) {
    const rows = this.stores.get('meta')!
    const key = JSON.stringify('current')
    if ((rows.get(key) as SavedMatchMeta | undefined)?.attemptId === attemptId) {
      rows.delete(key)
      this.stores.get('inputs')!.clear()
    }
  }

  private request(result: unknown): Record<string, unknown> {
    const req: Record<string, unknown> = { result }
    setTimeout(() => (req['onsuccess'] as (() => void) | undefined)?.(), 0)
    return req
  }

  private store(name: string) {
    const rows = this.stores.get(name)!
    return {
      get: (key: unknown) => {
        const hold = this.holdNextRead
        this.holdNextRead = null
        if (!hold) {
          return this.request(rows.get(JSON.stringify(key)))
        }
        const req: Record<string, unknown> = { result: rows.get(JSON.stringify(key)) }
        queueMicrotask(() => hold(() => (req['onsuccess'] as (() => void) | undefined)?.()))
        return req
      },
      getAll: (range: FakeRange) =>
        this.request(
          [...rows.entries()]
            .filter(([key]) => key.startsWith(`[${JSON.stringify(range.attemptId)},`))
            .map(([, value]) => value),
        ),
      put: (value: unknown, key: unknown) => {
        if (this.full) {
          throw new DOMException('No room.', 'QuotaExceededError')
        }
        rows.set(JSON.stringify(key), structuredClone(value))
      },
      delete: (key: unknown) => {
        if (key && typeof key === 'object' && 'attemptId' in key) {
          const prefix = `[${JSON.stringify(key.attemptId)},`
          for (const candidate of rows.keys()) {
            if (candidate.startsWith(prefix)) {
              rows.delete(candidate)
            }
          }
        } else {
          rows.delete(JSON.stringify(key))
        }
      },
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
  globals.IDBKeyRange = { bound: ([attemptId]: [string]): FakeRange => ({ attemptId }) }
  saved = new IndexedDbSavedMatches()
})
afterEach(() => {
  Object.assign(globals, previous)
})

it('a stale writer cannot bring back a finished ordinary save', async () => {
  const start = meta('a')
  await saved.begin(start, [bytes(1)])
  await saved.remove(start.attemptId)
  expect(await saved.begin(start, [bytes(2)]).catch((error: unknown) => error)).toBeInstanceOf(
    SavedMatchReplaced,
  )
  db.legacyBegin(start, [bytes(3)])
  expect(await new IndexedDbSavedMatches().load()).toBeNull()
})

it('new games use keys a release-51 reader cannot see or delete', async () => {
  const start = meta('a')
  await saved.begin(start, [bytes(1)])
  expect(db.stores.get('meta')!.get(JSON.stringify('current'))).toBeUndefined()
  db.legacyBegin(start, [bytes(2)])
  db.legacyRemove(start.attemptId)
  expect(await saved.load()).toEqual({ ...start, inputs: [bytes(1)] })
})

it.each(['same match', 'recovered match'] as const)(
  'keeps a spent cross-build claim when the original engine restores a %s',
  async (mode) => {
    const start = meta('a')
    await saved.begin(start, [bytes(1)])
    const original = (await saved.load())!
    const controller = new AbortController()
    expect(await saved.claimCrossBuild(original, controller.signal)).toBe(true)
    const matchId = mode === 'same match' ? original.config.matchId : 'match-recovered'
    const resumed = {
      ...original,
      attemptId: 'b',
      config: { ...original.config, attemptId: 'b', matchId },
    }
    await saved.promote(original, resumed, controller.signal)
    expect(await saved.claimCrossBuild(resumed, controller.signal)).toBe(false)
    expect(await saved.load()).toEqual(resumed)
  },
)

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

it('an aborted cross-build claim queued in IndexedDB leaves the next trial available', async () => {
  await saved.begin(meta('a'), [bytes(1)])
  const original = (await saved.load())!
  const controller = new AbortController()
  const queued = new Promise<() => void>((resolve) => {
    db.holdNextRead = resolve
  })
  const first = saved.claimCrossBuild(original, controller.signal).catch((error: unknown) => error)
  const release = await queued
  controller.abort()
  release()
  expect(await first).toBe(controller.signal.reason)
  expect(db.aborted).toBe(1)
  expect(await saved.claimCrossBuild(original, new AbortController().signal)).toBe(true)
  expect(await saved.load()).toEqual(original)
})

it('compares input bytes, not just metadata and length, before promoting', async () => {
  await saved.begin(meta('a'), [bytes(1)])
  const original = (await saved.load())!
  await saved.append('a', 0, bytes(2))
  const destination = { ...meta('b'), inputs: [bytes(3)] }
  const error = await saved
    .promote(original, destination, new AbortController().signal)
    .catch((failure: unknown) => failure)
  expect(error).toBeInstanceOf(SavedMatchReplaced)
  expect(await saved.load()).toEqual({ ...original, inputs: [bytes(2)] })
})

it.each([true, false])('moves the IndexedDB copy only when requested (%s)', async (keepCopy) => {
  const start = meta('a')
  start.config.engineBuild = 'engine'
  await saved.begin(start, [bytes(1)])
  const original = (await saved.load())!
  const copy = { engineBuild: 'engine', image: bytes(2), tape: bytes(3), random: 4 }
  await saved.saveCopy('a', copy)
  const destination = {
    ...original,
    attemptId: 'b',
    config: { ...start.config, attemptId: 'b' },
    inputs: [bytes(1), bytes(5)],
  }
  await saved.promote(original, destination, new AbortController().signal, keepCopy)
  expect(await saved.load()).toEqual(destination)
  expect(await saved.loadCopy('a')).toBeNull()
  expect(await saved.loadCopy('b')).toEqual(keepCopy ? copy : null)
})

it('the existing attempt-id-only writer cannot touch the promoted save', async () => {
  await saved.begin(meta('a'), [bytes(1)])
  const original = (await saved.load())!
  const destination = {
    ...meta('b'),
    config: { ...original.config, attemptId: 'b', engineBuild: 'next' },
    inputs: [bytes(2), bytes(3)],
  }
  await saved.promote(original, destination, new AbortController().signal)
  expect(await saved.append('a', 1, bytes(4)).catch((error: unknown) => error)).toBeInstanceOf(
    SavedMatchReplaced,
  )
  expect(
    await saved
      .update({ ...original, savedAt: original.savedAt + 1 })
      .catch((error: unknown) => error),
  ).toBeInstanceOf(SavedMatchReplaced)
  await saved.remove('a')
  expect(await saved.load()).toEqual(destination)
})

it('a late unconditional legacy rebuild cannot overwrite or resurrect the promoted match', async () => {
  await saved.begin(meta('a'), [bytes(1)])
  const original = (await saved.load())!
  const destination = {
    ...meta('b'),
    config: { ...original.config, attemptId: 'b', engineBuild: 'next' },
    inputs: [bytes(2), bytes(3)],
  }
  await saved.promote(original, destination, new AbortController().signal)
  const { inputs: _, ...oldMeta } = original
  db.legacyBegin(oldMeta, [bytes(4)])
  expect(await new IndexedDbSavedMatches().load()).toEqual(destination)

  // A same-build rebuild of the destination stays on the protected keys.
  const { inputs, ...promotedMeta } = destination
  await saved.begin(promotedMeta, inputs)
  await saved.append('b', 2, bytes(5))
  db.legacyBegin(oldMeta, [bytes(6)])
  expect(await saved.load()).toEqual({ ...destination, inputs: [...inputs, bytes(5)] })

  await saved.remove('b')
  db.legacyBegin(oldMeta, [bytes(6)])
  expect(await saved.load()).toBeNull()
  await saved.begin(meta('new-game'), [bytes(7)])
  expect(await saved.load()).toEqual({ ...meta('new-game'), inputs: [bytes(7)] })
})

it.each(['discarded', 'replaced'] as const)(
  'a later promotion cannot revive a %s match even if an old page saves it again',
  async (endA) => {
    const signal = new AbortController().signal
    const a = meta('a')
    const b = meta('b')
    const promote = async (source: SavedMatchMeta, id: string, payload: number) => {
      const from = (await saved.load())!
      expect(from.attemptId).toBe(source.attemptId)
      const destination = {
        ...source,
        attemptId: id,
        config: { ...source.config, attemptId: id, engineBuild: 'next' },
        inputs: [bytes(payload)],
      }
      expect(await saved.claimCrossBuild(from, signal)).toBe(true)
      expect(await saved.claimCrossBuild(from, signal)).toBe(false)
      await saved.promote(from, destination, signal)
      return destination
    }

    await saved.begin(a, [bytes(1)])
    const advancedA = await promote(a, 'a-next', 2)
    if (endA === 'discarded') {
      await saved.remove(advancedA.attemptId)
    }
    await saved.begin(b, [bytes(3)])
    const advancedB = await promote(b, 'b-next', 4)
    db.closeConnections()

    const reopened = new IndexedDbSavedMatches()
    db.legacyBegin(a, [bytes(5)])
    db.legacyRemove(a.attemptId)
    const { inputs, ...bMeta } = advancedB
    await reopened.begin(bMeta, inputs) // Same-build rebuild of B.
    expect(await reopened.load()).toEqual(advancedB)
    expect(await reopened.claimCrossBuild(advancedB, signal)).toBe(true)
    db.legacyBegin(a, [bytes(6)])
    await reopened.remove(a.attemptId)
    const duplicateClaim = await reopened.claimCrossBuild(advancedB, signal)
    expect(await reopened.load()).toEqual(advancedB)

    await reopened.remove(advancedB.attemptId)
    db.legacyBegin(a, [bytes(7)])
    db.closeConnections()
    const reloaded = new IndexedDbSavedMatches()
    expect(await reloaded.load()).toBeNull()
    expect(duplicateClaim).toBe(false)
    expect(await reloaded.claimCrossBuild({ ...a, inputs: [bytes(7)] }, signal)).toBe(false)
    db.legacyRemove(a.attemptId)
    db.legacyBegin(b, [bytes(8)])
    expect(await reloaded.load()).toBeNull()
    expect(await reloaded.begin(a, [bytes(9)]).catch((error: unknown) => error)).toBeInstanceOf(
      SavedMatchReplaced,
    )
    await reloaded.begin(meta('fresh'), [bytes(10)])
    expect(await new IndexedDbSavedMatches().load()).toEqual({
      ...meta('fresh'),
      inputs: [bytes(10)],
    })
  },
)

it('preserves a pre-existing singleton tombstone when the next new match starts', async () => {
  const a = meta('a')
  await saved.begin(a, [bytes(1)])
  db.stores.get('meta')!.set(JSON.stringify('promoted'), { matchId: a.config.matchId, save: null })
  expect(await saved.load()).toBeNull()
  const b = meta('b')
  await saved.begin(b, [bytes(2)])
  const from = (await saved.load())!
  await saved.promote(
    from,
    { ...from, attemptId: 'b-next', config: { ...from.config, attemptId: 'b-next' } },
    new AbortController().signal,
  )
  await saved.remove('b-next')
  db.legacyBegin(a, [bytes(3)])
  expect(await new IndexedDbSavedMatches().load()).toBeNull()
})

it('keeps one engine copy beside its match and drops it with the match', async () => {
  const copy = { engineBuild: 'a', random: 1, image: bytes(1), tape: bytes(2) }
  await saved.begin(meta('a'), [bytes(1)])
  await saved.saveCopy('a', copy)
  await saved.saveCopy('a', { ...copy, random: 2 })
  await saved.append('a', 1, bytes(2))
  expect(await saved.loadCopy('a')).toEqual({ ...copy, random: 2 })
  expect((await saved.load())?.inputs).toEqual([bytes(1), bytes(2)])
  // The next match takes its place, and the last one's page can no longer write.
  await saved.begin(meta('b'), [])
  expect(await saved.loadCopy('a')).toBeNull()
  const late = await saved.saveCopy('a', copy).catch((error: unknown) => error)
  expect(late).toBeInstanceOf(SavedMatchReplaced)
  await saved.saveCopy('b', copy)
  await saved.saveCopy('b', null)
  expect(await saved.loadCopy('b')).toBeNull()
  await saved.saveCopy('b', copy)
  await saved.remove('b')
  expect([...db.stores.get('meta')!.keys()].filter((key) => key.includes('copy'))).toEqual([])
})

it('a save that lacks a move says so itself, also when the browser is full and then killed', async () => {
  const report = spyOn(analytics, 'trackGameResume').mockImplementation(() => {})
  try {
    const saver = new GreMatchSaver(saved)
    saver.sourceAttached(meta('a').config)
    saver.framesSent(bytes(1))
    await saver.settled()
    expect(await isSaveShort(saved, 'a')).toBe(false)
    db.full = true
    saver.framesSent(bytes(2))
    await saver.settled()
    // What `localStorage` was told last is not on disk yet.
    localStore.removeItem('forge:gre:saveShort')
    const next = new IndexedDbSavedMatches()
    const short = (await next.load())!
    expect(short.inputs).toEqual([bytes(1)])
    expect(await isSaveShort(next, 'a')).toBe(true)
    // The game that goes on from it is saved whole again.
    db.full = false
    await next.promote(short, { ...short, ...meta('b') }, new AbortController().signal)
    expect(await isSaveShort(next, 'b')).toBe(false)
  } finally {
    report.mockRestore()
  }
})

it('a save of an earlier release does not say it lacks a move', async () => {
  await saved.begin(meta('a'), [bytes(1)])
  const rows = db.stores.get('meta')!
  const key = JSON.stringify('promoted')
  const { whole: _whole, ...earlier } = rows.get(key) as { whole: true }
  rows.set(key, earlier)
  rows.delete(JSON.stringify(['whole', 'a']))
  expect(await saved.isShort('a')).toBe(false)
})

import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test'
import { copiesOver, copyFields, packCopy, type SavedCopy } from '../runtime/match-copies'
import { HostJournal } from './host-journal'
import type { Entry } from './host-journal-replay'
import { buildGreWrapper, encodeMessage } from '@engine/wire/gre-proto'

type Commit = (success: boolean) => void
const setup = {
  game: 1,
  format: 'commander' as const,
  seats: [1, 2, 4],
  people: [1, 3],
  decks: ['host', 'ai', 'guest'],
  seed: 42,
  matchId: 'match',
  attemptId: 'attempt',
}
const engineBuild = 'engine'
const match = () => ({ source: { interrupted: new AbortController().signal } })
const unexpected = async (): Promise<never> => {
  throw new Error('Unexpected replay')
}

/** A single table. Writes only become readable once the moves transaction commits. */
class Storage {
  game: unknown
  moves: Entry[][] = []
  checkpoint?: { offset: number; matchId: string; copy: SavedCopy }
  onclose?: () => void
  hold?: (finish: Commit) => void

  private request(result: unknown) {
    const req = { result, onsuccess: () => {} }
    queueMicrotask(() => req.onsuccess())
    return req
  }

  open() {
    return this.request(this)
  }

  transaction(stores: string | string[]) {
    let batch: Entry[] = []
    const tx = {
      oncomplete: () => {},
      onabort: () => {},
      error: new Error('Storage full'),
      objectStore: (name: string) => ({
        get: () => this.request(name === 'games' ? this.game : this.checkpoint),
        getAll: () => this.request(structuredClone(this.moves)),
        put: (value: unknown) => {
          if (name === 'copies') {
            this.checkpoint = value as typeof this.checkpoint
          } else {
            this.game = structuredClone(value)
          }
        },
        delete: () => {},
        add: (value: Entry[]) => {
          batch = structuredClone(value)
        },
      }),
    }
    queueMicrotask(() => {
      if (stores !== 'moves') {
        tx.oncomplete()
        return
      }
      const finish: Commit = (success) => {
        if (success) {
          this.moves.push(batch)
          tx.oncomplete()
        } else {
          tx.onabort()
        }
      }
      if (this.hold) {
        this.hold(finish)
      } else {
        finish(true)
      }
    })
    return tx
  }
}

const globals = globalThis as { indexedDB?: unknown; IDBKeyRange?: unknown }
const previous = { indexedDB: globals.indexedDB, IDBKeyRange: globals.IDBKeyRange }
let db: Storage
let journal: HostJournal
beforeEach(async () => {
  db = new Storage()
  globals.indexedDB = db
  globals.IDBKeyRange = { bound: () => null }
  journal = await HostJournal.open('room', setup, false)
  await journal.openMatch(engineBuild, async () => match(), unexpected, unexpected)
})
afterEach(() => {
  journal.close()
  db.onclose?.()
  Object.assign(globals, previous)
})

for (const commit of [true, false]) {
  test(
    commit
      ? 'a seat waits for a durable input before the engine takes it'
      : 'a failed write never reaches the engine',
    async () => {
      let calls = 0
      const held = new Promise<Commit>((resolve) => {
        db.hold = resolve
      })
      const entry = { seat: 3, bytes: Uint8Array.of(8) }
      const sent = journal
        .send(entry, async () => {
          calls++
          return 12
        })
        .catch((error: unknown) => error)
      const finish = await Promise.race([held, sent.then(() => null)])
      expect(calls).toBe(0)
      expect(finish).toBeFunction()
      finish!(commit)
      if (commit) {
        expect(await sent).toBe(12)
        expect(calls).toBe(1)
        expect(db.moves).toEqual([[entry]])
      } else {
        expect(await sent).toHaveProperty('message', 'Storage full')
        expect(calls).toBe(0)
        expect(db.moves).toEqual([])
      }
    },
  )
}

for (const skip of [false, true]) {
  test(
    skip
      ? 'an interrupted copy load skips images on retry'
      : 'a rejected copy replays the whole game once from input zero',
    async () => {
      await journal.send({ seat: 1, bytes: Uint8Array.of(7) }, async () => undefined)
      journal.cut(13)
      await journal.send({ seat: 3 }, async () => undefined)
      journal.close()
      db.checkpoint = {
        offset: 1,
        matchId: setup.matchId,
        copy: await packCopy({ engineBuild, image: Uint8Array.of(1), tape: [], random: 12 }),
      }
      journal = await HostJournal.open('room', { ...setup, seed: 99, matchId: 'new-id' }, true)
      if (skip) {
        journal.skipCopies()
      }
      const starts: boolean[] = []
      const seats: number[] = []
      await journal.openMatch(
        engineBuild,
        async (cuts, copy) => {
          starts.push(!!copy)
          if (copy) {
            throw new Error('Unusable image')
          }
          expect(cuts).toEqual([13])
          return match()
        },
        async ({ seat, bytes }) => {
          seats.push(bytes ? seat : -seat)
          return undefined
        },
        async () => false,
      )
      expect(journal.setup.seed).toBe(42)
      expect(journal.setup.matchId).toBe(setup.matchId)
      expect(starts).toEqual(skip ? [false] : [true, false])
      expect(seats).toEqual([1, -3])
    },
  )
}

test("a copy that waited for the computer's turn is not a slow copy", async () => {
  const journal = await HostJournal.open('waits', setup, false)
  await journal.openMatch(
    engineBuild,
    async () => match(),
    unexpected,
    async () => false,
  )
  const clock = spyOn(performance, 'now')
  const bytes = await buildGreWrapper({ respId: 8 })
  try {
    journal.enableCopies(
      'table-waits',
      () => 2,
      async () => ({ engineBuild, image: new Uint8Array(64), tape: [], random: 1 }),
    )
    const turn = Promise.withResolvers<undefined>()
    const sent = journal.send({ seat: 1, bytes }, () => turn.promise)
    journal.frame(
      1,
      await encodeMessage('MatchServiceToClientMessage', {
        greToClientEvent: {
          greToClientMessages: [
            { msgId: 9, gameStateId: 5, gameStateMessage: { gameObjects: [{ grpId: 17 }] } },
          ],
        },
      }),
    )
    // The copy is due, and the computer still plays: it takes 10 seconds.
    await Bun.sleep(400)
    const meanwhile = journal.send({ seat: 3, bytes }, async () => undefined)
    clock.mockReturnValue(performance.now() + 10_000)
    turn.resolve(undefined)
    await Promise.all([sent, meanwhile])
    for (let tries = 0; !db.checkpoint && tries < 200; tries++) {
      await Bun.sleep(5)
    }
    expect(db.checkpoint).toBeDefined()
    expect(copiesOver('table-waits')).toBe(false)
    expect(copyFields('table-waits')).toMatchObject({
      copies: 1,
      copy_longest_ms: 0,
      copy_wait_ms: 0,
    })
  } finally {
    clock.mockRestore()
  }
})

test('an input sent while the engine is copied counts as a wait', async () => {
  const copy = Promise.withResolvers<{ refused: string }>()
  const begun = Promise.withResolvers<void>()
  journal.enableCopies(
    'table-sent',
    () => 2,
    () => {
      begun.resolve()
      return copy.promise
    },
  )
  journal.frame(1, Uint8Array.of(1))
  await begun.promise
  const sent = journal.send({ seat: 3, bytes: Uint8Array.of(8) }, async () => 12)
  await Bun.sleep(20)
  copy.resolve({ refused: 'busy' })
  expect(await sent).toBe(12)
  const fields: { copy_waits?: number; copy_wait_ms?: number } = copyFields('table-sent')
  expect(fields.copy_waits).toBe(1)
  expect(fields.copy_wait_ms).toBeGreaterThan(0)
})

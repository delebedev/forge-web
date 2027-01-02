import { afterEach, beforeEach, expect, mock, spyOn, test } from 'bun:test'
import {
  copiesOver,
  copyFields,
  endCopies,
  packCopy,
  type SavedCopy,
} from '../runtime/match-copies'
import { HostJournal } from './host-journal'
import { HostRestoreProgress } from './host-restore-progress'
import type { Entry } from './host-journal-replay'
import { buildGreWrapper, decodeMessage, encodeMessage } from '@engine/wire/gre-proto'
import { ClientMessageType, GameStage, GREMessageType } from '@engine/generated/gre'
import { localStore } from '@shared/browser-storage'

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
const inputBytes = (requestId: number) =>
  encodeMessage('ClientToMatchServiceMessage', { requestId })

/** A single table. Writes only become readable once the moves transaction commits. */
class Storage {
  game: unknown
  moves: Entry[][] = []
  checkpoint?: { offset: number; matchId: string; copy: SavedCopy }
  onclose?: () => void
  hold?: (finish: Commit) => void
  holdCopy?: (finish: Commit) => void
  fullWithCopy = false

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
    let checkpoint = this.checkpoint
    const tx = {
      oncomplete: () => {},
      onabort: () => {},
      error: new Error('Storage full'),
      objectStore: (name: string) => ({
        get: () => this.request(name === 'games' ? this.game : this.checkpoint),
        getAll: () => this.request(structuredClone(this.moves)),
        put: (value: unknown) => {
          if (name === 'copies') {
            checkpoint = value as typeof this.checkpoint
          } else {
            this.game = structuredClone(value)
          }
        },
        delete: () => {
          if (name === 'copies') {
            checkpoint = undefined
          }
        },
        add: (value: Entry[]) => {
          batch = structuredClone(value)
        },
      }),
    }
    queueMicrotask(() => {
      if (stores === 'copies') {
        const finish: Commit = (success) => {
          if (success) {
            this.checkpoint = checkpoint
            tx.oncomplete()
          } else {
            tx.onabort()
          }
        }
        if (this.holdCopy) {
          this.holdCopy(finish)
        } else {
          finish(true)
        }
        return
      }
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
      if (this.fullWithCopy && this.checkpoint) {
        tx.error = new DOMException('Storage full', 'QuotaExceededError')
        finish(false)
      } else if (this.hold) {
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
  localStore.removeItem('forge:gre:copying:table')
  Object.assign(globals, previous)
})

test.each([GREMessageType.ActionsAvailableReq, GREMessageType.GameStateMessage])(
  'a host does not open after a send reply while the engine still owes its next decision or result (%s)',
  async (type) => {
    const answer = await buildGreWrapper({
      type: ClientMessageType.PerformActionResp,
      gameStateId: 5,
      respId: 8,
      performActionResp: { actions: [{ actionType: 5 }] },
    })
    await journal.send({ seat: 1, bytes: answer }, async () => undefined)
    journal.close()
    journal = await HostJournal.open('room', setup, true)
    const switchClock = mock(async () => false)
    const reply = Promise.withResolvers<void>()
    const returned = journal.openMatch(
      engineBuild,
      async () => match(),
      async () => {
        reply.resolve()
        return undefined
      },
      switchClock,
    )
    await reply.promise
    const publish = async (message: Parameters<typeof encodeMessage>[1]) =>
      journal.frame(
        3,
        await encodeMessage('MatchServiceToClientMessage', {
          greToClientEvent: { greToClientMessages: [message] },
        }),
      )
    await publish({
      type: GREMessageType.GameStateMessage,
      msgId: 9,
      gameStateId: 6,
      gameStateMessage: { gameStateId: 6 },
    })
    await new Promise<void>((resolve) => setImmediate(resolve))
    expect(switchClock.mock.calls.length).toBe(0)
    await publish({
      type,
      msgId: 10,
      gameStateId: 6,
      ...(type === GREMessageType.ActionsAvailableReq
        ? { actionsAvailableReq: { actions: [{ actionType: 5 }] } }
        : { gameStateMessage: { gameInfo: { stage: GameStage.GameOver } } }),
    })
    await returned
    expect(switchClock).toHaveBeenCalledTimes(1)
  },
)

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

for (const [outcome, starts, seats] of [
  ['used', [true], [-3]],
  ['load-failed', [true, false], [1, -3]],
  ['after-failure', [false], [1, -3]],
  ['disabled', [false], [1, -3]],
  ['absent', [false], [1, -3]],
] as const) {
  test(`a table restore with engine_copy=${outcome} only replays the required inputs`, async () => {
    await journal.send({ seat: 1, bytes: await inputBytes(7) }, async () => undefined)
    journal.cut(13)
    await journal.send({ seat: 3 }, async () => undefined)
    journal.close()
    if (outcome !== 'absent') {
      db.checkpoint = {
        offset: 1,
        matchId: setup.matchId,
        copy: await packCopy({ engineBuild, image: Uint8Array.of(1), tape: [], random: 12 }),
      }
    }
    const identify = spyOn({ identify: (_id: string) => {} }, 'identify')
    const trace = new HostRestoreProgress(identify)
    journal = await HostJournal.open('room', { ...setup, seed: 99, matchId: 'new-id' }, true, trace)
    if (outcome === 'after-failure' || outcome === 'disabled') {
      journal.skipCopies(outcome)
    }
    if (outcome === 'load-failed') {
      endCopies('stats-attempt', 'too-slow', 'table')
    }
    const started: boolean[] = []
    const sent: number[] = []
    await journal.openMatch(
      engineBuild,
      async (cuts, copy) => {
        started.push(!!copy)
        if (copy && outcome === 'load-failed') {
          throw new Error('Unusable image')
        }
        expect(cuts).toEqual([13])
        return match()
      },
      async ({ seat, bytes }) => {
        sent.push(bytes ? seat : -seat)
        return undefined
      },
      async () => false,
    )
    expect(journal.setup.seed).toBe(42)
    expect(journal.setup.matchId).toBe(setup.matchId)
    expect(identify.mock.calls).toEqual([[setup.matchId]])
    expect(started).toEqual([...starts])
    expect(sent).toEqual([...seats])
    expect(trace.snapshot()).toMatchObject({
      restore_path: outcome === 'used' ? 'copy' : 'replay',
      engine_copy: outcome,
      // A committed input without a durable response doesn't establish a decision.
      saved_decision_reached: undefined,
    })
    if (outcome === 'load-failed') {
      const retried = new HostRestoreProgress(() => {})
      journal = await HostJournal.open('room', setup, true, retried)
      await journal.openMatch(
        engineBuild,
        async (_cuts, copy) => {
          expect(copy).toBeUndefined()
          return match()
        },
        async () => undefined,
        async () => false,
      )
      expect(db.checkpoint).toBeDefined()
      expect(retried.snapshot()).toMatchObject({
        engine_copy: 'after-failure',
        restore_path: 'replay',
      })
      expect(copyFields('stats-attempt')).toMatchObject({ copies_ended: 'return-failed' })
    }
  })
}

test('a copy can load but fail verification; the subsequent full replay can fail too', async () => {
  await journal.send({ seat: 1, bytes: await inputBytes(7) }, async () => undefined)
  journal.close()
  db.checkpoint = {
    offset: 1,
    matchId: setup.matchId,
    copy: await packCopy({ engineBuild, image: Uint8Array.of(1), tape: [], random: 12 }),
  }
  const trace = new HostRestoreProgress(() => {})
  journal = await HostJournal.open('room', setup, true, trace)
  let tries = 0
  const result = journal.openMatch(
    engineBuild,
    async () => {
      tries++
      return match()
    },
    async () => undefined,
    async () => true,
  )
  expect(await result.catch((error: unknown) => error)).toHaveProperty(
    'reason',
    'ai-search-unrepeatable',
  )
  expect(tries).toBe(2)
  expect(trace.snapshot()).toMatchObject({
    engine_copy: 'replay-failed',
    copy_reason: 'ai-search-unrepeatable',
    restore_path: 'replay',
    saved_decision_reached: undefined,
  })
})

test('a save for the same game number with a different deal stays unidentified', async () => {
  journal.close()
  const ids: string[] = []
  const result = HostJournal.open(
    'room',
    { ...setup, decks: ['different', ...setup.decks.slice(1)] },
    true,
    new HostRestoreProgress((id) => ids.push(id)),
  )
  expect(await result.catch((error: unknown) => error)).toHaveProperty('reason', 'not-saved')
  expect(ids).toEqual([])
})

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
    expect(copiesOver('table-waits', 'table')).toBe(false)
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

test.each(['committed', 'closed with a prior copy', 'closed with no prior copy'])(
  'a slow table copy stays off the input queue: %s',
  async (outcome) => {
    const started = Promise.withResolvers<void>()
    const take = Promise.withResolvers<{
      engineBuild: string
      image: Uint8Array
      tape: []
      random: number
    }>()
    const staged = Promise.withResolvers<Commit>()
    const clock = spyOn(performance, 'now')
    const game = 'stats-attempt'
    db.holdCopy = staged.resolve
    try {
      await journal.send({ seat: 1, bytes: await inputBytes(6) }, async () => undefined)
      const prior =
        outcome === 'closed with a prior copy'
          ? {
              offset: 1,
              matchId: setup.matchId,
              copy: await packCopy({ engineBuild, image: Uint8Array.of(2), tape: [], random: 11 }),
            }
          : undefined
      db.checkpoint = prior
      await journal.send({ seat: 1, bytes: await inputBytes(7) }, async () => undefined)
      journal.enableCopies(
        game,
        () => 2,
        () => {
          started.resolve()
          return take.promise
        },
      )
      journal.frame(1, Uint8Array.of(1))
      await started.promise
      const sent = journal.send({ seat: 3, bytes: await inputBytes(8) }, async () => undefined)
      clock.mockReturnValue(performance.now() + 3_001)
      take.resolve({ engineBuild, image: Uint8Array.of(1), tape: [], random: 12 })
      const finish = await staged.promise
      await sent
      await journal.send({ seat: 1, bytes: await inputBytes(9) }, async () => undefined)
      expect(db.checkpoint).toBe(prior)
      if (outcome === 'committed') {
        finish(true)
      }
      // On page close, the writer disappears before commit. No result from it reaches the next page.
      journal.close()
      for (let i = 0; i < 2; i++) {
        const trace = new HostRestoreProgress(() => {})
        journal = await HostJournal.open('room', setup, true, trace)
        const moves: number[] = []
        await journal.openMatch(
          engineBuild,
          async (_cuts, image) => {
            const wanted = outcome === 'committed' ? 1 : prior ? 2 : undefined
            expect(image?.image[0]).toBe(wanted)
            return match()
          },
          async ({ bytes }) => {
            const { requestId } = await decodeMessage('ClientToMatchServiceMessage', bytes!)
            moves.push(requestId!)
            if (requestId === 7) {
              journal.frame(1, Uint8Array.of(1))
            }
            return undefined
          },
          async () => false,
        )
        expect(moves).toEqual(outcome === 'committed' ? [8, 9] : prior ? [7, 8, 9] : [6, 7, 8, 9])
        const usedCopy = outcome === 'committed' || !!prior
        expect(trace.snapshot()).toMatchObject({
          engine_copy: usedCopy ? 'used' : 'absent',
          restore_path: usedCopy ? 'copy' : 'replay',
        })
        expect(copiesOver(game, 'table')).toBe(true)
      }
    } finally {
      clock.mockRestore()
      localStore.removeItem('forge:gre:copying:table')
    }
  },
)

test('a host evicts the stored image and retries a full input write before applying the move', async () => {
  db.checkpoint = {
    offset: 1,
    matchId: setup.matchId,
    copy: await packCopy({ engineBuild, image: Uint8Array.of(1), tape: [], random: 12 }),
  }
  db.fullWithCopy = true
  endCopies('stats-attempt', 'too-slow', 'table')
  const entry = { seat: 3, bytes: Uint8Array.of(8) }
  const apply = mock(async () => {
    expect(db.moves).toEqual([[entry]])
    expect(db.checkpoint).toBeUndefined()
    return 12
  })
  expect(await journal.send(entry, apply)).toBe(12)
  expect(apply).toHaveBeenCalledTimes(1)
  expect(copyFields('stats-attempt')).toMatchObject({ copies_ended: 'save-needs-room' })
})

import { done, request, storageFull } from '../runtime/saved-match-idb'
import {
  copyLoadBlocked,
  endCopies,
  MatchCopier,
  packCopy,
  unpackCopy,
  whileLoadingCopy,
  type SavedCopy,
} from '../runtime/match-copies'
import type { EngineCopy } from './engine-tape'
import { statsId } from '@shared/observability/analytics'
import { HostReplay, hostFrame, type Entry, type Input } from './host-journal-replay'
import {
  HostRestoreError,
  hostRestoreReason,
  type HostRestoreProgress,
} from './host-restore-progress'

type Setup = {
  game: number
  format: 'commander' | 'commander-2hg' | 'commander-archenemy' | 'constructed' | 'draft'
  seats: number[]
  decks: string[]
  people: number[]
  seed: number
  matchId: string
  attemptId: string
}

type Checkpoint = { matchId: string; offset: number; copy: SavedCopy }
type SavedGame = Setup & { engineBuild: string }
type Recording = { game: SavedGame; entries: Entry[]; checkpoint?: Checkpoint }

const STORES = ['games', 'moves', 'copies']
const OUTPUT_DELAY_MS = 40
const rows = (code: string) => IDBKeyRange.bound([code], [code, []])

let opening: Promise<IDBDatabase> | undefined

function database() {
  if (!opening) {
    opening = new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open('forge-host-game', 1)
      open.onupgradeneeded = () => {
        for (const name of STORES) {
          open.result.createObjectStore(name)
        }
      }
      open.onblocked = () => reject(new Error('The browser could not open the table save'))
      open.onerror = () => reject(open.error)
      open.onsuccess = () => {
        const db = open.result
        db.onversionchange = () => {
          opening = undefined
          db.close()
        }
        db.onclose = () => {
          opening = undefined
        }
        resolve(db)
      }
    })
    void opening.catch(() => {
      opening = undefined
    })
  }
  return opening
}

async function replace(code: string, game?: SavedGame) {
  const tx = (await database()).transaction(STORES, 'readwrite')
  if (game) {
    tx.objectStore('games').put(game, code)
  } else {
    tx.objectStore('games').delete(code)
  }
  tx.objectStore('moves').delete(rows(code))
  tx.objectStore('copies').delete(code)
  await done(tx)
}

const writers = new Map<string, HostJournal>()

/** The host still holds the table lock. A stale copier must not put back a retired deal. */
export async function forgetHostGame(code: string): Promise<void> {
  writers.get(code)?.close()
  await replace(code)
}

async function readGame(
  code: string,
  requested: Setup,
  progress?: HostRestoreProgress,
): Promise<Recording> {
  const tx = (await database()).transaction(STORES)
  const deal = (setup: Setup) =>
    JSON.stringify([setup.game, setup.format, setup.seats, setup.decks, setup.people])
  const [game, batches, checkpoint] = await Promise.all([
    request<SavedGame | undefined>(tx.objectStore('games').get(code)).then((game) => {
      if (!game || deal(game) !== deal(requested)) {
        return undefined
      }
      // A verified header can identify the restore before a long move log arrives.
      progress?.identify(game.matchId)
      return game
    }),
    request<Entry[][]>(tx.objectStore('moves').getAll(rows(code))),
    request<Checkpoint | undefined>(tx.objectStore('copies').get(code)),
  ])
  if (!game) {
    throw new HostRestoreError('not-saved', 'The saved game does not match this deal')
  }
  return { game, entries: batches.flat(), checkpoint }
}

/**
 * One writer under the host's table lock. Append the ordered input before the worker sees it,
 * including a detach before another page takes over a guest. Later writes add only the new tail.
 */
export class HostJournal {
  readonly setup: Setup
  readonly restoreProgress?: HostRestoreProgress
  private readonly code: string
  private readonly db: IDBDatabase
  private saved?: Recording
  private copySkipped?: 'disabled' | 'after-failure'
  private replay?: HostReplay
  private decoding = Promise.resolve()
  private pending: Entry[] = []
  private offset = 0
  private commands = Promise.resolve()
  private closed = false
  private copier?: MatchCopier
  private turn = () => 0
  private flushTimer?: ReturnType<typeof setTimeout>

  private constructor(
    code: string,
    db: IDBDatabase,
    setup: Setup,
    saved?: Recording,
    progress?: HostRestoreProgress,
  ) {
    this.code = code
    this.db = db
    this.setup = saved?.game ?? setup
    this.saved = saved
    this.restoreProgress = progress
  }

  static async open(code: string, setup: Setup, resume: boolean, progress?: HostRestoreProgress) {
    const db = await database()
    const journal = new HostJournal(
      code,
      db,
      setup,
      resume ? await readGame(code, setup, progress) : undefined,
      progress,
    )
    writers.get(code)?.close()
    writers.set(code, journal)
    return journal
  }

  get savedEngine(): string | undefined {
    return this.saved?.game.engineBuild
  }

  skipCopies(why: 'disabled' | 'after-failure' = 'disabled') {
    if (this.saved) {
      this.copySkipped = why
      this.saved.checkpoint = undefined
    }
  }

  busy() {
    this.replay?.busy()
  }

  private check() {
    if (this.closed) {
      throw new Error('The host has stopped this game')
    }
  }

  private schedule<T>(run: () => Promise<T>): Promise<T> {
    const next = this.commands.then(() => {
      this.check()
      return run()
    })
    this.commands = next.then(
      () => undefined,
      () => undefined,
    )
    return next
  }

  private async flush() {
    this.check()
    if (!this.pending.length) {
      return
    }
    const batch = this.pending
    this.pending = []
    const write = async () => {
      this.check()
      const tx = this.db.transaction('moves', 'readwrite')
      tx.objectStore('moves').add(batch, [this.code, this.offset])
      await done(tx)
    }
    try {
      await write().catch(async (error: unknown) => {
        if (!storageFull(error)) {
          throw error
        }
        this.check()
        this.copier?.stop()
        this.copier = undefined
        endCopies(statsId(this.setup)!, 'save-needs-room', 'table')
        const tx = this.db.transaction('copies', 'readwrite')
        tx.objectStore('copies').delete(this.code)
        await done(tx)
        await write()
      })
      this.offset += batch.length
    } catch (error) {
      this.pending.unshift(...batch)
      throw error
    }
  }

  private observe(entry: Entry) {
    this.pending.push(entry)
    this.flushTimer ??= setTimeout(() => {
      this.flushTimer = undefined
      // A failed flush stays in memory. The next input retries it before play can advance.
      void this.schedule(() => this.flush()).catch(() => {})
    }, OUTPUT_DELAY_MS)
  }

  frame(seat: number, bytes: Uint8Array) {
    if (this.closed) {
      return
    }
    const replay = this.replay
    this.decoding = this.decoding.then(async () => {
      const frame = await hostFrame(seat, bytes, !!replay)
      if (!frame || this.closed || this.replay !== replay) {
        return
      }
      if (replay) {
        replay.frame(frame)
      } else {
        this.observe(frame)
        this.copier?.received(this.turn(), true)
      }
    })
  }

  cut(ordinal: number) {
    if (!this.closed && !this.replay) {
      this.observe({ cut: ordinal })
    }
  }

  send(input: Input, apply: () => Promise<number | undefined>) {
    // Now, for a copy under way that this input waits for, and again once every frame before it is in.
    this.copier?.sent()
    return this.schedule(async () => {
      await this.decoding
      this.copier?.sent()
      this.pending.push(input)
      try {
        await this.flush()
      } catch (error) {
        this.pending.splice(this.pending.indexOf(input), 1)
        throw error
      }
      this.check()
      const random = await apply()
      if (random !== undefined) {
        this.observe({ random })
      }
      return random
    })
  }

  enableCopies(
    game: string,
    turn: () => number,
    take: () => Promise<EngineCopy | { refused: string }>,
  ) {
    this.turn = turn
    let offset = 0
    const copier = new MatchCopier(
      game,
      (begins) =>
        this.schedule(async () => {
          begins()
          const copy = await take()
          await this.decoding
          await this.flush()
          offset = this.offset
          return copy
        }),
      async (copy) => {
        // Keep engine images separate from the input log. Packing runs outside the input queue.
        const packed = await packCopy({ ...copy, tape: [] })
        this.check()
        if (this.copier !== copier) {
          return
        }
        const tx = this.db.transaction('copies', 'readwrite')
        tx.objectStore('copies').put(
          { matchId: this.setup.matchId, offset, copy: packed } satisfies Checkpoint,
          this.code,
        )
        await done(tx)
      },
      { slot: 'table' },
    )
    this.copier = copier
  }

  async openMatch<T extends { source: { interrupted: AbortSignal } }>(
    engineBuild: string,
    start: (cuts?: number[], image?: EngineCopy) => Promise<T>,
    send: (op: Input) => Promise<number | undefined>,
    liveClock: () => Promise<boolean>,
  ): Promise<T> {
    this.check()
    if (!this.saved) {
      const match = await start()
      this.check()
      await replace(this.code, { ...this.setup, engineBuild })
      return match
    }
    const { game, checkpoint, entries } = this.saved
    const copyId = statsId(game)!
    if (game.engineBuild !== engineBuild) {
      throw new HostRestoreError('engine-changed', 'This table needs the engine it started on')
    }
    const progress = this.restoreProgress
    progress?.rebuild()
    const cuts = entries.flatMap((entry) => ('cut' in entry ? [entry.cut] : []))
    let loaded = false
    const restore = async (offset: number, copy?: EngineCopy) => {
      this.check()
      const replay = (this.replay = new HostReplay())
      const match = await start(cuts, copy)
      loaded = true
      const decision = await replay.replay(entries.slice(offset), send, match.source.interrupted)
      await replay.settle(match.source.interrupted)
      if (await liveClock()) {
        throw new HostRestoreError(
          'ai-search-unrepeatable',
          'The restored AI reached an unrecorded decision',
        )
      }
      await this.decoding
      this.check()
      this.offset = entries.length
      this.saved = undefined
      this.replay = undefined
      for (const frame of replay.tail()) {
        this.observe(frame)
      }
      progress?.verified(decision)
      return match
    }
    const blocked = copyLoadBlocked(copyId, 'table')
    if (
      checkpoint &&
      !blocked &&
      checkpoint.matchId === game.matchId &&
      Number.isSafeInteger(checkpoint.offset) &&
      checkpoint.offset > 0 &&
      checkpoint.offset <= entries.length
    ) {
      let refused: Parameters<HostRestoreProgress['replaying']>[0] = 'load-failed'
      let why: Parameters<HostRestoreProgress['replaying']>[1]
      progress?.copying()
      try {
        return await whileLoadingCopy(copyId, async () => {
          const copy = await unpackCopy(checkpoint.copy, { config: { engineBuild }, inputs: [] })
          if (typeof copy === 'string') {
            if (copy === 'other-engine' || copy === 'damaged' || copy === 'inputs-differ') {
              refused = copy
            }
            throw new Error('The stored copy is unusable')
          }
          return restore(checkpoint.offset, copy)
        })
      } catch (error) {
        this.check()
        endCopies(copyId, 'return-failed', 'table')
        // Starting over discards the worker that loaded the rejected image.
        if (loaded || (error instanceof HostRestoreError && error.reason === 'random-differs')) {
          refused = 'replay-failed'
          why = hostRestoreReason(error, 'replay')
        }
      }
      progress?.replaying(refused, why)
    } else {
      progress?.replaying(
        blocked ? 'after-failure' : checkpoint ? 'inputs-differ' : (this.copySkipped ?? 'absent'),
      )
    }
    return restore(0)
  }

  close() {
    this.closed = true
    this.replay?.stop()
    clearTimeout(this.flushTimer)
    this.copier?.stop()
    if (writers.get(this.code) === this) {
      writers.delete(this.code)
    }
  }
}

import { done, request } from '../runtime/saved-match-idb'
import { MatchCopier, packCopy, unpackCopy, type SavedCopy } from '../runtime/match-copies'
import type { EngineCopy } from './engine-tape'
import { frameDigest } from './frame-chain'

type Setup = {
  game: number
  format: 'commander' | 'constructed' | 'draft'
  seats: number[]
  decks: string[]
  people: number[]
  seed: number
  matchId: string
  attemptId: string
}

type Input = { seat: number; bytes?: Uint8Array }
type Frame = { seat: number; digest: string }
type Entry = Input | Frame | { cut: number } | { random: number }
type Checkpoint = { matchId: string; offset: number; copy: SavedCopy }
type SavedGame = Setup & { engineBuild: string }
type Recording = { game: SavedGame; entries: Entry[]; checkpoint?: Checkpoint }

const STORES = ['games', 'moves', 'copies']
const OUTPUT_DELAY_MS = 40
const REPLAY_WAIT_MS = 8_000
const RETRY_MS = 30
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

async function readGame(code: string, requested: Setup): Promise<Recording> {
  const tx = (await database()).transaction(STORES)
  const [game, batches, checkpoint] = await Promise.all([
    request<SavedGame | undefined>(tx.objectStore('games').get(code)),
    request<Entry[][]>(tx.objectStore('moves').getAll(rows(code))),
    request<Checkpoint | undefined>(tx.objectStore('copies').get(code)),
  ])
  const deal = (setup: Setup) =>
    JSON.stringify([setup.game, setup.format, setup.seats, setup.decks, setup.people])
  if (!game || deal(game) !== deal(requested)) {
    throw new Error('The saved game does not match this deal')
  }
  return { game, entries: batches.flat(), checkpoint }
}

/** Each seat has its own frame stream. Their relative delivery order can vary across workers. */
export class HostReplay {
  private readonly received = new Map<number, string[]>()

  frame({ seat, digest }: Frame) {
    const frames = this.received.get(seat) ?? []
    frames.push(digest)
    this.received.set(seat, frames)
  }

  private async check({ seat, digest }: Frame) {
    const end = Date.now() + REPLAY_WAIT_MS
    while (!this.received.get(seat)?.length) {
      if (Date.now() > end) {
        throw new Error('The game stopped before the saved decision')
      }
      await new Promise((resolve) => setTimeout(resolve, RETRY_MS))
    }
    if (this.received.get(seat)?.shift() !== digest) {
      throw new Error('Restored game differs from the saved game')
    }
  }

  async replay(entries: Entry[], send: (op: Input) => Promise<number | undefined>) {
    let random: number | undefined
    for (const entry of entries) {
      if ('digest' in entry) {
        await this.check(entry)
      } else if ('random' in entry) {
        if (entry.random !== random) {
          throw new Error('The restored random stream differs')
        }
      } else if ('seat' in entry) {
        random = await send(entry)
      }
    }
  }

  // The last committed input can have reached the engine after the last durable output.
  tail() {
    return [...this.received].flatMap(([seat, remaining]) =>
      remaining.map((digest) => ({ seat, digest })),
    )
  }
}

/**
 * One writer under the host's table lock. Append the ordered input before the worker sees it,
 * including a detach before another page takes over a guest. Later writes add only the new tail.
 */
export class HostJournal {
  readonly setup: Setup
  private readonly code: string
  private readonly db: IDBDatabase
  private saved?: Recording
  private replay?: HostReplay
  private pending: Entry[] = []
  private offset = 0
  private commands = Promise.resolve()
  private closed = false
  private copier?: MatchCopier
  private turn = () => 0
  private flushTimer?: ReturnType<typeof setTimeout>

  private constructor(code: string, db: IDBDatabase, setup: Setup, saved?: Recording) {
    this.code = code
    this.db = db
    this.setup = saved?.game ?? setup
    this.saved = saved
  }

  static async open(code: string, setup: Setup, resume: boolean) {
    const db = await database()
    const journal = new HostJournal(
      code,
      db,
      setup,
      resume ? await readGame(code, setup) : undefined,
    )
    writers.get(code)?.close()
    writers.set(code, journal)
    return journal
  }

  get savedEngine(): string | undefined {
    return this.saved?.game.engineBuild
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
    const tx = this.db.transaction('moves', 'readwrite')
    const batch = this.pending
    tx.objectStore('moves').add(batch, [this.code, this.offset])
    this.pending = []
    try {
      await done(tx)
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
    const frame = { seat, digest: frameDigest(bytes) }
    if (this.replay) {
      this.replay.frame(frame)
    } else {
      this.observe(frame)
      this.copier?.received(this.turn(), true)
    }
  }

  cut(ordinal: number) {
    if (!this.closed && !this.replay) {
      this.observe({ cut: ordinal })
    }
  }

  send(input: Input, apply: () => Promise<number | undefined>) {
    return this.schedule(async () => {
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
    this.copier = new MatchCopier(
      game,
      () =>
        this.schedule(async () => {
          const copy = await take()
          await this.flush()
          offset = this.offset
          return copy
        }),
      async (copy) => {
        // Keep engine images separate from the input log. Packing runs outside the input queue.
        const packed = await packCopy({ ...copy, tape: [] })
        this.check()
        const tx = this.db.transaction('copies', 'readwrite')
        tx.objectStore('copies').put(
          { matchId: this.setup.matchId, offset, copy: packed } satisfies Checkpoint,
          this.code,
        )
        await done(tx)
      },
    )
  }

  async openMatch<T>(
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
    if (game.engineBuild !== engineBuild) {
      throw new Error('This table needs the engine it started on')
    }
    const cuts = entries.flatMap((entry) => ('cut' in entry ? [entry.cut] : []))
    const restore = async (offset: number, copy?: EngineCopy) => {
      this.check()
      const replay = (this.replay = new HostReplay())
      const match = await start(cuts, copy)
      await replay.replay(entries.slice(offset), send)
      if (await liveClock()) {
        throw new Error('The restored AI reached an unrecorded decision')
      }
      this.check()
      this.offset = entries.length
      this.saved = undefined
      this.replay = undefined
      for (const frame of replay.tail()) {
        this.observe(frame)
      }
      return match
    }
    if (
      checkpoint &&
      checkpoint.matchId === game.matchId &&
      Number.isSafeInteger(checkpoint.offset) &&
      checkpoint.offset > 0 &&
      checkpoint.offset <= entries.length
    ) {
      const copy = await unpackCopy(checkpoint.copy, { config: { engineBuild }, inputs: [] })
      if (typeof copy !== 'string') {
        try {
          return await restore(checkpoint.offset, copy)
        } catch {
          // Starting over discards the worker that loaded the rejected image.
        }
      }
    }
    return restore(0)
  }

  close() {
    this.closed = true
    clearTimeout(this.flushTimer)
    this.copier?.stop()
    if (writers.get(this.code) === this) {
      writers.delete(this.code)
    }
  }
}

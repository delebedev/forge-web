import { gunzip } from 'node:zlib'
import { promisify } from 'node:util'
import { Logger } from '../platform/log.ts'
import {
  bundle,
  deltaSchema,
  headerSchema,
  mergeDeltas,
  statusSchema,
  utf8,
  withoutPlayer,
  type ReplayBundle,
} from './journal.ts'
import type { ArchivableReplay, MatchReplayStore, ReplayPlayer } from './store.ts'

const log = new Logger('forge.web.server.replays.ReplayArchive')

const DAY_MS = 86_400_000
const TICK_MS = 60_000
const REQUEST_TIMEOUT_MS = 60_000
const LEVEL = 9
const SUFFIX = '.jsonl.zst'

/** What the archive needs of a bucket. */
export interface ArchiveBucket {
  put(key: string, bytes: Uint8Array): Promise<void>
  /** Null when there is no such key. */
  get(key: string): Promise<Uint8Array | null>
  /** Every key that starts with `prefix`, in order. */
  keys(prefix?: string): AsyncIterable<string>
  delete(key: string): Promise<void>
}

export interface ArchiveBucketConfig {
  endpoint: string
  bucket: string
  accessKeyId: string
  secretAccessKey: string
}

export function s3Bucket(
  config: ArchiveBucketConfig,
  timeoutMs = REQUEST_TIMEOUT_MS,
): ArchiveBucket {
  // Bun takes the region from the endpoint: `auto` for R2.
  const client = new Bun.S3Client({ ...config })
  const timely = <T>(request: Promise<T>) => withTimeout(request, timeoutMs)
  return {
    async put(key, bytes) {
      // The client cannot cancel a write, and one that finished late could bring back a deleted game.
      const response = await fetch(client.presign(key, { method: 'PUT', expiresIn: 300 }), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/zstd' },
        body: new Uint8Array(bytes),
        signal: AbortSignal.timeout(timeoutMs),
      })
      if (!response.ok) {
        throw new Error(`Archive upload answered HTTP ${response.status}`)
      }
    },
    async get(key) {
      const response = await fetch(client.presign(key, { method: 'GET', expiresIn: 300 }), {
        signal: AbortSignal.timeout(timeoutMs),
      })
      if (response.status === 404) {
        return null
      }
      if (!response.ok) {
        throw new Error(`Archive download answered HTTP ${response.status}`)
      }
      return response.bytes()
    },
    async *keys(prefix = '') {
      let startAfter: string | undefined
      do {
        const page = await timely(
          client.list({ prefix, maxKeys: 1000, ...(startAfter && { startAfter }) }),
        )
        const keys = page.contents?.map((object) => object.key) ?? []
        yield* keys
        startAfter = page.isTruncated ? keys.at(-1) : undefined
      } while (startAfter)
    },
    async delete(key) {
      await timely(client.delete(key))
    },
  }
}

/** A request that never settles must not stop the archive for good. */
async function withTimeout<T>(request: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Archive request timed out')), timeoutMs)
  })
  try {
    return await Promise.race([request, timeout])
  } finally {
    clearTimeout(timer)
  }
}

/** A match that goes on after it was archived keeps its key, so the longer copy replaces the shorter. */
export function archiveKey(game: ArchivableReplay): string {
  return `${dayPrefix(game.createdAtMs)}${game.matchId}${SUFFIX}`
}

const dayPrefix = (ms: number) => `${new Date(ms).toISOString().slice(0, 10).replaceAll('-', '/')}/`

interface Extent {
  seq: number
  complete: boolean
}

const extentOf = (replay: ReplayBundle): Extent => ({
  seq: replay.events.at(-1)?.seq ?? 0,
  complete: replay.status.complete,
})

const holdsMore = (a: Extent, b: Extent) =>
  a.seq > b.seq || (a.seq === b.seq && a.complete && !b.complete)

/** Only games archived before the archive stopped keeping players name one in their key. */
function belongsTo(key: string, { deviceId, accountId }: ReplayPlayer): boolean {
  const [, device, account] = key.slice(key.lastIndexOf('/') + 1, -SUFFIX.length).split('.')
  return (!!deviceId && device === deviceId) || (!!accountId && account === accountId)
}

/**
 * One line with the header, without who played, and the status, then the journal's own lines.
 * Decompression and compression run on worker threads and the journal is never parsed here, so a
 * large game does not hold up requests.
 */
export async function packReplay(game: ArchivableReplay): Promise<Uint8Array> {
  const lines =
    game.compressed.length === 0 ? new Uint8Array() : await promisify(gunzip)(game.compressed)
  const { header, status } = game.journal
  const head = utf8(`${JSON.stringify({ header: withoutPlayer(header), status })}\n`)
  return Bun.zstdCompress(Buffer.concat([head, lines]), { level: LEVEL })
}

/** The archived game as the operator export would return it. */
export async function unpackReplay(bytes: Uint8Array): Promise<ReplayBundle> {
  const [head, ...lines] = (await Bun.zstdDecompress(bytes)).toString('utf8').trimEnd().split('\n')
  const { header, status } = JSON.parse(head!) as { header: unknown; status: unknown }
  const deltas = lines.map((line) => deltaSchema.parse(JSON.parse(line)))
  return bundle(headerSchema.parse(header), mergeDeltas(deltas), statusSchema.parse(status))
}

export interface ReplayArchiveHealth {
  /** Games waiting, whether due yet or not. */
  pending: number
  /** Uploads since the start; a resumed game counts again. */
  archived: number
  /** Failed attempts since the start; one game can fail many times. */
  failures: number
  lastArchivedAt?: string
}

/** Moves each finished or abandoned game from the replay store to a private bucket, one at a time. */
export class ReplayArchive {
  private readonly store: MatchReplayStore
  private readonly bucket: ArchiveBucket
  private readonly now: () => number
  private timer: ReturnType<typeof setInterval> | null = null
  private pass: Promise<void> | null = null
  private closed = false
  /** Matches that failed, the latest last. They go after the others, so none holds up the rest. */
  private readonly failed = new Set<string>()
  private archived = 0
  private failures = 0
  private lastArchivedAt: number | null = null

  constructor(store: MatchReplayStore, bucket: ArchiveBucket, now: () => number = Date.now) {
    this.store = store
    this.bucket = bucket
    this.now = now
  }

  start(): void {
    if (this.closed) {
      return
    }
    this.timer ??= setInterval(() => void this.run(), TICK_MS)
  }

  close(): void {
    this.closed = true
    if (this.timer !== null) {
      clearInterval(this.timer)
    }
  }

  health(): ReplayArchiveHealth {
    return {
      pending: this.store.pending,
      archived: this.archived,
      failures: this.failures,
      ...(this.lastArchivedAt === null
        ? {}
        : { lastArchivedAt: new Date(this.lastArchivedAt).toISOString() }),
    }
  }

  /** Archives every game that is due; a call during a pass joins it. */
  run(): Promise<void> {
    this.pass ??= this.archiveDue().finally(() => {
      this.pass = null
    })
    return this.pass
  }

  private async archiveDue() {
    const due = new Set(this.store.dueForArchive())
    const again = [...this.failed].filter((matchId) => due.delete(matchId))
    for (const matchId of [...due, ...again]) {
      if (this.closed) {
        return
      }
      let read = false
      try {
        const game = await this.store.readForArchive(matchId)
        if (game === null) {
          continue
        }
        const packed = await packReplay(game)
        read = true
        await this.putUnlessShorter(game, packed)
        await this.store.markArchived(game)
      } catch (cause) {
        this.failures++
        this.failed.delete(matchId)
        this.failed.add(matchId)
        log.warn(`Replay archiving failed (matchId=${matchId})`, {}, cause)
        if (read) {
          // The bucket may be unreachable, so the other games wait for the next pass.
          return
        }
        continue
      }
      this.failed.delete(matchId)
      this.archived++
      this.lastArchivedAt = this.now()
    }
  }

  /** A browser that missed an acknowledgement can send the start of an archived game again. */
  private async putUnlessShorter(game: ArchivableReplay, packed: Uint8Array) {
    const key = archiveKey(game)
    const { seq, status } = game.journal
    const stored = await this.bucket.get(key)
    if (
      stored === null ||
      !holdsMore(extentOf(await unpackReplay(stored)), { seq, complete: status.complete })
    ) {
      await this.bucket.put(key, packed)
    }
  }

  /** A game's files: more than one for some older games. Its id does not tell its day, so this looks at each. */
  private async keysOf(matchId: string): Promise<string[]> {
    const days: string[] = []
    for await (const first of this.bucket.keys()) {
      for (
        let day = Date.parse(first.slice(0, 10).replaceAll('/', '-'));
        day <= this.now();
        day += DAY_MS
      ) {
        days.push(dayPrefix(day))
      }
      break
    }
    const keys = await Promise.all(
      days.map((day) => Array.fromAsync(this.bucket.keys(`${day}${matchId}.`))),
    )
    return keys.flat()
  }

  /** The most complete copy of a game. */
  async find(matchId: string): Promise<ReplayBundle | null> {
    let best: ReplayBundle | null = null
    for (const key of await this.keysOf(matchId)) {
      const bytes = await this.bucket.get(key)
      const replay = bytes && (await unpackReplay(bytes))
      if (replay && (!best || holdsMore(extentOf(replay), extentOf(best)))) {
        best = replay
      }
    }
    return best
  }

  /** Deletes an archived game, after the disk store's, and returns how many files it had. */
  async delete(matchId: string): Promise<number> {
    // A running pass may still hold the game the disk store has just deleted.
    await this.pass
    const keys = await this.keysOf(matchId)
    for (const key of keys) {
      await this.bucket.delete(key)
    }
    return keys.length
  }

  /** Deletes a player's archived games, after the disk store's, and returns how many there were. */
  async deletePlayer(player: ReplayPlayer): Promise<number> {
    // A running pass may still hold a game the disk store has just deleted.
    await this.pass
    let deleted = 0
    for await (const key of this.bucket.keys()) {
      if (key.endsWith(SUFFIX) && belongsTo(key, player)) {
        await this.bucket.delete(key)
        deleted++
      }
    }
    return deleted
  }
}

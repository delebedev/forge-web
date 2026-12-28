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
  type ReplayBundle,
} from './journal.ts'
import type { ArchivableReplay, MatchReplayStore, ReplayPlayer } from './store.ts'

const log = new Logger('forge.web.server.replays.ReplayArchive')

const TICK_MS = 60_000
const REQUEST_TIMEOUT_MS = 60_000
const LEVEL = 9
const SUFFIX = '.jsonl.zst'

/** What the archive needs of a bucket. */
export interface ArchiveBucket {
  put(key: string, bytes: Uint8Array): Promise<void>
  /** Every key in the bucket. */
  keys(): AsyncIterable<string>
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
    async *keys() {
      let startAfter: string | undefined
      do {
        const page = await timely(client.list({ maxKeys: 1000, ...(startAfter && { startAfter }) }))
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

/**
 * A continuation replaces its earlier copy. A new prefix after eviction gets its own copy,
 * with the same match, device and account fields for lookup and deletion.
 */
export function archiveKey(game: ArchivableReplay): string {
  const day = new Date(game.createdAtMs).toISOString().slice(0, 10).replaceAll('-', '/')
  const restart = game.journal.restart
  return `${day}/${game.matchId}.${game.deviceId ?? ''}.${game.accountId ?? ''}${restart ? `.${restart.archiveId}` : ''}${SUFFIX}`
}

function belongsTo(key: string, { deviceId, accountId }: ReplayPlayer): boolean {
  const [, device, account] = key.slice(key.lastIndexOf('/') + 1, -SUFFIX.length).split('.')
  return (!!deviceId && device === deviceId) || (!!accountId && account === accountId)
}

/**
 * One line with the header and status, then the journal's own lines. Decompression and compression run on
 * worker threads and the journal is never parsed here, so a large game does not hold up requests.
 */
export async function packReplay(game: ArchivableReplay): Promise<Uint8Array> {
  const lines =
    game.compressed.length === 0 ? new Uint8Array() : await promisify(gunzip)(game.compressed)
  const head = utf8(`${JSON.stringify({ header: game.journal.header, status: game.status })}\n`)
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
  /** Games the disk store dropped before they were archived: each one is lost. */
  lost: number
  lastArchivedAt?: string
}

/** Copies each finished or abandoned game from the replay store to a private bucket, one at a time. */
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
      ...this.store.unarchived(),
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
        await this.bucket.put(archiveKey(game), packed)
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

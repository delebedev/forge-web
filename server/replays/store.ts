import { mkdirSync } from 'node:fs'
import { open, readFile, readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { gunzipSync, gzipSync } from 'node:zlib'
import { Logger } from '../platform/log.ts'
import { appendMember, length } from './files.ts'
import {
  BROWSER_MATCH_ID,
  BROWSER_REPLAY_FORMATS,
  InvalidReplay,
  MATCH_ID,
  UUID_PATTERN,
  bundle,
  decodeBundle,
  deltaSchema,
  encodeDelta,
  envelopeBytes,
  headerOf,
  mergeDeltas,
  isEmptyDelta,
  metadataSchema,
  requireReplay,
  utf8,
  withoutPlayer,
  type AppendedJournal,
  type JournalMetadata,
  type ReplayBundle,
  type ReplayContext,
  type ReplayDelta,
  type ReplayEvent,
  type ReplayHeader,
} from './journal.ts'
import { ReplayQuota } from './quota.ts'

const log = new Logger('forge.web.server.match.MatchReplayStore')

const SEGMENT = '.browser-0.chunks.gz'
const HOUR_MS = 60 * 60_000
const MIN_REPLAY_BYTES = 64 * 1024
const MAX_QUEUED_OPERATIONS = 8
/** A match without an end is archived once it has been silent this long. */
const ABANDONED_MS = 30 * 60_000
/** An archived match without an end stays this long after its last chunk, for the player to go on with it. */
const RESUMABLE_MS = 6 * HOUR_MS
/** How long matches stay when no archive takes them. */
const UNARCHIVED_RETENTION_MS = 7 * 24 * HOUR_MS
/** A younger uncommitted file may be one that another server, about to stop, is still writing. */
const UNCOMMITTED_MS = 15 * 60_000

export class ReplayStorageBusy extends Error {
  constructor() {
    super('Replay storage is busy; retry later')
  }
}

/** A chunk that continues a match the disk does not hold, usually because the archive has it. */
export class ReplayNotStored extends Error {
  constructor() {
    super('Replay is no longer stored')
  }
}

export interface ReplayOwner {
  deviceId: string
  accountId: string | null
}

/** Journals written before device ids carry only an account, which keeps owning them. */
function owns(
  owner: ReplayOwner,
  storedDeviceId: string | null,
  storedAccountId: string | null,
): boolean {
  if (storedDeviceId !== null) {
    return storedDeviceId === owner.deviceId
  }
  return storedAccountId === null || storedAccountId === owner.accountId
}

/** Stored events as a retry must repeat them. `random` can be learnt between the two sends. */
const eventsKey = (events: readonly ReplayEvent[]) =>
  JSON.stringify(events.map(({ random: _random, ...event }) => event))

/** The first chunk's context with the latest chunk's AI cuts: every chunk lists all known so far. */
function withCuts(first: ReplayContext, latest: ReplayContext): ReplayContext {
  const { aiCuts: _cuts, aiCutsAt: _at, aiCutsReplayed: _replayed, ...context } = first
  const { aiCuts, aiCutsAt, aiCutsReplayed } = latest
  return aiCuts ? { ...context, aiCuts, aiCutsAt, aiCutsReplayed } : context
}

export interface ReplayStoreConfig {
  root: string
  maxBytes?: number
  maxMatchBytes?: number
  /** Whether an archive takes the matches; without one they expire. */
  archived?: boolean
}

/** Whose games to delete: every game of the device and every game of the account. */
export interface ReplayPlayer {
  deviceId?: string | undefined
  accountId?: string | undefined
}

/** One journal as committed, for the archive to copy outside the storage queue. */
export interface ArchivableReplay {
  matchId: string
  createdAtMs: number
  journal: AppendedJournal
  /** Gzip members of one JSON line each. */
  compressed: Uint8Array
}

export interface ReplayStorageHealth {
  bytesUsed: number
  maxBytes: number
}

/**
 * Where recorded games wait for the archive: a finished one leaves once archived, and nothing leaves for space.
 * Browser replay journals under `<state>/replays`. `<id>.browser-meta.json` is the commit record for
 * `<id>.browser-0.chunks.gz`, a concatenation of gzip members of one JSON line each; bytes past
 * the record were never acknowledged. Operations run one at a time, like the previous server's storage thread.
 */
export class MatchReplayStore {
  private readonly root: string
  private readonly maxMatchBytes: number
  private readonly archived: boolean
  private readonly now: () => number
  private readonly quota: ReplayQuota
  private queue: Promise<unknown> = Promise.resolve()
  private queued = 0
  private closed = false
  /** Matches the archive does not hold as stored. */
  private readonly unarchived = new Map<string, { complete: boolean; lastWriteMs: number }>()
  private maintenance: ReturnType<typeof setInterval> | null = null

  constructor(config: ReplayStoreConfig, now: () => number = Date.now) {
    this.root = config.root
    const maxBytes = config.maxBytes ?? 512 * 1024 * 1024
    this.maxMatchBytes = config.maxMatchBytes ?? 32 * 1024 * 1024
    this.archived = config.archived ?? false
    this.now = now
    if (maxBytes < MIN_REPLAY_BYTES) {
      throw new Error(`Replay storage quota must be at least ${MIN_REPLAY_BYTES} bytes`)
    }
    if (this.maxMatchBytes < MIN_REPLAY_BYTES || this.maxMatchBytes > maxBytes) {
      throw new Error(`Replay match quota must be between ${MIN_REPLAY_BYTES} and total quota`)
    }
    try {
      mkdirSync(this.root, { recursive: true })
    } catch (cause) {
      log.error(`Replay storage unavailable (directory=${this.root})`, {}, cause)
    }
    this.quota = new ReplayQuota(this.root, maxBytes)
  }

  /** Runs maintenance now and hourly after that; another call starts the hour again. */
  startMaintenance(): void {
    if (this.closed) {
      return
    }
    if (this.maintenance !== null) {
      clearInterval(this.maintenance)
    }
    const run = () => {
      void this.enqueue(() => this.cleanupFiles()).catch((cause) =>
        log.error('Replay cleanup failed', {}, cause),
      )
    }
    run()
    this.maintenance = setInterval(run, HOUR_MS)
  }

  /** Accepts nothing more and resolves when everything accepted is on disk. */
  async close(): Promise<void> {
    this.closed = true
    if (this.maintenance !== null) {
      clearInterval(this.maintenance)
    }
    await this.queue
  }

  health(): ReplayStorageHealth {
    return { bytesUsed: this.quota.bytesUsed, maxBytes: this.quota.maxBytes }
  }

  ingestBrowserChunk(
    owner: ReplayOwner,
    matchId: string,
    afterSeq: number,
    body: Uint8Array,
  ): Promise<number> {
    return this.submit(() => this.ingestChunk(owner, matchId, afterSeq, body))
  }

  export(matchId: string): Promise<ReplayBundle | null> {
    return this.submit(() => this.exportJournal(matchId))
  }

  cleanup(): Promise<void> {
    return this.submit(() => this.cleanupFiles())
  }

  /** Matches waiting to be archived. */
  get pending(): number {
    return this.unarchived.size
  }

  dueForArchive(): string[] {
    const silentSince = this.now() - ABANDONED_MS
    return [...this.unarchived]
      .filter(([, { complete, lastWriteMs }]) => complete || lastWriteMs <= silentSince)
      .map(([matchId]) => matchId)
  }

  /** Null when the match was removed. */
  readForArchive(matchId: string): Promise<ArchivableReplay | null> {
    return this.enqueue(async () => {
      const metadata = await this.readMetadata(matchId)
      if (!metadata) {
        // Another server on this folder removed it.
        this.unarchived.delete(matchId)
        return null
      }
      const { journal } = metadata
      return {
        matchId,
        createdAtMs: metadata.createdAtMs,
        journal,
        compressed: await this.readMembers(matchId, journal),
      }
    })
  }

  /** The archive holds this version: a finished match leaves the disk. One that went on meanwhile stays due. */
  markArchived({ matchId, journal }: ArchivableReplay): Promise<void> {
    return this.enqueue(async () => {
      if (this.closed) {
        // The next server may be writing this journal. It archives the match again under the same key.
        return
      }
      const metadata = await this.readMetadata(matchId)
      if (!metadata || JSON.stringify(metadata.journal) !== JSON.stringify(journal)) {
        return
      }
      if (journal.status.complete) {
        await this.remove(matchId)
        return
      }
      const next: JournalMetadata = { ...metadata, archived: true }
      await this.quota.write(this.metadataFile(matchId), utf8(JSON.stringify(next)))
      this.unarchived.delete(matchId)
    })
  }

  /** Removes a match and answers whether it was here. */
  delete(matchId: string): Promise<boolean> {
    return this.enqueue(async () => {
      requireReplay(MATCH_ID.test(matchId), 'Invalid matchId')
      const stored = (await this.storedMatches()).includes(matchId)
      if (stored) {
        await this.remove(matchId)
      }
      return stored
    })
  }

  /** Removes every journal of a device or an account; `failed` ones could not be checked or removed. */
  deletePlayer(player: ReplayPlayer): Promise<{ deleted: number; failed: number }> {
    return this.enqueue(async () => {
      let deleted = 0
      let failed = 0
      for (const matchId of await this.storedMatches()) {
        try {
          const metadata = await this.readMetadata(matchId)
          const context = metadata?.journal.header.context
          const device = metadata?.deviceId ?? context?.deviceId
          const account = metadata?.accountId ?? context?.accountId
          if (
            (player.deviceId && device === player.deviceId) ||
            (player.accountId && account === player.accountId)
          ) {
            await this.remove(matchId)
            deleted++
          }
        } catch (cause) {
          failed++
          log.error(`Replay deletion failed (matchId=${matchId})`, {}, cause)
        }
      }
      return { deleted, failed }
    })
  }

  /** Queues `action` behind every earlier operation; a full queue rejects instead of buffering bodies. */
  private submit<T>(action: () => Promise<T>): Promise<T> {
    if (this.closed || this.queued >= MAX_QUEUED_OPERATIONS) {
      return Promise.reject(new ReplayStorageBusy())
    }
    this.queued++
    return this.enqueue(action).finally(() => this.queued--)
  }

  private enqueue<T>(action: () => Promise<T>): Promise<T> {
    const run = this.queue.then(action)
    this.queue = run.catch(() => {})
    return run
  }

  private async ingestChunk(
    owner: ReplayOwner,
    matchId: string,
    afterSeq: number,
    body: Uint8Array,
  ): Promise<number> {
    requireReplay(BROWSER_MATCH_ID.test(matchId), 'Invalid browser match identity')
    requireReplay(afterSeq >= 0, 'Invalid replay sequence')
    requireReplay(body.length <= this.maxMatchBytes, 'Replay match quota exceeded')
    const chunk = decodeBundle(body)
    const context = chunk.context
    requireReplay(context !== null, 'Browser replay context is required')
    requireReplay(
      chunk.source === 'forge-web-browser' && context.execution === 'browser',
      'Invalid replay source',
    )
    requireReplay(
      context.matchId === matchId && chunk.matchId === matchId,
      'Replay match identity mismatch',
    )
    requireReplay(UUID_PATTERN.test(context.attemptId ?? ''), 'Invalid replay attempt identity')
    requireReplay(BROWSER_REPLAY_FORMATS.has(context.gameType ?? ''), 'Invalid replay format')
    requireReplay(
      chunk.events.length <= 10_000 && chunk.batches.length <= 10_000,
      'Replay chunk is too complex',
    )
    requireReplay(
      chunk.events.every((event, index) => event.seq === afterSeq + index + 1),
      'Replay chunk sequence is not contiguous',
    )
    const metadata = await this.readMetadata(matchId)
    const prior = metadata?.journal ?? null
    const [deviceId, accountId] = this.journalOwner(owner, metadata, prior?.header.context ?? null)
    requireReplay(
      prior === null || prior.header.context?.attemptId === context.attemptId,
      'Replay attempt identity mismatch',
    )
    const committedSeq = prior?.seq ?? 0
    if (prior === null && afterSeq > 0) {
      throw new ReplayNotStored()
    }
    requireReplay(afterSeq <= committedSeq, 'Replay chunk has a gap')
    if (afterSeq < committedSeq) {
      const retained = await this.readAppended(matchId, prior!)
      const written = retained.events.filter(
        (event) => event.seq > afterSeq && event.seq <= afterSeq + chunk.events.length,
      )
      requireReplay(
        eventsKey(written) === eventsKey(chunk.events) &&
          afterSeq + chunk.events.length <= committedSeq,
        'Replay chunk conflicts with stored sequence',
      )
      return committedSeq
    }
    let status = chunk.status
    if (prior !== null) {
      requireReplay(
        !prior.status.complete || chunk.events.length === 0,
        'Replay is already complete',
      )
      status = {
        ...chunk.status,
        complete: prior.status.complete || chunk.status.complete,
        reason: prior.status.complete ? prior.status.reason : chunk.status.reason,
        truncated: prior.status.truncated || chunk.status.truncated,
      }
    }
    const line = isEmptyDelta(chunk) ? new Uint8Array() : encodeDelta(chunk)
    const events = (prior?.events ?? 0) + chunk.events.length
    const batches = (prior?.batches ?? 0) + chunk.batches.length
    requireReplay(events <= 100_000 && batches <= 50_000, 'Replay is too complex')
    const decodedBytes = (prior?.decodedBytes ?? 0) + line.length
    const header: ReplayHeader = {
      ...headerOf(chunk),
      context: withCuts(prior?.header.context ?? { ...context, deviceId, accountId }, context),
    }
    requireReplay(
      decodedBytes + envelopeBytes(header, status) <= this.maxMatchBytes,
      'Replay match quota exceeded',
    )
    const member = line.length === 0 ? line : gzipSync(line, { level: 1 })
    const journal: AppendedJournal = {
      generation: 0,
      bytes: (prior?.bytes ?? 0) + member.length,
      header,
      status,
      seq: chunk.events.at(-1)?.seq ?? committedSeq,
      events,
      batches,
      decodedBytes,
    }
    const base = metadata ?? { deviceId, accountId, createdAtMs: this.now() }
    await this.appendJournal(matchId, prior?.bytes ?? 0, member, {
      ...base,
      journal,
      archived: false,
    })
    return journal.seq
  }

  /**
   * The journal's stored device and account. The uploader must own the journal; its own identity sets the owner
   * only when the journal has none yet, so a later upload cannot change who owns it.
   */
  private journalOwner(
    owner: ReplayOwner,
    metadata: JournalMetadata | null,
    context: ReplayContext | null,
  ): [string | null, string | null] {
    const stored = [
      metadata && ([metadata.deviceId, metadata.accountId] as const),
      context && ([context.deviceId, context.accountId] as const),
    ].filter(
      (pair): pair is readonly [string | null, string | null] =>
        pair !== null && (pair[0] !== null || pair[1] !== null),
    )
    for (const [device, account] of stored) {
      requireReplay(owns(owner, device, account), 'Replay belongs to another player')
    }
    const first = stored[0]
    return first ? [first[0], first[1]] : [owner.deviceId, owner.accountId]
  }

  private async appendJournal(
    matchId: string,
    committedBytes: number,
    member: Uint8Array,
    metadata: JournalMetadata,
  ) {
    this.quota.requireReady()
    const segment = this.segmentFile(matchId)
    const metadataBytes = utf8(JSON.stringify(metadata))
    this.quota.reserve(
      committedBytes +
        member.length -
        (await length(segment)) +
        (metadataBytes.length - (await length(this.metadataFile(matchId)))),
    )
    // An empty member still truncates an unacknowledged tail, which the reservation already subtracted.
    const before = await length(segment)
    try {
      await appendMember(segment, committedBytes, member)
    } finally {
      this.quota.adjust((await length(segment)) - before)
    }
    // The metadata write commits the appended member; the acknowledgement follows it.
    await this.quota.write(this.metadataFile(matchId), metadataBytes)
    this.unarchived.set(matchId, {
      complete: metadata.journal.status.complete,
      lastWriteMs: this.now(),
    })
  }

  private async exportJournal(matchId: string): Promise<ReplayBundle | null> {
    requireReplay(MATCH_ID.test(matchId), 'Invalid matchId')
    try {
      const metadata = await this.readMetadata(matchId)
      return metadata && (await this.readAppended(matchId, metadata.journal))
    } catch (cause) {
      log.warn(`Replay export failed (matchId=${matchId})`, {}, cause)
      return null
    }
  }

  /** The committed bytes of a journal's segment. */
  private async readMembers(matchId: string, journal: AppendedJournal): Promise<Buffer> {
    const handle = await open(this.segmentFile(matchId), 'r')
    try {
      const members = Buffer.alloc(journal.bytes)
      const { bytesRead } = await handle.read(members, 0, journal.bytes, 0)
      if (bytesRead < journal.bytes) {
        throw new InvalidReplay('Replay journal is shorter than its commit record')
      }
      return members
    } finally {
      await handle.close()
    }
  }

  /** Merges the committed members of a journal under its commit record's header and status. */
  private async readAppended(matchId: string, journal: AppendedJournal): Promise<ReplayBundle> {
    if (journal.decodedBytes > this.maxMatchBytes) {
      throw new InvalidReplay('Replay match quota exceeded')
    }
    const compressed = await this.readMembers(matchId, journal)
    const deltas: ReplayDelta[] = []
    // A journal whose chunks carried only status commits no member.
    if (compressed.length > 0) {
      let decoded = 0
      for (const line of gunzipSync(compressed)
        .toString('utf8')
        .split(/\r\n|\r|\n/)) {
        if (line === '') {
          continue
        }
        decoded += line.length + 1
        if (decoded > this.maxMatchBytes) {
          throw new InvalidReplay('Replay match quota exceeded')
        }
        deltas.push(deltaSchema.parse(JSON.parse(line)))
      }
    }
    const merged = mergeDeltas(deltas)
    if (merged.events.length > 0 && merged.events.at(-1)!.seq !== journal.seq) {
      throw new Error('Replay journal does not match its commit record')
    }
    return bundle(withoutPlayer(journal.header), merged, journal.status)
  }

  /** The commit record goes first: a segment left without one is dropped by cleanup. */
  private async remove(matchId: string) {
    await this.quota.delete(this.metadataFile(matchId))
    await this.quota.delete(this.segmentFile(matchId))
    this.unarchived.delete(matchId)
  }

  private async cleanupFiles(): Promise<void> {
    try {
      await this.cleanupLeftovers()
      const stored = new Set(await this.storedMatches())
      for (const matchId of stored) {
        try {
          await this.cleanupMatch(matchId)
        } catch (cause) {
          log.error(`Replay cleanup failed (matchId=${matchId})`, {}, cause)
        }
      }
      for (const matchId of this.unarchived.keys()) {
        // Another server on this folder removed it.
        if (!stored.has(matchId)) {
          this.unarchived.delete(matchId)
        }
      }
    } finally {
      await this.quota.measure()
    }
  }

  private async cleanupMatch(matchId: string) {
    const segment = this.segmentFile(matchId)
    const lastWriteMs = (await stat(segment)).mtimeMs
    const silentMs = this.now() - lastWriteMs
    const metadata = await this.readMetadata(matchId)
    if (metadata === null) {
      // A segment without a commit record holds no acknowledged chunk.
      if (silentMs >= UNCOMMITTED_MS) {
        await this.quota.delete(segment)
      }
      return
    }
    const { complete } = metadata.journal.status
    const leaves = metadata.archived
      ? complete || silentMs >= RESUMABLE_MS
      : !this.archived && this.now() >= metadata.createdAtMs + UNARCHIVED_RETENTION_MS
    if (leaves) {
      await this.remove(matchId)
    } else if (!metadata.archived) {
      const known = this.unarchived.get(matchId)?.lastWriteMs ?? 0
      this.unarchived.set(matchId, { complete, lastWriteMs: Math.max(known, lastWriteMs) })
    }
  }

  private async storedMatches(): Promise<string[]> {
    return (await readdir(this.root))
      .filter((name) => name.endsWith(SEGMENT))
      .map((name) => name.slice(0, -SEGMENT.length))
  }

  /** Writes that never finished, and the pins of the previous version. */
  private async cleanupLeftovers() {
    for (const name of await readdir(this.root)) {
      const temporary = name.startsWith('.') && name.endsWith('.tmp')
      if (!temporary && !name.endsWith('.pin.json')) {
        continue
      }
      const file = join(this.root, name)
      const written = (await stat(file).catch(() => null))?.mtimeMs
      if (written === undefined || (temporary && this.now() - written < UNCOMMITTED_MS)) {
        continue
      }
      await this.quota
        .delete(file)
        .catch((cause) => log.error(`Replay leftover cleanup failed (file=${name})`, {}, cause))
    }
  }

  private segmentFile(matchId: string) {
    return join(this.root, `${matchId}${SEGMENT}`)
  }

  private metadataFile(matchId: string) {
    return join(this.root, `${matchId}.browser-meta.json`)
  }

  /** Null only when no commit record exists; an unreadable one must not look like a new journal. */
  private async readMetadata(matchId: string): Promise<JournalMetadata | null> {
    let text: string
    try {
      text = await readFile(this.metadataFile(matchId), 'utf8')
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code === 'ENOENT') {
        return null
      }
      throw cause
    }
    return metadataSchema.parse(JSON.parse(text))
  }
}

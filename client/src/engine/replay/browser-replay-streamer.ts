import { REPLAY_PREFIX_MISSING } from '@contract/replay-delivery'
import { reportDiagnostic } from '@shared/observability/reporting'
import type { BrowserReplayCollector } from './browser-replay-collector'
import {
  prepareReplayChunk,
  ReplayChunkTooLargeError,
  type ReplayChunk,
  type ReplayCursor,
} from './browser-replay-chunk'
import {
  deliveryRecords,
  inFlight,
  offsetBase,
  storedBases,
  ZERO_BASE,
  type DeliveryRecord,
  type DeliveryRecords,
  type ReplayBase,
} from './replay-continuation'
import { retryAfterMs, uploadReplayChunk } from './replay-upload'
import { retiredReplayDeliveries, type RetiredReplayDeliveries } from './retired-replay-deliveries'

const FLUSH_INTERVAL_MS = 10_000
const MAX_RETRY_DELAY_MS = 5 * 60_000
const FINAL_RETRY_WINDOW_MS = 30 * 60_000
const MAX_TIMER_MS = 2_147_483_647
const MAX_CHUNKS_PER_FLUSH = 8
const RETRY_JITTER_MS = 2_000
const RETIRED_DELIVERY_ALLOWANCE_BYTES = 1_024

type ReplayFailure =
  'collection' | 'payload' | 'http' | 'network' | 'acknowledgement' | 'expired' | 'abandoned'

// Causes the product can fix. A network loss is the player's connection or a closing tab.
const REPORTED_FAILURES = new Set<ReplayFailure>([
  'collection',
  'payload',
  'http',
  'acknowledgement',
])
// Request timeout, a journal the server retired, and admission limits are expected refusals.
const EXPECTED_REFUSALS = new Set([408, 409, 429])

export interface ReplayClock {
  now(): number
  random(): number
  schedule(callback: () => void, delay: number): ReturnType<typeof setTimeout>
  cancel(timer: ReturnType<typeof setTimeout>): void
}

const clock: ReplayClock = {
  now: () => Date.now(),
  random: () => Math.random(),
  schedule: (callback, delay) => setTimeout(callback, delay),
  cancel: (timer) => clearTimeout(timer),
}

/** Best-effort delivery of ordered browser GRE observations; gameplay never awaits it. */
export class BrowserReplayStreamer {
  private failure: {
    replay_failure: ReplayFailure
    replay_http_status?: number
  } | null = null
  private acknowledged = false
  private cursor: ReplayCursor = { seq: 0, batches: 0, responses: 0, cards: new Set() }
  private pending: (ReplayChunk & { revision: number }) | null = null
  private busy = false
  private stopped = false
  private terminal = false
  private retryAt = 0
  private failures = 0
  private finishDeadline = Infinity
  private firstObservationSent = false
  private reason = 'streaming'
  private completed = false
  private reportId: string | undefined
  private revision = 0
  private deliveredRevision = 0
  private timer: ReturnType<typeof setTimeout> | undefined
  private deadlineTimer: ReturnType<typeof setTimeout> | undefined
  private requestAbort: AbortController | null = null
  private collector: BrowserReplayCollector | null
  // The match owner keeps its active journal. Finished delivery must not keep old journals alive.
  private readonly collection: WeakRef<BrowserReplayCollector>
  private readonly matchId: string
  private readonly upload: typeof fetch
  private onChange: (() => void) | null
  private readonly time: ReplayClock
  private readonly retired: RetiredReplayDeliveries
  private readonly report: typeof reportDiagnostic
  private readonly records: DeliveryRecords
  /** Turns a rebuilt match's numbering into the stored journal's; see `continueFrom`. */
  private shift: ReplayBase = ZERO_BASE
  /** Other ends the stored journal may have (a request in flight may never have arrived). */
  private alternatives: ReplayBase[] = []
  /** What this tab knows of the stored journal: a guessed end stays pending until acknowledged. */
  private known: DeliveryRecord = {}
  /** One refill per streamer, with a stable identity across retries. */
  private restart: { id: string; pending: boolean } | null = null

  constructor(
    collector: BrowserReplayCollector,
    matchId: string,
    upload: typeof fetch = fetch,
    onChange: () => void = () => {},
    time: ReplayClock = clock,
    retired: RetiredReplayDeliveries = retiredReplayDeliveries,
    report: typeof reportDiagnostic = reportDiagnostic,
    records: DeliveryRecords = deliveryRecords,
  ) {
    this.collector = collector
    this.collection = new WeakRef(collector)
    this.matchId = matchId
    this.upload = upload
    this.onChange = onChange
    this.time = time
    this.retired = retired
    this.report = report
    this.records = records
    this.known = (collector.resumePoint && records.read(matchId)) || {}
    this.alternatives = storedBases(this.known)
    this.continueFrom(this.alternatives.shift() ?? ZERO_BASE)
    this.schedule(FLUSH_INTERVAL_MS)
  }

  /**
   * A rebuilt match replays from its start, so its own numbering would conflict with the journal
   * the server holds: its resync and later play go as the events after `stored` instead, or the
   * whole journal when nothing is stored.
   */
  private continueFrom(stored: ReplayBase): void {
    const resume = stored.seq ? this.collector!.resumePoint! : ZERO_BASE
    this.cursor = { ...resume, cards: new Set() }
    this.shift = stored.seq ? offsetBase(stored, resume, -1) : ZERO_BASE
  }

  private schedule(delay: number): void {
    if (this.timer !== undefined) {
      this.time.cancel(this.timer)
    }
    this.timer = undefined
    if (this.terminal || this.time.now() + delay > this.finishDeadline) {
      return
    }
    this.timer = this.time.schedule(
      () => {
        this.timer = undefined
        void this.flush()
      },
      Math.min(delay, MAX_TIMER_MS),
    )
  }

  observed(): void {
    if (this.firstObservationSent || this.stopped) {
      return
    }
    this.firstObservationSent = true
    queueMicrotask(() => void this.flush())
  }

  diagnostics(): {
    replay_state: string
    replay_ack_seq: number
    replay_failure?: string
    replay_http_status?: number
  } {
    return {
      replay_state: this.terminal
        ? 'failed'
        : this.busy
          ? 'uploading'
          : this.failure
            ? 'failed'
            : this.acknowledged
              ? 'acknowledged'
              : 'idle',
      replay_ack_seq: this.cursor.seq + this.shift.seq,
      ...(!this.busy || this.terminal ? this.failure : null),
    }
  }

  private notify(): void {
    if (this.stopped) {
      return
    }
    try {
      this.onChange?.()
    } catch {
      // Reporting subscribers cannot change delivery success or interrupt a retry.
    }
  }

  private failed(kind: ReplayFailure, status?: number): false {
    this.failure = {
      replay_failure: kind,
      ...(status == null ? {} : { replay_http_status: status }),
    }
    return false
  }

  /**
   * Ends delivery before the server holds the whole journal. Expiry and abandonment carry the
   * last attempt's cause; only a cause the product can fix reports, once per kind per page.
   */
  private end(kind: ReplayFailure, status?: number): false {
    const cause = kind === 'expired' || kind === 'abandoned' ? this.failure : null
    this.terminal = true
    this.failed(kind, status)
    const lost = cause ?? this.failure!
    if (
      REPORTED_FAILURES.has(lost.replay_failure) &&
      !EXPECTED_REFUSALS.has(lost.replay_http_status ?? 0) &&
      this.retired.takeFailureReport(lost.replay_failure)
    ) {
      this.report(undefined, 'Browser replay delivery failed', {
        failure_category: 'replay-delivery',
        execution: 'browser',
        match_id: this.matchId,
        replay_ack_seq: this.cursor.seq + this.shift.seq,
        ...lost,
      })
    }
    return false
  }

  private retry(response?: Response): void {
    this.failures++
    const backoff = Math.min(FLUSH_INTERVAL_MS * 2 ** (this.failures - 1), MAX_RETRY_DELAY_MS)
    const guidance = retryAfterMs(response?.headers.get('Retry-After'), this.time.now())
    const jitter = Math.floor(this.time.random() * RETRY_JITTER_MS)
    this.retryAt = this.time.now() + Math.max(backoff, guidance ?? 0) + jitter
  }

  retainedBytes(): number {
    return (
      (this.collector?.retainedBytes() ?? 0) +
      2 * (this.pending?.body.length ?? 0) +
      64 * this.cursor.cards.size +
      RETIRED_DELIVERY_ALLOWANCE_BYTES
    )
  }

  abandon(): void {
    this.stop('abandoned')
  }

  /** A rebuilt match takes over: end without a report, leaving the record to the successor. */
  handOff(): void {
    if (this.terminal) {
      return
    }
    this.terminal = this.stopped = true
    this.requestAbort?.abort()
    this.release()
  }

  private stop(reason: 'expired' | 'abandoned'): false {
    if (this.terminal) {
      return false
    }
    this.end(reason)
    this.requestAbort?.abort()
    this.release(reason)
    return false
  }

  private release(reason?: 'expired' | 'abandoned'): void {
    if (this.timer !== undefined) {
      this.time.cancel(this.timer)
    }
    if (this.deadlineTimer !== undefined) {
      this.time.cancel(this.deadlineTimer)
    }
    this.timer = this.deadlineTimer = undefined
    this.retired.release(this, reason)
    this.collector = null
    this.pending = null
    this.requestAbort = null
    this.cursor.cards.clear()
  }

  private retain(): void {
    if (!this.stopped || this.terminal) {
      return
    }
    try {
      this.retired.retain(this)
    } catch {
      this.end('collection')
      this.release()
      return
    }
    if (!this.terminal && this.deadlineTimer === undefined) {
      this.deadlineTimer = this.time.schedule(
        () => this.stop('expired'),
        Math.max(0, this.finishDeadline - this.time.now()),
      )
    }
  }

  async flush(reason = 'streaming', reportId?: string): Promise<boolean> {
    this.completed ||= reason === 'completed'
    reason = this.completed ? 'completed' : reason
    if (
      (reason !== 'streaming' && reason !== this.reason) ||
      (reportId && reportId !== this.reportId)
    ) {
      if (reason !== 'streaming') {
        this.reason = reason
      }
      if (reportId) {
        this.reportId = reportId
      }
      this.revision++
    }
    if (this.busy) {
      this.retain()
      return false
    }
    if (this.terminal) {
      return false
    }
    if (this.time.now() > this.finishDeadline) {
      return this.stop('expired')
    }
    this.collector ??= this.collection.deref() ?? null
    if (!this.collector) {
      return this.stop('abandoned')
    }
    this.retain()
    if (this.terminal) {
      return false
    }
    if (this.time.now() < this.retryAt) {
      this.schedule(this.retryAt - this.time.now())
      return false
    }
    this.busy = true
    this.notify()
    let draining = false
    try {
      for (let count = 0; count < MAX_CHUNKS_PER_FLUSH; count++) {
        if (!this.pending) {
          try {
            const chunk = prepareReplayChunk(
              this.collector,
              this.cursor,
              this.reason,
              this.reportId,
              undefined,
              this.shift,
            )
            if (this.restart?.pending && this.cursor.seq === 0 && chunk.cursor.seq === 0) {
              return this.end('collection')
            }
            if (
              chunk.cursor.seq === this.cursor.seq &&
              chunk.cursor.cards.size === this.cursor.cards.size &&
              this.deliveredRevision === this.revision
            ) {
              return true
            }
            this.pending = { ...chunk, revision: this.revision }
            this.retain()
            if (this.terminal) {
              return false
            }
          } catch (error) {
            return this.end(error instanceof ReplayChunkTooLargeError ? 'payload' : 'collection')
          }
        }
        if (this.time.now() > this.finishDeadline) {
          return this.stop('expired')
        }
        // The exact body survives uncertain commits. Expanding a retry with new events
        // would conflict with a server that committed the original request.
        const chunk = this.pending
        const afterSeq = this.cursor.seq + this.shift.seq
        this.records.write(this.matchId, inFlight(this.known, offsetBase(chunk.cursor, this.shift)))
        let response: Response
        let acknowledgement: string
        this.requestAbort = new AbortController()
        try {
          response = await uploadReplayChunk(
            this.upload,
            this.matchId,
            afterSeq,
            chunk.body,
            this.requestAbort.signal,
            this.restart?.pending ? { id: this.restart.id, more: !chunk.final } : undefined,
          )
          if (this.terminal) {
            return false
          }
          if (!response.ok) {
            if (response.status === 429 || response.status >= 500 || response.status === 408) {
              this.retry(response)
              return this.failed('http', response.status)
            }
            if (response.status === 400 && response.headers.get(REPLAY_PREFIX_MISSING) === '1') {
              if (!afterSeq || this.restart) {
                return this.end('http', response.status)
              }
              this.restart = { id: crypto.randomUUID(), pending: true }
              this.continueFrom(ZERO_BASE)
              this.known = {}
              this.alternatives = []
              this.pending = null
              this.acknowledged = false
              this.deliveredRevision = 0
              continue
            }
            const next = response.status === 400 && this.alternatives.shift()
            if (next) {
              this.continueFrom(next)
              this.pending = null
              continue
            }
            return this.end('http', response.status)
          }
          acknowledgement = (await response.text()).trim()
        } catch {
          if (this.terminal) {
            return false
          }
          this.retry()
          return this.failed('network')
        }
        this.requestAbort = null
        if (this.terminal) {
          return false
        }
        // Only a numeric acknowledgement for this exact prefix proves commitment.
        if (acknowledgement !== String(chunk.cursor.seq + this.shift.seq)) {
          this.retry()
          return this.failed('acknowledgement')
        }
        this.cursor = chunk.cursor
        this.known = { acked: offsetBase(this.cursor, this.shift) }
        this.records.write(this.matchId, this.known)
        this.alternatives = []
        this.pending = null
        this.failure = null
        this.failures = 0
        this.retryAt = 0
        this.acknowledged = true
        if (chunk.final) {
          this.deliveredRevision = chunk.revision
          if (this.restart) {
            this.restart.pending = false
          }
        }
        // A chunk that held the whole prefix ends the flush: observations that arrived during
        // its round trip wait for the next interval, so a busy game sends one request per
        // interval. A size-limited backlog or a status change made meanwhile continues now.
        if (chunk.final && this.deliveredRevision === this.revision) {
          return true
        }
      }
      draining = true
      return true
    } finally {
      this.busy = false
      this.notify()
      if (this.failure || draining) {
        this.retain()
      }
      if (this.terminal || (this.stopped && !this.failure && !draining)) {
        this.release()
      } else if (this.failure) {
        this.schedule(Math.max(0, this.retryAt - this.time.now()))
      } else if (draining) {
        this.schedule(0)
      } else if (!this.stopped) {
        this.schedule(FLUSH_INTERVAL_MS)
      }
    }
  }

  finish(reason: string): void {
    if (this.stopped) {
      return
    }
    this.stopped = true
    this.onChange = null
    this.finishDeadline = this.time.now() + FINAL_RETRY_WINDOW_MS
    if (this.timer !== undefined) {
      this.time.cancel(this.timer)
    }
    this.timer = undefined
    this.retain()
    if (this.terminal) {
      return
    }
    void this.flush(reason)
  }
}

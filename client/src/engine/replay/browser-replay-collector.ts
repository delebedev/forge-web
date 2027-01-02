import type { BrowserFailureSnapshot } from '@shared/observability/browser-failure-snapshot'
import type { CardMeta } from '@engine/state/gre-view-types'
import type { ProtoObject } from '@engine/wire/gre-proto'
import type { GreStartConfig } from '@engine/runtime/start'
import type { TranscriptBundle, TranscriptEvent } from './gre-transcript'
import type { ReplayBase } from './replay-continuation'

const DEFAULT_MAX_BYTES = 20_000_000
/**
 * Room kept for player responses once engine batches fill `maxBytes`. A response is a few
 * hundred bytes, so this holds thousands: with the seed and decks they re-run the game to its
 * end even when its recorded states stop early.
 */
const DEFAULT_RESPONSE_RESERVE_BYTES = 2_000_000

export class BrowserReplayCollector {
  private readonly batches: { messages: unknown[] }[] = []
  private readonly responses: unknown[] = []
  private readonly events: TranscriptEvent[] = []
  private readonly sent = new WeakMap<Uint8Array, TranscriptEvent>()
  private readonly cards: Record<string, Partial<CardMeta>> = {}
  private readonly startedAt = performance.now()
  private bytes = 0
  private seq = 0
  /** Engine batches and card metadata stopped at `maxBytes`; the kept states are a prefix. */
  private truncated = false
  /** Responses stopped at `maxBytes` plus the response reserve; nothing after is kept. */
  private responsesFull = false
  private diagnosticRetained = false
  private readonly config: GreStartConfig
  private readonly maxBytes: number
  private readonly responseReserveBytes: number
  private retainedSize: number | undefined
  /** Where the AI's time limit cut it off; null once one may be missing. */
  private aiCuts: number[] | null = []
  /** The journal `seq` each cut arrived after; a replay's cuts sit where the replay ended. */
  private aiCutsAt: number[] = []
  private aiCutsReplayed = 0
  /** Where a rebuilt match's resync starts; null for a match played from its start. */
  resumePoint: ReplayBase | null = null

  constructor(
    config: GreStartConfig,
    maxBytes = DEFAULT_MAX_BYTES,
    responseReserveBytes = DEFAULT_RESPONSE_RESERVE_BYTES,
  ) {
    this.config = config
    this.maxBytes = maxBytes
    this.responseReserveBytes = responseReserveBytes
  }

  get inputsComplete(): boolean {
    return !this.responsesFull
  }

  incoming(messages: ProtoObject[]): void {
    if (!this.reserve(messages)) {
      return
    }
    const batchIndex = this.batches.length
    this.batches.push({ messages })
    this.events.push({
      seq: ++this.seq,
      timeMs: this.timeMs(),
      direction: 'outbound',
      seatId: 1,
      batchIndex,
    })
    this.retainedSize = undefined
  }

  outgoing(bytes: Uint8Array, seatId = 1): void {
    const message = { encoding: 'base64', payload: this.base64(bytes) }
    if (!this.reserveResponse(message)) {
      return
    }
    this.responses.push(message)
    const event: TranscriptEvent = {
      seq: ++this.seq,
      timeMs: this.timeMs(),
      direction: 'inbound',
      seatId,
      batchIndex: Math.max(0, this.batches.length - 1),
      message,
    }
    this.events.push(event)
    this.sent.set(bytes, event)
    this.retainedSize = undefined
  }

  /** The engine took `bytes` with its random stream at `random`; see `TranscriptEvent.random`. */
  inputArrived(bytes: Uint8Array, random: number | undefined): void {
    const event = this.sent.get(bytes)
    if (event && random != null) {
      event.random = random
      this.retainedSize = undefined
    }
  }

  /** The AI's time limit cut a decision off at the engine's check `ordinal`. */
  aiCut(ordinal: number): void {
    this.aiCuts?.push(ordinal)
    this.aiCutsAt.push(this.seq)
  }

  /**
   * A rebuilt match continues the cuts of the one it replays, once the replay has sent its inputs;
   * null when they are unknown.
   */
  continueAiCuts(cuts: readonly number[] | null): void {
    this.aiCuts = cuts ? [...cuts] : null
    this.aiCutsAt = (cuts ?? []).map(() => this.seq)
    this.aiCutsReplayed = cuts?.length ?? 0
  }

  /**
   * A rebuilt match is about to handshake again: what follows is the board it continues from and
   * its own play, which an upload continuing the original journal sends.
   */
  markResume(): void {
    this.resumePoint = {
      seq: this.seq,
      batches: this.batches.length,
      responses: this.responses.length,
    }
  }

  diagnostic(snapshot: BrowserFailureSnapshot): void {
    if (this.diagnosticRetained) {
      return
    }
    this.diagnosticRetained = true
    this.events.push({
      seq: ++this.seq,
      timeMs: this.timeMs(),
      direction: 'diagnostic',
      seatId: 1,
      batchIndex: Math.max(0, this.batches.length - 1),
      message: snapshot,
    })
    this.retainedSize = undefined
  }

  metadata(values: Iterable<CardMeta>): void {
    for (const card of values) {
      if (this.cards[String(card.grpId)] || !this.reserve(card)) {
        continue
      }
      this.cards[String(card.grpId)] = card
      this.retainedSize = undefined
    }
  }

  snapshot(reason: string): TranscriptBundle {
    return {
      version: 2,
      label: `Browser match ${this.config.matchId ?? 'unknown'}`,
      source: 'forge-web-browser',
      viewerSeatId: 1,
      matchId: this.config.matchId ?? 'unknown',
      release: this.config.frontendBuild ?? 'unknown',
      batches: this.batches,
      cards: this.cards,
      responses: this.responses,
      events: this.events,
      status: {
        complete: false,
        reason,
        truncated: this.truncated,
      },
      context: {
        execution: 'browser',
        attemptId: this.config.replayAttemptId ?? this.config.attemptId,
        matchId: this.config.matchId,
        gameType: this.config.gameType,
        ...(this.config.twoHeadedGiant && { twoHeadedGiant: true }),
        ...(this.config.archenemy && { archenemy: true }),
        seed: this.config.seed,
        seat1Deck: this.config.seat1Deck,
        seat2Deck: this.config.seat2Deck,
        ...(this.config.additionalAiDecks
          ? { additionalAiDecks: this.config.additionalAiDecks }
          : {}),
        ...(this.config.people ? { people: this.config.people } : {}),
        frontendBuild: this.config.frontendBuild,
        engineBuild: this.config.engineBuild,
        ...(this.aiCuts
          ? {
              aiCuts: [...this.aiCuts],
              aiCutsAt: [...this.aiCutsAt],
              aiCutsReplayed: this.aiCutsReplayed,
            }
          : {}),
      },
    }
  }

  chunk(
    afterSeq: number,
    batchOffset: number,
    responseOffset: number,
    reason = 'streaming',
  ): TranscriptBundle {
    const bundle = this.snapshot(reason)
    return {
      ...bundle,
      batches: bundle.batches.slice(batchOffset),
      responses: bundle.responses?.slice(responseOffset),
      events: bundle.events?.filter((event) => event.seq > afterSeq),
      status: { ...bundle.status!, complete: reason === 'completed' && !this.truncated },
    }
  }

  /** UTF-16 serialized content plus record allowances, not an exact JS heap measurement. */
  retainedBytes(): number {
    // Retries reuse this charge until collection changes instead of serializing the prefix again.
    this.retainedSize ??=
      2 * JSON.stringify(this.snapshot('retired')).length +
      64 *
        (this.events.length +
          this.batches.length +
          this.responses.length +
          Object.keys(this.cards).length)
    return this.retainedSize
  }

  private reserve(value: unknown): boolean {
    if (this.truncated) {
      return false
    }
    if (!this.fits(value, this.maxBytes)) {
      this.truncated = true
      this.retainedSize = undefined
      return false
    }
    return true
  }

  /** Responses outlive the state prefix on their reserve, and stop at the first gap. */
  private reserveResponse(value: unknown): boolean {
    if (this.responsesFull) {
      return false
    }
    if (this.reserve(value) || this.fits(value, this.maxBytes + this.responseReserveBytes)) {
      return true
    }
    this.responsesFull = true
    return false
  }

  private fits(value: unknown, limit: number): boolean {
    const bytes = new TextEncoder().encode(JSON.stringify(value)).byteLength
    if (this.bytes + bytes > limit) {
      return false
    }
    this.bytes += bytes
    return true
  }

  private timeMs(): number {
    return Math.max(0, Math.round(performance.now() - this.startedAt))
  }

  private base64(bytes: Uint8Array): string {
    let binary = ''
    for (const byte of bytes) {
      binary += String.fromCharCode(byte)
    }
    return btoa(binary)
  }
}

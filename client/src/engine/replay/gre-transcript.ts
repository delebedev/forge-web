/**
 * A frame source that plays a saved game transcript instead of a live match.
 *
 * A bundle retains arrivals in order. Batch playback publishes the messages
 * from an arrival together, as a match would. The frame cursor also allows
 * inspecting an individual message in an arrival.
 *
 * Seeking backwards re-folds from the first batch rather than trying to invert a
 * diff. The fold is pure and a whole game is a few hundred batches, so this is
 * both cheaper to reason about and exact.
 */
import { greNormalizer, type EnumMiss, type GreNormalizer } from './gre-enum-names'
import type { GreStore } from '@engine/runtime/gre-store'
import type { GreFrameBatch, GreFrameSink, GreFrameSource } from '@engine/runtime/gre-frame-source'
import { parseLoyaltyAbilityGrpIds, parseMechanicHelp } from '@engine/runtime/gre-card-meta'
import { isRecord } from '@engine/state/gre-records'
import type { CardMeta } from '@engine/state/gre-view-types'
import { artworkFields } from '@shared/cards/card-artwork'
import { replayArtwork } from '@shared/cards/scryfall'

export type TranscriptBundle = {
  version: number
  label: string
  /** Where the transcript came from, carried through for display only. */
  source: string
  viewerSeatId: number
  matchId?: string
  release?: string
  batches: { messages: unknown[] }[]
  /** grpId (as a string key) to card metadata, so no card lookup is needed. */
  cards: Record<string, Partial<CardMeta>>
  /** Reserved for the client's own submissions; unused today. */
  responses?: unknown[]
  /** Ordered transport activity, including player submissions. */
  events?: TranscriptEvent[]
  status?: TranscriptStatus
  context?: TranscriptContext
}

export type TranscriptContext = {
  execution: 'browser'
  attemptId?: string
  matchId?: string
  gameType?: string
  seed?: number
  seat1Deck?: string
  seat2Deck?: string
  twoHeadedGiant?: boolean
  archenemy?: boolean
  additionalAiDecks?: string[]
  /** The seats people played at a friends' table; `TranscriptEvent.seatId` says whose message it is. */
  people?: number[]
  frontendBuild?: string
  engineBuild?: string
  /**
   * The engine's numbers of the checks where the AI's time limit cut a decision off, in order; a
   * replay cuts there instead of reading the clock. Absent when they are not all known.
   */
  aiCuts?: number[]
  /** The journal `seq` each of `aiCuts` arrived after, so a replay that stops early keeps its own. */
  aiCutsAt?: number[]
  /** How many of `aiCuts`, from the start, a rebuilt match carried over from its replay. */
  aiCutsReplayed?: number
}

export type TranscriptEvent = {
  seq: number
  timeMs: number
  direction: 'outbound' | 'inbound' | string
  seatId: number
  batchIndex: number
  messages?: unknown[]
  message?: unknown
  /**
   * For a client message: how many draws the engine's random stream had made when the message
   * arrived, when known. One that answers a request finds the engine waiting for it.
   */
  random?: number
}

export type TranscriptStatus = {
  complete: boolean
  reason: string
  truncated: boolean
}

export type TranscriptPosition = {
  /** Frames applied so far. 0 is the empty board before the first frame. */
  index: number
  total: number
  playing: boolean
  /** Which arrival the current frame belongs to, and how many there are. */
  batchIndex: number
  batchTotal: number
}

/**
 * One frame, plus the arrival it came in.
 *
 * Manual stepping can inspect intermediate states within one arrival.
 */
export type TranscriptFrame = { message: unknown; batchIndex: number }

export function transcriptFrames(bundle: TranscriptBundle): TranscriptFrame[] {
  const frames: TranscriptFrame[] = []
  bundle.batches.forEach((batch, batchIndex) => {
    for (const message of batch.messages) {
      frames.push({ message, batchIndex })
    }
  })
  return frames
}

export function parseTranscriptBundle(raw: unknown): TranscriptBundle {
  if (typeof raw !== 'object' || raw === null) {
    throw new Error('Transcript bundle is not an object')
  }
  const bundle = raw as Partial<TranscriptBundle>
  if (!Array.isArray(bundle.batches)) {
    throw new Error('Transcript bundle has no batches')
  }
  if (bundle.batches.length === 0 && bundle.status?.complete !== false) {
    throw new Error('Transcript bundle has no batches')
  }
  return {
    version: typeof bundle.version === 'number' ? bundle.version : 1,
    label: typeof bundle.label === 'string' ? bundle.label : 'transcript',
    source: typeof bundle.source === 'string' ? bundle.source : 'unknown',
    viewerSeatId:
      typeof bundle.viewerSeatId === 'number' && bundle.viewerSeatId > 0 ? bundle.viewerSeatId : 1,
    matchId: typeof bundle.matchId === 'string' ? bundle.matchId : undefined,
    release: typeof bundle.release === 'string' ? bundle.release : undefined,
    batches: bundle.batches.map((batch) => ({
      messages: Array.isArray(batch?.messages) ? batch.messages : [],
    })),
    cards: typeof bundle.cards === 'object' && bundle.cards !== null ? bundle.cards : {},
    responses: Array.isArray(bundle.responses) ? bundle.responses : [],
    events: Array.isArray(bundle.events)
      ? bundle.events.filter(
          (event): event is TranscriptEvent => typeof event === 'object' && event !== null,
        )
      : [],
    status: typeof bundle.status === 'object' && bundle.status !== null ? bundle.status : undefined,
    context:
      typeof bundle.context === 'object' && bundle.context !== null ? bundle.context : undefined,
  }
}

/** Card metadata as the store wants it, filled out from a bundle's card map. */
export function transcriptCardMeta(bundle: TranscriptBundle): Map<number, CardMeta> {
  const cards = new Map<number, CardMeta>()
  for (const [key, value] of Object.entries(bundle.cards)) {
    const grpId = Number(key)
    if (!Number.isSafeInteger(grpId) || grpId <= 0 || !isRecord(value)) {
      continue
    }
    cards.set(grpId, {
      ...value,
      grpId,
      name: value.name ?? null,
      manaCost: value.manaCost ?? null,
      power: value.power ?? null,
      toughness: value.toughness ?? null,
      types: value.types ?? null,
      subtypes: value.subtypes ?? null,
      ...artworkFields(replayArtwork(value.name ?? null, value)),
      keywords: value.keywords ?? [],
      rulesText: typeof value.rulesText === 'string' ? value.rulesText : null,
      ...(value.rulesText !== null &&
        typeof value.rulesText !== 'string' && { rulesUnavailable: true }),
      mechanicHelp: parseMechanicHelp(value.mechanicHelp),
      loyaltyAbilityGrpIds: parseLoyaltyAbilityGrpIds(value.loyaltyAbilityGrpIds),
    })
  }
  return cards
}

// Replacing a file starts a fresh match. A seek within it keeps the same
// viewer and card metadata and only rewinds the state fold.
export function attachTranscript(store: GreStore, source: TranscriptFrameSource) {
  store.clearSession()
  store.setViewerSeat(source.bundle.viewerSeatId)
  store.seedCardMeta(transcriptCardMeta(source.bundle))
  store.attachSource(source)
}

export class TranscriptFrameSource implements GreFrameSource {
  readonly canSend = false
  readonly bundle: TranscriptBundle
  readonly frames: TranscriptFrame[]
  private sink: GreFrameSink | null = null
  private normalizer: GreNormalizer | null = null
  private index = 0
  private shown?: number
  private timer: ReturnType<typeof setInterval> | null = null
  private readonly playback: 'message' | 'batch'
  private stepMs: number
  private onPosition: (position: TranscriptPosition) => void
  /** Enum names no descriptor value matched. Empty for a well-formed bundle. */
  readonly misses: EnumMiss[] = []

  constructor(
    bundle: TranscriptBundle,
    options: {
      /** Unit of automatic playback and re-folding during a seek. */
      playback?: 'message' | 'batch'
      stepMs?: number
      onPosition?: (position: TranscriptPosition) => void
    } = {},
  ) {
    this.bundle = bundle
    this.frames = transcriptFrames(bundle)
    this.playback = options.playback ?? 'message'
    this.stepMs = options.stepMs ?? 120
    this.onPosition = options.onPosition ?? (() => {})
  }

  /** Always true: a transcript is readable, so the store treats it as connected. */
  get isOpen(): boolean {
    return true
  }

  get position(): TranscriptPosition {
    const index = this.shown ?? this.index
    const current = this.frames[Math.max(0, index - 1)]
    return {
      index,
      total: this.frames.length,
      playing: this.timer != null,
      batchIndex: current?.batchIndex ?? 0,
      batchTotal: this.bundle.batches.length,
    }
  }

  start(sink: GreFrameSink): void {
    this.sink = sink
    void this.ready().then(() => {
      sink.onOpen()
      this.publishPosition()
    })
  }

  stop(): void {
    this.pause()
    this.sink = null
  }

  /** A transcript has nowhere to send. Recorded as a no-op, not an error. */
  send(): void {}

  async ready(): Promise<void> {
    this.normalizer ??= await greNormalizer()
  }

  play(): void {
    if (this.timer != null || (this.shown == null && this.index >= this.frames.length)) {
      return
    }
    this.sink?.pausePresentation?.(false)
    this.timer = setInterval(() => {
      if (this.shown != null) {
        return
      }
      if (this.index >= this.frames.length) {
        this.pause()
        return
      }
      const end =
        this.playback === 'batch' ? this.batchEnd(this.index, this.frames.length) : this.index + 1
      const start = this.index
      this.index = end
      this.applyFrames(start, end, {
        show: (offset) => {
          this.shown = offset == null ? undefined : start + offset
          this.publishPosition()
        },
      })
      if (this.shown == null) {
        this.publishPosition()
      }
    }, this.stepMs)
    this.publishPosition()
  }

  pause(): void {
    this.sink?.pausePresentation?.(true)
    if (this.timer != null) {
      clearInterval(this.timer)
    }
    this.timer = null
    this.publishPosition()
  }

  get intervalMs(): number {
    return this.stepMs
  }

  setStepMs(ms: number): void {
    const running = this.timer != null
    if (running) {
      this.pause()
    }
    this.stepMs = ms
    if (running) {
      this.play()
    } else {
      this.publishPosition()
    }
  }

  toggle(): void {
    if (this.timer != null) {
      this.pause()
    } else {
      this.play()
    }
  }

  stepForward(): void {
    this.advance(this.position.index + 1)
  }

  /** Deliver the unread part of the current arrival in one publish. */
  stepBatchForward(): void {
    this.advance(this.batchEnd(this.position.index, this.frames.length))
  }

  stepBack(): void {
    this.seek(this.position.index - 1)
  }

  /** Re-fold from empty up to `index` frames applied. */
  seek(index: number): void {
    const target = Math.max(0, Math.min(Math.trunc(index) || 0, this.frames.length))
    this.pause()
    this.shown = undefined
    this.sink?.onReset()
    this.misses.length = 0
    let start = 0
    while (start < target) {
      const end = this.playback === 'batch' ? this.batchEnd(start, target) : start + 1
      this.applyFrames(start, end)
      start = end
    }
    this.index = target
    this.publishPosition()
  }

  private batchEnd(start: number, limit: number): number {
    const batchIndex = this.frames[start]?.batchIndex
    let end = start + 1
    while (end < limit && this.frames[end]!.batchIndex === batchIndex) {
      end += 1
    }
    return end
  }

  private advance(end: number): void {
    if (this.shown != null) {
      this.seek(end)
      return
    }
    if (this.timer != null) {
      this.pause()
    }
    if (this.index >= this.frames.length) {
      return
    }
    this.applyFrames(this.index, end)
    this.index = end
    this.publishPosition()
  }

  private applyFrames(
    start: number,
    end: number,
    delivery: GreFrameBatch['delivery'] = 'navigate',
  ): void {
    const sink = this.sink
    const normalizer = this.normalizer
    if (!sink || !normalizer) {
      return
    }
    const messages: GreFrameBatch['messages'] = []
    for (let i = start; i < end; i++) {
      const result = normalizer.normalize(this.frames[i]!.message)
      this.misses.push(...result.misses)
      messages.push(result.message)
    }
    sink.onBatch({ byteLength: 0, messages, delivery })
  }

  private publishPosition(): void {
    this.onPosition(this.position)
  }
}

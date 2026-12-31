import type { GREToClientMessage } from '@engine/generated/gre'
import { applyGsm, EMPTY_GAME_STATE, type GameState } from '@engine/state/gre-accumulator'
import type { BrowserReplayCollector } from '@engine/replay/browser-replay-collector'
import type { GreFrameBatch } from './gre-frame-source'
import { ANALYTICS_RELEASE } from '@shared/observability/analytics'
import {
  BrowserRecoveryError,
  fingerprintState,
  greInput,
  journalPayloads,
} from '@engine/worker/browser-match-recovery'
import { FrameChain } from '@engine/worker/frame-chain'
import { browserContext } from './browser-context'
import { statsId } from '@shared/observability/analytics'
import { clearGreMatchConfig, loadGreMatchConfig } from './gre-match'
import type { SavedCopy } from './match-copies'
import type { EngineCopy } from '@engine/worker/engine-tape'
import type { GreStoreObserver, RebuiltSave } from './gre-store-events'
import { copiesOver, endCopies, MatchCopier, packCopy, trackResume } from './match-copies'
import {
  SavedMatchReplaced,
  type SavedCheckpoint,
  type SavedMatch,
  type SavedMatchMeta,
  type SavedMatchStorage,
} from './saved-match'
import type { GreStartConfig } from './start'
import { markSaveShort, readSavedMatch, retireSavedMatch } from './saved-match-retirement'

/** Requests kept by message id for the next answer's checkpoint; answers name a recent one. */
const KEPT_REQUESTS = 64

type FinishedCopy = (copy: Promise<SavedCopy | null>, aiCuts: number[] | null) => void

function initialMeta(
  config: SavedMatchMeta['config'],
  turn: number,
  aiCuts: number[] | undefined,
): SavedMatchMeta {
  const {
    fetchCardMeta: _fetch,
    viewerSeat: _seat,
    ...start
  } = config as SavedMatchMeta['config'] & { fetchCardMeta?: unknown; viewerSeat?: unknown }
  const now = Date.now()
  return {
    attemptId: start.attemptId,
    config: start,
    savedBy: ANALYTICS_RELEASE,
    startedAt: now,
    savedAt: now,
    turn,
    checkpoint: null,
    ...(aiCuts ? { aiCuts } : {}),
  }
}

/** A saved game attaches only after IndexedDB has committed the verified destination. */
export async function commitRebuiltSave(
  storage: SavedMatchStorage,
  config: SavedMatchMeta['config'],
  recovered: {
    collector: BrowserReplayCollector
    checkpoint: SavedCheckpoint | null
    history: readonly GREToClientMessage[]
    batches: GreFrameBatch[]
    frames: FrameChain
  },
  original: SavedMatch,
  signal: AbortSignal,
): Promise<RebuiltSave> {
  if (!recovered.collector.inputsComplete) {
    throw new BrowserRecoveryError('The rebuilt game is incomplete.', 'journal-truncated')
  }
  const journal = recovered.collector.snapshot('saved')
  const inputs = journalPayloads(journal)
  const messages = replayedMessages(recovered)
  let turn = original.turn
  for (const message of messages) {
    turn = message.gameStateMessage?.turnInfo?.turnNumber ?? turn
  }
  const meta = initialMeta(config, turn, journal.context?.aiCuts)
  meta.checkpoint = recovered.checkpoint
  if (original.crashRetried) {
    // The rebuilt game stands at the same answer, so its retry stays spent.
    meta.crashRetried = true
  }
  await storage.promote(original, { ...meta, inputs }, signal)
  return {
    meta,
    inputCount: inputs.length,
    messages: replayedMessages(recovered),
    frames: recovered.frames,
  }
}

function* replayedMessages(recovered: {
  history: readonly GREToClientMessage[]
  batches: GreFrameBatch[]
}) {
  yield* recovered.history
  for (const batch of recovered.batches) {
    yield* batch.messages
  }
}
/**
 * Saves the browser match as it is played: every input as it is sent, and with each answer the
 * request it answered and the board it was given on. Nothing waits for `pagehide`, which a phone
 * often never sends. If a write fails, stop writing so the committed prefix has no gaps, and mark
 * the save, so that the player hears of it when it resumes.
 */
export class GreMatchSaver implements Required<
  Pick<
    GreStoreObserver,
    'sourceAttached' | 'framesFolded' | 'framesSent' | 'inputArrived' | 'aiCut' | 'sessionFinished'
  >
> {
  private readonly storage: SavedMatchStorage | null
  private meta: SavedMatchMeta | null = null
  /** The match being played, also once saving it stopped. */
  private attemptId = ''
  /** The attempt that a failed write stopped saving: the next move is missing from its save. */
  private unsaved = ''
  private priorAttempt?: string
  private inputCount = 0
  private state: GameState = EMPTY_GAME_STATE
  private stateId = 0
  private frames = new FrameChain()
  /** Where the engine's random stream stood as each sent message arrived. */
  private readonly arrived = new WeakMap<Uint8Array, number>()
  private answer: { bytes: Uint8Array; checkpoint: SavedCheckpoint } | null = null
  private readonly requests = new Map<number, GREToClientMessage>()
  private writes: Promise<void> = Promise.resolve()
  /** While it is set, storage may hold a copy of this match. */
  private copier: MatchCopier | null = null
  private finished: FinishedCopy | null = null
  /** Aborts the copy being written, so that a move never waits for one. */
  private copyWrite: AbortController | null = null

  constructor(storage: SavedMatchStorage | null) {
    this.storage = storage
  }

  sourceAttached(
    config: GreStartConfig & { matchId: string },
    recovered?: BrowserReplayCollector,
    rebuilt?: RebuiltSave,
  ): void {
    this.meta = null
    this.dropCopier()
    this.attemptId = ''
    this.unsaved = ''
    this.priorAttempt = rebuilt && 'priorAttempt' in rebuilt ? rebuilt.priorAttempt : undefined
    this.state = EMPTY_GAME_STATE
    this.stateId = 0
    this.frames = new FrameChain()
    this.answer = null
    this.requests.clear()
    if (config.execution !== 'browser' || config.privateMatch || !config.attemptId) {
      return
    }
    this.attemptId = config.attemptId
    if (!this.storage) {
      return
    }
    if (recovered || rebuilt) {
      if (rebuilt && 'meta' in rebuilt) {
        this.fold(rebuilt.messages)
        this.frames = rebuilt.frames
        this.inputCount = rebuilt.inputCount
        this.meta = rebuilt.meta
      }
      return
    }
    this.inputCount = 0
    const meta = initialMeta({ ...config, attemptId: config.attemptId }, 0, [])
    this.meta = meta
    this.enqueue(meta, () => this.storage!.begin(meta, []))
  }

  /**
   * Keeps copies of the engine that plays the match just attached; `take` makes one. A `rebuilt`
   * match already stands at its decision.
   */
  copyWith(
    take: () => Promise<EngineCopy | { refused: string }>,
    rebuilt: boolean,
    /** Gets the last copy of a game that was played to its end. */
    finished: FinishedCopy | null = null,
  ): void {
    const meta = this.meta
    const storage = this.storage
    this.dropCopier()
    const game = meta && statsId(meta.config)
    if (!meta || !storage || !game || copiesOver(game)) {
      return
    }
    const keep = async (copy: EngineCopy) => {
      const packed = await packCopy(copy)
      const write = new AbortController()
      this.copyWrite = write
      // After the inputs it holds, which were all sent before it was taken.
      const written = this.writes.then(async () => {
        // A move may have needed the room, or the match ended, while this was packed.
        if (this.copier === copier) {
          await storage.saveCopy(meta.attemptId, packed, write.signal)
        }
      })
      this.writes = written.catch(async () => {
        if (!write.signal.aborted) {
          // The inputs need the room more than a copy does.
          await storage.saveCopy(meta.attemptId, null).catch(() => {})
        }
      })
      await written.catch((error: unknown) => {
        if (!write.signal.aborted) {
          throw error
        }
      })
    }
    const copier = new MatchCopier(game, take, keep, {
      deciding: rebuilt,
      turn: this.state.turn?.turnNumber,
    })
    this.copier = copier
    this.finished = finished
  }

  private dropCopier(): void {
    this.copier?.stop()
    this.copier = null
  }

  framesFolded(
    messages: GREToClientMessage[],
    ready = false,
    _shown?: boolean,
    digest?: string,
  ): void {
    const meta = this.meta
    if (!meta) {
      return
    }
    const previous = this.state.turn?.turnNumber
    this.fold(messages)
    this.frames.add({ messages, digest })
    const turn = this.state.turn?.turnNumber
    this.copier?.received(turn ?? 0, ready)
    // The computer may play several turns before we send another answer.
    if (turn && turn !== previous) {
      this.enqueue(meta, async () => {
        meta.turn = turn
        await this.storage!.update(meta)
      })
    }
  }

  framesSent(bytes: Uint8Array): void {
    const meta = this.meta
    if (!meta) {
      this.missed(this.attemptId)
      return
    }
    this.copier?.sent()
    this.copyWrite?.abort()
    const index = this.inputCount++
    const state = this.state
    const stateId = this.stateId
    const check = this.frames.check()
    const requests = new Map(this.requests)
    this.enqueue(meta, () => this.storage!.append(meta.attemptId, index, bytes), true)
    this.enqueue(meta, async () => {
      const respId = (await greInput(bytes))?.respId ?? 0
      const request = respId > 0 ? requests.get(respId) : undefined
      if (!request) {
        return
      }
      const random = this.arrived.get(bytes)
      meta.checkpoint = {
        inputCount: index,
        request,
        stateId,
        fingerprint: fingerprintState(state),
        ...(check ? { check } : {}),
        ...(random != null ? { random } : {}),
      }
      this.answer = { bytes, checkpoint: meta.checkpoint }
      delete meta.crashRetried
      meta.savedAt = Date.now()
      await this.storage!.update(meta)
    })
  }

  /** The answer's position usually arrives first; one that comes after its checkpoint completes it. */
  inputArrived(bytes: Uint8Array, random: number | undefined): void {
    if (random == null) {
      return
    }
    this.arrived.set(bytes, random)
    const meta = this.meta
    const answer = this.answer
    if (
      meta &&
      answer?.bytes === bytes &&
      meta.checkpoint === answer.checkpoint &&
      answer.checkpoint.random == null
    ) {
      answer.checkpoint.random = random
      this.enqueue(meta, () => this.storage!.update(meta))
    }
  }

  aiCut(ordinal: number): void {
    const meta = this.meta
    if (!meta?.aiCuts) {
      return
    }
    meta.aiCuts.push(ordinal)
    this.enqueue(meta, () => this.storage!.update(meta))
  }

  sessionFinished(reason: 'completed' | 'left' | 'interrupted'): void {
    // Completed or left: a reload of the page has nothing to come back to. The tab's config may
    // already name the next match.
    const active = this.attemptId
    const attemptId = this.priorAttempt ?? active
    this.priorAttempt = undefined
    this.attemptId = ''
    const { meta, storage } = this
    // A game whose copies ended has at most an old one, and a machine that was slow to make it.
    const finished =
      reason === 'completed' && this.copier && meta && !copiesOver(statsId(meta.config))
        ? this.finished
        : null
    this.meta = null
    this.dropCopier()
    if (finished && meta && storage) {
      const copy = this.writes.then(() => storage.loadCopy(meta.attemptId))
      this.writes = copy.then(
        () => {},
        () => {},
      )
      finished(
        copy.catch(() => null),
        meta.aiCuts ?? null,
      )
    }
    if (reason === 'interrupted') {
      return
    }
    const restoring = loadGreMatchConfig()?.attemptId
    if (restoring && (restoring === active || restoring === attemptId)) {
      clearGreMatchConfig()
    }
    if (attemptId && this.storage) {
      // Fence the offer now, even if the page goes away behind a pending write.
      this.writes = retireSavedMatch(this.storage, attemptId, this.writes)
    }
  }

  /**
   * The whole match as saved, with its one crash retry since the last answer now spent, also
   * across a reload. Null when that retry already ran or the save does not hold every input.
   */
  async claimCrashRetry(): Promise<SavedMatch | null> {
    await this.writes
    const meta = this.meta
    if (!meta || !this.storage || meta.crashRetried) {
      return null
    }
    meta.crashRetried = true
    await this.storage.update(meta)
    const saved = await readSavedMatch(this.storage)
    return saved?.attemptId === meta.attemptId && saved.inputs.length === this.inputCount
      ? saved
      : null
  }

  /** Resolves once every write so far has settled; for tests and the resume that follows. */
  settled(): Promise<void> {
    return this.writes
  }

  private fold(messages: Iterable<GREToClientMessage>): void {
    for (const message of messages) {
      if (message.gameStateMessage) {
        this.state = applyGsm(this.state, message.gameStateMessage)
      }
      this.stateId = Math.max(this.stateId, message.gameStateId ?? 0)
      if (message.msgId) {
        this.requests.set(message.msgId, message)
        if (this.requests.size > KEPT_REQUESTS) {
          this.requests.delete(this.requests.keys().next().value!)
        }
      }
    }
  }

  /** A write that fails while a copy may hold the room gets it: the match goes on without copies. */
  private async writeOverCopy(meta: SavedMatchMeta, write: () => Promise<void>): Promise<void> {
    try {
      await write()
    } catch (error) {
      if (!this.copier || error instanceof SavedMatchReplaced || this.meta !== meta) {
        throw error
      }
      this.dropCopier()
      endCopies(statsId(meta.config)!, 'save-needs-room')
      await this.storage!.saveCopy(meta.attemptId, null).catch(() => {})
      await write().catch((second: unknown) => {
        // No match at all after a storage error: it was lost with it, not replaced by another page.
        throw second instanceof SavedMatchReplaced && !second.replacement ? error : second
      })
    }
  }

  /** A move that the save of `attemptId` does not hold: the player hears of it at the resume. */
  private missed(attemptId: string): void {
    if (attemptId && attemptId === this.unsaved) {
      this.writes = markSaveShort(this.storage!, attemptId, this.writes)
    }
  }

  private enqueue(meta: SavedMatchMeta, write: () => Promise<void>, move = false): void {
    this.writes = this.writes.then(async () => {
      if (this.meta !== meta) {
        if (move) {
          this.missed(meta.attemptId)
        }
        return
      }
      try {
        await this.writeOverCopy(meta, write)
      } catch (error) {
        if (this.meta !== meta) {
          return
        }
        this.meta = null
        this.dropCopier()
        if (error instanceof SavedMatchReplaced) {
          // Another page started or let go of a match: the save is theirs now.
          return
        }
        this.unsaved = meta.attemptId
        if (move) {
          this.missed(meta.attemptId)
        }
        const context = browserContext(meta.config)
        if (context) {
          trackResume('save-failed', context, {
            reason: 'save-failed',
            error: error instanceof Error ? error.name : 'unknown',
            inputs: this.inputCount,
          })
        }
      }
    })
  }
}

import type { GREToClientMessage } from '@engine/generated/gre'
import { applyGsm, EMPTY_GAME_STATE, type GameState } from '@engine/state/gre-accumulator'
import type { BrowserReplayCollector } from '@engine/replay/browser-replay-collector'
import { ANALYTICS_RELEASE, trackGameResume } from '@shared/observability/analytics'
import {
  BrowserRecoveryError,
  fingerprintState,
  greInput,
  journalPayloads,
} from '@engine/worker/browser-match-recovery'
import { browserContext } from './browser-context'
import { clearGreMatchConfig, loadGreMatchConfig } from './gre-match'
import type { GreStoreObserver } from './gre-store-events'
import {
  SavedMatchReplaced,
  type SavedCheckpoint,
  type SavedMatch,
  type SavedMatchMeta,
  type SavedMatchStorage,
} from './saved-match'
import type { GreStartConfig } from './start'
import { retireSavedMatch } from './saved-match-retirement'

/** Requests kept by message id for the next answer's checkpoint; answers name a recent one. */
const KEPT_REQUESTS = 64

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
  recovered: { collector: BrowserReplayCollector; checkpoint: SavedCheckpoint | null },
  original: SavedMatch,
  signal: AbortSignal,
): Promise<SavedMatchMeta> {
  const history = recovered.collector.snapshot('saved')
  if (history.status?.truncated) {
    throw new BrowserRecoveryError('The rebuilt game is incomplete.', 'journal-truncated')
  }
  let turn = original.turn
  for (const batch of history.batches) {
    for (const message of batch.messages as GREToClientMessage[]) {
      turn = message.gameStateMessage?.turnInfo?.turnNumber ?? turn
    }
  }
  const meta = initialMeta(config, turn, history.context?.aiCuts)
  meta.checkpoint = recovered.checkpoint
  await storage.promote(original, { ...meta, inputs: journalPayloads(history) }, signal)
  return meta
}

/**
 * Saves the browser match as it is played: every input as it is sent, and with each answer the
 * request it answered and the board it was given on. Nothing waits for `pagehide`, which a phone
 * often never sends. If a write fails, stop writing so the committed prefix has no gaps.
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
  private inputCount = 0
  private state: GameState = EMPTY_GAME_STATE
  private stateId = 0
  /** Where the engine's random stream stood as each sent message arrived. */
  private readonly arrived = new WeakMap<Uint8Array, number>()
  private answer: { bytes: Uint8Array; checkpoint: SavedCheckpoint } | null = null
  private readonly requests = new Map<number, GREToClientMessage>()
  private writes: Promise<void> = Promise.resolve()

  constructor(storage: SavedMatchStorage | null) {
    this.storage = storage
  }

  sourceAttached(
    config: GreStartConfig & { matchId: string },
    recovered?: BrowserReplayCollector,
    committed?: SavedMatchMeta,
  ): void {
    this.meta = null
    this.attemptId = ''
    this.state = EMPTY_GAME_STATE
    this.stateId = 0
    this.answer = null
    this.requests.clear()
    if (config.execution !== 'browser' || config.privateMatch || !config.attemptId) {
      return
    }
    this.attemptId = config.attemptId
    if (!this.storage || (recovered && !committed)) {
      return
    }
    // A recovered or resumed match carries the inputs and board it was rebuilt from.
    const history = recovered?.snapshot('saved')
    for (const batch of history?.batches ?? []) {
      this.fold(batch.messages as GREToClientMessage[])
    }
    const inputs = history ? journalPayloads(history) : []
    this.inputCount = inputs.length
    const meta =
      committed ??
      initialMeta(
        { ...config, attemptId: config.attemptId },
        this.state.turn?.turnNumber ?? 0,
        history ? history.context?.aiCuts : [],
      )
    this.meta = meta
    if (!committed) {
      this.enqueue(meta, () => this.storage!.begin(meta, inputs))
    }
  }

  framesFolded(messages: GREToClientMessage[]): void {
    if (this.meta) {
      this.fold(messages)
    }
  }

  framesSent(bytes: Uint8Array): void {
    const meta = this.meta
    if (!meta) {
      return
    }
    const index = this.inputCount++
    const state = this.state
    const stateId = this.stateId
    const requests = new Map(this.requests)
    this.enqueue(meta, async () => {
      await this.storage!.append(meta.attemptId, index, bytes)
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
        ...(random != null ? { random } : {}),
      }
      this.answer = { bytes, checkpoint: meta.checkpoint }
      meta.turn = state.turn?.turnNumber ?? meta.turn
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
    const attemptId = this.attemptId
    this.attemptId = ''
    this.meta = null
    if (reason === 'interrupted') {
      return
    }
    if (attemptId && loadGreMatchConfig()?.attemptId === attemptId) {
      clearGreMatchConfig()
    }
    if (attemptId && this.storage) {
      // Fence the offer now, even if the page goes away behind a pending write.
      this.writes = retireSavedMatch(this.storage, attemptId, this.writes)
    }
  }

  /** Resolves once every write so far has settled; for tests and the resume that follows. */
  settled(): Promise<void> {
    return this.writes
  }

  private fold(messages: GREToClientMessage[]): void {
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

  private enqueue(meta: SavedMatchMeta, write: () => Promise<void>): void {
    this.writes = this.writes.then(async () => {
      if (this.meta !== meta) {
        return
      }
      try {
        await write()
      } catch (error) {
        if (this.meta !== meta) {
          return
        }
        this.meta = null
        if (error instanceof SavedMatchReplaced) {
          // Another page started or let go of a match: the save is theirs now.
          return
        }
        const context = browserContext(meta.config)
        if (context) {
          trackGameResume('save-failed', context, {
            reason: 'save-failed',
            error: error instanceof Error ? error.name : 'unknown',
            inputs: this.inputCount,
          })
        }
      }
    })
  }
}

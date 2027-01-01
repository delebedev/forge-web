import type { BrowserReplayCollector } from '@engine/replay/browser-replay-collector'
import type { ClientToGREMessage, GREToClientMessage } from '@engine/generated/gre'
import type { GameOutcome } from '@engine/state/gre-outcome'
import type { BrowserFailureSnapshot } from '@shared/observability/browser-failure-snapshot'
import type { CardMeta } from '@engine/state/gre-view-types'
import type { GreStartConfig } from './start'
import type { SavedMatchMeta } from './saved-match'
import type { FrameChain } from '@engine/worker/frame-chain'

/** Durable state for a replay that passed verification, independent of its bounded upload. */
export type RebuiltSave =
  | {
      meta: SavedMatchMeta
      inputCount: number
      messages: Iterable<GREToClientMessage>
      /** Every frame those messages came in. */
      frames: FrameChain
    }
  | { priorAttempt: string }

/** Board tracing distinguishes retirement and source replacement from a broken live board. */
export type TraceTeardown = { replacement?: string; leaving?: true }

/**
 * What `GreStore` tells the modules that watch it: game analytics, diagnostics and
 * replay collection. The store folds frames and sends; observers never write back
 * into its fields.
 */
export interface GreStoreObserver {
  /**
   * A new match session begins; per-game bookkeeping starts clean. `continued` when it carries on
   * the game this page was playing, after its engine crashed.
   */
  sessionBegun?(continued: boolean): void
  /** The match the session plays is known. Fires before any recovered frames are folded. */
  gameStarted?(config: GreStartConfig, matchId: string, continued: boolean): void
  /** The frame source is about to attach; `recovered` is a collector carried over a reload. */
  sourceAttached?(
    config: GreStartConfig & { matchId: string },
    recovered?: BrowserReplayCollector,
    rebuilt?: RebuiltSave,
  ): void
  /** The first board shows this player out of a private game that others still play. */
  foundOut?(turn: number): void
  /**
   * One arrival event was folded. `ready` is true when it brought a decision, `shown` once the
   * board can be seen: at a table that can come first, while another person decides. `digest` is
   * the hash of its bytes.
   */
  framesFolded?(
    messages: GREToClientMessage[],
    ready: boolean,
    shown: boolean,
    digest?: string,
  ): void
  /** Bytes the client sent to the source. */
  framesSent?(bytes: Uint8Array): void
  /**
   * The engine took `bytes` with its random stream at `random`, when known. A message that answers
   * a request finds the engine waiting for it, so a replay of the same game stands there too.
   */
  inputArrived?(bytes: Uint8Array, random: number | undefined): void
  /** The engine's AI time limit cut a decision off at check `ordinal`; a replay must cut there too. */
  aiCut?(ordinal: number): void
  /** The player answered a decision request: an action or a prompt response, not a settings change. */
  responseSent?(message: ClientToGREMessage): void
  /** A game-state message was folded; `turn` is the turn now shown. */
  turnReached?(turn: number): void
  /** The player's action went out; `actionType` is the engine action type. */
  actionSent?(actionType: number): void
  /** The player asked to concede. */
  conceding?(): void
  /** The game is over for the viewer; `out` when they are out of a private game, which may go on. */
  gameEnded?(outcome: GameOutcome | null, turn: number, out?: boolean): void
  /** Card metadata arrived for cards on the board. */
  cardMetadata?(cards: Iterable<CardMeta>): void
  /** A browser failure snapshot to keep with the replay. */
  failureRetained?(snapshot: BrowserFailureSnapshot): void
  /** The source is finished, including interruptions that keep the saved match. */
  sessionFinished?(reason: 'completed' | 'left' | 'interrupted'): void
  /** A local board's source is being detached, possibly to replace it in the same game. */
  boardDetached?(reason: 'completed' | 'left' | 'interrupted', trace?: TraceTeardown): void
  /** The session was torn down; per-session handles are dropped. */
  sessionCleared?(): void
  /** The game state was reset, by a new session or a source restart. */
  stateReset?(): void
  /** The source failed or the server rejected something the player cannot act on. */
  sourceFailed?(): void
  /** The server answered a request with IllegalRequest. */
  requestRejected?(): void
  log?(message: string): void
  traffic?(direction: 'in' | 'out', byteLength: number): void
  messageType?(type: string, direction: 'in' | 'out'): void
  /** The latest decoded GRE message, for the diagnostics panel. */
  messageReceived?(messageType: string, message: GREToClientMessage): void
}

export class GreStoreEvents {
  private readonly observers: Set<GreStoreObserver>

  constructor(observers: readonly GreStoreObserver[]) {
    this.observers = new Set(observers)
  }

  observe(observer: GreStoreObserver) {
    this.observers.add(observer)
    return () => {
      this.observers.delete(observer)
    }
  }

  emit<K extends keyof GreStoreObserver>(
    event: K,
    ...args: Parameters<NonNullable<GreStoreObserver[K]>>
  ): void {
    for (const observer of this.observers) {
      const handler = observer[event] as ((...handlerArgs: unknown[]) => void) | undefined
      handler?.apply(observer, args)
    }
  }
}

/**
 * This page's own count of a table's games: every person's page sends its own messages. The board
 * says when a game is ready or over (`GameAnalytics`); the room says when one starts or is lost.
 */
import {
  gameHealth,
  type FaultReason,
  type GameSize,
  type HealthGame,
} from '@engine/runtime/game-health'
import { BrowserDeckRejected, BrowserEngineFailure } from '@engine/worker/browser-engine'
import { statsId } from '@shared/observability/analytics'

/** What stopped the host's engine, or whose deck it refused. */
export function hostFault(error: unknown): FaultReason | 'deck-rejected' {
  return error instanceof BrowserDeckRejected
    ? 'deck-rejected'
    : error instanceof BrowserEngineFailure
      ? error.diagnostic.category
      : 'worker'
}

export class TableHealth {
  /** The table's number of this page's latest game. */
  number = 0
  private game: HealthGame | null = null
  /** The board's `attemptId`, which joins its messages to this game. */
  attemptId = ''

  /**
   * The table deals or plays game `number`. `starts` unless this page came to a game already
   * running, which is a rejoin.
   */
  open(number: number, gameType: string, starts: boolean, size?: GameSize): void {
    if (number === this.number) {
      return
    }
    this.number = number
    this.begin(gameType, size)
    if (starts && this.game) {
      gameHealth.launching(this.game)
    }
  }

  private begin(gameType: string, size?: GameSize): void {
    this.attemptId = crypto.randomUUID()
    this.game = { statsId: statsId({ attemptId: this.attemptId }), gameType, size }
    gameHealth.table = this.game
  }

  /** The stored game's id, once this page knows it. Two-player rooms store none. */
  stored(matchId: string): void {
    if (this.game && matchId.startsWith('browser-')) {
      this.game.matchId = matchId
    }
  }

  /** Does nothing without a game, or when this person's game is already over. */
  failed(reason: FaultReason | 'deck-rejected'): void {
    if (!this.game) {
      return
    }
    if (reason === 'deck-rejected') {
      gameHealth.refused(this.game, reason)
    } else {
      gameHealth.failed(this.game, reason)
    }
  }

  /** The page never got an answer from the table it was opened for. */
  unreachable(): void {
    if (!this.game) {
      this.begin('unknown')
      gameHealth.launching(this.game!)
      this.failed('connection')
    }
  }

  /** The table is a lobby again: what happens to it now loses no game. */
  close(): void {
    this.game = null
    this.number = 0
  }
}

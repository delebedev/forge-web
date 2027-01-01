/**
 * This page's own count of a table's games: every person's page sends its own messages. The board
 * says when a game is ready or over (`GameAnalytics`); the room says when one starts or is lost.
 */
import type { TableState } from '@contract/table-wire'
import { RuntimeHealthDetailSchema, type RuntimeHealthDetail } from '@contract/game-health'
import {
  gameHealth,
  type FaultReason,
  type GameSize,
  type HealthGame,
} from '@engine/runtime/game-health'
import { BrowserDeckRejected, BrowserEngineFailure } from '@engine/worker/browser-engine'
import { statsId } from '@shared/observability/analytics'
import { browserFailureDetails } from '@shared/observability/browser-failure-details'

/** Who holds a player in the running game; a lobby has none yet. */
export function sizeOf(table: TableState | null) {
  const players = table?.seats.filter(({ player }) => player !== null) ?? []
  const people = players.filter(({ kind }) => kind === 'person')
  return people.length ? { seats: players.length, people: people.length } : undefined
}

/** What stopped the host's engine, or whose deck it refused. */
export function hostFault(error: unknown): {
  reason: FaultReason | 'deck-rejected'
  runtime?: RuntimeHealthDetail
} {
  if (error instanceof BrowserDeckRejected) {
    return { reason: 'deck-rejected' }
  }
  if (!(error instanceof BrowserEngineFailure)) {
    return { reason: 'worker' }
  }
  const { category: reason, operation } = error.diagnostic
  if (reason !== 'runtime') {
    return { reason }
  }
  const { exceptionClass, crash } = browserFailureDetails(error)
  const { runtime_operation, error_class, error_message } = RuntimeHealthDetailSchema.shape
  const knownClass = error_class.safeParse(exceptionClass.split('.').at(-1)).data
  const message = crash?.slice(exceptionClass.length + 2).replace(/ \(evaluating …\)$/, '')
  const knownMessage = error_message.safeParse(message).data
  return {
    reason,
    runtime: {
      runtime_operation: runtime_operation.safeParse(operation).data ?? 'other',
      ...(knownClass && { error_class: knownClass }),
      ...(knownMessage && { error_message: knownMessage }),
    },
  }
}

export class TableHealth {
  /** The table's number of this page's latest game. */
  number = 0
  link?: HealthGame['link']
  private game: HealthGame | null = null

  get people() {
    return this.game?.size?.people
  }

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
    this.game = { statsId: statsId({ attemptId: this.attemptId }), gameType, size, link: this.link }
    gameHealth.table = this.game
  }

  /** The stored game's id, once this page knows it. */
  stored(matchId: string): void {
    if (this.game && matchId.startsWith('browser-')) {
      this.game.matchId = matchId
    }
  }

  /** Does nothing without a game, or when this person's game is already over. */
  failed(reason: FaultReason | 'deck-rejected', runtime?: RuntimeHealthDetail): void {
    if (!this.game) {
      return
    }
    if (reason === 'deck-rejected') {
      gameHealth.refused(this.game, reason)
    } else {
      gameHealth.failed(this.game, reason, runtime)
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

import { ActionType } from '@engine/generated/gre'
import type { GREToClientMessage } from '@engine/generated/gre'
import type { GameOutcome } from '@engine/state/gre-outcome'
import type { BoardWeight } from '@engine/state/board-weight'
import {
  SLOW_WAIT_MS,
  statsId,
  trackBrowserLifecycle,
  trackGameComplete,
  trackGameFirstAction,
  trackGameStart,
  trackTurnMilestone,
  type BoardWeightAnalytics,
  type GameMode,
} from '@shared/observability/analytics'
import { telemetry } from '@shared/observability/telemetry'
import { gameHealth } from './game-health'
import { liveMatchMarkers, type LiveMatchMarkers } from './browser-match-marker'
import type { GreStoreObserver } from './gre-store-events'
import { attemptVisibility } from './page-visibility'
import type { GreGameType, GreStartConfig } from './start'

const TURN_MILESTONES = new Set([1, 5, 10, 20])

export type GameAnalyticsContext = {
  mode: GameMode
  gameType: GreGameType
  tableSize?: number
  format?: string
  deckId?: string
  execution?: 'browser'
  attemptId?: string
  frontendBuild?: string
  engineBuild?: string
  statsId?: string
  autoRetry?: boolean
}

function gameAnalyticsContext(config: GreStartConfig): GameAnalyticsContext {
  const gameType = config.gameType ?? (config.challengeId ? 'puzzle' : 'constructed')
  const format = gameType === 'puzzle' ? undefined : gameType
  return {
    mode: 'play',
    gameType,
    format,
    tableSize: gameType === 'puzzle' ? undefined : 2 + (config.additionalAiDecks?.length ?? 0),
    deckId: config.deckId,
    execution: config.execution ?? 'browser',
    attemptId: config.attemptId,
    frontendBuild: config.frontendBuild,
    engineBuild: config.engineBuild,
    statsId: statsId(config),
    ...(config.autoRetry ? { autoRetry: true } : {}),
  }
}

const IDLE_CAP_MS = 60 * 60 * 1000

/** Game analytics for one match session, fed by the events `GreStore` emits. */
export class GameAnalytics implements Required<
  Pick<
    GreStoreObserver,
    | 'sessionBegun'
    | 'gameStarted'
    | 'gameEnded'
    | 'actionSent'
    | 'turnReached'
    | 'framesFolded'
    | 'framesSent'
    | 'responseSent'
    | 'sessionCleared'
  >
> {
  private matchId = ''
  private gameContext: GameAnalyticsContext | null = null
  private challengeId = ''
  private startAt = 0
  private completed = false
  private firstAction = false
  private turnMilestones = new Set<number>()
  // AI expiries belong to a match id, not to the analytics context: the engine can report them
  // while `start` runs, before the match connects and its game analytics begin.
  private aiTimeoutMatchId = ''
  private aiTimeoutCount = 0
  private browserBoardReady = false
  // Page-clock times (ms) for `page-exit`: board ready, the last message the page sent (a
  // settings change included; see `lastResponseAt` for responses only), the last frames.
  private boardReadyAt = 0
  private lastSentAt = 0
  private lastFoldedAt = 0
  // Board weight since board-ready: each count's largest, and waits for the next decision.
  private board: BoardWeightAnalytics | null = null
  private lastResponseAt = 0
  private lastDecisionAt = 0
  // For `game.ended`: the longest wait of the whole game, and the answer a crash left open.
  private longestWaitMs = 0
  private openAnswerAt = 0
  private readonly now: () => number
  private readonly liveMatches: LiveMatchMarkers
  private readonly readBoard: () => BoardWeight | null

  constructor(
    liveMatches: LiveMatchMarkers = liveMatchMarkers,
    now: () => number = () => performance.now(),
    readBoard: () => BoardWeight | null = () => null,
  ) {
    this.liveMatches = liveMatches
    this.now = now
    this.readBoard = readBoard
  }

  /** The match's board weight so far; undefined before its board is ready. */
  get boardWeight(): BoardWeightAnalytics | undefined {
    return this.board ? { ...this.board } : undefined
  }

  get context(): GameAnalyticsContext | null {
    return this.gameContext
  }

  get isBrowserBoardReady(): boolean {
    return this.browserBoardReady
  }

  /** The match sent its first non-pass action (`game-first-action` or `challenge-first-action`). */
  get hadFirstAction(): boolean {
    return this.firstAction
  }

  /**
   * Since board-ready: whether the last message the page sent (a settings change included) has
   * had no frames back yet, and the time since it (or board-ready), in whole seconds, capped at an hour.
   */
  exitActivity(): { awaitingEngine: boolean; idleMs: number } {
    const lastAction = Math.max(this.boardReadyAt, this.lastSentAt)
    return {
      awaitingEngine: this.lastSentAt > this.boardReadyAt && this.lastSentAt > this.lastFoldedAt,
      idleMs: Math.min(IDLE_CAP_MS, Math.round((this.now() - lastAction) / 1000) * 1000),
    }
  }

  sessionBegun(continued = false): void {
    this.matchId = ''
    this.gameContext = null
    this.challengeId = ''
    this.completed = false
    if (continued) {
      if (this.lastResponseAt > this.lastDecisionAt) {
        this.openAnswerAt = this.lastResponseAt
      }
    } else {
      this.longestWaitMs = 0
      this.openAnswerAt = 0
      this.startAt = 0
      this.firstAction = false
      this.turnMilestones.clear()
    }
    this.browserBoardReady = false
    this.boardReadyAt = 0
    this.lastSentAt = 0
    this.lastFoldedAt = 0
    this.board = null
    this.lastResponseAt = 0
    this.lastDecisionAt = 0
  }

  /** A torn-down session's board belongs to no later attempt. */
  sessionCleared(): void {
    this.board = null
  }

  /** The browser engine cut an AI decision off at its time limit in `matchId`. */
  recordAiTimeout(matchId: string): void {
    if (matchId !== this.aiTimeoutMatchId) {
      this.aiTimeoutMatchId = matchId
      this.aiTimeoutCount = 0
    }
    this.aiTimeoutCount += 1
  }

  /** AI decisions the browser engine cut off at its time limit in `matchId`. */
  aiTimeoutsIn(matchId: string): number {
    return matchId && matchId === this.aiTimeoutMatchId ? this.aiTimeoutCount : 0
  }

  gameStarted(config: GreStartConfig, matchId: string, continued = false): void {
    if (config.privateMatch) {
      return
    }
    this.matchId = matchId
    this.gameContext = gameAnalyticsContext(config)
    this.challengeId = config.execution === 'browser' ? (config.challengeId ?? '') : ''
    if (continued) {
      return
    }
    this.startAt = Date.now()
    trackGameStart(this.gameContext)
  }

  gameEnded(outcome: GameOutcome | null, turn: number): void {
    if (!this.gameContext || !this.matchId || this.completed) {
      return
    }
    this.completed = true
    // The game-over batch is folded after this: weigh it now, and let the end close an open wait.
    this.weighBoard(true, this.now())
    this.closeCrashWait(this.now())
    const durationSec =
      this.startAt > 0 ? Math.max(0, Math.round((Date.now() - this.startAt) / 1000)) : undefined
    trackGameComplete({
      ...this.gameContext,
      result: outcome?.viewerResult ?? 'unknown',
      durationSec,
      turn: turn > 0 ? turn : undefined,
      puzzle: this.gameContext.gameType === 'puzzle',
      ...(this.gameContext.execution === 'browser'
        ? { aiTimeouts: this.aiTimeoutsIn(this.matchId), ...attemptVisibility.snapshot() }
        : {}),
      board: this.boardWeight,
    })
    gameHealth.ended({ ...this.gameContext, matchId: this.matchId }, turn, this.longestWaitMs)
    this.liveMatches.clear(this.gameContext.attemptId)
    if (this.challengeId) {
      telemetry.track(
        outcome?.viewerResult === 'win' ? 'challenge_solved' : 'challenge_failed',
        this.challengeId,
        { result: outcome?.viewerResult ?? 'unknown' },
      )
    }
  }

  actionSent(actionType: number): void {
    if (this.challengeId && !this.firstAction && actionType !== ActionType.Pass) {
      this.firstAction = true
      telemetry.track('challenge_first_action', this.challengeId, { actionType })
      return
    }
    if (
      actionType === ActionType.Pass ||
      this.firstAction ||
      this.gameContext?.mode !== 'play' ||
      this.gameContext.gameType === 'puzzle' ||
      !this.matchId
    ) {
      return
    }
    this.firstAction = true
    trackGameFirstAction({ ...this.gameContext, actionType })
  }

  turnReached(turn: number): void {
    if (
      !TURN_MILESTONES.has(turn) ||
      this.turnMilestones.has(turn) ||
      this.gameContext?.mode !== 'play' ||
      this.gameContext.gameType === 'puzzle' ||
      !this.matchId
    ) {
      return
    }
    this.turnMilestones.add(turn)
    trackTurnMilestone({ ...this.gameContext, turn })
  }

  framesSent(): void {
    this.lastSentAt = this.now()
  }

  responseSent(): void {
    this.lastResponseAt = this.now()
  }

  framesFolded(_messages: GREToClientMessage[], ready: boolean): void {
    this.lastFoldedAt = this.now()
    if (this.browserBoardReady && !this.completed) {
      this.weighBoard(ready, this.lastFoldedAt)
    }
    if (
      ready &&
      !this.browserBoardReady &&
      this.gameContext?.execution === 'browser' &&
      this.gameContext.attemptId &&
      this.matchId
    ) {
      this.browserBoardReady = true
      this.boardReadyAt = this.lastFoldedAt
      trackBrowserLifecycle('board-ready', {
        execution: 'browser',
        attemptId: this.gameContext.attemptId,
        matchId: this.matchId,
        gameType: this.gameContext.gameType,
        deckId: this.gameContext.deckId,
        frontendBuild: this.gameContext.frontendBuild,
        engineBuild: this.gameContext.engineBuild,
        statsId: this.gameContext.statsId,
        ...(this.gameContext.autoRetry ? { autoRetry: true } : {}),
      })
      gameHealth.ready({ ...this.gameContext, matchId: this.matchId })
      this.lastDecisionAt = this.boardReadyAt
      this.closeCrashWait(this.boardReadyAt)
      this.board = {
        peakPermanents: 0,
        peakTokens: 0,
        peakOwnPermanents: 0,
        peakOwnTokens: 0,
        maxWaitMs: 0,
        slowWaits: 0,
      }
      this.weighBoard(false, this.lastFoldedAt)
    }
  }

  /** The answer before a crash waited until the retry brought the next decision, or the end. */
  private closeCrashWait(at: number): void {
    if (this.openAnswerAt > 0) {
      this.longestWaitMs = Math.max(this.longestWaitMs, Math.round(at - this.openAnswerAt))
      this.openAnswerAt = 0
    }
  }

  /** Raises the board's peaks; a decision (or the game's end) after a player's response ends a wait. */
  private weighBoard(decision: boolean, at: number): void {
    const board = this.board
    if (!board) {
      return
    }
    const weight = this.readBoard()
    if (weight) {
      board.peakPermanents = Math.max(board.peakPermanents, weight.permanents)
      board.peakTokens = Math.max(board.peakTokens, weight.tokens)
      board.peakOwnPermanents = Math.max(board.peakOwnPermanents, weight.ownPermanents)
      board.peakOwnTokens = Math.max(board.peakOwnTokens, weight.ownTokens)
    }
    if (!decision) {
      return
    }
    if (this.lastResponseAt > this.lastDecisionAt) {
      const waitMs = Math.min(IDLE_CAP_MS, Math.round(at - this.lastResponseAt))
      board.maxWaitMs = Math.max(board.maxWaitMs, waitMs)
      this.longestWaitMs = Math.max(this.longestWaitMs, waitMs)
      board.slowWaits += waitMs >= SLOW_WAIT_MS ? 1 : 0
    }
    this.lastDecisionAt = at
  }
}

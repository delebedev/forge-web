import { ActionType } from '@engine/generated/gre'
import type { GREToClientMessage } from '@engine/generated/gre'
import { ANSWERED_REQUEST_TYPES } from '@engine/wire/gre-decisions'
import type { GameOutcome } from '@engine/state/gre-outcome'
import { SLOW_GAME_WAIT_MS } from '@contract/game-health'
import type { BoardWeight } from '@engine/state/board-weight'
import {
  SLOW_WAIT_MS,
  statsId,
  trackBrowserLifecycle,
  trackGameComplete,
  trackGameFirstAction,
  trackGameStart,
  trackTurnTen,
  type BoardWeightAnalytics,
  type GameMode,
  type TableRole,
} from '@shared/observability/analytics'
import { telemetry } from '@shared/observability/telemetry'
import { localStore } from '@shared/browser-storage'
import { rememberConstructedOpponent } from '@shared/cards/previous-constructed-opponent'
import {
  gameHealth,
  noWaits,
  type GameResult,
  type GameWaits,
  type HealthGame,
} from './game-health'
import { copiesGate, copyFields } from './match-copies'
import { liveMatchMarkers, type LiveMatchMarkers } from './browser-match-marker'
import type { GreStoreObserver } from './gre-store-events'
import { attemptVisibility } from './page-visibility'
import { gameFormat, gameSize, type GreGameType, type GreStartConfig } from './start'

/** This browser's latest game that reached turn 10, so a reload in that turn does not count it again. */
const TURN_TEN_KEY = 'forge-turn-ten'

export type GameAnalyticsContext = {
  mode: GameMode
  gameType: GreGameType
  tableSize?: number
  format?: string
  deckId?: string
  opponentPreconId?: string
  execution?: 'browser'
  attemptId?: string
  frontendBuild?: string
  engineBuild?: string
  statsId?: string
  autoRetry?: boolean
  tableRole?: TableRole
}

/** A friends' table game in statistics, the same after its guest rejoins over a new source. */
type TableGame = {
  context: GameAnalyticsContext
  startAt: number
  acted: boolean
  ended: boolean
}

function gameAnalyticsContext(config: GreStartConfig): GameAnalyticsContext {
  const gameType = config.gameType ?? (config.challengeId ? 'puzzle' : 'constructed')
  const format = gameType === 'puzzle' ? undefined : gameFormat(gameType, config.twoHeadedGiant)
  return {
    mode: 'play',
    gameType,
    format,
    tableSize: gameType === 'puzzle' ? undefined : 2 + (config.additionalAiDecks?.length ?? 0),
    deckId: config.deckId,
    opponentPreconId: config.opponentPreconId,
    execution: config.execution ?? 'browser',
    attemptId: config.attemptId,
    frontendBuild: config.frontendBuild,
    engineBuild: config.engineBuild,
    statsId: statsId(config),
    ...(config.autoRetry ? { autoRetry: true } : {}),
  }
}

/** Only the host's page knows the table's size. Nothing here says which table, or who else plays. */
function tableAnalyticsContext(config: GreStartConfig, tableRole: TableRole): GameAnalyticsContext {
  const { mode, gameType, format, tableSize, attemptId, frontendBuild, engineBuild, statsId } =
    gameAnalyticsContext(config)
  return {
    mode,
    gameType,
    format,
    ...(tableRole === 'host' ? { tableSize } : {}),
    attemptId,
    frontendBuild,
    engineBuild,
    statsId,
    tableRole,
  }
}

const IDLE_CAP_MS = 60 * 60 * 1000

/** Game analytics for one match session, fed by the events `GreStore` emits. */
export class GameAnalytics implements Required<
  Pick<
    GreStoreObserver,
    | 'sessionBegun'
    | 'gameStarted'
    | 'conceding'
    | 'gameEnded'
    | 'foundOut'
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
  /** For health messages, which count private games as well; those have no `gameContext`. */
  private game: HealthGame | null = null
  /** A game with other people, whose turns are no wait for our engine. */
  private table = false
  private tableGame: TableGame | null = null
  private challengeId = ''
  private startAt = 0
  private completed = false
  private conceded = false
  private firstAction = false
  /** The attempt this game's `game-start` named; a game carried on after a crash has another. */
  private startAttempt: string | undefined
  private turnTen = false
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
  permanents: number | undefined
  private lastResponseAt = 0
  private lastDecisionAt = 0
  // For `game.ended`: the waits of the whole game, and the answer a crash left open.
  private waits: GameWaits = noWaits()
  private openAnswerAt = 0
  private waitedOn: string | undefined
  // For `game.slow`: runs from the player's answer until the next decision.
  private slowTimer: ReturnType<typeof setTimeout> | undefined
  private hiddenAtAnswer = 0
  private turn = 0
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

  get gameWaits(): Readonly<GameWaits> {
    return this.waits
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
      awaitingEngine: this.awaitingEngine,
      idleMs: Math.min(IDLE_CAP_MS, Math.round((this.now() - lastAction) / 1000) * 1000),
    }
  }

  get awaitingEngine(): boolean {
    return this.lastSentAt > this.boardReadyAt && this.lastSentAt > this.lastFoldedAt
  }

  sessionBegun(continued = false): void {
    clearTimeout(this.slowTimer)
    this.matchId = ''
    this.gameContext = null
    this.game = null
    this.challengeId = ''
    this.completed = false
    if (this.lastResponseAt > this.lastDecisionAt) {
      this.openAnswerAt = this.lastResponseAt
    }
    if (!continued) {
      this.startAt = 0
      this.firstAction = false
      this.turnTen = false
    }
    this.browserBoardReady = false
    this.boardReadyAt = 0
    this.lastSentAt = 0
    this.lastFoldedAt = 0
    this.board = null
    this.permanents = undefined
    this.lastResponseAt = 0
    this.lastDecisionAt = 0
  }

  /** A torn-down session's board belongs to no later attempt. */
  sessionCleared(): void {
    clearTimeout(this.slowTimer)
    this.board = null
    this.permanents = undefined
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
    const id = statsId(config)
    this.table = config.privateMatch === true && config.execution !== 'browser'
    // A table's guest rejoins the same game over a new source.
    if (!continued && !(this.table && id && id === this.waitedOn)) {
      this.waits = noWaits()
      this.turn = 0
      this.openAnswerAt = 0
      this.conceded = false
    }
    this.waitedOn = id
    this.matchId = matchId
    const context = gameAnalyticsContext(config)
    // Recorded messages opened as a private match have no attempt, and count nowhere.
    this.game =
      id || !config.privateMatch
        ? {
            statsId: id,
            matchId,
            gameType: context.format ?? context.gameType,
            size: gameSize(config),
          }
        : null
    if (config.privateMatch) {
      this.tableStarted(config, id)
      return
    }
    this.tableGame = null
    this.gameContext = context
    this.challengeId = config.execution === 'browser' ? (config.challengeId ?? '') : ''
    if (continued) {
      return
    }
    if (context.gameType === 'constructed' && context.opponentPreconId) {
      rememberConstructedOpponent(context.opponentPreconId)
    }
    this.startAt = Date.now()
    this.startAttempt = config.attemptId
    trackGameStart(this.gameContext)
  }

  private tableStarted(config: GreStartConfig, id: string | undefined): void {
    if (this.tableGame && this.tableGame.context.statsId === id) {
      return
    }
    this.tableGame = null
    if (config.tableRole && id) {
      const context = tableAnalyticsContext(config, config.tableRole)
      this.tableGame = { context, startAt: Date.now(), acted: false, ended: false }
      trackGameStart(context)
    }
  }

  /** Over for this player: others at the table may still play. */
  private tableEnded(result: string, turn: number): void {
    const game = this.tableGame
    if (game && !game.ended) {
      game.ended = true
      trackGameComplete({
        ...game.context,
        result,
        durationSec: Math.max(0, Math.round((Date.now() - game.startAt) / 1000)),
        turn: turn > 0 ? turn : undefined,
        puzzle: false,
        copies: copyFields(game.context.statsId),
      })
    }
  }

  foundOut(turn: number): void {
    if (this.game) {
      this.completed = true
      this.tableEnded('loss', turn)
      gameHealth.foundOut(this.game, this.result(null, true), turn, this.waits)
    }
  }

  conceding(): void {
    this.conceded = true
  }

  /** Whoever is out of a game that others still play has lost it, though it has no result yet. */
  private result(outcome: GameOutcome | null, out: boolean): GameResult {
    const result = outcome?.viewerResult ?? (out ? 'loss' : 'unknown')
    return this.conceded && (result === 'loss' || result === 'unknown') ? 'conceded' : result
  }

  gameEnded(outcome: GameOutcome | null, turn: number, out = false): void {
    if (!this.matchId || this.completed) {
      return
    }
    this.completed = true
    // The game-over batch is folded after this: weigh it now, and let the end close an open wait.
    this.weighBoard(true, this.now())
    this.closeCrashWait(this.now())
    if (this.game) {
      gameHealth.ended(this.game, this.result(outcome, out), turn, this.waits)
    }
    this.tableEnded(outcome?.viewerResult ?? (out ? 'loss' : 'unknown'), turn)
    if (!this.gameContext) {
      return
    }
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
      copies: copyFields(this.gameContext.statsId),
    })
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
    if (this.tableGame) {
      if (!this.tableGame.acted && actionType !== ActionType.Pass) {
        this.tableGame.acted = true
        const { context } = this.tableGame
        trackGameFirstAction({ ...context, actionType, gate: copiesGate(context.statsId) })
      }
      return
    }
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
    trackGameFirstAction({
      ...this.gameContext,
      actionType,
      gate: copiesGate(this.gameContext.statsId),
    })
  }

  turnReached(turn: number): void {
    this.turn = turn
    if (turn !== 10 || this.turnTen || !this.matchId) {
      return
    }
    this.turnTen = true
    const table = this.tableGame?.ended ? null : this.tableGame?.context
    const context = table ?? this.gameContext
    const attempt = table?.attemptId ?? this.startAttempt
    const id = context?.statsId
    if (attempt && id && context.gameType !== 'puzzle' && localStore.getItem(TURN_TEN_KEY) !== id) {
      localStore.setItem(TURN_TEN_KEY, id)
      trackTurnTen(attempt)
    }
  }

  framesSent(): void {
    this.lastSentAt = this.now()
  }

  responseSent(): void {
    // Still playing, so an earlier concession never reached the engine.
    this.conceded = false
    this.lastResponseAt = this.now()
    if (this.completed) {
      return
    }
    this.hiddenAtAnswer = attemptVisibility.snapshot().hiddenMs
    clearTimeout(this.slowTimer)
    this.slowTimer = setTimeout(() => this.tellSlow(), SLOW_GAME_WAIT_MS)
  }

  private tellSlow(): void {
    if (this.game) {
      const { hidden, hiddenMs } = attemptVisibility.snapshot()
      gameHealth.slow(this.game, this.turn, hidden || hiddenMs > this.hiddenAtAnswer)
    }
  }

  framesFolded(messages: GREToClientMessage[], ready: boolean, shown = ready): void {
    const asked = messages.some(({ type }) => ANSWERED_REQUEST_TYPES.has(type ?? 0))
    if (asked) {
      clearTimeout(this.slowTimer)
    }
    this.lastFoldedAt = this.now()
    if (this.browserBoardReady && !this.completed) {
      this.weighBoard(ready || asked || this.table, this.lastFoldedAt)
    }
    if ((this.table ? shown : ready) && !this.browserBoardReady && this.game?.statsId) {
      this.browserBoardReady = true
      this.boardReadyAt = this.lastFoldedAt
      if (this.gameContext?.execution === 'browser' && this.gameContext.attemptId) {
        trackBrowserLifecycle('board-ready', {
          execution: 'browser',
          attemptId: this.gameContext.attemptId,
          matchId: this.matchId,
          gameType: this.gameContext.gameType,
          format: this.gameContext.format,
          deckId: this.gameContext.deckId,
          frontendBuild: this.gameContext.frontendBuild,
          engineBuild: this.gameContext.engineBuild,
          statsId: this.gameContext.statsId,
          ...(this.gameContext.autoRetry ? { autoRetry: true } : {}),
        })
      }
      gameHealth.ready(this.game)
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
      this.waited(Math.round(at - this.openAnswerAt))
      this.openAnswerAt = 0
    }
  }

  private waited(ms: number): void {
    const { waits } = this
    waits.longestMs = Math.max(waits.longestMs, ms)
    waits.over10s += ms >= 10_000 ? 1 : 0
    waits.over30s += ms >= 30_000 ? 1 : 0
    waits.over60s += ms >= 60_000 ? 1 : 0
  }

  /** Raises the board's peaks; a decision (or the game's end) after a player's response ends a wait. */
  private weighBoard(decision: boolean, at: number): void {
    const board = this.board
    if (!board) {
      return
    }
    const weight = this.readBoard()
    if (weight) {
      this.permanents = weight.permanents
      board.peakPermanents = Math.max(board.peakPermanents, weight.permanents)
      board.peakTokens = Math.max(board.peakTokens, weight.tokens)
      board.peakOwnPermanents = Math.max(board.peakOwnPermanents, weight.ownPermanents)
      board.peakOwnTokens = Math.max(board.peakOwnTokens, weight.ownTokens)
    }
    if (!decision) {
      return
    }
    clearTimeout(this.slowTimer)
    if (this.lastResponseAt > this.lastDecisionAt) {
      const waitMs = Math.min(IDLE_CAP_MS, Math.round(at - this.lastResponseAt))
      board.maxWaitMs = Math.max(board.maxWaitMs, waitMs)
      this.waited(waitMs)
      board.slowWaits += waitMs >= SLOW_WAIT_MS ? 1 : 0
    }
    this.lastDecisionAt = at
  }
}

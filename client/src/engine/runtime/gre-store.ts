import { fullControlOf } from '@engine/priority/priority-policy'
import { TriggerOrder } from './trigger-order'
import { AnnotationHistory } from './annotation-history'
import { isOpeningHandRequest } from './prompts/opening-hand'
import { noCardMeta, retryCardMeta, type CardMetaAnswer } from './gre-card-meta'
import type { LiveMatchMarkers } from './browser-match-marker'
import {
  MATCH_ENGINE_WORK,
  type BoardWeightAnalytics,
  type BrowserFailureOperation,
  type MatchNoteFacts,
} from '@shared/observability/analytics'
import type { BrowserFailureSnapshot } from '@shared/observability/browser-failure-snapshot'
import { buildGreWrapper, enumValue } from '@engine/wire/gre-proto'
import { phaseLabel, stepLabel } from '@engine/state/gre-labels'
import { matchesLegalAction, selectManaAction, passAction } from '@engine/state/gre-legal-actions'
import type { PromptView } from '@engine/state/gre-prompt-types'
import { nameGrpId, objectIsPhasedOut } from '@engine/state/gre-tables'
import type {
  CardMeta,
  LegalAction,
  MessageTypeEntry,
  TrafficStats,
} from '@engine/state/gre-view-types'
import { stackEntryCount, zoneCount } from '@engine/state/gre-zone-queries'
import {
  ClientMessageType,
  GameObjectType,
  GREMessageType,
  SelectionContext,
  Step as GreStep,
  ZoneType,
  type ClientToGREMessage,
  type GREToClientMessage,
  type SettingsMessage,
  type Action,
  PlayerStatus,
} from '@engine/generated/gre'
import {
  EMPTY_GAME_STATE,
  applyActions,
  applyGsm,
  isFullFrame,
  stepFacts,
  viewerTeamId,
  type GameState,
  STEP_RING_CAPACITY,
} from '@engine/state/gre-accumulator'
import {
  humanDwellPolicy,
  paymentsFor,
  presentationHints,
  presentationMoves,
  type DwellPolicy,
} from '@engine/state/presentation-policy'
import { PresentationCursor } from './presentation-cursor'
import { EMPTY_ID_CHAIN } from '@engine/state/gre-id-chain'
import { buildBoardProjection, type BoardProjection } from '@engine/state/gre-projection'
import { chosenCardIds } from '@engine/state/permanent-state'
import { dungeonCardIds } from '@engine/state/dungeon-view'
import { buildBootstrapMessages } from '@engine/wire/gre-bootstrap'
import { DECISION_REQUEST_TYPES } from '@engine/wire/gre-decisions'
import { GameLog } from '@engine/state/game-log'
import {
  type ActionNotice,
  ActionNotices,
  StaleActionError,
  actionNoticeFor,
} from './action-notice'
import { GreDiagnostics } from './gre-diagnostics'
import type { GameWaits } from './game-health'
import { GameAnalytics } from './gre-game-analytics'
import { boardWeight, type BoardWeight } from '@engine/state/board-weight'
import { GreReplayRecorder } from './gre-replay-recorder'
import { GreMatchSaver } from './gre-match-saver'
import { savedMatches, type SavedMatchStorage } from './saved-match'
import { GreStoreEvents, type RebuiltSave, type TraceTeardown } from './gre-store-events'
import { GreDispatch, type GreDecisionHorizon } from './gre-dispatch'
import { greMessageTypeLabel } from '@engine/state/gre-labels'
import { outcomeFromIntermission, type GameOutcome } from '@engine/state/gre-outcome'
import {
  type GreConnectionClose,
  type GreFrameBatch,
  type GreFrameSink,
  type GreFrameSource,
} from './gre-frame-source'
import type { GreGameType, GreStartConfig } from './start'
import { SoloGameTrace } from './solo-game-trace'
import type { BoardSnapshot } from './snapshot'
import type { BrowserReplayCollector } from '@engine/replay/browser-replay-collector'
import {
  reportDiagnostic,
  reportGreFailure,
  type ReportingMatchContext,
} from '@shared/observability/reporting'
import {
  retiredReplayDeliveries,
  type RetiredReplayDeliveries,
} from '@engine/replay/retired-replay-deliveries'

const META_FETCH_DELAY_MS = 50

export type { GameOutcome } from '@engine/state/gre-outcome'
export type { GreGameType, GreStartConfig } from './start'

/** Where a match store sends replay chunks and failure reports. */
export interface GreStoreDependencies {
  /** The page fetch when absent, read at match start so instrumentation wrappers apply. */
  replayUpload?: typeof fetch
  report: typeof reportDiagnostic
  retiredReplays: RetiredReplayDeliveries
  /** Live browser matches a finished game ends; the page's localStorage when absent. */
  liveMatches?: LiveMatchMarkers
  /** Where the browser match is saved as it is played; nothing is saved when absent. */
  savedMatches?: SavedMatchStorage
  annotationHistory?: AnnotationHistory
}

const pageDependencies: GreStoreDependencies = {
  report: reportDiagnostic,
  retiredReplays: retiredReplayDeliveries,
  savedMatches,
}

/** What `page-exit` and `left` report about the match; no prompt text, cards or amounts. */
export type MatchExitState = {
  turn: number
  hadFirstAction: boolean
  waitingOn: 'player' | 'opponent' | 'engine'
  idleMs: number
  /** The prompt family's view kind, `priority` for plain priority, or `none`. */
  prompt: Exclude<PromptView['kind'], 'gameOver'> | 'priority' | 'none'
}

export class GreStore {
  private readonly dependencies: GreStoreDependencies

  static practice(responseSent?: () => void) {
    return new GreStore(pageDependencies, { responseSent })
  }

  constructor(
    dependencies: GreStoreDependencies = pageDependencies,
    practice?: { responseSent?: () => void },
  ) {
    this.dependencies = dependencies
    this.analytics = new GameAnalytics(dependencies.liveMatches, undefined, () =>
      boardWeight(this.state.tables, this.viewerSeatId),
    )
    this.replay = new GreReplayRecorder(dependencies, () => this.publish())
    this.saver = new GreMatchSaver(dependencies.savedMatches ?? null)
    this.events = new GreStoreEvents(
      practice
        ? [practice]
        : [
            this.diagnostics,
            this.analytics,
            this.replay,
            this.saver,
            new SoloGameTrace(this, () => !this.spectatorMode),
          ],
    )
  }
  connected = false
  status = 'idle'
  connectionClose: GreConnectionClose | null = null
  currentMatchId = ''
  currentGameType: GreGameType | null = null

  /** Everything the server has told us, as one folded value. */
  private state: GameState = EMPTY_GAME_STATE
  /** Bounded history of folded frames, consumed by the presentation cursor. */
  private readonly cursor = new PresentationCursor(
    () => ({
      state: this.state,
      prompt: !!this.prompt,
      live: !!this.source?.canSend,
      multiplayer: this.privateMatch && this.currentGameType !== 'puzzle',
    }),
    () => this.publish(),
  )
  private gameLog = new GameLog()
  /** Why the last submitted action came back unchanged; shown until the player acts or the turn ends. */
  private readonly actionNotice = new ActionNotices()

  private motionGeneration = 0
  /** This batch showed the viewer out of a private game; a later message in it may say it was a draw. */
  private wentOut = false
  private openingBatch = false
  private boardReady = false
  private lastingSteps: { seq: number; hints: ReturnType<typeof presentationHints> }[] = []

  /**
   * Set when a PerformActionResp is in flight, cleared by the next
   * ActionsAvailableReq. While set, actions-derived views read as empty — the
   * same visible behaviour as the old "clear this.actions on submit", without
   * discarding the server's own action list.
   */
  private submittingActionOwner: symbol | null = null

  get viewerSeatId(): number {
    return this.state.viewerSeatId
  }
  get gameStateId(): number {
    return this.state.gameStateId
  }
  get phase(): string {
    return this.state.turn.phase
  }
  get step(): string {
    return this.state.turn.step
  }
  get phaseName(): string {
    return phaseLabel(this.phase)
  }
  get stepName(): string {
    return stepLabel(this.step)
  }
  get turnNumber(): number {
    return this.state.turn.turnNumber
  }
  get activeSeatId(): number {
    return this.state.turn.activeSeatId
  }
  get prioritySeatId(): number {
    return this.state.turn.prioritySeatId
  }
  get gameOver(): boolean {
    return this.state.gameOver
  }
  get viewerOut(): boolean {
    return this.isOut(this.state)
  }
  get isBrowserBoardReady(): boolean {
    return this.analytics.isBrowserBoardReady
  }
  /**
   * Where a live match stood as the player left it, from state the page already holds: who the
   * game waits on, the prompt family facing the player, and the time since their last response.
   */
  matchExitState(): MatchExitState {
    const { awaitingEngine, idleMs } = this.analytics.exitActivity()
    const kind = this.prompt?.kind
    const waitingOn = awaitingEngine ? 'engine' : this.decisionHorizon ? 'player' : 'opponent'
    return {
      turn: this.turnNumber,
      hadFirstAction: this.analytics.hadFirstAction,
      waitingOn,
      idleMs,
      prompt: waitingOn !== 'player' || kind === 'gameOver' ? 'none' : (kind ?? 'priority'),
    }
  }
  /** The match's board weight so far, for `left`, `page-exit` and `failed`; none before board-ready. */
  get matchBoardWeight(): BoardWeightAnalytics | undefined {
    return this.analytics.boardWeight
  }
  get matchPermanents(): number | undefined {
    return this.analytics.permanents
  }
  matchNoteFacts(
    active: BrowserFailureOperation | null,
    state = this.isBrowserBoardReady && !this.gameOver ? this.matchExitState() : undefined,
  ): MatchNoteFacts {
    const workingOn = active
      ? (MATCH_ENGINE_WORK.find((operation) => operation === active) ?? 'other')
      : 'none'
    if (!state) {
      return { workingOn }
    }
    const { turn, waitingOn, idleMs } = state
    return {
      turn,
      waitingOn,
      workingOn,
      idleMs,
      permanents: this.matchPermanents,
      peakPermanents: this.matchBoardWeight?.peakPermanents,
    }
  }
  /** Invalidate the note on decision changes without deriving a board on each publication. */
  watchMatchNote(changed: () => void): () => void {
    const key = () =>
      `${this.isBrowserBoardReady}:${this.turnNumber}:${this.analytics.awaitingEngine}:` +
      `${this.state.pendingActionsMsgId}:${this.dispatch.decisionHorizon?.promptKey ?? ''}`
    let last = key()
    return this.subscribe(() => {
      const next = key()
      if (last !== next) {
        last = next
        changed()
      }
    })
  }
  /** The match's waits so far, for `game.ended`. */
  get matchWaits(): Readonly<GameWaits> {
    return this.analytics.gameWaits
  }
  /** The battlefield now, for `busy-wait`. */
  currentBoardWeight(): BoardWeight {
    return boardWeight(this.state.tables, this.viewerSeatId)
  }
  get outcome(): GameOutcome | null {
    return this.state.outcome
  }
  get sessionGeneration(): number {
    return this.sourceGeneration
  }

  private readonly diagnostics = new GreDiagnostics()
  private readonly analytics: GameAnalytics
  private readonly replay: GreReplayRecorder
  /** Saves the browser match as it is played, for a resume after the page goes away. */
  readonly saver: GreMatchSaver
  private readonly events: GreStoreEvents
  private dispatch = new GreDispatch({
    sessionGeneration: () => this.sourceGeneration,
    gameStateId: () => this.gameStateId,
    cardMeta: () => this.cardMeta,
    tables: () => this.state.tables,
    persistentAnnotations: () => this.state.persistentAnnotations.values(),
    viewerSeatId: () => this.viewerSeatId,
    isSpectatorMode: () => this.spectatorMode,
    canRespond: () => this.source?.canSend === true,
    sendGreResponse: (typeName, payload, generation, isCurrent) =>
      this.sendGreResponse(typeName, payload, generation, isCurrent),
    publish: () => this.publish(),
    log: (message) => this.log(message),
  })

  get logs(): string[] {
    return this.diagnostics.logs
  }
  get errorCount(): number {
    return this.diagnostics.errorCount
  }
  /** Rejections drivers wait on; the player-facing error badge reads `errorCount`. */
  get rejectionCount(): number {
    return this.diagnostics.rejectionCount
  }
  get messageTypeFeed(): MessageTypeEntry[] {
    return this.diagnostics.messageTypeFeed
  }
  get lastMessage(): string {
    return this.diagnostics.lastMessage
  }
  get trafficStats(): TrafficStats {
    return this.diagnostics.trafficStats
  }
  get annotationHistory() {
    return this.dependencies.annotationHistory?.snapshot() ?? []
  }

  private readonly triggerOrder = new TriggerOrder()
  get prompt(): PromptView | null {
    return this.triggerOrder.visible(this.dispatch.prompt)
  }
  set prompt(value: PromptView | null) {
    this.dispatch.prompt = value
  }
  bindPrompt(view: PromptView | null) {
    return this.dispatch.bindPrompt(view)
  }

  watchChoices(responseSent: (choice: ClientToGREMessage) => void) {
    return this.events.observe({ responseSent })
  }

  get decisionHorizon(): GreDecisionHorizon | null {
    const prompt = this.dispatch.decisionHorizon
    if (prompt) {
      return prompt
    }
    const respId = this.state.pendingActionsMsgId
    if (this.gameOver || respId <= 0) {
      return null
    }
    const { canPass, legalActions } = this.authoritativeProjection()
    if (!canPass && legalActions.length === 0) {
      return null
    }
    const gameStateId = this.state.pendingActionsGameStateId
    return { kind: 'actions', promptKey: `${gameStateId}:${respId}`, gameStateId, respId }
  }

  private privateMatch = false
  private source: GreFrameSource | null = null
  private cardMeta = new Map<number, CardMeta>()
  private fetchCardMeta: (ids: number[], authToken?: string) => Promise<CardMetaAnswer> = noCardMeta
  private pendingMeta = new Set<number>()
  private inFlightMeta = new Set<number>()
  private metaFetchTimer: ReturnType<typeof setTimeout> | null = null
  prioritySettings: SettingsMessage = {}
  /** The player's own choice. A yield replaces the acknowledged setting until it ends. */
  wantsFullControl = () => false
  private spectatorMode = false
  private matchId = ''
  private wireMatchId = ''
  private authToken = ''
  private sourceGeneration = 0
  private subscribers = new Set<() => void>()

  /**
   * The request on screen, and the game state it was asked at.
   *
   * A request is normally dismissed by answering it, so a source that cannot
   * answer needs another signal or the request stays up until some later one
   * replaces it. `expireUnanswerableRequest` supplies that signal; these two
   * fields are how it knows the game moved past the decision point.
   */
  private promptRef: PromptView | null = null
  private promptGameStateId = 0

  /**
   * The board read-model, derived once per shown/current state, cardMeta, and submit gate
   * and cached. Every getter below reads it, so a publish costs one derivation
   * rather than re-deriving `playerViews`/`cardsInZone` per getter access.
   */
  private projectionCache: {
    state: GameState
    current: GameState
    cardMeta: Map<number, CardMeta>
    gated: boolean
    value: BoardProjection
  } | null = null
  private reducedMotionQuery: MediaQueryList | null = null
  private readonly reducedMotionListener = () => {
    this.setDwellPolicy(humanDwellPolicy(this.reducedMotionQuery?.matches ?? false))
    this.publish()
  }

  private projection(): BoardProjection {
    const state = this.cursor.shownState()
    const cached = this.projectionCache
    const gated = this.submittingActionOwner != null || this.cursor.holdingPresentation()
    if (
      cached &&
      cached.state === state &&
      cached.current === this.state &&
      cached.cardMeta === this.cardMeta &&
      cached.gated === gated
    ) {
      return cached.value
    }
    const value = buildBoardProjection(
      state,
      this.cardMeta,
      gated,
      this.cursor.holdingPresentation() ? state : this.state,
      state.commanderDamage,
      this.state,
    )
    this.projectionCache = { state, current: this.state, cardMeta: this.cardMeta, gated, value }
    return value
  }

  /** The newest read-model. Priority and response logic must never use the lagging display projection. */
  private authoritativeProjection(): BoardProjection {
    const gated = this.submittingActionOwner != null
    const cached = this.projectionCache
    if (
      cached &&
      cached.state === this.state &&
      cached.current === this.state &&
      cached.cardMeta === this.cardMeta &&
      cached.gated === gated
    ) {
      return cached.value
    }
    return buildBoardProjection(
      this.state,
      this.cardMeta,
      gated,
      this.state,
      this.state.commanderDamage,
    )
  }

  /**
   * Choose how long steps are held on screen.
   *
   * Live and replay surfaces use the same protocol-aware presentation policy.
   * Priority and response logic still read the authoritative projection.
   */
  setDwellPolicy(policy: DwellPolicy): void {
    this.cursor.setPolicy(policy)
  }

  private watchReducedMotion(): void {
    if (
      this.reducedMotionQuery ||
      typeof window === 'undefined' ||
      typeof window.matchMedia !== 'function'
    ) {
      return
    }
    this.reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)')
    this.reducedMotionQuery.addEventListener('change', this.reducedMotionListener)
  }

  get hand() {
    return this.projection().hand
  }
  get battlefield() {
    return this.projection().battlefield
  }
  get graveyard() {
    return this.projection().graveyard
  }
  get exile() {
    return this.projection().exile
  }
  get sideboard() {
    return this.projection().sideboard
  }
  get stack() {
    return this.projection().stack
  }
  get legalActions() {
    return this.projection().legalActions
  }
  get players() {
    return this.projection().players
  }
  get viewer() {
    return this.projection().viewer
  }
  get opponent() {
    return this.projection().opponent
  }
  get opponentSeatId() {
    return this.projection().opponentSeatId
  }
  get opponentHand() {
    return this.projection().opponentHand
  }
  get opponentBattlefield() {
    return this.projection().opponentBattlefield
  }
  get opponentGraveyard() {
    return this.projection().opponentGraveyard
  }
  get opponentExile() {
    return this.projection().opponentExile
  }
  get canPass() {
    return this.projection().canPass
  }

  snapshot(): BoardSnapshot {
    return this.snapshotFor(this.projection(), this.presentationFrame())
  }

  /**
   * The authoritative projection for priority and response decisions. It has
   * the same shape as the board snapshot, but never uses the presentation
   * cursor for zones or stack contents.
   */
  authoritativeSnapshot(): BoardSnapshot {
    return this.snapshotFor(this.authoritativeProjection())
  }

  private snapshotFor(
    board: BoardProjection,
    presentation?: BoardSnapshot['presentation'],
  ): BoardSnapshot {
    // Reads the cached projection's arrays directly rather than copying them.
    // A projection is immutable for its (state, cardMeta, gate) triple, so the
    // copies only ever produced fresh identities for identical contents.
    const displayed = presentation ? this.cursor.shownState() : this.state
    const displayTurn = displayed.turn
    const { players: _players, ...boardFields } = board
    return {
      ...boardFields,
      motionGeneration: this.motionGeneration,
      silentNavigation: this.cursor.navigating,
      connected: this.connected,
      gameLog: this.gameLog.snapshot(this.cardMeta, displayed.gameStateId),
      ...this.actionNotice.view(this.state.turn.turnNumber, this.state),
      status: this.status,
      connectionClose: this.connectionClose,
      boardReady: this.boardReady,
      gameStateId: this.gameStateId,
      phaseName: phaseLabel(displayTurn.phase),
      stepName: stepLabel(displayTurn.step),
      nextStepName: displayTurn.next,
      turnNumber: displayTurn.turnNumber,
      activeSeatId: displayTurn.activeSeatId,
      prioritySeatId: displayTurn.prioritySeatId,
      decisionSeatId: displayTurn.decisionSeatId,
      gameOver: this.gameOver,
      outcome: this.outcome,
      lossReasons: this.state.lossReasons,
      prompt: presentation && this.cursor.holdingPresentation() ? null : this.prompt,
      viewerSeatId: this.viewerSeatId,
      currentMatchId: this.currentMatchId,
      currentGameType: this.currentGameType,
      ...(presentation ? { presentation } : {}),
    }
  }

  private presentationFrame(): BoardSnapshot['presentation'] {
    const frame = this.cursor.frame()
    if (!frame) {
      return undefined
    }
    const { step, previous } = frame
    return {
      seq: frame.seq,
      lagging: frame.lagging,
      turnHandoff: frame.turnHandoff,
      contact: frame.contact,
      newStackAbility: step.stackAbility === 'entered',
      payments: paymentsFor(step),
      hints: presentationHints(step),
      openingBatch: this.openingBatch,
      lastingSteps: this.lastingSteps.filter((entry) => entry.seq <= step.seq),
      moves: presentationMoves(
        step,
        previous,
        this.cardMeta,
        previous?.state.idChain ?? EMPTY_ID_CHAIN,
      ),
    }
  }

  /**
   * Which seat's side of the board is "ours".
   *
   * Friends matches and transcripts can use either seat. Set this before any frame is
   * folded so the viewer sees their own zones and starting hand.
   */
  setViewerSeat(seatId: number): void {
    if (seatId <= 0 || seatId === this.state.viewerSeatId) {
      return
    }
    this.state = { ...this.state, viewerSeatId: seatId }
    this.publish()
  }

  /**
   * Pre-populate card metadata so the lookup route is never asked for it.
   * Anything still missing is fetched as usual.
   */
  seedCardMeta(cards: Map<number, CardMeta>): void {
    if (cards.size === 0) {
      return
    }
    const next = new Map(this.cardMeta)
    for (const [grpId, card] of cards) {
      next.set(grpId, card)
    }
    this.cardMeta = next
    this.dispatch.refreshPendingPrompts()
    this.publish()
  }

  subscribe(listener: () => void): () => void {
    this.subscribers.add(listener)
    return () => this.subscribers.delete(listener)
  }

  /**
   * Binds a frame source to this store and starts it, replacing any current one.
   *
   * The sink closes over the generation the source was attached at, so a stale
   * source still delivering after a reconnect cannot mutate state belonging to
   * the current one.
   */
  attachSource(source: GreFrameSource, recovering = false, bootstrap = true): void {
    if (bootstrap) {
      this.prioritySettings = {}
    }
    this.cursor.snapPresentationToLive()
    this.source?.stop()
    let generation = ++this.sourceGeneration
    this.dispatch.attachSource()
    const sink: GreFrameSink = {
      pausePresentation: (paused) => {
        if (this.sourceGeneration === generation) {
          this.cursor.pause(paused)
        }
      },
      onOpen: () => {
        if (this.sourceGeneration !== generation) {
          return
        }
        this.connected = true
        this.status = source.canSend ? 'connected; sending auth/connect' : 'reading frames'
        this.publish()
        if (source.canSend && bootstrap) {
          void this.sendBootstrap()
        }
      },
      onBatch: (batch) => {
        if (this.sourceGeneration !== generation) {
          return
        }
        const ready = this.applyBatch(batch)
        if (ready) {
          const publishRecovery = this.connectionClose != null || recovering
          this.connectionClose = null
          recovering = false
          if (publishRecovery) {
            this.publish()
          }
        }
      },
      onInputArrived: (bytes, random) => {
        if (this.sourceGeneration === generation) {
          this.events.emit('inputArrived', bytes, random)
        }
      },
      onReset: () => {
        if (this.sourceGeneration !== generation) {
          return
        }
        generation = ++this.sourceGeneration
        // Seeking rewinds the current source. A new session uses the default seat.
        this.resetGameState(this.viewerSeatId)
        this.publish()
      },
      onClose: (close) => {
        if (this.sourceGeneration !== generation) {
          return
        }
        this.cursor.snapPresentationToLive()
        const category = this.state.gameOver ? 'completed' : 'terminated'
        this.connectionClose = { category, code: close?.code ?? 0 }
        this.submittingActionOwner = null
        this.connected = false
        this.status = 'closed'
        if (this.state.gameOver) {
          this.events.emit('sessionFinished', 'completed')
        }
        this.publish()
      },
      onError: (error, phase = 'transport') => {
        if (this.sourceGeneration !== generation) {
          return
        }
        const execution = this.analytics.context?.execution ?? 'browser'
        // Browser worker failures already carry their diagnostic through the session owner.
        if (
          !this.privateMatch &&
          !(execution === 'browser' && phase === 'transport' && error === undefined)
        ) {
          reportGreFailure(
            error,
            { phase, execution, matchId: this.matchId },
            this.dependencies.report,
          )
        }
        this.status =
          phase === 'decode'
            ? 'frame decode error'
            : phase === 'apply'
              ? 'frame apply error'
              : 'browser engine error'
        this.events.emit('sourceFailed')
        this.publish()
      },
    }
    this.source = source
    source.start(sink)
    this.publish()
  }

  /** Starts an already-launched embedded match with metadata from the same engine. */
  connectSource(
    source: GreFrameSource,
    config: GreStartConfig & {
      matchId: string
      viewerSeat?: number
      fetchCardMeta: (grpIds: number[]) => Promise<CardMetaAnswer>
    },
    recovered?: {
      collector: BrowserReplayCollector
      batches: GreFrameBatch[]
      /** The saved decision's request; null when the match failed before the first one. */
      request: GREToClientMessage | null
      /** Every GRE message the rebuilt match sent before its resync, oldest first; alone holds its commander damage. */
      history?: readonly GREToClientMessage[]
      saved?: RebuiltSave
      /** The same game carries on after its engine crashed, so it does not start again. */
      continued?: boolean
    },
  ): void {
    this.clearSession(undefined, config.traceMatchId ?? config.matchId)
    this.privateMatch = config.privateMatch === true
    const continued = recovered?.continued === true
    this.events.emit('sessionBegun', continued)
    this.fetchCardMeta = config.fetchCardMeta
    this.currentMatchId = this.matchId = this.wireMatchId = config.matchId
    this.spectatorMode = !source.canSend
    this.currentGameType = config.gameType ?? 'constructed'
    this.setViewerSeat(config.viewerSeat ?? 1)
    this.watchReducedMotion()
    this.setDwellPolicy(humanDwellPolicy())
    this.events.emit('gameStarted', config, config.matchId, continued)
    if (recovered) {
      // Only the saved stream holds the damage dealt before the resync; without it the totals are
      // unknown, even on the first turn. Seeded first, so every state the resync draws carries it.
      this.state = {
        ...this.state,
        commanderDamage: recovered.history ? this.foldHistory(recovered.history) : null,
      }
      for (const batch of recovered.batches) {
        this.applyBatch(batch)
      }
      if (recovered.request) {
        this.dispatch.reset()
        this.applyBatch({ byteLength: 0, messages: [recovered.request] })
      }
    }
    this.events.emit('sourceAttached', config, recovered?.collector, recovered?.saved)
    this.attachSource(source, false, !recovered)
    if (recovered && this.state.gameOver) {
      this.events.emit('sessionFinished', 'completed')
    }
  }

  /** Restore the log and commander damage in one pass. Only the resync sets the board. */
  private foldHistory(history: readonly GREToClientMessage[]): GameState['commanderDamage'] {
    let state = this.state
    for (const message of history) {
      const gsm = message.gameStateMessage
      if (gsm) {
        const next = applyGsm(state, gsm)
        this.gameLog.append(state, next, isFullFrame(state, gsm))
        state = next
      }
    }
    return state.commanderDamage
  }

  reportingContext(): ReportingMatchContext | undefined {
    if (this.privateMatch || !this.source || !this.matchId) {
      return undefined
    }
    return {
      ...this.replay.diagnostics(),
      match_id: this.matchId,
      execution: this.analytics.context?.execution ?? 'browser',
      frontend_build: this.analytics.context?.frontendBuild,
      engine_build: this.analytics.context?.engineBuild,
    }
  }

  browserReplaySnapshot() {
    return this.replay.snapshot()
  }

  async concede(): Promise<void> {
    const generation = this.sourceGeneration
    const type = ClientMessageType.ConcedeReq
    const bytes = await buildGreWrapper({
      type,
      systemSeatId: this.viewerSeatId,
      gameStateId: this.gameStateId,
      concedeReq: { scope: 1, gameNumber: 1 },
    })
    if (this.send(bytes, generation, 0)) {
      this.log('ConcedeReq')
      this.events.emit('conceding')
    }
  }

  disconnect(reason: 'left' | 'interrupted' = 'left', trace?: TraceTeardown): void {
    this.cursor.snapPresentationToLive()
    const finished = this.state.gameOver ? 'completed' : reason
    this.events.emit('boardDetached', finished, trace)
    this.events.emit('sessionFinished', finished)
    this.sourceGeneration++
    this.source?.stop()
    this.source = null
    if (this.reducedMotionQuery) {
      this.reducedMotionQuery.removeEventListener('change', this.reducedMotionListener)
      this.reducedMotionQuery = null
    }
    this.submittingActionOwner = null
    this.connected = false
    this.status = 'closed'
    this.connectionClose ??= { category: 'transient', code: 0 }
    this.publish()
  }

  clearSession(reason?: 'interrupted', replacement?: string): void {
    this.disconnect(reason, replacement === undefined ? { leaving: true } : { replacement })
    this.privateMatch = false
    this.fetchCardMeta = noCardMeta
    this.cardMeta = new Map()
    this.events.emit('sessionCleared')
    this.currentMatchId = ''
    this.currentGameType = null
    this.spectatorMode = false
    this.matchId = ''
    this.wireMatchId = ''
    this.authToken = ''
    this.connectionClose = null
    this.resetGameState()
    this.status = 'idle'
    this.connected = false
    this.publish()
  }

  async passPriority(expectedGeneration = this.sourceGeneration): Promise<void> {
    if (this.sourceGeneration !== expectedGeneration) {
      return
    }
    const action = passAction(this.state.actions)
    if (!action) {
      this.log('No Pass action')
      return
    }
    await this.sendPerformAction(action, 'Pass priority', expectedGeneration)
  }

  async performLegalAction(view: LegalAction): Promise<void> {
    if (objectIsPhasedOut(view.instanceId, this.state.tables)) {
      return
    }
    const actions = this.state.actions.filter((candidate) =>
      matchesLegalAction(candidate, view, this.state.tables),
    )
    const selected = actions.length === 1 && selectManaAction(actions[0]!, view.manaColor)
    if (!selected) {
      this.log(`No action for ${view.label}`)
      const stale = new StaleActionError(view.label)
      this.showActionNotice({ text: stale.notice }) // The offer can change while a card is dragged.
      this.publish()
      throw stale
    }
    await this.sendPerformAction(selected, view.label, this.sourceGeneration)
  }

  private async sendPerformAction(
    action: Action,
    label: string,
    expectedGeneration: number,
  ): Promise<void> {
    if (this.submittingActionOwner) {
      return
    }
    const owner = Symbol()
    this.submittingActionOwner = owner
    this.publish()
    const systemSeatId = this.viewerSeatId
    const gameStateId = this.state.pendingActionsGameStateId
    const respId = this.state.pendingActionsMsgId
    try {
      const type = ClientMessageType.PerformActionResp
      const message = {
        type,
        systemSeatId,
        gameStateId,
        respId,
        performActionResp: { actions: [action] },
      }
      const bytes = await buildGreWrapper(message)
      if (
        this.sourceGeneration !== expectedGeneration ||
        this.state.pendingActionsMsgId !== respId
      ) {
        this.releaseSubmittingAction(owner)
        return
      }
      if (this.send(bytes, expectedGeneration, respId)) {
        this.events.emit('responseSent', message)
        this.events.emit('actionSent', action.actionType ?? 0)
        this.actionNotice.afterAction(action.actionType ?? 0)
        this.log(`Sent ${label}`)
      } else {
        this.releaseSubmittingAction(owner)
      }
    } catch (error) {
      this.releaseSubmittingAction(owner)
      throw error
    }
  }

  /** A rejection the player can act on is explained on the board; any other counts as an error. */
  private showActionNotice(notice: ActionNotice | null): void {
    if (notice) {
      this.actionNotice.show(notice, this.state.turn.turnNumber)
    } else {
      this.events.emit('sourceFailed')
    }
  }

  private releaseSubmittingAction(owner: symbol): void {
    if (this.submittingActionOwner !== owner) {
      return
    }
    this.submittingActionOwner = null
    this.publish()
  }

  async setPrioritySettings(
    settings: SettingsMessage,
    generation = this.sourceGeneration,
  ): Promise<boolean> {
    if (!this.source?.canSend || this.gameOver) {
      return false
    }
    const turnNumber = this.turnNumber
    const bytes = await buildGreWrapper({
      type: ClientMessageType.SetSettingsReq,
      systemSeatId: this.viewerSeatId,
      setSettingsReq: { settings, turnNumber },
    })
    return this.send(bytes, generation)
  }

  private async sendBootstrap(): Promise<void> {
    const generation = this.sourceGeneration
    const messages = await buildBootstrapMessages(this.wireMatchId, this.viewerSeatId)
    messages.forEach((bytes, index) => {
      if (this.send(bytes, generation)) {
        this.log(`Bootstrap ${index + 1}/${messages.length}: match=${this.wireMatchId || '-'}`)
      }
    })
  }

  private resetGameState(viewerSeatId = EMPTY_GAME_STATE.viewerSeatId): void {
    this.boardReady = false
    this.state = { ...EMPTY_GAME_STATE, viewerSeatId }
    this.cursor.reset()
    this.motionGeneration++
    this.lastingSteps = []
    this.dependencies.annotationHistory?.reset()
    this.gameLog.reset()
    this.actionNotice.clear()
    this.submittingActionOwner = null
    this.projectionCache = null
    this.events.emit('stateReset')
    this.pendingMeta.clear()
    this.inFlightMeta.clear()
    if (this.metaFetchTimer) {
      clearTimeout(this.metaFetchTimer)
    }
    this.metaFetchTimer = null
    this.dispatch.reset()
    this.prioritySettings = {}
  }

  /** The browser engine cut an AI decision off at its time limit in `matchId`. */
  recordAiTimeout(matchId: string): void {
    this.analytics.recordAiTimeout(matchId)
  }

  /** Where the browser engine's AI time limit cut the current match off, for its replay. */
  recordAiCut(matchId: string, ordinal: number): void {
    if (matchId === this.currentMatchId) {
      this.events.emit('aiCut', ordinal)
    }
  }

  /** This page hosts a table and gave its engine a guest's message. */
  recordGuestInput(seat: number, bytes: Uint8Array): void {
    this.replay.guestSent(seat, bytes)
  }

  /** AI decisions the browser engine cut off at its time limit in `matchId`. */
  aiTimeoutsIn(matchId: string): number {
    return this.analytics.aiTimeoutsIn(matchId)
  }

  private send(bytes: Uint8Array, expectedGeneration: number, answerTo?: number): boolean {
    if (this.sourceGeneration !== expectedGeneration) {
      return false
    }
    const source = this.source
    if (!source?.isOpen) {
      this.log('No open frame source')
      return false
    }
    try {
      if (source.send(bytes, answerTo) === false) {
        return false
      }
      this.events.emit('framesSent', bytes)
    } catch (error) {
      if (source.isOpen) {
        throw error
      }
      this.log('Frame source closed before send')
      return false
    }
    this.recordTraffic('out', bytes.byteLength)
    this.addMessageType('ClientToMatchServiceMessage', 'out')
    queueMicrotask(() => this.publish())
    return true
  }

  private async sendGreResponse(
    typeName: string,
    payload: ClientToGREMessage,
    generation: number,
    isCurrent?: () => boolean,
  ): Promise<boolean> {
    const gameStateId = payload.gameStateId ?? 0
    if (gameStateId <= 0) {
      throw new Error(`${typeName} requires its request gameStateId`)
    }
    const message = {
      type: (await enumValue('ClientMessageType', typeName)) as ClientMessageType,
      ...payload,
      systemSeatId: this.viewerSeatId,
    }
    const bytes = await buildGreWrapper(message)
    if (isCurrent && !isCurrent()) {
      return false
    }
    const sent = this.send(bytes, generation, payload.respId ?? 0)
    if (sent) {
      this.events.emit('responseSent', message)
      this.actionNotice.clear()
    }
    return sent
  }

  /** A message that asks the player for a decision, or a spectator's first state: the board is ready. */
  private isReadyMessage(type: number): boolean {
    return DECISION_REQUEST_TYPES.has(type) || (this.spectatorMode && type === 1)
  }

  /** One arrival event: fold every message it carried, then publish once. */
  private applyBatch(batch: GreFrameBatch): boolean {
    this.openingBatch = false
    let ready = false
    try {
      if (batch.byteLength > 0) {
        this.recordTraffic('in', batch.byteLength)
      }
      if (batch.authenticated) {
        this.log('Authenticated')
        return false
      }
      for (const [index, message] of batch.messages.entries()) {
        this.applyGreMessage(message, batch.delivery, index + 1)
        ready = this.isReadyMessage(message.type ?? 0) || ready
      }
      if (this.wentOut) {
        this.wentOut = false
        this.events.emit('gameEnded', this.outcome, this.turnNumber, true)
      }
      if (batch.messages.length > 0) {
        // A visible prompt can precede the first lifecycle decision (for example, a replacement).
        // Private games also show a dealt hand while another seat decides first.
        this.boardReady ||=
          ready ||
          this.prompt !== null ||
          (this.privateMatch &&
            (this.turnNumber > 0 || this.authoritativeProjection().hand.length > 0))
        this.events.emit('framesFolded', batch.messages, ready, this.boardReady, batch.digest)
      }
    } finally {
      this.cursor.finishArrival(batch.delivery)
      this.publish()
    }
    return ready
  }

  private applyGreMessage(
    message: GREToClientMessage,
    delivery: GreFrameBatch['delivery'],
    offset: number,
  ): void {
    const type = message.type ?? 0
    const gsId = message.gameStateId ?? 0
    const messageType = greMessageTypeLabel(type)
    this.addMessageType(messageType, 'in')
    this.events.emit('messageReceived', messageType, message)
    // Prompts carry the game state id in the envelope, and responses echo it
    // back, so this has to track every message type — not only GSM payloads.
    if (gsId > 0 && gsId !== this.state.gameStateId) {
      this.state = { ...this.state, gameStateId: gsId }
    }
    this.status = 'receiving GRE'
    switch (type) {
      case GREMessageType.GameStateMessage:
      case GREMessageType.QueuedGameStateMessage:
        this.applyGsmPayload(message, delivery, offset)
        break
      case GREMessageType.ActionsAvailableReq:
        if (isOpeningHandRequest(message)) {
          this.dispatch.applyFamilyRequest(message)
          this.requestMissingMeta()
          this.log('ActionsAvailableReq opening hand')
          break
        }
        this.state = applyActions(this.state, message)
        this.dispatch.retireForPriority(this.state.actions.length > 0)
        this.submittingActionOwner = null
        this.requestMissingMeta()
        this.log(`ActionsAvailableReq actions=${this.state.actions.length}`)
        break
      case GREMessageType.ConnectResp:
        this.log('ConnectResp')
        this.prioritySettings = message.connectResp?.settings ?? {}
        break
      case GREMessageType.SetSettingsResp:
        if (message.setSettingsResp?.settings) {
          this.prioritySettings = message.setSettingsResp.settings
        }
        break
      case GREMessageType.IllegalRequest:
        // The server rejected something we sent. Swallowing this leaves the
        // match stalled with no visible cause, so log the reason and either
        // explain it on the board or count it as an error.
        this.events.emit('requestRejected')
        this.dispatch.rejectPromptResponse()
        this.log(`IllegalRequest: ${JSON.stringify(message.illegalRequestMessage ?? message)}`)
        this.showActionNotice(actionNoticeFor(message, this.state, this.cardMeta))
        break
      case GREMessageType.GroupReq:
        this.dispatch.applyFamilyRequest(message)
        break
      case GREMessageType.OrderReq:
        this.dispatch.applyFamilyRequest(message)
        break
      case GREMessageType.ChooseStartingPlayerReq:
        // Sent to the die-roll winner. The match starts without a response, so
        // the client never answers it. The seat list it carries is the choice
        // being offered, not our seat; reading a seat out of it makes the
        // client render the wrong player's zones.
        this.log('ChooseStartingPlayerReq: not answered by the client')
        break
      case GREMessageType.DieRollResultsResp:
        // DieRollResults is informational and goes to BOTH seats. Answering it
        // with a ChooseStartingPlayerResp is unsolicited: the server replies
        // IllegalRequest/ReqRespMismatch and the match never leaves the
        // handshake. Only ChooseStartingPlayerReq (type 6), sent to the seat
        // that actually chooses, may be answered.
        this.log('DieRollResultsResp')
        break
      case GREMessageType.MulliganReq:
        this.dispatch.applyFamilyRequest(message)
        break
      case GREMessageType.SelectNreq:
        this.dispatch.applyFamilyRequest(message)
        void this.triggerOrder
          .offer(
            this.dispatch,
            this.sourceGeneration,
            this.wantsFullControl() || fullControlOf(this.prioritySettings),
          )
          ?.catch((error: unknown) => this.log(String(error)))
        this.requestMissingMeta()
        break
      case GREMessageType.PayCostsReq:
        this.dispatch.applyFamilyRequest(message)
        break
      case GREMessageType.DistributionReq:
        this.dispatch.applyFamilyRequest(message)
        break
      case GREMessageType.NumericInputReq:
        this.dispatch.applyFamilyRequest(message)
        break
      case GREMessageType.StringInputReq:
        this.dispatch.applyFamilyRequest(message)
        break
      case GREMessageType.SelectTargetsReq:
        this.dispatch.applyFamilyRequest(message)
        break
      case GREMessageType.SubmitTargetsResp:
        this.log('SubmitTargetsResp')
        this.dispatch.retireFamilyContinuation('targets')
        break
      case GREMessageType.DeclareAttackersReq:
        this.dispatch.applyFamilyRequest(message)
        break
      case GREMessageType.SubmitAttackersResp:
        this.log('SubmitAttackersResp')
        this.dispatch.retireFamilyContinuation('attackers')
        break
      case GREMessageType.DeclareBlockersReq:
        this.dispatch.applyFamilyRequest(message)
        break
      case GREMessageType.SubmitBlockersResp:
        this.log('SubmitBlockersResp')
        this.dispatch.retireFamilyContinuation('blockers')
        break
      case GREMessageType.AssignDamageReq:
        this.dispatch.applyFamilyRequest(message)
        break
      case GREMessageType.AssignDamageConfirmation:
        this.log('AssignDamageConfirmation')
        break
      case GREMessageType.IntermissionReq:
        this.applyIntermissionReq(message)
        break
      case GREMessageType.SelectReplacementReq:
      case GREMessageType.SearchReq:
      case GREMessageType.SearchFromGroupsReq:
      case GREMessageType.OptionalActionMessage:
      case GREMessageType.CastingTimeOptionsReq:
        this.dispatch.applyFamilyRequest(message)
        break
      default:
        this.log(`GRE type=${type}`)
    }
    // A response to the stack opens immediately. A solo turn handoff can finish
    // before ordinary priority or cleanup exposes the new board's controls.
    const playerPriority =
      type === GREMessageType.ActionsAvailableReq &&
      this.source?.canSend &&
      !this.spectatorMode &&
      passAction(this.state.actions) != null
    const responseWindow =
      this.source?.canSend &&
      !this.spectatorMode &&
      type === GREMessageType.ActionsAvailableReq &&
      stackEntryCount(this.state.tables) > 0 &&
      this.state.actions.length > 0
    const cleanupDiscard =
      message.selectNReq?.context === SelectionContext.Discard &&
      this.state.turn.step === String(GreStep.Cleanup)
    const newChoice =
      this.prompt &&
      this.prompt !== this.promptRef &&
      !cleanupDiscard &&
      (this.prompt.kind !== 'gameOver' || !this.cursor.hasCombat)
    const enteringSource =
      newChoice && this.prompt?.kind === 'targets' && this.prompt.source?.instanceId
    if (!delivery) {
      this.cursor.interrupt({
        response: !!responseWindow,
        choice: !!newChoice,
        priority: !!playerPriority,
        enteringSource: enteringSource || undefined,
      })
    }
    this.trackRequestAge()
  }

  private applyGsmPayload(
    message: GREToClientMessage,
    delivery: GreFrameBatch['delivery'],
    offset: number,
  ): void {
    const gsm = message.gameStateMessage
    if (!gsm) {
      return
    }
    const wasFull = isFullFrame(this.state, gsm)
    const previousState = this.state
    this.state = applyGsm(this.state, gsm)
    this.dispatch.retireCancelledAction()
    this.dispatch.retireFamilyStateWait()
    this.expireUnanswerableRequest()
    this.dispatch.refreshPendingPrompts()
    this.gameLog.append(previousState, this.state, wasFull)
    // Persistent rows describe ongoing state, not a new visual event. Keeping
    // them out of the step prevents a counter/attachment from pulsing again on
    // every later GSM.
    const step = this.cursor.append(this.state, stepFacts(gsm, wasFull), delivery, offset)
    // A snapshot or seek invalidates both pending motion and the prior board
    // coordinates.
    if (wasFull) {
      this.motionGeneration++
      // The first live arrival can contain hits after its snapshot. A replay
      // seek also starts with a snapshot, but must never play old hits.
      this.openingBatch = this.source?.canSend === true
      this.lastingSteps = []
    } else {
      // A hit or a roll outlives its step. A burst can evict steps before the board shows
      // them, and the board still plays each one once as its cursor passes it.
      const hints = presentationHints(step).filter(
        (h) => (h.kind === 'damage' && h.amount) || h.kind === 'chance',
      )
      if (hints.length) {
        this.lastingSteps = [...this.lastingSteps, { seq: step.seq, hints }].slice(
          -STEP_RING_CAPACITY,
        )
      }
    }
    this.dependencies.annotationHistory?.record(step, gsm.persistentAnnotations)
    this.requestMissingMeta()
    this.log(
      `GSM gsId=${this.gameStateId} objects=${this.state.tables.objects.size} zones=${this.state.tables.zones.size}`,
    )
    this.events.emit('turnReached', this.turnNumber)
    // Whoever is out of a private game is done with it, also while the others play on.
    const wasOut = this.privateMatch && this.isOut(previousState)
    const isOut = this.privateMatch && this.isOut(this.state)
    if (isOut && !previousState.tables.players.has(this.viewerSeatId)) {
      this.events.emit('foundOut', this.turnNumber)
    } else if (!wasOut && isOut) {
      this.wentOut = true
    } else if (!wasOut && this.state.gameOver) {
      this.events.emit('gameEnded', this.outcome, this.turnNumber)
    }
  }

  private isOut({ tables }: GameState): boolean {
    return tables.players.get(this.viewerSeatId)?.status === PlayerStatus.Removed
  }

  /** The table says its game is over, but the last frames never came. */
  endUnseen(): void {
    this.events.emit('gameEnded', null, this.turnNumber)
  }

  zoneCount(zoneType: number, seatId = this.viewerSeatId): number {
    return zoneCount(this.state.tables, zoneType, seatId)
  }

  viewerZoneCounts(): {
    library: number
    graveyard: number
    exile: number
    sideboard: number
    stack: number
  } {
    return {
      library: this.zoneCount(ZoneType.Library),
      graveyard: this.zoneCount(ZoneType.Graveyard),
      exile: this.zoneCount(ZoneType.Exile),
      sideboard: this.zoneCount(ZoneType.Sideboard),
      stack: this.zoneCount(ZoneType.Stack, 0),
    }
  }

  private requestMissingMeta(): void {
    const grpIds = [
      ...Array.from(this.state.tables.objects.values(), (object) =>
        object.type === GameObjectType.Emblem || object.type === GameObjectType.TriggerHolder
          ? (object.objectSourceGrpId ?? 0)
          : (object.grpId ?? 0),
      ),
      ...(this.state.tables.copyDefinitions?.values() ?? []),
      ...Array.from(this.state.tables.objects.values(), nameGrpId),
      ...this.state.actions.map((action) => action.grpId ?? 0),
      ...(this.prompt?.kind === 'selectN' ? this.prompt.selectNCandidates : []).map(
        (candidate) => candidate.grpId,
      ),
      ...this.gameLog.schemeIds(),
      ...chosenCardIds(this.state.persistentAnnotations.values()),
      ...dungeonCardIds(this.state.persistentAnnotations.values()),
    ]
    for (const grpId of grpIds) {
      if (grpId > 0 && !this.cardMeta.has(grpId) && !this.inFlightMeta.has(grpId)) {
        this.pendingMeta.add(grpId)
      }
    }
    if (this.pendingMeta.size === 0) {
      return
    }
    if (!this.metaFetchTimer) {
      this.metaFetchTimer = setTimeout(() => this.flushMissingMeta(), META_FETCH_DELAY_MS)
    }
  }

  private flushMissingMeta(): void {
    this.metaFetchTimer = null
    if (this.pendingMeta.size === 0) {
      return
    }
    const generation = this.sourceGeneration
    const grpIds = Array.from(this.pendingMeta)
    this.pendingMeta.clear()
    for (const grpId of grpIds) {
      this.inFlightMeta.add(grpId)
    }
    void retryCardMeta(
      (ids) => this.fetchCardMeta(ids, this.authToken || undefined),
      grpIds,
      () => generation === this.sourceGeneration,
      (cards) => {
        if (cards.size === 0) {
          return
        }
        const next = new Map(this.cardMeta)
        for (const [grpId, card] of cards) {
          next.set(grpId, card)
        }
        this.cardMeta = next
        this.events.emit('cardMetadata', cards.values())
        for (const card of cards.values()) {
          for (const linkedGrpId of card.linkedFaceGrpIds ?? []) {
            if (!this.cardMeta.has(linkedGrpId) && !this.inFlightMeta.has(linkedGrpId)) {
              this.pendingMeta.add(linkedGrpId)
            }
          }
        }
        this.dispatch.refreshPendingPrompts()
        this.publish()
      },
    )
      .finally(() => {
        if (generation !== this.sourceGeneration) {
          return
        }
        for (const grpId of grpIds) {
          this.inFlightMeta.delete(grpId)
        }
        if (this.pendingMeta.size > 0 && !this.metaFetchTimer) {
          this.metaFetchTimer = setTimeout(() => this.flushMissingMeta(), META_FETCH_DELAY_MS)
        }
      })
      .catch(() => {})
  }

  retainBrowserFailure(snapshot: BrowserFailureSnapshot): void {
    this.events.emit('failureRetained', snapshot)
  }

  uploadBrowserReplay(reason: string): Promise<boolean> {
    return this.replay.flush(reason)
  }

  private applyIntermissionReq(message: GREToClientMessage): void {
    const outcome = outcomeFromIntermission(
      message.intermissionReq,
      viewerTeamId(this.state.tables, this.viewerSeatId),
      this.state.tables.players.get(this.viewerSeatId)?.status,
    )
    this.state = { ...this.state, outcome, gameOver: true, actions: [] }
    this.dispatch.reset()
    this.prompt = {
      interactionKey: this.dispatch.beginPromptInteraction(),
      kind: 'gameOver',
      message: outcome?.title ?? 'Game over',
      result: outcome?.detail,
    }
    this.log(`IntermissionReq: ${outcome?.detail ?? 'game over'}`)
    this.events.emit('gameEnded', this.outcome, this.turnNumber)
    void this.sendCheckpointReq(message)
  }

  private async sendCheckpointReq(message: GREToClientMessage): Promise<void> {
    const generation = this.sourceGeneration
    try {
      const type = ClientMessageType.CheckpointReq
      const bytes = await buildGreWrapper({
        type,
        systemSeatId: this.viewerSeatId,
        gameStateId: this.gameStateId,
        respId: message.msgId ?? 0,
      })
      if (this.send(bytes, generation)) {
        this.log('CheckpointReq: acknowledged game over')
      }
    } finally {
      // Completion follows the terminal send attempt, including any retained checkpoint.
      if (this.sourceGeneration === generation) {
        this.events.emit('sessionFinished', 'completed')
      }
    }
  }

  /**
   * Drop a request nobody can answer once the game has moved past it.
   *
   * Only for a source that cannot send. On a live socket a request outlives any
   * number of state updates while the player thinks about it — the game state id
   * advances for annotations and timers alone — so applying this rule there
   * would tear a prompt down mid-decision.
   *
   * A game-over notice is exempt: it is the terminal state, not a question, and
   * nothing that follows supersedes it.
   */
  private expireUnanswerableRequest(): void {
    if (this.source?.canSend !== false) {
      return
    }
    if (!this.prompt || this.state.gameOver) {
      return
    }
    if (this.state.gameStateId <= this.promptGameStateId) {
      return
    }
    this.prompt = null
    this.promptRef = null
  }

  /** Remember which state a newly-raised request belongs to. */
  private trackRequestAge(): void {
    if (this.dispatch.prompt === this.promptRef) {
      return
    }
    this.promptRef = this.dispatch.prompt
    this.promptGameStateId = this.state.gameStateId
  }

  private log(message: string): void {
    this.events.emit('log', message)
  }

  private recordTraffic(direction: 'in' | 'out', byteLength: number): void {
    this.events.emit('traffic', direction, byteLength)
  }

  private addMessageType(type: string, direction: 'in' | 'out'): void {
    this.events.emit('messageType', type, direction)
  }

  private publish(): void {
    for (const subscriber of this.subscribers) {
      subscriber()
    }
  }
}

export const greStore = new GreStore({
  ...pageDependencies,
  annotationHistory: import.meta.env.DEV ? new AnnotationHistory() : undefined,
})

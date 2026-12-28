import { fullControlOf } from '@engine/priority/priority-policy'
import { TriggerOrder } from './trigger-order'
import { AnnotationHistory } from './annotation-history'
import { isOpeningHandRequest } from './prompts/opening-hand'
import { noCardMeta } from './gre-card-meta'
import type { LiveMatchMarkers } from './browser-match-marker'
import type { BoardWeightAnalytics } from '@shared/observability/analytics'
import type { BrowserFailureSnapshot } from '@shared/observability/browser-failure-snapshot'
import { buildGreWrapper, enumValue } from '@engine/wire/gre-proto'
import { phaseLabel, stepLabel } from '@engine/state/gre-labels'
import { matchesLegalAction, selectManaAction, passAction } from '@engine/state/gre-legal-actions'
import type { PromptView } from '@engine/state/gre-prompt-types'
import { objectIsPhasedOut } from '@engine/state/gre-tables'
import type {
  CardMeta,
  LegalAction,
  MessageTypeEntry,
  TrafficStats,
} from '@engine/state/gre-view-types'
import { stackEntryCount, zoneCount } from '@engine/state/gre-zone-queries'
import {
  ActionType,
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
} from '@engine/generated/gre'
import {
  EMPTY_GAME_STATE,
  StepRing,
  applyActions,
  applyGsm,
  isFullFrame,
  stepFacts,
  viewerTeamId,
  type GameState,
  STEP_RING_CAPACITY,
} from '@engine/state/gre-accumulator'
import {
  COLLAPSE_AFTER_STEPS,
  HUMAN_DWELL,
  NO_DWELL,
  hasNewStackAbility,
  humanDwellPolicy,
  paymentsFor,
  presentationHints,
  presentationMoves,
  type DwellPolicy,
} from '@engine/state/presentation-policy'
import { PresentationQueue } from '@engine/state/presentation-queue'
import { EMPTY_ID_CHAIN, processIdChanges, type IdChain } from '@engine/state/gre-id-chain'
import { buildBoardProjection, type BoardProjection } from '@engine/state/gre-projection'
import { chosenCardIds } from '@engine/state/permanent-state'
import { dungeonCardIds } from '@engine/state/dungeon-view'
import { buildBootstrapMessages } from '@engine/wire/gre-bootstrap'
import { GameLog } from '@engine/state/game-log'
import {
  type ActionNotice,
  ActionNotices,
  StaleActionError,
  actionNoticeFor,
} from './action-notice'
import { GreDiagnostics } from './gre-diagnostics'
import { GameAnalytics } from './gre-game-analytics'
import { boardWeight, type BoardWeight } from '@engine/state/board-weight'
import { GreReplayRecorder } from './gre-replay-recorder'
import { GreMatchSaver } from './gre-match-saver'
import { savedMatches, type SavedMatchStorage } from './saved-match'
import { GreStoreEvents } from './gre-store-events'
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
/** GRE message types that request a player decision. */
const DECISION_REQUEST_TYPES = new Set([2, 11, 15, 17, 22, 26, 28, 30, 34, 36, 42, 44, 45, 46])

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

  constructor(dependencies: GreStoreDependencies = pageDependencies) {
    this.dependencies = dependencies
    this.analytics = new GameAnalytics(dependencies.liveMatches, undefined, () =>
      boardWeight(this.state.tables, this.viewerSeatId),
    )
    this.replay = new GreReplayRecorder(dependencies, () => this.publish())
    this.saver = new GreMatchSaver(dependencies.savedMatches ?? null)
    this.events = new GreStoreEvents([this.diagnostics, this.analytics, this.replay, this.saver])
  }
  connected = false
  status = 'idle'
  connectionClose: GreConnectionClose | null = null
  currentMatchId = ''
  currentGameType: GreGameType | null = null

  /** Everything the server has told us, as one folded value. */
  private state: GameState = EMPTY_GAME_STATE
  /** Bounded history of folded frames, consumed by the presentation cursor. */
  private steps = new StepRing()
  private gameLog = new GameLog()
  /** Why the last submitted action came back unchanged; shown until the player acts or the turn ends. */
  private readonly actionNotice = new ActionNotices()

  /**
   * The step the board is showing, which may trail the newest one.
   *
   * Prompts, legal actions and responses always read `state` — the newest — so
   * a lagging board can never make the client answer for a state the server has
   * moved past. The cursor only governs what is drawn.
   */
  private shownSeq: number | null = null
  private motionGeneration = 0
  private openingBatch = false
  private lastingSteps: { seq: number; hints: ReturnType<typeof presentationHints> }[] = []
  private holdTimer: ReturnType<typeof setTimeout> | null = null
  private readonly presentationQueue = new PresentationQueue()
  private dwell: DwellPolicy = NO_DWELL
  private idChain: IdChain = EMPTY_ID_CHAIN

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
  get decisionSeatId(): number {
    return this.state.turn.decisionSeatId
  }
  get gameOver(): boolean {
    return this.state.gameOver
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
  private fetchCardMeta = noCardMeta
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
    const state = this.shownState()
    const cached = this.projectionCache
    const gated = this.submittingActionOwner != null || this.holdingPresentation()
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
      this.presentationQueue.active ? state : this.state,
      state.commanderDamage,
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

  /** The state the board draws: the cursor's step, or the newest if it is level. */
  private shownState(): GameState {
    if (this.presentationQueue.active) {
      return this.presentationQueue.active.step.state
    }
    if (this.shownSeq == null) {
      return this.state
    }
    const step = this.steps.all.find((entry) => entry.seq === this.shownSeq)
    return step?.state ?? this.state
  }

  private holdingPresentation(): boolean {
    return !!this.presentationQueue.active || this.presentingStackAbility()
  }

  private presentingStackAbility(): boolean {
    if (!this.holdTimer || this.shownSeq == null) {
      return false
    }
    const step = this.steps.all.find((entry) => entry.seq === this.shownSeq)
    return step != null && hasNewStackAbility(step)
  }

  /**
   * Choose how long steps are held on screen.
   *
   * Live and replay surfaces use the same protocol-aware presentation policy.
   * Priority and response logic still read the authoritative projection.
   */
  setDwellPolicy(policy: DwellPolicy): void {
    this.dwell = policy
    if (policy === NO_DWELL) {
      this.snapPresentationToLive()
    }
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
    const displayed = presentation ? this.shownState() : this.state
    const displayTurn = displayed.turn
    const { players: _players, ...boardFields } = board
    return {
      ...boardFields,
      motionGeneration: this.motionGeneration,
      connected: this.connected,
      gameLog: this.gameLog.snapshot(this.cardMeta, displayed.gameStateId),
      ...this.actionNotice.view(this.state.turn.turnNumber, this.state),
      status: this.status,
      connectionClose: this.connectionClose,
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
      prompt: presentation && this.holdingPresentation() ? null : this.prompt,
      viewerSeatId: this.viewerSeatId,
      currentMatchId: this.currentMatchId,
      currentGameType: this.currentGameType,
      messageTypeFeed: this.messageTypeFeed,
      lastMessage: this.lastMessage,
      trafficStats: this.trafficStats,
      logs: this.logs,
      errorCount: this.errorCount,
      ...(presentation ? { presentation } : {}),
    }
  }

  private presentationFrame(): BoardSnapshot['presentation'] {
    if (this.shownSeq == null) {
      return undefined
    }
    const index = this.steps.all.findIndex((entry) => entry.seq === this.shownSeq)
    const displayed = this.presentationQueue.displayed(this.steps.live)
    const step = displayed?.step ?? this.steps.all[index]
    const previous = displayed?.previous ?? this.steps.all[index - 1]
    if (!step || step.full) {
      return undefined
    }
    return {
      seq: this.shownSeq,
      lagging: this.shownSeq !== this.steps.live?.seq || this.holdingPresentation(),
      turnHandoff: displayed?.newTurn,
      contact: displayed?.contact,
      newStackAbility: hasNewStackAbility(step),
      payments: paymentsFor(step),
      hints: presentationHints(step),
      openingBatch: this.openingBatch,
      lastingSteps: this.lastingSteps.filter((entry) => entry.seq <= step.seq),
      moves: presentationMoves(step, previous, this.cardMeta, this.idChain),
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
    this.snapPresentationToLive()
    this.source?.stop()
    let generation = ++this.sourceGeneration
    this.dispatch.attachSource()
    const sink: GreFrameSink = {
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
        this.snapPresentationToLive()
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
      fetchCardMeta: (grpIds: number[]) => Promise<Map<number, CardMeta>>
    },
    recovered?: {
      collector: BrowserReplayCollector
      batches: GreFrameBatch[]
      /** The saved decision's request; null when the match failed before the first one. */
      request: GREToClientMessage | null
      /** Every GRE message the rebuilt match sent before its resync, oldest first; alone holds its commander damage. */
      history?: readonly GREToClientMessage[]
    },
  ): void {
    this.clearSession()
    this.privateMatch = config.privateMatch === true
    this.events.emit('sessionBegun')
    this.fetchCardMeta = config.fetchCardMeta
    this.currentMatchId = this.matchId = this.wireMatchId = config.matchId
    this.spectatorMode = !source.canSend
    this.currentGameType = config.gameType ?? 'constructed'
    this.setViewerSeat(config.viewerSeat ?? 1)
    this.watchReducedMotion()
    this.setDwellPolicy(humanDwellPolicy())
    this.events.emit('gameStarted', config, config.matchId)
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
    this.events.emit('sourceAttached', config, recovered?.collector)
    this.attachSource(source, false, !recovered)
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
    if (this.send(bytes, generation)) {
      this.log('ConcedeReq')
    }
  }

  disconnect(): void {
    this.snapPresentationToLive()
    this.events.emit('sessionFinished', this.state.gameOver ? 'completed' : 'left')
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

  clearSession(): void {
    this.disconnect()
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
      const bytes = await buildGreWrapper({
        type,
        systemSeatId,
        gameStateId,
        respId,
        performActionResp: { actions: [action] },
      })
      if (
        this.sourceGeneration !== expectedGeneration ||
        this.state.pendingActionsMsgId !== respId
      ) {
        this.releaseSubmittingAction(owner)
        return
      }
      if (this.send(bytes, expectedGeneration)) {
        this.events.emit('responseSent')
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
    this.state = { ...EMPTY_GAME_STATE, viewerSeatId }
    this.presentationQueue.reset()
    this.steps.reset()
    this.motionGeneration++
    this.lastingSteps = []
    this.dependencies.annotationHistory?.reset()
    this.gameLog.reset()
    this.actionNotice.clear()
    this.shownSeq = null
    if (this.holdTimer) {
      clearTimeout(this.holdTimer)
    }
    this.holdTimer = null
    this.idChain = EMPTY_ID_CHAIN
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

  /** AI decisions the browser engine cut off at its time limit in `matchId`. */
  aiTimeoutsIn(matchId: string): number {
    return this.analytics.aiTimeoutsIn(matchId)
  }

  private send(bytes: Uint8Array, expectedGeneration: number): boolean {
    if (this.sourceGeneration !== expectedGeneration) {
      return false
    }
    const source = this.source
    if (!source?.isOpen) {
      this.log('No open frame source')
      return false
    }
    try {
      source.send(bytes)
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
    const bytes = await buildGreWrapper({
      type: await enumValue('ClientMessageType', typeName),
      ...payload,
      systemSeatId: this.viewerSeatId,
    })
    if (isCurrent && !isCurrent()) {
      return false
    }
    const sent = this.send(bytes, generation)
    if (sent) {
      this.events.emit('responseSent')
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
      for (const message of batch.messages) {
        this.applyGreMessage(message)
        ready = this.isReadyMessage(message.type ?? 0) || ready
      }
      if (batch.messages.length > 0) {
        this.events.emit('framesFolded', batch.messages, ready)
      }
    } finally {
      this.publish()
    }
    return ready
  }

  private applyGreMessage(message: GREToClientMessage): void {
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
        this.applyGsmPayload(message)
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
      type === GREMessageType.ActionsAvailableReq &&
      stackEntryCount(this.state.tables) > 0 &&
      this.state.actions.some((action) => action.actionType !== ActionType.Pass)
    const cleanupDiscard =
      message.selectNReq?.context === SelectionContext.Discard &&
      this.state.turn.step === String(GreStep.Cleanup)
    const newChoice =
      this.prompt &&
      this.prompt !== this.promptRef &&
      !cleanupDiscard &&
      (this.prompt.kind !== 'gameOver' || !this.presentationQueue.hasCombat)
    const enteringSource =
      newChoice && this.prompt?.kind === 'targets' && this.prompt.source?.instanceId
    const finishCast =
      enteringSource &&
      !responseWindow &&
      this.presentationQueue.finishCastBeforeTargeting(enteringSource)
    if (
      this.presentationQueue.active
        ? responseWindow || (newChoice && !finishCast)
        : (this.prompt || playerPriority || responseWindow) && !this.presentingStackAbility()
    ) {
      this.snapPresentationToLive()
    }
    this.trackRequestAge()
  }

  private applyGsmPayload(message: GREToClientMessage): void {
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
    // The chain resets alongside the tables: a Full frame is a fresh snapshot,
    // so id mappings learned before it no longer describe anything.
    this.idChain = processIdChanges(wasFull ? EMPTY_ID_CHAIN : this.idChain, this.state.annotations)
    this.gameLog.append(previousState, this.state, wasFull)
    // Persistent rows describe ongoing state, not a new visual event. Keeping
    // them out of the step prevents a counter/attachment from pulsing again on
    // every later GSM.
    const previousStep = this.steps.live
    const step = this.steps.push(this.state, this.state.annotations, stepFacts(gsm, wasFull))
    const oldest = this.steps.all[0]
    // A snapshot or seek invalidates both pending motion and the prior board
    // coordinates.
    if (wasFull) {
      if (this.presentationQueue.active) {
        this.snapPresentationToLive()
      }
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
    const terminalCombat =
      this.state.gameOver && presentationHints(step).some((hint) => hint.combatSourceId)
    const hidden = globalThis.document?.hidden
    if (
      this.presentationQueue.active &&
      (hidden || (this.state.gameOver && !terminalCombat && !this.presentationQueue.hasCombat))
    ) {
      this.snapPresentationToLive()
    } else if (
      previousStep &&
      !wasFull &&
      this.source?.canSend &&
      !this.privateMatch &&
      (!this.state.gameOver || terminalCombat) &&
      !hidden &&
      this.dwell === HUMAN_DWELL
    ) {
      this.presentationQueue.observe(previousStep, step)
      if (this.presentationQueue.waiting && !this.presentationQueue.active) {
        const index = this.steps.all.findIndex((entry) => entry.seq === this.shownSeq)
        const held = this.steps.all[index]
        if (this.holdTimer && held) {
          this.presentationQueue.finishCurrent(held, this.steps.all[index - 1])
        } else {
          this.playNextBeat()
        }
      }
    }
    if (
      !this.presentationQueue.active &&
      this.shownSeq != null &&
      oldest &&
      this.shownSeq < oldest.seq
    ) {
      this.shownSeq = oldest.seq
      this.projectionCache = null
    }
    this.dependencies.annotationHistory?.record(step, gsm.persistentAnnotations)
    if (
      this.source?.canSend &&
      hasNewStackAbility(step) &&
      this.dwell.dwellFor(step) > 0 &&
      !this.holdingPresentation()
    ) {
      if (this.holdTimer) {
        clearTimeout(this.holdTimer)
      }
      this.holdTimer = null
      this.shownSeq = step.seq - 1
      this.projectionCache = null
    }
    this.advancePresentation()
    this.requestMissingMeta()
    this.log(
      `GSM gsId=${this.gameStateId} objects=${this.state.tables.objects.size} zones=${this.state.tables.zones.size}`,
    )
    this.events.emit('turnReached', this.turnNumber)
    if (this.state.gameOver) {
      this.events.emit('gameEnded', this.outcome, this.turnNumber)
    }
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
      ...this.state.actions.map((action) => action.grpId ?? 0),
      ...(this.prompt?.kind === 'selectN' ? this.prompt.selectNCandidates : []).map(
        (candidate) => candidate.grpId,
      ),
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
    this.fetchCardMeta(grpIds, this.authToken || undefined)
      .then((cards) => {
        if (generation !== this.sourceGeneration) {
          return
        }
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
      })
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

  uploadBrowserReplay(reason: string, reportId?: string): Promise<boolean> {
    return this.replay.flush(reason, reportId)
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

  /**
   * Walk the cursor towards the newest step, holding where the policy says to.
   *
   * Steps with no dwell are consumed in the same pass, so the default policy
   * leaves the cursor level with the newest and the board behaves exactly as it
   * did before any of this existed.
   *
   * A deep non-interactive backlog collapses instead of draining. Transcript
   * seeks re-fold a whole game and only need their destination. Live bursts keep
   * their semantic steps so opponent turns remain readable.
   */
  private advancePresentation(): void {
    // Checked before any hold is honoured, not after it expires: a transcript
    // seek arrives synchronously and every intermediate frame is already stale.
    const arrived = this.steps.live
    if (
      arrived &&
      this.source?.canSend === false &&
      this.steps.backlogFrom(this.shownSeq) > COLLAPSE_AFTER_STEPS
    ) {
      if (this.holdTimer) {
        clearTimeout(this.holdTimer)
      }
      this.holdTimer = null
      this.shownSeq = arrived.seq
      this.projectionCache = null
      return
    }

    if (this.holdTimer) {
      return
    }
    for (;;) {
      const live = this.steps.live
      if (!live || this.shownSeq === live.seq) {
        return
      }

      const next = this.steps.after(this.shownSeq)
      if (!next) {
        return
      }
      this.shownSeq = next.seq
      this.projectionCache = null

      const hold = this.dwell.dwellFor(next)
      if (hold <= 0) {
        continue
      }

      const stackAbility = hasNewStackAbility(next)
      this.holdTimer = setTimeout(() => {
        this.holdTimer = null
        if (this.presentationQueue.waiting && this.playNextBeat()) {
          this.publish()
          return
        }
        const nextAbility = stackAbility
          ? this.steps.all.find((step) => step.seq > next.seq && hasNewStackAbility(step))
          : undefined
        if (nextAbility) {
          this.shownSeq = nextAbility.seq - 1
          this.advancePresentation()
        } else if (stackAbility && (this.prompt || this.state.actions.length > 0)) {
          this.snapPresentationToLive()
        } else {
          this.advancePresentation()
        }
        this.publish()
      }, hold)
      return
    }
  }

  private playNextBeat(): boolean {
    const beat = this.presentationQueue.next()
    if (!beat) {
      return false
    }
    if (this.holdTimer) {
      clearTimeout(this.holdTimer)
    }
    this.shownSeq = beat.step.seq
    this.projectionCache = null
    const live = this.steps.live
    if (
      live &&
      !this.prompt &&
      passAction(this.state.actions) &&
      !stackEntryCount(this.state.tables) &&
      this.presentationQueue.releaseResolution(live)
    ) {
      this.shownSeq = live.seq
      this.holdTimer = null
      return true
    }
    this.holdTimer = setTimeout(() => {
      this.holdTimer = null
      if (globalThis.document?.hidden) {
        this.snapPresentationToLive()
      } else if (!this.playNextBeat()) {
        if (this.prompt || this.state.actions.length) {
          this.snapPresentationToLive()
        } else {
          this.advancePresentation()
        }
      }
      this.publish()
    }, beat.ms)
    return true
  }

  private snapPresentationToLive(): void {
    this.presentationQueue.reset()
    if (this.holdTimer) {
      clearTimeout(this.holdTimer)
    }
    this.holdTimer = null
    const live = this.steps.live
    if (live) {
      this.shownSeq = live.seq
    }
    this.projectionCache = null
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

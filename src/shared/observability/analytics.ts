import type { BrowserFailureSnapshot } from './browser-failure-snapshot'
import {
  DECKLIST_REJECTION_CAUSES,
  type DecklistRejectionCause,
} from '@shared/cards/decklist-rejection'
import { UNRESOLVED_NAME_KINDS, type UnresolvedNameKind } from '@shared/cards/unresolved-card-names'
import { deviceId } from '../device-id'
import { browserFailureDetails } from './browser-failure-details'
/**
 * Umami custom event tracking.
 * Self-hosted at a.forgeweb.app; script loaded in index.html.
 * All calls are no-ops when Umami isn't loaded (dev, ad-blockers).
 */

export type AnalyticsValue = string | number | boolean
export type AnalyticsProps = Record<string, AnalyticsValue>
export type GameMode = 'play'

const EVENTS = {
  GAME_START: 'game-start',
  GAME_COMPLETE: 'game-complete',
  GAME_FIRST_ACTION: 'game-first-action',
  TURN_MILESTONE: 'turn-milestone',
  BROWSER_LIFECYCLE: 'browser-lifecycle',
  ENGINE_RUNTIME_SELECTED: 'engine-runtime-selected',
  ENGINE_RUNTIME_FALLBACK: 'engine-runtime-fallback',
  GAME_RECOVERY: 'game-recovery',
  LOGIN: 'login',
  DECK_PASTE: 'deck-paste',
  DECK_IMPORT_REJECTED: 'deck-import-rejected',
  DECK_IMPORT_UNRESOLVED: 'deck-import-unresolved',
  DECK_SEARCH: 'deck-search',
  DECK_SAVED: 'deck-saved',
  DECK_DELETED: 'deck-deleted',
  BUG_REPORT_OPENED: 'bug-report-opened',
  WHATS_NEW_OPENED: 'whats-new-opened',
  WHATS_NEW_CLOSED: 'whats-new-closed',
  DISCORD_CLICK: 'discord-click',
  PLAY_WITHOUT_ACCOUNT: 'play-without-account',
} as const

export type BrowserAnalyticsContext = {
  execution: 'browser'
  attemptId: string
  matchId: string
  gameType: string
  accountId?: string
  deckId?: string
  frontendBuild?: string
  engineBuild?: string
  engineRuntime?: EngineRuntimeName
  seed?: number
}

/** The engine runtime that ran an attempt: the JVM in the browser, or the WasmGC build. */
export type EngineRuntimeName = 'cheerpj' | 'wasm'

export type BrowserFailureCategory =
  'asset' | 'heartbeat' | 'progress' | 'catalog' | 'runtime' | 'worker'

export type BrowserFailureOperation =
  | 'worker-create'
  | 'worker-load'
  | 'initialize'
  | 'start'
  | 'close'
  | 'metadata'
  | 'advice'
  | 'validate-puzzle'
  | 'decklist'
  | 'draft'
  | 'draft-complete'
  | 'sealed'
  | 'memory'
  | 'heartbeat'
  | 'progress'
  | 'match'
  | 'send'
  | 'recovery'

export type BrowserFailureKind =
  | 'construction'
  | 'worker-error'
  | 'message-error'
  | 'command-error'
  | 'engine-error'
  | 'timeout'
  | 'post-message'
  | 'download-stalled'
  | 'closed'
  | 'replay-error'
  | 'unexpected'

export type BrowserFailureStage =
  | 'attempt'
  | 'worker-create'
  | 'worker-created'
  | 'worker-online'
  | 'initializing'
  | 'release-ready'
  | 'runtime-ready'
  | 'jars-ready'
  | 'engine-ready'
  | 'catalog-download'
  | 'catalog-assets-ready'
  | 'catalog-ready'
  | 'match-started'

/** Why a recovery's replay of the saved match could not continue it. */
export type BrowserRecoveryReason =
  'decision-differs' | 'decision-request-missing' | 'replayed-match-closed' | 'other'

export type BrowserFailureDiagnostic = {
  snapshot?: BrowserFailureSnapshot
  category: BrowserFailureCategory
  operation: BrowserFailureOperation
  kind: BrowserFailureKind
  lastStage: BrowserFailureStage
  commandId?: number
  commandPhase?: 'dispatch' | 'execution'
  /** Which deadline a timeout hit: idle (no progress) or the ceiling download progress cannot pass. */
  commandDeadline?: 'idle' | 'ceiling'
  queueDurationMs?: number
  timerLatenessMs?: number
  heartbeatState?: 'not-started' | 'pending' | 'responsive'
  /** Bytes the worker had downloaded when a start failed. */
  downloadedBytes?: number
  /** Hosted runtime path of a download that stopped sending bytes. */
  stalledPath?: string
  /** Hosted runtime path of the failed command's last failed request. */
  runtimeFetchPath?: string
  /** HTTP status of that request; 0 when it produced no response. */
  runtimeFetchStatus?: number
  /** AI decisions the engine cut off at its time limit in the failed match. */
  aiTimeouts?: number
  /** Why a recovery replay failed, for `operation: 'recovery'`. */
  recoveryReason?: BrowserRecoveryReason
}

type ExecutionAnalyticsContext = {
  execution?: 'browser'
  attemptId?: string
  frontendBuild?: string
  engineBuild?: string
  engineRuntime?: EngineRuntimeName
  seed?: number
}

function browserContextData(
  props: ExecutionAnalyticsContext & {
    matchId?: string
    gameType?: string
    deckId?: string
    accountId?: string
  },
): AnalyticsProps {
  return {
    ...(props.execution ? { execution: props.execution } : {}),
    ...(props.attemptId ? { attempt_id: props.attemptId } : {}),
    ...(props.matchId ? { match_id: props.matchId } : {}),
    ...(props.execution === 'browser' && props.gameType
      ? { gameType: props.gameType, format: props.gameType }
      : {}),
    ...(props.accountId ? { account_id: props.accountId } : {}),
    ...(props.deckId ? { deck_id: props.deckId } : {}),
    ...(props.frontendBuild ? { frontend_build: props.frontendBuild } : {}),
    ...(props.engineBuild ? { engine_build: props.engineBuild } : {}),
    ...(props.engineRuntime ? { engine_runtime: props.engineRuntime } : {}),
    ...(props.seed != null ? { seed: props.seed } : {}),
  }
}

export function trackGameRecovery(
  outcome: 'started' | 'succeeded' | 'failed' | 'cancelled',
  context: BrowserAnalyticsContext,
  durationMs?: number,
  reason?: BrowserRecoveryReason,
): void {
  track(EVENTS.GAME_RECOVERY, {
    ...browserContextData(context),
    outcome,
    ...(durationMs != null ? { duration_ms: Math.max(0, Math.round(durationMs)) } : {}),
    ...(reason ? { reason } : {}),
  })
}

export function trackBrowserLifecycle(
  stage:
    | 'attempt'
    | 'worker-online'
    | 'initializing'
    | 'runtime-ready'
    | 'engine-ready'
    | 'catalog-ready'
    | 'match-started'
    | 'board-ready'
    | 'cancelled'
    | 'left'
    | 'retry'
    | 'failed',
  context: BrowserAnalyticsContext,
  detail: {
    durationMs?: number
    reason?: string
    cold?: boolean
    operation?: BrowserFailureOperation
    kind?: BrowserFailureKind
    lastStage?: BrowserFailureStage
    commandPhase?: BrowserFailureDiagnostic['commandPhase']
    commandDeadline?: BrowserFailureDiagnostic['commandDeadline']
    queueDurationMs?: number
    timerLatenessMs?: number
    heartbeatState?: BrowserFailureDiagnostic['heartbeatState']
    downloadedBytes?: number
    exception?: string
    stalledPath?: string
    runtimeFetchPath?: string
    runtimeFetchStatus?: number
    aiTimeouts?: number
    recoveryReason?: BrowserRecoveryReason
    warmup?: 'none' | 'partial' | 'complete' | 'failed'
    warmupBytes?: number
    warmupDurationMs?: number
  } = {},
): void {
  track(EVENTS.BROWSER_LIFECYCLE, {
    ...browserContextData(context),
    stage,
    ...(detail.durationMs != null ? { duration_ms: detail.durationMs } : {}),
    ...(detail.reason ? { reason: detail.reason } : {}),
    ...(detail.cold != null ? { cold: detail.cold } : {}),
    ...(detail.operation ? { operation: detail.operation } : {}),
    ...(detail.kind ? { kind: detail.kind } : {}),
    ...(detail.lastStage ? { last_stage: detail.lastStage } : {}),
    ...(detail.commandPhase ? { command_phase: detail.commandPhase } : {}),
    ...(detail.commandDeadline ? { command_deadline: detail.commandDeadline } : {}),
    ...(detail.downloadedBytes != null ? { downloaded_bytes: detail.downloadedBytes } : {}),
    ...(detail.queueDurationMs != null ? { command_queue_ms: detail.queueDurationMs } : {}),
    ...(detail.timerLatenessMs != null
      ? { command_timer_lateness_ms: detail.timerLatenessMs }
      : {}),
    ...(detail.heartbeatState ? { heartbeat_state: detail.heartbeatState } : {}),
    ...(detail.exception ? { exception: detail.exception } : {}),
    ...(detail.stalledPath ? { stalled_path: detail.stalledPath } : {}),
    ...(detail.runtimeFetchPath ? { runtime_fetch_path: detail.runtimeFetchPath } : {}),
    ...(detail.runtimeFetchStatus != null
      ? { runtime_fetch_status: detail.runtimeFetchStatus }
      : {}),
    ...(detail.aiTimeouts != null ? { ai_timeouts: detail.aiTimeouts } : {}),
    ...(detail.recoveryReason ? { recovery_reason: detail.recoveryReason } : {}),
    ...(detail.warmup ? { warmup: detail.warmup } : {}),
    ...(detail.warmupBytes != null ? { warmup_bytes: detail.warmupBytes } : {}),
    ...(detail.warmupDurationMs != null ? { warmup_duration_ms: detail.warmupDurationMs } : {}),
  })
}

/**
 * The runtime a new engine worker runs and why, with the build's Wasm share, so the Wasm and
 * CheerpJ cohorts of one release can be compared. Engines outside a game send no context.
 */
export function trackEngineRuntimeSelected(
  selected: {
    runtime: EngineRuntimeName
    reason: 'forced' | 'rollout' | 'holdback' | 'unsupported' | 'no-entry' | 'fallback'
    wasmShare: number
    device: 'desktop' | 'mobile'
  },
  context?: BrowserAnalyticsContext | null,
): void {
  track(EVENTS.ENGINE_RUNTIME_SELECTED, {
    ...(context ? browserContextData(context) : {}),
    engine_runtime: selected.runtime,
    reason: selected.reason,
    wasm_share: selected.wasmShare,
    device_class: selected.device,
  })
}

/**
 * Wasm failed and the page session now runs CheerpJ. `stage` is the startup step that failed, or
 * `match` when repeated failures after a start switched it. Engines outside a game send no context.
 */
export function trackEngineRuntimeFallback(
  fallback: {
    from: EngineRuntimeName
    to: EngineRuntimeName
    stage: 'worker-load' | 'manifest' | 'module-compile' | 'catalog-init' | 'match'
    failure: Error & { diagnostic: BrowserFailureDiagnostic }
  },
  context?: BrowserAnalyticsContext | null,
): void {
  const { diagnostic } = fallback.failure
  const exception = browserFailureDetails(fallback.failure).exceptionClass
  track(EVENTS.ENGINE_RUNTIME_FALLBACK, {
    ...(context ? browserContextData(context) : {}),
    from_runtime: fallback.from,
    to_runtime: fallback.to,
    failed_stage: fallback.stage,
    operation: diagnostic.operation,
    kind: diagnostic.kind,
    last_stage: diagnostic.lastStage,
    ...(exception ? { exception } : {}),
    ...(diagnostic.commandDeadline ? { command_deadline: diagnostic.commandDeadline } : {}),
    ...(diagnostic.downloadedBytes != null ? { downloaded_bytes: diagnostic.downloadedBytes } : {}),
  })
}

export type ChallengeAnalyticsEvent =
  | 'challenge-opened'
  | 'challenge-first-action'
  | 'challenge-zone-opened'
  | 'challenge-restart'
  | 'challenge-solved'
  | 'challenge-failed'
  | 'challenge-abandoned'
  | 'challenge-share-clicked'

const CHALLENGE_PROP_KEYS = new Set(['actionType', 'result'])

function safeChallengeProps(props: AnalyticsProps | undefined): AnalyticsProps {
  const data: AnalyticsProps = {}
  for (const [key, value] of Object.entries(props ?? {})) {
    if (
      CHALLENGE_PROP_KEYS.has(key) &&
      (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean')
    ) {
      data[key] = value
    }
  }
  return data
}

export const ANALYTICS_RELEASE =
  typeof __GIT_SHA__ === 'string' && __GIT_SHA__ ? __GIT_SHA__ : 'dev'
const ROLLOUT = import.meta.env.PROD ? 'production' : 'development'
const SMOKE_FLAG = 'forgeweb:telemetry:test'
let accountId: string | null = null
let identifiedAccountId: string | null | undefined

/** The page facts traffic detection reads; the browser window by default. */
export type TrafficPage = {
  location?: Pick<Location, 'href'>
  sessionStorage: Pick<Storage, 'getItem' | 'setItem'>
}

export function analyticsTraffic(page?: TrafficPage): 'smoke' | 'production' {
  try {
    const { location, sessionStorage } = page ?? window
    if (location?.href && new URL(location.href).searchParams.get('traffic') === 'smoke') {
      sessionStorage.setItem(SMOKE_FLAG, 'true')
    }
    return sessionStorage.getItem(SMOKE_FLAG) === 'true' ? 'smoke' : 'production'
  } catch {
    return 'production'
  }
}

export function syncAnalyticsIdentity(): void {
  if (typeof window === 'undefined' || !window.umami || identifiedAccountId === accountId) {
    return
  }
  const result = window.umami.identify(accountId ?? '')
  identifiedAccountId = accountId
  if (result instanceof Promise) {
    void result.catch(() => undefined)
  }
}

/** Keep the tracker aligned with the current cookie session without exposing profile fields. */
export function setAnalyticsAccountId(nextAccountId: string | null): void {
  accountId = nextAccountId
  try {
    syncAnalyticsIdentity()
  } catch {
    /* Analytics is optional. */
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener(
    'load',
    () => {
      try {
        syncAnalyticsIdentity()
      } catch {
        /* Analytics is optional. */
      }
    },
    { once: true },
  )
}

function track(name: string, data: AnalyticsProps = {}): void {
  if (typeof window === 'undefined' || !window.umami) {
    return
  }
  try {
    syncAnalyticsIdentity()
    const payload: AnalyticsProps = {
      device_id: deviceId(),
      ...(accountId ? { account_id: accountId } : {}),
      ...data,
      release: ANALYTICS_RELEASE,
      rollout: ROLLOUT,
    }
    payload['traffic'] = analyticsTraffic()
    const result = window.umami.track(name, payload)
    if (result instanceof Promise) {
      void result.catch(() => undefined)
    }
  } catch {
    // Analytics is optional and must never interrupt a game action.
  }
}

export function trackGameStart(
  props: {
    format?: string
    mode: GameMode
    gameType: string
    matchId: string
    deckId?: string
  } & ExecutionAnalyticsContext,
): void {
  const data: AnalyticsProps = {
    mode: props.mode,
    gameType: props.gameType,
    match_id: props.matchId,
  }
  if (props.format) {
    data['format'] = props.format
  }
  if (props.deckId) {
    data['deck_id'] = props.deckId
  }
  Object.assign(data, browserContextData(props))
  track(EVENTS.GAME_START, data)
}

export function trackGameComplete(
  props: {
    format?: string
    mode: GameMode
    gameType: string
    result: string
    durationSec?: number
    turn?: number
    puzzle: boolean
    lossReason?: string
    matchId: string
    deckId?: string
    /** AI decisions the browser engine cut off at its time limit in this match. */
    aiTimeouts?: number
  } & ExecutionAnalyticsContext,
): void {
  const data: AnalyticsProps = {
    mode: props.mode,
    gameType: props.gameType,
    result: props.result,
    puzzle: props.puzzle,
    match_id: props.matchId,
  }
  if (props.durationSec != null) {
    data['durationSec'] = props.durationSec
  }
  if (props.turn != null) {
    data['turn'] = props.turn
  }
  if (props.format) {
    data['format'] = props.format
  }
  if (props.lossReason) {
    data['lossReason'] = props.lossReason
  }
  if (props.deckId) {
    data['deck_id'] = props.deckId
  }
  if (props.aiTimeouts != null) {
    data['ai_timeouts'] = props.aiTimeouts
  }
  Object.assign(data, browserContextData(props))
  track(EVENTS.GAME_COMPLETE, data)
}

export function trackGameFirstAction(
  props: {
    actionType: number
    gameType: string
    format?: string
    matchId: string
    deckId?: string
  } & ExecutionAnalyticsContext,
): void {
  const data: AnalyticsProps = {
    actionType: props.actionType,
    gameType: props.gameType,
    match_id: props.matchId,
  }
  if (props.format) {
    data['format'] = props.format
  }
  if (props.deckId) {
    data['deck_id'] = props.deckId
  }
  Object.assign(data, browserContextData(props))
  track(EVENTS.GAME_FIRST_ACTION, data)
}

export function trackTurnMilestone(
  props: {
    turn: number
    gameType: string
    format?: string
    matchId: string
    deckId?: string
  } & ExecutionAnalyticsContext,
): void {
  const data: AnalyticsProps = {
    turn: props.turn,
    gameType: props.gameType,
    match_id: props.matchId,
  }
  if (props.format) {
    data['format'] = props.format
  }
  if (props.deckId) {
    data['deck_id'] = props.deckId
  }
  Object.assign(data, browserContextData(props))
  track(EVENTS.TURN_MILESTONE, data)
}

export function trackLogin(props: {
  method: 'login' | 'signup' | 'email-code'
  success: boolean
  reason?: string
}): void {
  const data: AnalyticsProps = {
    method: props.method,
    success: props.success,
  }
  if (props.reason) {
    data['reason'] = props.reason
  }
  track(EVENTS.LOGIN, data)
}

export function trackDeckPaste(props: {
  cardCount: number
  inputLength?: number
  lineCount?: number
  suggestionsAccepted?: number
  namesLeftOut?: number
}): void {
  const data: AnalyticsProps = {
    cardCount: props.cardCount,
  }
  if (props.suggestionsAccepted) {
    data['suggestionsAccepted'] = props.suggestionsAccepted
  }
  if (props.namesLeftOut) {
    data['namesLeftOut'] = props.namesLeftOut
  }
  if (props.inputLength != null) {
    data['inputLength'] = props.inputLength
  }
  if (props.lineCount != null) {
    data['lineCount'] = props.lineCount
  }
  track(EVENTS.DECK_PASTE, data)
}

/**
 * A pasted decklist the import dialog refused. Carries the step that refused it and
 * a count per bounded cause; never the decklist, card names or error text.
 */
export function trackDeckImportRejected(props: {
  stage: 'parse' | 'prepare' | 'validate'
  causes: Partial<Record<DecklistRejectionCause, number>>
  errorCount: number
  inputLength: number
  lineCount: number
  unresolved?: Partial<Record<UnresolvedNameKind, number>>
}): void {
  const data: AnalyticsProps = {
    stage: props.stage,
    errorCount: props.errorCount,
    inputLength: props.inputLength,
    lineCount: props.lineCount,
  }
  let primary: DecklistRejectionCause | null = null
  for (const cause of DECKLIST_REJECTION_CAUSES) {
    const count = props.causes[cause]
    if (!count) {
      continue
    }
    data[`cause_${cause}`] = count
    if (primary === null || count > (props.causes[primary] ?? 0)) {
      primary = cause
    }
  }
  data['cause'] = primary ?? 'other'
  for (const kind of UNRESOLVED_NAME_KINDS) {
    const count = props.unresolved?.[kind]
    if (count) {
      data[`unresolved_${kind}`] = count
    }
  }
  track(EVENTS.DECK_IMPORT_REJECTED, data)
}

/**
 * The player recovered unresolved decklist names: `suggestion` accepted one
 * suggestion, `all_suggestions` accepted every offered suggestion, `without` left the
 * unresolved lines out. Carries the bounded kinds of the names affected, never names.
 */
export function trackDeckImportUnresolved(props: {
  action: 'suggestion' | 'all_suggestions' | 'without'
  kinds: Partial<Record<UnresolvedNameKind, number>>
}): void {
  const data: AnalyticsProps = {
    action: props.action,
    count: UNRESOLVED_NAME_KINDS.reduce((total, kind) => total + (props.kinds[kind] ?? 0), 0),
  }
  for (const kind of UNRESOLVED_NAME_KINDS) {
    const value = props.kinds[kind]
    if (value) {
      data[`kind_${kind}`] = value
    }
  }
  track(EVENTS.DECK_IMPORT_UNRESOLVED, data)
}

export function trackDeckSearch(props: {
  queryLength: number
  outcome: 'success' | 'network'
  resultCount?: number
}): void {
  track(EVENTS.DECK_SEARCH, props)
}

export function trackDeckSaved(props: {
  deckId: string
  operation: 'create' | 'update'
  format: string
  cardCount: number
}): void {
  track(EVENTS.DECK_SAVED, {
    deck_id: props.deckId,
    operation: props.operation,
    format: props.format,
    cardCount: props.cardCount,
  })
}

export function trackDeckDeleted(deckId: string): void {
  track(EVENTS.DECK_DELETED, { deck_id: deckId })
}

export function trackBugReportOpened(props: {
  reportId: string
  source: string
  accountId?: string
  matchId?: string
  deckId?: string
  closeCategory?: string
  closeCode?: number
  connectionStatus?: 'connected' | 'disconnected'
}): void {
  const data: AnalyticsProps = { report_id: props.reportId, source: props.source }
  if (props.accountId) {
    data['account_id'] = props.accountId
  }
  if (props.matchId) {
    data['match_id'] = props.matchId
  }
  if (props.deckId) {
    data['deck_id'] = props.deckId
  }
  if (props.closeCategory) {
    data['close_category'] = props.closeCategory
  }
  if (props.closeCode != null) {
    data['close_code'] = props.closeCode
  }
  if (props.connectionStatus) {
    data['connection_status'] = props.connectionStatus
  }
  track(EVENTS.BUG_REPORT_OPENED, data)
}

export function trackWhatsNewOpened(props: {
  source: 'landing' | 'header' | 'auto'
  latestDate: string
}): void {
  track(EVENTS.WHATS_NEW_OPENED, { source: props.source, latest_date: props.latestDate })
}

export function trackWhatsNewClosed(props: {
  source: 'landing' | 'header' | 'auto'
  latestDate: string
}): void {
  track(EVENTS.WHATS_NEW_CLOSED, { source: props.source, latest_date: props.latestDate })
}

export type DiscordPlacement = 'post-game' | 'whats-new' | 'bug-report'

export function trackDiscordClick(placement: DiscordPlacement): void {
  track(EVENTS.DISCORD_CLICK, { placement })
}

/** A visitor on the sign-in screen chose to play without an account. */
export function trackPlayWithoutAccount(): void {
  track(EVENTS.PLAY_WITHOUT_ACCOUNT, { source: 'login' })
}

export function trackChallengeEvent(props: {
  event: ChallengeAnalyticsEvent
  challengeId?: string
  props?: AnalyticsProps
}): void {
  const data = safeChallengeProps(props.props)
  if (props.challengeId) {
    data['challengeId'] = props.challengeId
  }
  track(props.event, data)
}

export function trackJourney(
  event: 'journey-attempt' | 'journey-result' | 'journey-disconnected',
  props: AnalyticsProps,
): void {
  if (props['boundary'] === 'action-response' && event !== 'journey-disconnected') {
    return
  }
  track(event, props)
}

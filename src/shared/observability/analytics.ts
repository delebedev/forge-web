import type { BrowserFailureSnapshot } from './browser-failure-snapshot'
import {
  DECKLIST_REJECTION_CAUSES,
  type DecklistRejectionCause,
} from '@shared/cards/decklist-rejection'
import { UNRESOLVED_NAME_KINDS, type UnresolvedNameKind } from '@shared/cards/unresolved-card-names'
import { deviceId, deviceIdOrigin } from '../device-id'
import { reportedEntryVariant, type EntryVariant } from '../entry-variant'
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
  ENGINE_UNSUPPORTED: 'engine-unsupported',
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
  VISIT_START: 'visit-start',
  SETUP_DECK_SELECTED: 'setup-deck-selected',
  DECK_IMPORT_OPENED: 'deck-import-opened',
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
  /** The attempt runs its automatic restart on a fresh engine. */
  autoRetry?: boolean
}

/** The engine runtime that ran an attempt: the WasmGC build, the only one. */
export type EngineRuntimeName = 'wasm'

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
  | 'engine-ready'
  | 'catalog-download'
  | 'catalog-assets-ready'
  | 'catalog-ready'
  | 'match-started'

/** Why a recovery's replay of the saved match could not continue it. */
export type BrowserRecoveryReason =
  | 'decision-differs'
  | 'resync-differs'
  | 'state-differs'
  | 'decision-request-missing'
  | 'replayed-match-closed'
  | 'other'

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
  /** AI decisions the engine cut off at its time limit in the failed match. */
  aiTimeouts?: number
  /** Why a recovery replay failed, for `operation: 'recovery'`. */
  recoveryReason?: BrowserRecoveryReason
}

type ExecutionAnalyticsContext = {
  execution?: 'browser'
  attemptId?: string
  autoRetry?: boolean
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
    ...(props.autoRetry ? { auto_retry: 1 } : {}),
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
    /** A long engine step its busy marks kept alive ended; `durationMs` from its first mark. */
    | 'busy-wait'
    | 'cancelled'
    | 'left'
    | 'retry'
    | 'auto-retry'
    | 'failed'
    /** A page load found the marker of a match whose page went away mid-game. */
    | 'lost'
    /** A match past board-ready and unfinished: its page closed or was hidden; not terminal. */
    | 'page-exit',
  context: BrowserAnalyticsContext,
  detail: {
    durationMs?: number
    /** Total time the page was hidden during the attempt. */
    hiddenMs?: number
    /** The page was hidden when the event was sent. */
    hidden?: boolean
    cause?: 'reload' | 'discarded' | 'restored' | 'closed'
    /** Time since the lost match started. */
    ageMs?: number
    /** The lost match's engine build is the current release's. */
    sameBuild?: boolean
    /** `page-exit`: the page closed (`pagehide`) or was hidden (`hidden`). */
    via?: 'pagehide' | 'hidden'
    /** `page-exit` and `left`: the match's turn. */
    turn?: number
    /** `page-exit` and `left`: the match had sent its first non-pass action. */
    hadFirstAction?: boolean
    /** `page-exit` and `left`: a decision is the player's, the AI acts, or a response is unanswered. */
    waitingOn?: 'player' | 'opponent' | 'engine'
    /** `page-exit` and `left`: since the last response or board-ready; whole seconds, capped. */
    idleMs?: number
    /** `page-exit` and `left`: the prompt family facing the player, `priority`, or `none`. */
    prompt?: string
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
    aiTimeouts?: number
    /** The startup step a failed start reached; absent when the failure came after the start. */
    failedStage?: 'worker-load' | 'manifest' | 'module-compile' | 'catalog-init'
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
    ...(detail.aiTimeouts != null ? { ai_timeouts: detail.aiTimeouts } : {}),
    ...(detail.failedStage ? { failed_stage: detail.failedStage } : {}),
    ...(detail.recoveryReason ? { recovery_reason: detail.recoveryReason } : {}),
    ...(detail.warmup ? { warmup: detail.warmup } : {}),
    ...(detail.warmupBytes != null ? { warmup_bytes: detail.warmupBytes } : {}),
    ...(detail.warmupDurationMs != null ? { warmup_duration_ms: detail.warmupDurationMs } : {}),
    ...(detail.hiddenMs != null ? { hidden_ms: detail.hiddenMs } : {}),
    ...(detail.hidden != null ? { hidden: detail.hidden } : {}),
    ...(detail.cause ? { cause: detail.cause } : {}),
    ...(detail.ageMs != null ? { age_ms: detail.ageMs } : {}),
    ...(detail.sameBuild != null ? { same_build: detail.sameBuild } : {}),
    ...(detail.via ? { via: detail.via } : {}),
    ...(detail.turn != null ? { turn: detail.turn } : {}),
    ...(detail.hadFirstAction != null ? { had_first_action: detail.hadFirstAction } : {}),
    ...(detail.waitingOn ? { waiting_on: detail.waitingOn } : {}),
    ...(detail.idleMs != null ? { idle_ms: detail.idleMs } : {}),
    ...(detail.prompt ? { prompt: detail.prompt } : {}),
  })
}

/**
 * A new engine worker starts, with the device class, so phones and tablets can be split from
 * desktops. Engines outside a game send no context.
 */
export function trackEngineRuntimeSelected(
  selected: { runtime: EngineRuntimeName; device: 'desktop' | 'mobile' },
  context?: BrowserAnalyticsContext | null,
): void {
  track(EVENTS.ENGINE_RUNTIME_SELECTED, {
    ...(context ? browserContextData(context) : {}),
    engine_runtime: selected.runtime,
    device_class: selected.device,
  })
}

/**
 * This browser cannot run the engine, so Play shows the update screen instead of starting one.
 * `capability` names the first missing piece; Umami adds the browser, OS and device.
 */
export function trackEngineUnsupported(detail: {
  capability: string
  device: 'desktop' | 'mobile'
}): void {
  track(EVENTS.ENGINE_UNSUPPORTED, {
    capability: detail.capability,
    device_class: detail.device,
  })
}

export type ChallengeAnalyticsEvent =
  | 'challenge-opened'
  | 'challenge-first-action'
  | 'challenge-restart'
  | 'challenge-solved'
  | 'challenge-failed'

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

/** Whether a page is real production traffic: a production build on the live host, not smoke. */
export function productionAudience(page: {
  production: boolean
  hostname: string
  smoke: boolean
}): boolean {
  return page.production && page.hostname === 'forgeweb.app' && !page.smoke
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
    /** Total time the page was hidden during the browser attempt. */
    hiddenMs?: number
    /** The page was hidden when the game ended. */
    hidden?: boolean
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
  if (props.hiddenMs != null) {
    data['hidden_ms'] = props.hiddenMs
  }
  if (props.hidden != null) {
    data['hidden'] = props.hidden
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
  method: 'email-code'
  success: boolean
  reason?: string
  /** A successful login created the account. */
  newAccount?: boolean
}): void {
  const data: AnalyticsProps = {
    method: props.method,
    success: props.success,
  }
  if (props.reason) {
    data['reason'] = props.reason
  }
  if (props.newAccount != null) {
    data['new_account'] = props.newAccount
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
 * Importing a deck the dialog accepted threw. Carries the paste's size only, never the error
 * text, which can quote card names.
 */
export function trackDeckImportException(props: { inputLength: number; lineCount: number }): void {
  track(EVENTS.DECK_IMPORT_REJECTED, {
    stage: 'exception',
    cause: 'exception',
    errorCount: 1,
    inputLength: props.inputLength,
    lineCount: props.lineCount,
  })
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

/**
 * A document loaded: once per page load, not per in-app navigation. `entry_path` is the route
 * pattern the analytics filter reports for the landing path; `entry_variant` is the stored first
 * screen draw of an assigned, non-overridden device.
 */
export function trackVisitStart(variant: () => EntryVariant | null = reportedEntryVariant): void {
  try {
    const origin = deviceIdOrigin()
    const entryVariant = variant()
    track(EVENTS.VISIT_START, {
      new_device: origin.created,
      device_storage: origin.storage,
      entry_path: window.forgeWebAnalyticsPath?.(window.location.pathname) ?? '/not-found',
      ...(entryVariant ? { entry_variant: entryVariant } : {}),
    })
  } catch {
    // Analytics is optional.
  }
}

export type SetupDeckSource = 'starter' | 'saved' | 'imported' | 'replay-prefill'

let lastSetupDeck = ''

/**
 * The player's deck for the next game on `/play/game`. Picking the same saved or starter deck
 * again sends nothing, but every import is a new pick; the deck's name and list never leave the
 * page.
 */
export function trackSetupDeckSelected(props: {
  source: SetupDeckSource
  format: string
  deckId: string
}): void {
  const key = `${props.source}\u0000${props.format}\u0000${props.deckId}`
  if (key === lastSetupDeck && props.source !== 'imported') {
    return
  }
  lastSetupDeck = key
  track(EVENTS.SETUP_DECK_SELECTED, { source: props.source, format: props.format })
}

/** The deck import dialog opened, from game setup or the Decks page. */
export function trackDeckImportOpened(source: 'setup' | 'decks'): void {
  track(EVENTS.DECK_IMPORT_OPENED, { source })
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

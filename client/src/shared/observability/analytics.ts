import type { GateAnswer } from '@contract/feature-gates'
import { deviceClass } from '@engine/worker/browser-runtime'
import type { DeckListSource } from './analytics-deck-import'
import type { BrowserFailureSnapshot } from './browser-failure-snapshot'
import { positionDocument } from './private-path'
import { deviceId, deviceIdOrigin } from '../device-id'
import { browserEnvironment } from './browser-environment'
/**
 * Umami custom event tracking.
 * Self-hosted at a.forgeweb.app; script loaded in index.html.
 * All calls are no-ops when Umami isn't loaded (dev, ad-blockers).
 */

export type AnalyticsValue = string | number | boolean
export type AnalyticsProps = Record<string, AnalyticsValue>
export type GameMode = 'play'
/** Each player's page counts its own game; the host's stands for the game itself. */
export type TableRole = 'host' | 'guest'

/** Event names; event modules beside this one send through `track`. */
export const EVENTS = {
  INSTALL_GUIDE: 'install-guide-open',
  INSTALL_PROMPT: 'install-prompt',
  APP_INSTALLED: 'app-installed',
  GAME_START: 'game-start',
  GAME_COMPLETE: 'game-complete',
  GAME_FIRST_ACTION: 'game-first-action',
  TURN_TEN: 'turn-10',
  BROWSER_LIFECYCLE: 'browser-lifecycle',
  ENGINE_UNSUPPORTED: 'engine-unsupported',
  BOARD_GRAPHICS: 'board-graphics',
  GAME_REVIEW: 'game-review',
  GAME_RECOVERY: 'game-recovery',
  GAME_RESUME: 'game-resume',
  COPY_CHECK: 'copy-check',
  LOGIN: 'login',
  DECK_PASTE: 'deck-paste',
  DECK_IMPORT_REJECTED: 'deck-import-rejected',
  DECK_LINK_PASTED: 'deck-link-pasted',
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
  PLAY_FRIEND_CLICK: 'play-friend-click',
  SETUP_ACTION: 'setup-action',
  DECK_IMPORT_OPENED: 'deck-import-opened',
} as const

export type BrowserAnalyticsContext = {
  execution: 'browser'
  attemptId: string
  /** The stored game's id. An event carries it only as `stored_match_id`, when it reports a fault. */
  matchId: string
  statsId?: string
  gameType: string
  format?: string
  accountId?: string
  deckId?: string
  frontendBuild?: string
  engineBuild?: string
  tableRole?: TableRole
  tableSize?: number
  /** The attempt runs its automatic restart on a fresh engine. */
  autoRetry?: boolean
}

/**
 * How heavy a match's board got, each count the largest it reached in the match (permanents, tokens,
 * and the viewer's own of each), and how long the player waited for the engine.
 */
export type BoardWeightAnalytics = {
  peakPermanents: number
  peakTokens: number
  peakOwnPermanents: number
  peakOwnTokens: number
  /** Longest time from a response the player sent to the next decision put to them. */
  maxWaitMs: number
  /** Waits of `SLOW_WAIT_MS` or more. */
  slowWaits: number
}

/** A wait for the engine this long counts in `slow_waits`. */
export const SLOW_WAIT_MS = 10_000

function boardWeightData(board: BoardWeightAnalytics | undefined): AnalyticsProps {
  return board
    ? {
        peak_permanents: board.peakPermanents,
        peak_tokens: board.peakTokens,
        peak_own_permanents: board.peakOwnPermanents,
        peak_own_tokens: board.peakOwnTokens,
        max_wait_ms: board.maxWaitMs,
        slow_waits: board.slowWaits,
      }
    : {}
}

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
  | 'draft-pod'
  | 'draft-complete'
  | 'sealed'
  | 'memory'
  | 'heartbeat'
  | 'progress'
  | 'match'
  | 'send'
  | 'live-ai-clock'
  | 'random-position'
  | 'save-image'
  | 'load-image'
  | 'detach-guest'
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
  /** The browser did not compile and instantiate the verified engine module in time. */
  | 'compile-timeout'
  /** The release's worker refused this page as older than its protocol. */
  | 'stale-page'
  | 'unexpected'

export type BrowserFailureStage =
  | 'attempt'
  | 'worker-create'
  | 'worker-created'
  | 'worker-online'
  | 'initializing'
  | 'release-ready'
  /** The engine module arrived and passed its check; the browser is compiling it. */
  | 'module-verified'
  | 'runtime-ready'
  | 'engine-ready'
  | 'catalog-download'
  | 'catalog-assets-ready'
  | 'catalog-ready'
  | 'match-started'

export const CROSS_BUILD_VERIFICATION_FAILURES = [
  'cross-build-engine-unknown',
  'cross-build-ineligible',
  'cross-build-checkpoint-missing',
  'cross-build-rng-missing',
  'cross-build-ai-cuts-missing',
  'cross-build-ai-cut-recorded',
  'cross-build-tail-unverified',
  'cross-build-next-decision-unverified',
] as const
export type CrossBuildVerificationFailure = (typeof CROSS_BUILD_VERIFICATION_FAILURES)[number]

/** Why a recovery's replay of the saved match could not continue it. */
export type BrowserRecoveryReason =
  | 'decision-differs'
  | 'checkpoint-state-id-differs'
  | 'reconnect-state-id-differs'
  | 'reconnect-state-missing'
  | 'state-differs'
  | 'random-differs'
  | 'ai-search-unrepeatable'
  | 'decision-request-missing'
  | 'replayed-match-closed'
  | 'replayed-match-failed'
  | 'journal-truncated'
  | 'engine-changed'
  | CrossBuildVerificationFailure
  | 'cross-build-already-tried'
  | 'cross-build-save-changed'
  | 'save-changed'
  | 'save-commit-failed'
  | 'running-elsewhere'
  | 'match-start-failed'
  | 'replay-threw'

export type RecoveryStateSequence = {
  phase: 'checkpoint' | 'reconnect'
  expected: number
  actual?: number
}

/** `decision-differs`: whether the replay lacked the saved request or had it changed, and its type name. */
export type RecoveryDecision = { found: 'absent' | 'changed'; request: string }

/** The engine a saved game was replayed on: its own, still today's or replaced since, or another. */
export type ReplayEngine = 'same' | 'earlier' | 'new'

/** Why a saved game could not run on its own engine. */
export type OwnEngineLoss = 'files-gone' | 'protocol-differs'

/** Whether a rebuild went on from the save's engine copy, or why it replayed every input. */
export type EngineCopyUse =
  | 'used'
  /** The save has none: the match ended before its first, or the browser had no room. */
  | 'absent'
  /** The browser's storage did not hand it over. */
  | 'unreadable'
  /** Its bytes changed. */
  | 'damaged'
  | 'other-engine'
  /** It holds inputs that the save does not. */
  | 'inputs-differ'
  /** The resume before this one failed, so this one leaves the copy alone. */
  | 'after-failure'
  /** The engine did not load it. */
  | 'load-failed'
  /** It loaded, and the match did not go on from it as saved; `copyReason` says how. */
  | 'replay-failed'
  | 'timeout'

/** How far a reopening got: starting the engine and match, replaying the inputs, or saving. */
export type ReopeningStep = 'start' | 'replay' | 'save'

function recoveryDecisionData(decision?: RecoveryDecision): AnalyticsProps {
  return decision ? { saved_request: decision.found, request_type: decision.request } : {}
}

function recoverySequenceData(sequence?: RecoveryStateSequence): AnalyticsProps {
  return sequence
    ? {
        recovery_phase: sequence.phase,
        expected_state_id: sequence.expected,
        ...(sequence.actual != null ? { actual_state_id: sequence.actual } : {}),
      }
    : {}
}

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
  /** How long before a failed start the last download bytes arrived; absent before any. */
  downloadIdleMs?: number
  /** A required asset stayed silent past the worker's deadline. */
  downloadStalled?: boolean
  /** The worker could not fetch or verify a required asset. */
  downloadFailed?: boolean
  /** The engine module itself crashed; it did not refuse the command. */
  engineTrapped?: boolean
  /** AI decisions the engine cut off at its time limit in the failed match. */
  aiTimeouts?: number
  /** Why a recovery replay failed, for `operation: 'recovery'`. */
  recoveryReason?: BrowserRecoveryReason
  recoverySequence?: RecoveryStateSequence
  recoveryDecision?: RecoveryDecision
}

type ExecutionAnalyticsContext = {
  execution?: 'browser'
  attemptId?: string
  autoRetry?: boolean
  frontendBuild?: string
  engineBuild?: string
  statsId?: string
  tableRole?: TableRole
}

/**
 * The id a game has in statistics, the same after a reload or a resume. It comes from the game's first
 * attempt, which the stored game does not keep, so statistics never lead to a stored game.
 */
export function statsId(match: {
  attemptId?: string | undefined
  replayAttemptId?: string | undefined
}): string | undefined {
  const attempt = match.replayAttemptId ?? match.attemptId
  return attempt && `stats-${attempt}`
}

/** An event that reports a fault in a game is the one kind that says which stored game it is about. */
const storedMatch = (context: BrowserAnalyticsContext, reports: boolean): AnalyticsProps =>
  reports ? { stored_match_id: context.matchId } : {}

/** Leaving after the engine worked this long reports it as stuck. */
const STUCK_ENGINE_MS = 30_000

export function browserContextData(
  props: ExecutionAnalyticsContext & {
    gameType?: string
    format?: string
    deckId?: string
    accountId?: string
  },
): AnalyticsProps {
  return {
    ...(props.execution ? { execution: props.execution } : {}),
    ...(props.attemptId ? { attempt_id: props.attemptId } : {}),
    ...(props.statsId ? { match_id: props.statsId } : {}),
    ...(props.execution === 'browser' && props.gameType
      ? { gameType: props.gameType, format: props.format ?? props.gameType }
      : {}),
    ...(props.accountId ? { account_id: props.accountId } : {}),
    ...(props.deckId ? { deck_id: props.deckId } : {}),
    ...(props.frontendBuild ? { frontend_build: props.frontendBuild } : {}),
    ...(props.engineBuild ? { engine_build: props.engineBuild } : {}),
    ...(props.autoRetry ? { auto_retry: 1 } : {}),
    ...(props.tableRole ? { table_role: props.tableRole } : {}),
  }
}

export function trackGameRecovery(
  outcome: 'started' | 'succeeded' | 'failed' | 'cancelled',
  context: BrowserAnalyticsContext,
  durationMs?: number,
  reason?: BrowserRecoveryReason,
  /** `succeeded`: the part of `durationMs` spent replaying, once the engine ran. */
  replayMs?: number,
  sequence?: RecoveryStateSequence,
  decision?: RecoveryDecision,
): void {
  track(EVENTS.GAME_RECOVERY, {
    ...browserContextData(context),
    ...storedMatch(context, outcome === 'failed'),
    outcome,
    ...(durationMs != null ? { duration_ms: Math.max(0, Math.round(durationMs)) } : {}),
    ...(replayMs != null ? { replay_ms: Math.max(0, Math.round(replayMs)) } : {}),
    ...(reason ? { reason } : {}),
    ...recoverySequenceData(sequence),
    ...recoveryDecisionData(decision),
  })
}

/** Why a saved match did not resume, or stopped being saved. */
export type GameResumeReason =
  | BrowserRecoveryReason
  | 'save-failed'
  | 'not-saved'
  | 'load-failed'
  | 'expired'
  /** Two reopenings in a row failed: the next waits for the player. */
  | 'retries-stopped'
  /** `unfinished`: the browser killed the page. */
  | 'page-died'
  /** `unfinished`: the page was closed or reloaded. */
  | 'page-left'
  | 'replay-timeout'
  | 'engine-failed'

/**
 * A match saved in this browser for resuming after the page went away. `offered`: a page away
 * from the match found it; `resumed` (with `duration_ms`), `declined` or `failed` (with
 * `reason`) end the offer or the direct resume of a reloaded match page (`via` `reload`) or of a
 * match whose engine crashed on this page (`via` `crash`); `unfinished` is a page load finding
 * that the last reopening's page went away before it ended; `save-failed` (with
 * `reason` and `error`) means the match stopped being saved.
 */
export function trackGameResume(
  outcome: 'offered' | 'started' | 'resumed' | 'declined' | 'failed' | 'unfinished' | 'save-failed',
  context: BrowserAnalyticsContext,
  detail: {
    durationMs?: number
    /** `resumed`: the part of `durationMs` spent replaying, once the engine ran. */
    replayMs?: number
    reason?: GameResumeReason
    error?: string
    via?: 'reload' | 'offer' | 'crash'
    inputs?: number
    turn?: number
    ageMs?: number
    crossBuild?: true
    replayEngine?: ReplayEngine
    /** Only with `replayEngine` `new`. */
    ownEngine?: OwnEngineLoss
    /** `resumed` and `failed`, on a page that keeps copies and a match still on its own engine. */
    engineCopy?: EngineCopyUse
    copyReason?: BrowserRecoveryReason
    /** The page or the engine died while it made a copy of this match, which gets no more. */
    copyCutShort?: boolean
    sequence?: RecoveryStateSequence
    decision?: RecoveryDecision
    /** Players and battlefield objects at the saved decision. */
    players?: number
    boardObjects?: number
    /** Earlier reopenings of this match. */
    reopened?: number
    /** The browser killed the page that held the match. */
    pageDied?: true
    /** `failed` and `unfinished`: which stage it reached. */
    step?: ReopeningStep
    inputsDone?: number
    inputsTotal?: number
    sinceMoveMs?: number
    hidden?: boolean
    hiddenMs?: number
    /** The feature gate this game started with (docs/feature-gates.md). */
    gate?: Record<string, GateAnswer>
  } = {},
): void {
  track(EVENTS.GAME_RESUME, {
    ...browserContextData(context),
    ...storedMatch(context, outcome === 'failed' || outcome === 'save-failed'),
    outcome,
    ...(detail.durationMs != null
      ? { duration_ms: Math.max(0, Math.round(detail.durationMs)) }
      : {}),
    ...(detail.replayMs != null ? { replay_ms: Math.max(0, Math.round(detail.replayMs)) } : {}),
    ...(detail.reason ? { reason: detail.reason } : {}),
    ...(detail.error ? { error: detail.error } : {}),
    ...(detail.via ? { via: detail.via } : {}),
    ...(detail.inputs != null ? { inputs: detail.inputs } : {}),
    ...(detail.turn != null ? { turn: detail.turn } : {}),
    ...(detail.ageMs != null ? { age_ms: Math.max(0, Math.round(detail.ageMs)) } : {}),
    ...(detail.crossBuild ? { cross_build: true } : {}),
    ...(detail.replayEngine ? { replay_engine: detail.replayEngine } : {}),
    ...(detail.ownEngine ? { own_engine: detail.ownEngine } : {}),
    ...(detail.engineCopy ? { engine_copy: detail.engineCopy } : {}),
    ...(detail.copyReason ? { copy_reason: detail.copyReason } : {}),
    ...(detail.copyCutShort ? { copy_cut_short: true } : {}),
    ...(detail.players != null ? { players: detail.players } : {}),
    ...(detail.boardObjects != null ? { board_objects: detail.boardObjects } : {}),
    ...(detail.reopened != null ? { reopened: detail.reopened } : {}),
    ...(detail.pageDied ? { page_died: true } : {}),
    ...(detail.step ? { step: detail.step } : {}),
    ...(detail.inputsDone != null ? { inputs_done: detail.inputsDone } : {}),
    ...(detail.inputsTotal != null ? { inputs_total: detail.inputsTotal } : {}),
    ...(detail.sinceMoveMs != null
      ? { since_move_ms: Math.max(0, Math.round(detail.sinceMoveMs)) }
      : {}),
    ...(detail.hidden != null ? { hidden: detail.hidden } : {}),
    ...(detail.hiddenMs != null ? { hidden_ms: detail.hiddenMs } : {}),
    ...recoverySequenceData(detail.sequence),
    ...recoveryDecisionData(detail.decision),
    ...detail.gate,
    // An iPad's browser calls itself a Mac's, so the fields of every event cannot tell them apart.
    device_class: deviceClass(),
  })
}

export const MATCH_ENGINE_WORK = [
  'none',
  'send',
  'save-image',
  'advice',
  'metadata',
  'memory',
  'random-position',
  'other',
] as const

export type MatchEngineWork = (typeof MATCH_ENGINE_WORK)[number]

export type MatchPageFacts = {
  hidden: boolean
  hiddenMs: number
  visibilityAgeMs: number
  pageAgeMs: number
  zoomed: boolean
}

export type MatchNoteFacts = {
  turn?: number
  waitingOn?: 'player' | 'opponent' | 'engine'
  workingOn?: MatchEngineWork
  idleMs?: number
  permanents?: number
  peakPermanents?: number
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
    /** A page load found that a reload's `retry` never reached a match, and did not start another. */
    | 'retry-stopped'
    | 'failed'
    /** A page load found the marker of a match whose page went away mid-game. */
    | 'lost'
    /** A match past board-ready and unfinished: its page closed or was hidden; not terminal. */
    | 'page-exit'
    /** The browser froze the running match's page (Page Lifecycle `freeze`), or thawed it. */
    | 'page-freeze'
    | 'page-resume',
  context: BrowserAnalyticsContext,
  detail: Partial<MatchPageFacts> &
    MatchNoteFacts & {
      durationMs?: number
      /** `runtime-ready`: how long the browser took to compile and instantiate the engine module. */
      compileMs?: number
      cause?: 'reload' | 'discarded' | 'restored' | 'closed'
      /** Time since the lost match started. */
      ageMs?: number
      /** The lost match's engine build is the current release's. */
      sameBuild?: boolean
      /** `lost`: whether the original page fired pagehide, and the note's age at the next load. */
      pagehide?: boolean
      noteAgeMs?: number
      /** `page-exit`: the page closed (`pagehide`) or was hidden (`hidden`). */
      via?: 'pagehide' | 'hidden'
      /** `page-exit` and `left`: the match had sent its first non-pass action. */
      hadFirstAction?: boolean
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
      downloadIdleMs?: number
      exception?: string
      /** An engine crash's normalized name, the same in every match and build. */
      crash?: string
      aiTimeouts?: number
      /** The startup step a failed start reached; absent when the failure came after the start. */
      failedStage?: 'worker-load' | 'manifest' | 'module-compile' | 'catalog-init'
      recoveryReason?: BrowserRecoveryReason
      warmup?: 'none' | 'partial' | 'complete' | 'failed'
      warmupBytes?: number
      warmupDurationMs?: number
      /** `game-complete`'s board fields, on `left`, `page-exit` and `failed` once the board was ready. */
      board?: BoardWeightAnalytics
      /** `busy-wait`: the battlefield's tokens as the long step ended. */
      tokens?: number
    } = {},
): void {
  const table = context.tableRole != null
  const stuck =
    (stage === 'left' || (stage === 'page-exit' && detail.via === 'pagehide')) &&
    detail.waitingOn === 'engine' &&
    (detail.idleMs ?? 0) >= STUCK_ENGINE_MS
  track(EVENTS.BROWSER_LIFECYCLE, {
    ...browserContextData(context),
    ...storedMatch(context, !table && (stage === 'failed' || stage === 'auto-retry' || stuck)),
    ...(context.tableSize != null ? { table_size: context.tableSize } : {}),
    stage,
    ...(detail.durationMs != null ? { duration_ms: detail.durationMs } : {}),
    ...(detail.compileMs != null ? { compile_ms: detail.compileMs } : {}),
    ...(detail.reason ? { reason: detail.reason } : {}),
    ...(detail.cold != null ? { cold: detail.cold } : {}),
    ...(detail.operation ? { operation: detail.operation } : {}),
    ...(detail.kind ? { kind: detail.kind } : {}),
    ...(detail.lastStage ? { last_stage: detail.lastStage } : {}),
    ...(detail.commandPhase ? { command_phase: detail.commandPhase } : {}),
    ...(detail.commandDeadline ? { command_deadline: detail.commandDeadline } : {}),
    ...(detail.downloadedBytes != null ? { downloaded_bytes: detail.downloadedBytes } : {}),
    ...(detail.downloadIdleMs != null ? { download_idle_ms: detail.downloadIdleMs } : {}),
    ...(detail.queueDurationMs != null ? { command_queue_ms: detail.queueDurationMs } : {}),
    ...(detail.timerLatenessMs != null
      ? { command_timer_lateness_ms: detail.timerLatenessMs }
      : {}),
    ...(detail.heartbeatState ? { heartbeat_state: detail.heartbeatState } : {}),
    ...(detail.exception ? { exception: detail.exception } : {}),
    ...(detail.crash ? { crash: detail.crash } : {}),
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
    ...(detail.pagehide != null ? { pagehide: detail.pagehide } : {}),
    ...(detail.noteAgeMs != null ? { note_age_ms: detail.noteAgeMs } : {}),
    ...(detail.visibilityAgeMs != null ? { visibility_age_ms: detail.visibilityAgeMs } : {}),
    ...(detail.pageAgeMs != null ? { page_age_ms: detail.pageAgeMs } : {}),
    ...(detail.zoomed != null ? { zoomed: detail.zoomed } : {}),
    ...(detail.via ? { via: detail.via } : {}),
    ...(detail.turn != null ? { turn: detail.turn } : {}),
    ...(detail.hadFirstAction != null ? { had_first_action: detail.hadFirstAction } : {}),
    ...(detail.waitingOn ? { waiting_on: detail.waitingOn } : {}),
    ...(detail.workingOn ? { working_on: detail.workingOn } : {}),
    ...(detail.idleMs != null ? { idle_ms: detail.idleMs } : {}),
    ...(detail.prompt ? { prompt: detail.prompt } : {}),
    ...(detail.permanents != null ? { permanents: detail.permanents } : {}),
    ...(detail.tokens != null ? { tokens: detail.tokens } : {}),
    ...boardWeightData(detail.board),
    ...(detail.peakPermanents != null ? { peak_permanents: detail.peakPermanents } : {}),
  })
}

/**
 * This browser cannot run the engine, so Play shows the update screen instead of starting one.
 * `capability` names the first missing piece; `track` adds the browser and OS.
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

/**
 * The 3D board could not be created (`unavailable`), lost its graphics context (`lost`), got it
 * back (`restored`) or gave up waiting and switched to the card layout (`fallback`).
 */
export function trackBoardGraphics(kind: 'unavailable' | 'lost' | 'restored' | 'fallback'): void {
  track(EVENTS.BOARD_GRAPHICS, { case: kind })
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
  if (
    positionDocument ||
    typeof window === 'undefined' ||
    !window.umami ||
    identifiedAccountId === accountId
  ) {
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

export function track(name: string, data: AnalyticsProps = {}): void {
  if (positionDocument || typeof window === 'undefined' || !window.umami) {
    return
  }
  try {
    syncAnalyticsIdentity()
    const payload: AnalyticsProps = {
      device_id: deviceId(),
      ...(accountId ? { account_id: accountId } : {}),
      ...data,
      // The id of a pasted deck is a hash of its cards, which the stored game holds.
      ...(String(data['deck_id']).startsWith('pasted:') ? { deck_id: 'pasted' } : {}),
      ...browserEnvironment(),
      release: ANALYTICS_RELEASE,
      rollout: ROLLOUT,
    }
    payload['traffic'] = analyticsTraffic()
    send(name, payload)
  } catch {
    // Analytics is optional and must never interrupt a game action.
  }
}

/** `payload` as it is, without the fields `track` adds to every event. */
function send(name: string, payload: AnalyticsProps): void {
  try {
    const result = typeof window === 'undefined' ? undefined : window.umami?.track(name, payload)
    if (result instanceof Promise) {
      void result.catch(() => undefined)
    }
  } catch {
    // Analytics is optional and must never interrupt a game action.
  }
}

type OpponentAnalytics = { opponentPreconId?: string }

function opponentAnalyticsData({ opponentPreconId }: OpponentAnalytics): AnalyticsProps {
  return opponentPreconId?.startsWith('precon:') ? { opponent_deck_id: opponentPreconId } : {}
}

export function trackGameStart(
  props: {
    format?: string
    tableSize?: number
    mode: GameMode
    gameType: string
    deckId?: string
  } & ExecutionAnalyticsContext &
    OpponentAnalytics,
): void {
  const data: AnalyticsProps = {
    mode: props.mode,
    gameType: props.gameType,
    ...(props.tableSize != null ? { table_size: props.tableSize } : {}),
  }
  if (props.format) {
    data['format'] = props.format
  }
  if (props.deckId) {
    data['deck_id'] = props.deckId
  }
  Object.assign(data, browserContextData(props), opponentAnalyticsData(props))
  track(EVENTS.GAME_START, data)
}

export function trackGameComplete(
  props: {
    format?: string
    tableSize?: number
    mode: GameMode
    gameType: string
    result: string
    durationSec?: number
    turn?: number
    puzzle: boolean
    deckId?: string
    /** AI decisions the browser engine cut off at its time limit in this match. */
    aiTimeouts?: number
    /** Total time the page was hidden during the browser attempt. */
    hiddenMs?: number
    /** The page was hidden when the game ended. */
    hidden?: boolean
    board?: BoardWeightAnalytics
    /** What copying the engine did in this game (docs/analytics.md, engine copies). */
    copies?: Record<string, string | number>
  } & ExecutionAnalyticsContext &
    OpponentAnalytics,
): void {
  const data: AnalyticsProps = {
    ...props.copies,
    mode: props.mode,
    gameType: props.gameType,
    result: props.result,
    puzzle: props.puzzle,
    ...(props.tableSize != null ? { table_size: props.tableSize } : {}),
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
  Object.assign(
    data,
    boardWeightData(props.board),
    browserContextData(props),
    opponentAnalyticsData(props),
  )
  track(EVENTS.GAME_COMPLETE, data)
}

export function trackGameFirstAction(
  props: {
    actionType: number
    gameType: string
    format?: string
    tableSize?: number
    deckId?: string
    gate?: Record<string, GateAnswer>
  } & ExecutionAnalyticsContext,
): void {
  const data: AnalyticsProps = {
    actionType: props.actionType,
    gameType: props.gameType,
    ...(props.tableSize != null ? { table_size: props.tableSize } : {}),
    ...props.gate,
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

/** Sent for every long game, so it carries one field: `game-start` with this attempt has the rest. */
export function trackTurnTen(attemptId: string): void {
  send(EVENTS.TURN_TEN, { attempt_id: attemptId })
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

export function trackDeckSearch(props: {
  queryLength: number
  outcome: 'success' | 'network'
  resultCount?: number
}): void {
  track(EVENTS.DECK_SEARCH, props)
}

export function trackDeckSaved(
  deck: { id: string; format: string; cards: { quantity: number }[] },
  operation: 'create' | 'update',
): void {
  track(EVENTS.DECK_SAVED, {
    deck_id: deck.id,
    operation,
    format: deck.format,
    cardCount: deck.cards.reduce((total, card) => total + card.quantity, 0),
  })
}

export function trackDeckDeleted(deckId: string): void {
  track(EVENTS.DECK_DELETED, { deck_id: deckId })
}

export function trackBugReportOpened(props: {
  reportId: string
  source: string
  accountId?: string
  statsId?: string
  deckId?: string
  closeCategory?: string
  closeCode?: number
  connectionStatus?: 'connected' | 'disconnected'
}): void {
  const data: AnalyticsProps = { report_id: props.reportId, source: props.source }
  if (props.accountId) {
    data['account_id'] = props.accountId
  }
  if (props.statsId) {
    data['match_id'] = props.statsId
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
  source: 'header' | 'auto'
  latestDate: string
}): void {
  track(EVENTS.WHATS_NEW_OPENED, { source: props.source, latest_date: props.latestDate })
}

export function trackWhatsNewClosed(props: {
  source: 'header' | 'auto'
  latestDate: string
}): void {
  track(EVENTS.WHATS_NEW_CLOSED, { source: props.source, latest_date: props.latestDate })
}

export type DiscordPlacement = 'about' | 'post-game' | 'whats-new' | 'bug-report'

export function trackDiscordClick(placement: DiscordPlacement): void {
  track(EVENTS.DISCORD_CLICK, { placement })
}

/**
 * A document loaded: once per page load, not per in-app navigation. `entry_path` is the route
 * pattern the analytics filter reports for the landing path.
 */
export function trackVisitStart(): void {
  try {
    const origin = deviceIdOrigin()
    const navigation = performance.getEntriesByType?.('navigation')[0] as
      PerformanceNavigationTiming | undefined
    track(EVENTS.VISIT_START, {
      new_device: origin.created,
      device_storage: origin.storage,
      ...(navigation?.type ? { navigation: navigation.type } : {}),
      ...((globalThis.document as { wasDiscarded?: boolean } | undefined)?.wasDiscarded
        ? { was_discarded: true }
        : {}),
      entry_path: window.forgeWebAnalyticsPath?.(window.location.pathname) ?? '/not-found',
    })
  } catch {
    // Analytics is optional.
  }
}

export type SetupDeckSource = 'starter' | 'saved' | 'imported'

let lastSetupDeck = ''

/**
 * The player's deck for the next game on `/play/game`, picked there or with Play in Decks. Picking the same saved or starter deck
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

/** The player opened the import dialog or submitted through Playtest. */
export function trackDeckImportOpened(
  source: DeckListSource,
  method: 'button' | 'tile' | 'shortcut' = 'button',
): void {
  track(EVENTS.DECK_IMPORT_OPENED, { source, method })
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

/** The public entry point only. */
export function trackFriendClick(source: 'landing' | 'navigation' | 'setup') {
  track(EVENTS.PLAY_FRIEND_CLICK, { source })
}

export function trackSetupAction(
  action:
    | 'view-deck'
    | 'choose-opponent'
    | 'opponent-selected'
    | 'check-bracket'
    | 'bracket-details'
    | 'change-table'
    | 'start',
  context: {
    seat?: 'player' | 'opponent'
    format?: 'commander' | 'commander-2hg' | 'constructed'
    players?: number
    choice?: 'random' | 'mirror' | 'deck'
  } = {},
) {
  track(EVENTS.SETUP_ACTION, { action, ...context })
}

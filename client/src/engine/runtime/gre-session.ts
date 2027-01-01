import {
  clearGreMatchConfig,
  loadGreMatchConfig,
  saveGreMatchConfig,
  savePreviousGameNotice,
  saveReleaseResume,
  takeReleaseResume,
} from './gre-match'
import { MatchReopenings, savedMatchSize } from './match-reopenings'
import { isRecord } from '@engine/state/gre-records'
import { ContainedFaultReporter } from './contained-faults'
import {
  BrowserDeckRejected,
  BrowserEngine,
  BrowserEngineFailure,
  type BrowserMatch,
} from '@engine/worker/browser-engine'
import { beforeRuntimeReady, startStage } from '@engine/worker/browser-runtime'
import {
  BrowserRecoveryError,
  journalPlan,
  replayBrowserMatch,
  replayMoveCount,
  type ReplayPlan,
  BROWSER_RECOVERY_TIMEOUT_MS,
} from '../worker/browser-match-recovery'
import {
  SAVED_MATCH_TTL_MS,
  savedMatches,
  type SavedMatch,
  type SavedMatchStorage,
} from './saved-match'
import type { TranscriptBundle } from '@engine/replay/gre-transcript'
import { browserWarmupState, type BrowserRelease } from '../worker/browser-release'
import type { BrowserEngineEvent } from '../worker/browser-match-source'
import { BrowserProgressWatchdog } from '../worker/browser-progress-watchdog'
import { greStore, type GreStore, type MatchExitState } from './gre-store'
import { liveMatchMarkers, type LiveMatchMarkers } from './browser-match-marker'
import { browserContext, browserHealthGame } from './browser-context'
import { attemptVisibility } from './page-visibility'
import { reactNavigate } from '@shared/router'
import {
  ANALYTICS_RELEASE,
  MATCH_ENGINE_WORK,
  statsId,
  trackBrowserLifecycle,
  trackGameRecovery,
  type trackGameResume,
  type GameResumeReason,
  type BrowserAnalyticsContext,
  type BrowserFailureDiagnostic,
  type BrowserFailureStage,
  type MatchNoteFacts,
} from '@shared/observability/analytics'
import { reportBrowserFailure } from '@shared/observability/reporting'
import { browserFailureDetails } from '@shared/observability/browser-failure-details'
import { featureGates } from '@shared/release/feature-gates'
import { liveRelease } from '@shared/release/live-release'
import { markPlayed } from '@shared/home'
import { gameHealth } from './game-health'
import { gameStartCheck, type ReleaseGate } from './game-start-check'
import type { GreGameType, GreStartConfig } from './start'
import {
  CROSS_BUILD_RESUME_MS,
  ResumeTrial,
  crossBuildResumeEnabled,
  isCrossBuildSolo,
} from './cross-build-resume'
import * as launch from './browser-launch'
import { GameReleases } from './game-releases'
import { commitRebuiltSave } from './gre-match-saver'
import { untilAborted } from './saved-match-idb'
import {
  copiesGate,
  copiesMatch,
  copiesOver,
  copyCutShort,
  countCopiesOver,
  endCopies,
  trackResume,
} from './match-copies'
import { checkLastCopy, stopCopyCheck } from './copy-check'
import { isHandshakeOnly, savedCopy, savedPlan } from './saved-match-plan'
import {
  isSaveShort,
  markSaveShort,
  readSavedMatch,
  retireSavedMatch,
} from './saved-match-retirement'
import type { RebuiltSave } from './gre-store-events'
import {
  loadSavedResumeOffer,
  rememberResumeFailure,
  type SavedResumeOffer,
} from './saved-resume-status'

/** How long a resume from an engine copy may take, its engine's start included, before the inputs replay. */
const COPY_RESUME_MS = 60_000

/** At most this many `hidden` page exits per match, so switching tabs cannot flood analytics. */
const HIDDEN_EXITS_PER_MATCH = 5

/** React reads this store through `snapshot()`/`subscribe()`. */
export interface GreSessionSnapshot {
  config: GreStartConfig | null
  launchKey: number
  browserPhase: 'idle' | 'preparing' | 'active' | 'recovering' | 'failed' | 'lost' | 'left'
  browserStatus: string
  browserProgress?: { kind: 'rules' | 'moves'; done: number; total: number } | undefined
  browserError: string
  browserRecoveryAvailable: boolean
  browserRecovered: boolean
  /** The game resumed from a save that ends before the game did. */
  browserSteppedBack: boolean
  /** The one recovery attempt for this game ran and did not restore it. */
  browserRecoveryFailed: boolean
}

type BrowserEngineFactory = (
  onEvent: (event: BrowserEngineEvent) => void,
  /** The release to run; today's when left out. */
  release?: () => Promise<BrowserRelease>,
  /** For a match that is not to be copied. */
  plain?: boolean,
) => BrowserEngine

function browserWarmupAnalytics() {
  const value = browserWarmupState()
  return {
    warmup: value.status,
    warmupBytes: value.bytes,
    warmupDurationMs: value.durationMs,
  }
}

function randomBrowserSeed(): number {
  const values = new Uint32Array(1)
  crypto.getRandomValues(values)
  return values[0]! % 2_147_483_648
}

/**
 * A new attempt's identity. The engine names its build once it made the attempt's match, so a
 * stored config without one is a start, not a match.
 */
function browserIdentity({
  autoRetry: _autoRetry,
  engineBuild: _engineBuild,
  replayAttemptId: _replayAttemptId,
  reloadStarted: _reloadStarted,
  ...config
}: GreStartConfig): GreStartConfig {
  return {
    ...config,
    execution: 'browser',
    attemptId: crypto.randomUUID(),
    matchId: `browser-${crypto.randomUUID()}`,
    seed: config.seed ?? randomBrowserSeed(),
    frontendBuild: config.frontendBuild ?? ANALYTICS_RELEASE,
  }
}

/**
 * The part of an engine failure a player reads: its first line, without a bare `Error: ` prefix.
 * Worker failures carry their stack for reports; on a stopped panel it is noise, and in Firefox
 * it is long enough to push the panel's buttons off screen.
 */
export function playerFailureText(message: string): string {
  return (
    message
      .split('\n', 1)[0]!
      .replace(/^Error: /, '')
      .trim() || message
  )
}

/** A failure in these operations ended the engine's start; the `failed` event names its stage. */
const START_OPERATIONS = new Set<BrowserFailureDiagnostic['operation']>([
  'worker-create',
  'worker-load',
  'initialize',
])

// Routine milestones end the previous detail without changing the task label.
const LOADING_STAGES = new Set([
  'engine-created',
  'engine-recycled',
  'initializing',
  'release-ready',
  'module-verified',
  'runtime-ready',
  'facade-ready',
  'catalog-download-start',
  'catalog-assets-ready',
  'initialized',
  'started',
])
const BROWSER_AUTO_RETRY_STATUS = 'Starting again with a fresh engine…'
const CRASH_RETRY_STATUS = 'The game engine stopped. Restoring your game…'
/** Storage that does not answer within this leaves a crashed match to the stopped panel. */
const CRASH_CLAIM_MS = 5_000

/**
 * A failed start earns one automatic restart on a fresh worker and module, unless the failure was
 * a slow download: a restart downloads again from zero. That is a deadline that download progress
 * held up to its ceiling, a download the worker found stalled through its own retries, or an idle
 * deadline before the runtime was ready; or the browser compiled the module too slowly, which a
 * restart repeats.
 */
export function startAutoRetryable(diagnostic: BrowserFailureDiagnostic): boolean {
  return !(
    diagnostic.commandDeadline === 'ceiling' ||
    diagnostic.downloadStalled === true ||
    diagnostic.kind === 'compile-timeout' ||
    // A fresh worker of the same release refuses this page again.
    diagnostic.kind === 'stale-page' ||
    (diagnostic.commandDeadline === 'idle' && beforeRuntimeReady(diagnostic.lastStage))
  )
}

export class GreSessionStore {
  config: GreStartConfig | null

  private launchKey = 0
  private transitionPromise: Promise<boolean> | null = null
  private subscribers = new Set<() => void>()
  private browserEngine: BrowserEngine | null = null
  /** The engine Recover game will use, loading while the stopped panel shows. */
  private recoveryEngine: BrowserEngine | null = null
  /** The engine is one that a later release replaced: only the game that began on it may use it. */
  private earlierEngine = false
  /** Today's engine for deck checks while the session holds an earlier one. */
  private deckEngine: BrowserEngine | null = null
  /** What the last rebuild ran on, for `game-resume`. */
  private replayEngine: Pick<
    NonNullable<Parameters<typeof trackGameResume>[2]>,
    'replayEngine' | 'ownEngine' | 'engineCopy' | 'copyReason' | 'copyCutShort'
  > = {}
  private browserWatchdog: BrowserProgressWatchdog | null = null
  private readonly containedFaults = new ContainedFaultReporter()
  private readonly reopenings = new MatchReopenings()
  private browserLaunchGeneration = 0
  private browserPhase: GreSessionSnapshot['browserPhase'] = 'idle'
  private browserProgress: GreSessionSnapshot['browserProgress']
  private browserStatus = ''
  private browserError = ''
  /** A start reloads the tab onto the live release; its launch ends without failing. */
  private reloadingForRelease = false
  private browserStartedAt = 0
  private browserEngineBuild = ''
  private browserLastStage: BrowserFailureStage = 'attempt'
  private browserTerminalAttemptId = ''
  /** The attempt whose match the store last connected, and so whose replay journal exists. */
  private streamedAttemptId = ''
  private browserExitHandler: (() => void) | null = null
  private stopHiddenExit: (() => void) | null = null
  private stopFreezeListeners: (() => void) | null = null
  /** How long the last rebuild's replay took, once its engine was running. */
  private browserReplayMs = 0
  private replayMoves: { done: number; total: number; lastAt?: number } | undefined
  /** `page-exit` events this page sent for its latest match: capped `hidden`, one `pagehide`. */
  private pageExits = { matchId: '', hidden: 0, pagehide: false }
  private browserRecovery: TranscriptBundle | null = null
  private browserRecoveryController: AbortController | null = null
  /** The running recovery's budget, which the time its engine spends compiling does not use. */
  private browserRecoveryClock: {
    deadlineAt: number
    compileFrom: number | null
    arm: () => void
  } | null = null
  private browserRecoveryAttempted = false
  private browserRecovered = false
  private browserSteppedBack = false
  /** The running rebuild is the automatic one after a crash, not Recover or a resume. */
  private crashRetry = false
  /** The launch whose crash last claimed its retry. */
  private crashClaimed = -1
  /** The attempt that continues, after a reload, a start whose game did not exist yet. */
  private reloadedStart: { attemptId: string; reason: 'release-reload' | 'reload' } | null = null
  private readonly browserEngineFactory: BrowserEngineFactory
  private readonly store: GreStore
  private readonly reportFailure: typeof reportBrowserFailure
  private readonly markers: LiveMatchMarkers
  private readonly release: ReleaseGate
  private readonly saved: SavedMatchStorage | null
  private readonly crossBuildResume: boolean
  private readonly copies: typeof copiesMatch
  /** Whether the match keeps and uses copies of its engine: asked once, as it starts or resumes. */
  private copied = false
  private readonly releases: GameReleases

  constructor(
    config: GreStartConfig | null | undefined = undefined,
    browserEngineFactory: BrowserEngineFactory = (onEvent, release, plain) =>
      new BrowserEngine(onEvent, undefined, undefined, release, undefined, !plain),
    {
      store = greStore,
      reportFailure = reportBrowserFailure,
      markers = liveMatchMarkers,
      release = gameStartCheck,
      saved = typeof indexedDB === 'undefined' ? null : savedMatches,
      crossBuildResume = crossBuildResumeEnabled(
        import.meta.env.PROD,
        import.meta.env['VITE_CROSS_BUILD_SOLO_RESUME'],
      ),
      releases = new GameReleases(),
      copies = copiesMatch,
    }: {
      store?: GreStore
      reportFailure?: typeof reportBrowserFailure
      markers?: LiveMatchMarkers
      release?: ReleaseGate
      /** The match saved for resuming; none when the browser has no IndexedDB. */
      saved?: SavedMatchStorage | null
      crossBuildResume?: boolean
      releases?: GameReleases
      /** Whether this page keeps and uses copies of the match's engine. */
      copies?: typeof copiesMatch
    } = {},
  ) {
    this.store = store
    this.reportFailure = reportFailure
    this.markers = markers
    this.release = release
    this.saved = saved
    this.crossBuildResume = crossBuildResume
    this.copies = copies
    this.releases = releases
    const restored = config === undefined
    this.config = restored ? loadGreMatchConfig() : config
    this.browserEngineFactory = browserEngineFactory
    if (restored && this.config?.execution === 'browser' && this.config.matchId) {
      const releaseReload =
        this.config.attemptId != null && takeReleaseResume() === this.config.attemptId
      // The engine names its build once it made the match; without one the page only got as far
      // as loading, or its start failed.
      const neverStarted =
        !this.config.engineBuild && !this.config.privateMatch && this.onMatchPage(this.config)
      if (neverStarted && !releaseReload && this.config.reloadStarted) {
        // The reload's own start did not live to a match either, so another would likely end the
        // same way (a phone out of memory kills the page each time): the player decides.
        const context = this.browserContext()
        if (context) {
          trackBrowserLifecycle('retry-stopped', context, { reason: 'reload' })
        }
        clearGreMatchConfig()
        savePreviousGameNotice('not-started')
        this.config = null
      } else if (releaseReload || neverStarted) {
        // The page reloaded before its game existed: the start continues here.
        const {
          matchId: _matchId,
          attemptId: _attemptId,
          frontendBuild: _frontendBuild,
          ...resumed
        } = this.config
        // Saved before the load starts, so a page killed during it still counts.
        this.config = {
          ...browserIdentity(resumed),
          ...(!releaseReload || resumed.reloadStarted ? { reloadStarted: true } : {}),
        }
        this.reloadedStart = {
          attemptId: this.config.attemptId!,
          reason: releaseReload ? 'release-reload' : 'reload',
        }
        saveGreMatchConfig(this.config)
      } else if (this.saved && !this.config.privateMatch) {
        if (this.onMatchPage(this.config)) {
          // A reloaded match page resumes its saved match straight in. It says so once the save
          // is found.
          this.browserProgress = undefined
          this.browserPhase = 'recovering'
          void this.resumeReloaded(this.config)
        } else {
          // Any other page offers the saved match instead.
          this.config = null
        }
      } else {
        this.browserPhase = 'lost'
      }
    }
  }

  snapshot(): GreSessionSnapshot {
    return {
      config: this.config,
      launchKey: this.launchKey,
      browserPhase: this.browserPhase,
      browserStatus: this.browserStatus,
      browserProgress: this.browserProgress,
      browserError: this.browserError,
      browserRecoveryAvailable: this.browserRecovery != null,
      browserRecovered: this.browserRecovered,
      browserSteppedBack: this.browserSteppedBack,
      browserRecoveryFailed:
        this.browserPhase === 'failed' && this.browserRecoveryAttempted && !this.browserRecovered,
    }
  }

  subscribe(listener: () => void): () => void {
    this.subscribers.add(listener)
    return () => this.subscribers.delete(listener)
  }

  private notify(): void {
    for (const listener of this.subscribers) {
      listener()
    }
  }

  private begin(config: GreStartConfig, navigate = true): void {
    this.disarmBrowserExit()
    if (this.browserRecoveryController) {
      this.disposeBrowserEngine()
    }
    this.dropRecoveryEngine()
    // A new game replaces the match this page held; that one is not lost.
    this.markers.clear(this.config?.attemptId)
    this.config = config
    this.browserRecovery = null
    this.browserRecoveryAttempted = false
    this.browserRecovered = false
    this.browserSteppedBack = false
    this.browserProgress = undefined
    this.browserPhase = 'idle'
    this.browserStatus = ''
    this.browserError = ''
    this.browserEngineBuild = ''
    this.browserLastStage = 'attempt'
    attemptVisibility.reset()
    this.launchKey++
    saveGreMatchConfig(config)
    this.store.clearSession('interrupted')
    this.dropEarlierEngine()
    this.notify()
    if (navigate) {
      reactNavigate(this.matchPath(config.gameType ?? this.inferGameType(config)))
    }
  }

  start(config: GreStartConfig, navigate = true): void {
    this.startBrowser(
      { ...config, gameType: config.gameType ?? this.inferGameType(config) },
      navigate,
    )
  }

  startBrowser(config: GreStartConfig, navigate = true): void {
    if (
      config.gameType !== 'constructed' &&
      config.gameType !== 'commander' &&
      config.gameType !== 'puzzle' &&
      config.gameType !== 'draft' &&
      config.gameType !== 'sealed'
    ) {
      throw new Error('Unsupported browser game type')
    }
    // A puzzle is not a game with a deck: someone who came for one has yet to meet Play.
    if (config.gameType !== 'puzzle') {
      markPlayed()
    }
    // A route that builds its own setup after a release reload (a challenge) starts the
    // restored game again: that start continues the reloaded attempt.
    const reloaded =
      this.reloadedStart != null &&
      this.config?.attemptId === this.reloadedStart.attemptId &&
      this.config.gameType === config.gameType &&
      this.config.challengeId === config.challengeId
        ? this.reloadedStart
        : null
    this.reloadedStart = null
    this.begin(
      {
        ...browserIdentity(config),
        ...(reloaded && this.config?.reloadStarted ? { reloadStarted: true } : {}),
      },
      navigate,
    )
    const context = this.browserContext()
    if (context) {
      this.browserTerminalAttemptId = ''
      if (reloaded) {
        trackBrowserLifecycle('retry', context, { reason: reloaded.reason, cold: true })
      } else {
        trackBrowserLifecycle('attempt', context, {
          cold: this.browserEngine == null,
          ...browserWarmupAnalytics(),
        })
      }
      this.armBrowserExit(context)
    }
  }

  /**
   * Checks a decklist in the engine the next browser match reuses, if that match wants the same
   * kind. An earlier engine stays with its game, so checks then share one of their own.
   */
  async checkDecklist(text: string, gameType: string | undefined, isImport: boolean) {
    const engine = this.earlierEngine
      ? (this.deckEngine ??= this.browserEngineFactory(() => {}, undefined, true))
      : (this.browserEngine ??= this.browserEngineFactory(
          this.onBrowserEvent,
          undefined,
          !this.copies(),
        ))
    try {
      return await engine.checkDecklist(text, gameType, isImport)
    } catch (error) {
      // A failed worker cannot host the next match; a running match reports its own failure.
      const idle = !['preparing', 'active', 'recovering'].includes(this.browserPhase)
      if (engine.diagnostics().failed && idle) {
        // The engine's own error event may have retired it already.
        this.browserEngine = this.browserEngine === engine ? null : this.browserEngine
        engine.dispose()
        void liveRelease.pageFailed()
      }
      if (this.deckEngine === engine && engine.diagnostics().failed) {
        this.dropDeckEngine()
      }
      throw error
    }
  }

  async connectBrowser(config: GreStartConfig, signal?: AbortSignal): Promise<string> {
    if (
      (this.browserPhase === 'recovering' || this.browserPhase === 'failed') &&
      config.attemptId === this.config?.attemptId
    ) {
      throw new DOMException('Browser match is not starting', 'AbortError')
    }
    if (config.attemptId && config.attemptId === this.streamedAttemptId) {
      // A remounted match view asks for the match it already runs; launching again would restart it.
      if (
        config.matchId &&
        (this.browserPhase === 'active' || this.browserPhase === 'left') &&
        this.store.currentMatchId === config.matchId
      ) {
        return config.matchId
      }
      // The attempt's match ended. Each launch streams its own replay journal, keyed by match id,
      // so start again under a new identity as Play again does; the match view launches it.
      await this.transition(true)
      throw new DOMException('Browser match start was superseded', 'AbortError')
    }
    if (
      config.execution !== 'browser' ||
      (config.gameType !== 'constructed' &&
        config.gameType !== 'commander' &&
        config.gameType !== 'puzzle' &&
        config.gameType !== 'draft' &&
        config.gameType !== 'sealed') ||
      !config.matchId ||
      !config.attemptId ||
      (config.gameType === 'puzzle'
        ? !config.challengeId || !config.puzzleText?.trim()
        : !config.seat1Deck?.trim() || !config.seat2Deck?.trim()) ||
      config.seed == null
    ) {
      throw new Error('Browser match configuration is incomplete')
    }
    stopCopyCheck('next-game')
    const generation = ++this.browserLaunchGeneration
    if (this.reloadedStart && config.attemptId === this.reloadedStart.attemptId) {
      const { reason } = this.reloadedStart
      this.reloadedStart = null
      const context = this.browserContext(config)
      if (context) {
        trackBrowserLifecycle('retry', context, { reason, cold: true })
        this.armBrowserExit(context)
      }
    }
    const launched = browserHealthGame(config)
    if (launched) {
      gameHealth.launching(launched)
    }
    this.browserProgress = undefined
    this.browserPhase = 'preparing'
    this.browserStartedAt = performance.now()
    this.browserStatus = config.autoRetry ? BROWSER_AUTO_RETRY_STATUS : ''
    this.browserError = ''
    this.notify()
    let engine: BrowserEngine | null = null
    const abort = () => {
      // Before the engine exists (during the release check) the launch owns nothing to dispose.
      if (
        this.browserLaunchGeneration !== generation ||
        (engine && this.browserEngine !== engine)
      ) {
        return
      }
      const context = this.browserContext(config)
      if (context && (this.browserPhase !== 'active' || !this.store.isBrowserBoardReady)) {
        this.trackBrowserCancellation(context, 'route-unmount')
      }
      if (launched) {
        gameHealth.left(launched)
      }
      // The match ends with the route; the next page load does not report it lost.
      this.markers.clear(config.attemptId)
      if (engine) {
        this.disposeBrowserEngine()
      }
      this.browserPhase = 'lost'
      this.browserStatus = ''
      this.notify()
    }
    try {
      signal?.throwIfAborted()
      signal?.addEventListener('abort', abort, { once: true })
      // A tab on an older release would ask for engine files the site may no longer serve; it
      // reloads onto the live release, and the reloaded page continues this start.
      const older = this.release.reloadBeforeStart(statsId(config))
      if (older !== false && (await older)) {
        signal?.throwIfAborted()
        if (this.browserLaunchGeneration !== generation) {
          throw new DOMException('Browser match start was superseded', 'AbortError')
        }
        // A tab that cannot save the resume starts where it is, as an unknown release does.
        if (this.reloadForRelease(config)) {
          throw new DOMException('Reloading onto the live release', 'AbortError')
        }
      }
      signal?.throwIfAborted()
      this.copied = this.copies(config)
      const plain = this.playsUncopied(config)
      // One a deck check or the last match left here may be of the other kind.
      if (this.browserEngine && !this.browserEngine.images !== plain) {
        this.browserEngine.dispose()
        this.browserEngine = null
      }
      try {
        engine =
          this.browserEngine ??
          (this.browserEngine = this.browserEngineFactory(this.onBrowserEvent, undefined, plain))
      } catch (error) {
        throw new BrowserEngineFailure(
          error instanceof Error ? error.message : String(error),
          {
            category: 'worker',
            operation: 'worker-create',
            kind: 'construction',
            lastStage: this.browserLastStage,
          },
          { cause: error },
        )
      }
      signal?.throwIfAborted()
      const connectedEngine = engine
      if (config.savedDecks || config.privateMatch) {
        await launch.checkBrowserSetup(connectedEngine, config)
        signal?.throwIfAborted()
      }
      gameHealth.engineAsked()
      const match = await connectedEngine.createMatch(...launch.browserLaunch(config))
      signal?.throwIfAborted()
      if (generation !== this.browserLaunchGeneration || this.browserEngine !== connectedEngine) {
        match.source.stop()
        throw new DOMException('Browser match start was superseded', 'AbortError')
      }
      const { reloadStarted: _reloadStarted, ...launched } = config
      const activeConfig = {
        ...launched,
        engineBuild: connectedEngine.releaseId,
      }
      if (this.config?.attemptId === config.attemptId) {
        this.config = activeConfig
        saveGreMatchConfig(activeConfig)
      }
      this.store.connectSource(match.source, {
        ...activeConfig,
        matchId: match.matchId,
        fetchCardMeta: (ids) => connectedEngine.fetchCardMeta(ids),
      })
      this.streamedAttemptId = activeConfig.attemptId!
      this.keepCopies(connectedEngine, match.source)
      this.watchBrowserProgress()
      this.browserProgress = undefined
      this.browserPhase = 'active'
      this.browserLastStage = 'match-started'
      this.browserStatus = ''
      const context = this.browserContext()
      if (context) {
        trackBrowserLifecycle('match-started', context, {
          durationMs: Math.max(0, Math.round(performance.now() - this.browserStartedAt)),
          ...browserWarmupAnalytics(),
        })
        this.markLiveMatch(context)
      }
      this.notify()
      return match.matchId
    } catch (error) {
      if (this.reloadingForRelease) {
        throw new DOMException('Reloading onto the live release', 'AbortError')
      }
      if (
        (error instanceof BrowserDeckRejected || error instanceof launch.PositionRejected) &&
        generation === this.browserLaunchGeneration &&
        !signal?.aborted
      ) {
        this.rejectBrowserStart()
      } else if (generation === this.browserLaunchGeneration && !signal?.aborted) {
        await this.failBrowser(error, {
          category: 'runtime',
          operation: 'start',
          kind: 'unexpected',
          lastStage: this.browserLastStage,
        })
      }
      if (this.reloadingForRelease) {
        // Failing the start moved it onto the live release.
        throw new DOMException('Reloading onto the live release', 'AbortError')
      }
      if (this.restartOf(config)) {
        // The attempt restarts on a fresh engine; that launch owns the match view now.
        throw new DOMException('Browser match start is retrying', 'AbortError')
      }
      throw error
    } finally {
      signal?.removeEventListener('abort', abort)
    }
  }

  private onBrowserEvent = (event: BrowserEngineEvent): void => {
    if (event.event === 'command-start') {
      this.markers.noteChanged()
      return
    }
    if (event.event === 'reply') {
      // Replies reach this callback before the worker host marks the command finished.
      queueMicrotask(this.markers.noteChanged)
    }
    gameHealth.engineEvent(event)
    const recovery = this.browserRecoveryClock
    if (recovery && (event.event === 'module-verified' || event.event === 'module-compiling')) {
      // A slow compile (up to ENGINE_RUNTIME.moduleCompileLimitMs) pushes the recovery's
      // deadline back by the time it took, so recovery keeps its budget for the rest.
      const now = performance.now()
      if (recovery.compileFrom != null) {
        recovery.deadlineAt += now - recovery.compileFrom
        recovery.arm()
      }
      recovery.compileFrom = now
    }
    if (event.event === 'error') {
      // A rebuild reports its engine's failure itself: as a failed recovery, or a resume that ends.
      if (!this.browserRecoveryController) {
        void this.failBrowser(event.data)
      }
      return
    }
    if (event.event === 'ai-timeout') {
      // The worker names the match the engine was running, also while `start` runs. An expiry
      // from a match this attempt replaced, still running until its `close`, is not counted.
      // Recovery replays decisions already made, and their expiries were already counted.
      const matchId = isRecord(event.data) ? event.data['matchId'] : undefined
      if (
        this.browserPhase !== 'recovering' &&
        typeof matchId === 'string' &&
        matchId === this.config?.matchId
      ) {
        this.store.recordAiTimeout(matchId)
      }
      return
    }
    if (event.event === 'contained-fault') {
      this.containedFaults.receive(event.data)
      return
    }
    if (event.event === 'ai-cut') {
      // A replay's cuts are the recorded ones and come back with its collector.
      const matchId = isRecord(event.data) ? event.data['matchId'] : undefined
      const ordinal = isRecord(event.data) ? event.data['ordinal'] : undefined
      if (
        this.browserPhase !== 'recovering' &&
        typeof matchId === 'string' &&
        matchId === this.config?.matchId &&
        typeof ordinal === 'number' &&
        Number.isSafeInteger(ordinal)
      ) {
        this.store.recordAiCut(matchId, ordinal)
      }
      return
    }
    if (event.event === 'busy') {
      // The engine is inside a long step; the board waits for it like the engine host does.
      this.browserWatchdog?.busy()
      return
    }
    if (event.event === 'busy-wait') {
      const durationMs = isRecord(event.data) ? Number(event.data['durationMs']) : NaN
      const context = this.browserContext()
      if (context && Number.isSafeInteger(durationMs)) {
        const { permanents, tokens } = this.store.currentBoardWeight()
        trackBrowserLifecycle('busy-wait', context, { durationMs, permanents, tokens })
      }
      return
    }
    if (event.event === 'closed' && this.browserPhase === 'active' && !this.store.gameOver) {
      void this.failBrowser('The local engine stopped unexpectedly.', {
        category: 'worker',
        operation: 'match',
        kind: 'closed',
        lastStage: this.browserLastStage,
      })
      return
    } else if (this.browserPhase === 'preparing' || this.browserPhase === 'recovering') {
      if (event.event === 'module-compiling' || event.event === 'asset-retry') {
        this.browserProgress = undefined
        this.browserStatus =
          event.event === 'module-compiling'
            ? 'Preparing the rules engine… This can take a few minutes on this device.'
            : 'Connection interrupted, downloading again…'
      } else if (LOADING_STAGES.has(event.event)) {
        this.browserProgress = undefined
        this.browserStatus =
          this.config?.autoRetry && this.browserPhase === 'preparing'
            ? BROWSER_AUTO_RETRY_STATUS
            : this.retryingCrash
              ? CRASH_RETRY_STATUS
              : ''
      }
      if (
        event.event === 'module-progress' &&
        typeof event.data === 'object' &&
        event.data !== null &&
        'loadedBytes' in event.data &&
        'totalBytes' in event.data &&
        typeof event.data.loadedBytes === 'number' &&
        typeof event.data.totalBytes === 'number'
      ) {
        this.browserProgress = {
          kind: 'rules',
          done: event.data.loadedBytes,
          total: event.data.totalBytes,
        }
        this.browserStatus = ''
      }
      if (
        event.event === 'release-ready' &&
        typeof event.data === 'object' &&
        event.data !== null &&
        'releaseId' in event.data &&
        typeof event.data.releaseId === 'string' &&
        this.config?.execution === 'browser'
      ) {
        this.browserEngineBuild = event.data.releaseId
      }
      const stage =
        event.event === 'worker-online'
          ? 'worker-online'
          : event.event === 'initializing'
            ? 'initializing'
            : event.event === 'runtime-ready'
              ? 'runtime-ready'
              : event.event === 'facade-ready'
                ? 'engine-ready'
                : event.event === 'initialized'
                  ? 'catalog-ready'
                  : null
      const context = this.browserContext()
      if (stage && context) {
        this.browserLastStage = stage
        const compileMs =
          stage === 'runtime-ready' && typeof event.data === 'object' && event.data !== null
            ? (event.data as { compileMs?: unknown }).compileMs
            : undefined
        trackBrowserLifecycle(stage, context, {
          durationMs: Math.max(0, Math.round(performance.now() - this.browserStartedAt)),
          ...(Number.isSafeInteger(compileMs) ? { compileMs: compileMs as number } : {}),
          // The warmup is of today's files.
          ...(this.earlierEngine ? {} : browserWarmupAnalytics()),
        })
      }
    }
    this.notify()
  }

  private watchBrowserProgress(): void {
    this.browserWatchdog?.stop()
    this.browserWatchdog = new BrowserProgressWatchdog(
      () => ({
        matchId: this.store.currentMatchId,
        gameStateId: this.store.gameStateId,
        gameOver: this.store.gameOver,
        prompt: this.store.prompt != null,
        canPass: this.store.canPass,
        legalActionCount: this.store.legalActions.length,
      }),
      (listener) => this.store.subscribe(listener),
      () =>
        void this.failBrowser('The local engine stopped making progress.', {
          category: 'progress',
          operation: 'progress',
          kind: 'timeout',
          lastStage: this.browserLastStage,
        }),
    )
    this.browserWatchdog.start()
  }

  async recoverBrowser(): Promise<boolean> {
    const journal = this.browserRecovery
    const previous = this.config
    if (!journal || !previous || this.browserPhase !== 'failed') {
      return false
    }
    this.browserRecovery = null
    this.crashRetry = false
    this.browserRecoveryAttempted = true
    this.browserRecovered = false
    this.browserSteppedBack = false
    const config = {
      ...browserIdentity(previous),
      engineBuild: previous.engineBuild,
      replayAttemptId: previous.replayAttemptId ?? previous.attemptId,
    }
    this.config = config
    this.browserStatus = ''
    const context = this.browserContext()
    if (context) {
      this.browserTerminalAttemptId = ''
      trackBrowserLifecycle('retry', context, { reason: 'recovery', cold: true })
      trackGameRecovery('started', context)
    }
    const outcome = await this.rebuildBrowser(config, () => journalPlan(journal), { previous })
    if (outcome === 'superseded') {
      return false
    }
    if (outcome === 'rebuilt') {
      this.browserRecovered = true
      const context = this.browserContext()
      if (context) {
        trackGameRecovery(
          'succeeded',
          context,
          performance.now() - this.browserStartedAt,
          undefined,
          this.browserReplayMs,
        )
      }
      this.notify()
      return true
    }
    // Nothing is stored under the recovery's own match id: reports name the game that stopped.
    this.config = { ...config, matchId: previous.matchId }
    await this.failBrowser(outcome.error, outcome.diagnostic)
    return false
  }

  /**
   * Resumes the match this browser saved: straight in on a reloaded match page (`reload`), or
   * when the player takes the offer elsewhere (`offer`). A match that cannot resume ends on the
   * start screen.
   */
  async resumeSaved(saved: SavedMatch, via: 'reload' | 'offer'): Promise<boolean> {
    return this.resumeMatch(saved, via)
  }

  private async resumeMatch(
    saved: SavedMatch,
    via: 'reload' | 'offer',
    unplayed = false,
  ): Promise<boolean> {
    const config: GreStartConfig = saved.config
    const context = this.browserContext(config)
    this.crashRetry = false
    if (via === 'offer') {
      this.begin(config, false)
    }
    this.config = config
    saveGreMatchConfig(config)
    this.browserStatus = ''
    // The match view waits for a match being rebuilt; an idle one would start it anew.
    this.browserProgress = undefined
    this.browserPhase = 'recovering'
    this.browserStartedAt = performance.now()
    this.notify()
    if (via === 'offer') {
      this.reopenings.allowOne(saved.config.matchId)
      if (config.challengeId && config.returnPath !== '/challenges') {
        reactNavigate(`/challenge/${config.challengeId}`, false, { resumePuzzle: true })
      } else {
        reactNavigate(this.matchPath(this.configGameType(config) ?? 'constructed'))
      }
    }
    const short = !!this.saved && (await isSaveShort(this.saved, saved.attemptId))
    if (
      via === 'offer' &&
      (await this.release.reloadBeforeStart(statsId(config))) &&
      this.config === config &&
      this.release.reload()
    ) {
      return false
    }
    if (this.config !== config) {
      return false
    }
    const { matchId } = saved.config
    const unfinished = this.reopenings.takeUnfinished(matchId)
    const size = savedMatchSize(saved)
    const detail = {
      via,
      ...(unplayed && { unplayed }),
      ...size,
      ageMs: Date.now() - saved.savedAt,
      reopened: this.reopenings.times(matchId),
      ...((unfinished && !unfinished.left) || this.markers.pageDied(saved.attemptId)
        ? { pageDied: true as const }
        : {}),
    }
    if (context && unfinished && !unplayed) {
      const { attemptId, step, inputsDone } = unfinished
      trackResume(
        'unfinished',
        { ...context, attemptId },
        {
          ...size,
          via: unfinished.via,
          reopened: detail.reopened - 1,
          reason: unfinished.left ? 'page-left' : 'page-died',
          gate: unfinished.gate ?? {},
          step,
          inputsDone,
        },
      )
    }
    // Each try may kill the page again, so after two in a row the player decides.
    if (
      via === 'reload' &&
      detail.ageMs <= SAVED_MATCH_TTL_MS &&
      this.reopenings.stopped(matchId)
    ) {
      return this.endResume(config, 'retries-stopped', detail)
    }
    if (context && !unplayed) {
      this.browserTerminalAttemptId = ''
      trackBrowserLifecycle('retry', context, { reason: 'resume', cold: true })
      trackResume('started', context, detail)
    }
    if (detail.ageMs > SAVED_MATCH_TTL_MS) {
      return this.endResume(config, 'expired', detail)
    }
    const trial =
      this.crossBuildResume && isCrossBuildSolo(saved) ? new ResumeTrial(saved) : undefined
    this.copied = this.copies(config)
    const endReopening = this.reopenings.start(
      matchId,
      saved.attemptId,
      via,
      copiesGate(statsId(config)),
    )
    const outcome = await this.rebuildBrowser(config, this.savedPlans(saved), {
      saved,
      trial,
    })
    if (outcome === 'superseded') {
      endReopening('left')
      return false
    }
    if (outcome === 'rebuilt') {
      endReopening('resumed')
      this.browserSteppedBack = short
      if (context && !unplayed) {
        const destination = this.browserContext()
        trackResume(
          'resumed',
          destination ? { ...destination, attemptId: context.attemptId } : context,
          {
            ...detail,
            ...(trial?.selected ? { crossBuild: true } : {}),
            ...this.replayEngine,
            durationMs: performance.now() - this.browserStartedAt,
            replayMs: this.browserReplayMs,
            ...this.resumeProgress(),
          },
        )
      }
      this.notify()
      return true
    }
    if (context && outcome.error instanceof BrowserEngineFailure) {
      // An engine crash is reported as every other one is, with its diagnostic.
      this.reportFailure(outcome.error, outcome.diagnostic, context, this.store.reportingContext())
    }
    return this.endResume(
      config,
      launch.resumeFailureReason(outcome.diagnostic),
      {
        ...detail,
        ...endReopening('failed'),
        ...this.resumeProgress(),
        sequence: outcome.diagnostic.recoverySequence,
        decision: outcome.diagnostic.recoveryDecision,
        ...(trial?.selected ? { crossBuild: true } : {}),
        ...this.replayEngine,
      },
      outcome.error,
      outcome.committed?.attemptId ?? saved.attemptId,
      trial?.destination ?? this.browserEngine?.releaseId,
    )
  }

  /** Lets the saved match go: the player leaves it, as Leave would. */
  async declineSaved(saved: SavedMatch): Promise<void> {
    const context = this.browserContext(saved.config)
    if (context) {
      trackResume('declined', context, {
        via: 'offer',
        turn: saved.turn,
        ageMs: Date.now() - saved.savedAt,
      })
      trackBrowserLifecycle('left', context, {})
    }
    this.markers.clear(saved.attemptId)
    if (this.saved) {
      await retireSavedMatch(this.saved, saved.attemptId)
    }
  }

  /** The player sees the offer of `saved`. */
  offerShown(saved: SavedMatch): void {
    const context = this.browserContext(saved.config)
    if (context) {
      trackResume('offered', context, {
        via: 'offer',
        turn: saved.turn,
        ageMs: Date.now() - saved.savedAt,
      })
    }
  }

  resumeOffer(): Promise<SavedResumeOffer | null> {
    return loadSavedResumeOffer(
      this.saved,
      this.config?.attemptId,
      this.markers,
      async (engineBuild) => (await this.releases.releaseFor(engineBuild)).releaseId,
    )
  }

  /** A reloaded match page resumes its saved match, or ends on the start screen. */
  private async resumeReloaded(config: GreStartConfig): Promise<void> {
    const reload = await this.release.reloadBeforeStart(statsId(config))
    if (
      !this.stillOnResumePage(config) ||
      (reload && (this.release.reloading || this.release.reload()))
    ) {
      return
    }
    let saved: SavedMatch | null = null
    let reason: GameResumeReason = 'not-saved'
    try {
      saved = this.saved && (await readSavedMatch(this.saved))
    } catch {
      reason = 'load-failed'
    }
    const matching = saved?.attemptId === config.attemptId ? saved : null
    const empty = matching && (await isHandshakeOnly(matching))
    if (!this.stillOnResumePage(config)) {
      return
    }
    if (matching) {
      await this.resumeMatch(matching, 'reload', empty === true)
    } else if (this.release.mayReadSaveFrom?.(config.frontendBuild) === false) {
      this.returnFromResume(config, false)
    } else {
      await this.endResume(config, reason, { via: 'reload' }, undefined, config.attemptId)
    }
  }

  private stillOnResumePage(config: GreStartConfig): boolean {
    if (this.config !== config) {
      return false
    }
    if (this.onMatchPage(config)) {
      return true
    }
    this.clear('interrupted')
    return false
  }

  private async endResume(
    config: GreStartConfig,
    reason: GameResumeReason,
    detail: Parameters<typeof trackGameResume>[2] & { unplayed?: boolean },
    error?: unknown,
    attemptId = config.attemptId,
    engine?: string,
  ): Promise<false> {
    if (detail.unplayed) {
      if (this.config === config) {
        this.returnFromResume(config, false)
      }
      return false
    }
    const context = this.browserContext(config)
    if (context) {
      trackResume('failed', context, {
        ...detail,
        reason,
        durationMs: performance.now() - this.browserStartedAt,
        ...(error instanceof Error ? { error: error.name } : {}),
      })
      this.markBrowserTerminal(context)
    }
    if (reason === 'expired' && attemptId) {
      await this.saved?.remove(attemptId).catch(() => {})
    }
    if (this.config === config) {
      rememberResumeFailure(attemptId, reason, engine, detail.ownEngine === 'protocol-differs')
      this.returnFromResume(config, reason === 'expired' || reason === 'not-saved')
    }
    return false
  }

  private returnFromResume(config: GreStartConfig, unavailable: boolean): void {
    this.clear('interrupted')
    const setupPath = this.returnAfterResume(config)
    if (unavailable && globalThis.location?.pathname !== setupPath.split('?')[0]) {
      savePreviousGameNotice('unavailable')
    }
    reactNavigate(setupPath, true)
  }

  private resumeProgress() {
    const moves = this.replayMoves
    return {
      ...attemptVisibility.snapshot(),
      inputsDone: moves?.done ?? 0,
      inputsTotal: moves?.total,
      ...(moves?.lastAt != null ? { sinceMoveMs: performance.now() - moves.lastAt } : {}),
    }
  }

  /**
   * Starts `config`'s game on a fresh engine and replays the plan into it. `rebuilt` leaves the
   * match active; a failure comes back for the caller to report.
   */
  private async rebuildBrowser(
    config: GreStartConfig,
    /** `whole` asks for one that replays every input, after a copied engine did not do. */
    makePlan: (signal: AbortSignal, whole?: boolean) => Promise<ReplayPlan>,
    {
      saved,
      trial,
      previous,
    }: { saved?: SavedMatch; trial?: ResumeTrial; previous?: GreStartConfig },
  ): Promise<
    | 'rebuilt'
    | 'superseded'
    | {
        error: unknown
        diagnostic: BrowserFailureDiagnostic
        committed?: GreStartConfig
      }
  > {
    const recoveringAttempt = previous?.attemptId
    this.replayMoves = undefined
    this.browserProgress = undefined
    this.browserPhase = 'recovering'
    this.browserError = ''
    this.browserStartedAt = performance.now()
    this.browserLastStage = 'attempt'
    attemptVisibility.reset()
    const startContext = this.browserContext()
    if (startContext) {
      this.armBrowserExit(startContext)
    }
    const controller = new AbortController()
    this.browserRecoveryController = controller
    let timeout: ReturnType<typeof setTimeout> | undefined
    const clock = {
      deadlineAt: performance.now() + BROWSER_RECOVERY_TIMEOUT_MS,
      compileFrom: null as number | null,
      abort: () => controller.abort(new Error('Recovery took too long.')),
      arm: () => {
        clearTimeout(timeout)
        timeout = setTimeout(clock.abort, Math.max(0, clock.deadlineAt - performance.now()))
      },
    }
    clock.arm()
    this.browserRecoveryClock = clock
    stopCopyCheck('next-game')
    const generation = ++this.browserLaunchGeneration
    this.notify()
    let step: 'start' | 'replay' | 'save' = 'start'
    let promoting = false
    let promotionSignal: AbortSignal | undefined
    let committedConfig: typeof config | undefined
    let saveError: string | undefined
    try {
      let engine =
        this.recoveryEngine ??
        this.browserEngineFactory(
          this.onBrowserEvent,
          () => this.releases.releaseFor(config.engineBuild),
          this.playsUncopied(config),
        )
      this.recoveryEngine = null
      // The failed engine, or one a deck check left on the page, would sit idle beside it.
      this.browserEngine?.dispose()
      this.browserEngine = engine
      // Until it is known to be today's.
      this.earlierEngine = true
      controller.signal.addEventListener(
        'abort',
        () => {
          // During promotion, let IndexedDB tell us whether abort or commit won before
          // retiring the destination worker. Leave still explicitly disposes it.
          if (!promoting) {
            engine.dispose()
          }
        },
        { once: true },
      )
      engine = await this.withoutForeignProtocol(engine, config.engineBuild, controller.signal)
      const trialPlan = trial
        ? await trial.plan(
            async () => (await this.releases.releaseFor(config.engineBuild)).releaseId,
            this.saved,
            controller.signal,
            () => {
              if (this.browserRecoveryClock === clock) {
                this.browserRecoveryClock = null
              }
              clock.deadlineAt = this.browserStartedAt + CROSS_BUILD_RESUME_MS
              if (clock.deadlineAt > performance.now()) {
                clock.arm()
              } else {
                clock.abort()
              }
            },
            () => this.markers.runningElsewhere(trial.saved.attemptId),
          )
        : undefined
      // The plan comes first: the match starts with the recorded AI cuts.
      const signal = controller.signal
      const plan = trialPlan ?? (await untilAborted(makePlan(signal), signal))
      this.replayMoves = { done: 0, total: replayMoveCount(plan) }
      const prior =
        recoveringAttempt && this.saved
          ? await untilAborted(
              this.store.saver
                .settled()
                .then(() => readSavedMatch(this.saved!))
                .catch((error: unknown) => {
                  saveError = error instanceof Error ? error.name : 'unknown'
                  return null
                }),
              signal,
            )
          : null
      const original = saved ?? (prior?.attemptId === recoveringAttempt ? prior : null)
      controller.signal.throwIfAborted()
      let replayFrom = 0
      const rebuild = async (plan: ReplayPlan, signal: AbortSignal) => {
        const match = await untilAborted(
          plan.copy
            ? engine.restoreMatch(config.matchId!, plan.copy.engine, plan.aiCuts)
            : engine.createMatch(...launch.browserLaunch(config, plan.aiCuts)),
          signal,
        )
        const active = {
          ...config,
          matchId: match.matchId,
          attemptId: saved ? crypto.randomUUID() : config.attemptId!,
          ...(saved ? { replayAttemptId: config.replayAttemptId ?? saved.attemptId } : {}),
          ...(trialPlan ? { engineBuild: engine.releaseId, frontendBuild: ANALYTICS_RELEASE } : {}),
        }
        step = 'replay'
        this.reopenings.reached(step)
        replayFrom = performance.now()
        const recovered = await untilAborted(
          replayBrowserMatch(engine, match, active, plan, signal, (done, total) => {
            signal.throwIfAborted()
            const now = performance.now()
            // A delayed timer must not let a late reply revive an expired attempt.
            if (now >= clock.deadlineAt) {
              clock.abort()
              return
            }
            clock.deadlineAt =
              now + (trialPlan ? CROSS_BUILD_RESUME_MS : BROWSER_RECOVERY_TIMEOUT_MS)
            clock.arm()
            this.replayMoves = { done, total, lastAt: now }
            this.browserProgress = { kind: 'moves', done, total }
            this.reopenings.reached('replay', done)
            this.browserStatus = ''
            this.notify()
          }),
          signal,
        )
        return { match, active, recovered }
      }
      let rebuilt: Awaited<ReturnType<typeof rebuild>>
      const copyClock = plan.copy && AbortSignal.timeout(COPY_RESUME_MS)
      try {
        rebuilt = await rebuild(plan, copyClock ? AbortSignal.any([signal, copyClock]) : signal)
      } catch (error) {
        if (
          !plan.copy ||
          signal.aborted ||
          generation !== this.browserLaunchGeneration ||
          this.config !== config
        ) {
          throw error
        }
        // The copy did not carry the match on. Its inputs do, in an engine it never touched and that
        // cannot fail over another: the rest of the match has no copies.
        const { recoveryReason } = launch.rebuildFailure(error, this.browserLastStage, step)
        Object.assign(
          this.replayEngine,
          copyClock?.aborted
            ? { engineCopy: 'timeout' }
            : step === 'start'
              ? { engineCopy: 'load-failed' }
              : { engineCopy: 'replay-failed', copyReason: recoveryReason },
        )
        endCopies(statsId(config)!, 'return-failed')
        engine.dispose()
        engine = this.browserEngineFactory(
          this.onBrowserEvent,
          () => this.releases.releaseFor(config.engineBuild),
          true,
        )
        this.browserEngine = engine
        step = 'start'
        const whole = await untilAborted(makePlan(signal, true), signal)
        this.replayMoves = { done: 0, total: replayMoveCount(whole) }
        rebuilt = await rebuild(whole, signal)
      }
      const { match, active, recovered } = rebuilt
      if (trialPlan && performance.now() >= clock.deadlineAt) {
        clock.abort()
      }
      controller.signal.throwIfAborted()
      if (generation !== this.browserLaunchGeneration || this.config !== config) {
        return 'superseded'
      }
      this.browserReplayMs = performance.now() - replayFrom
      let rebuiltSave: RebuiltSave | undefined = recoveringAttempt
        ? { priorAttempt: recoveringAttempt }
        : undefined
      if (original && this.saved) {
        step = 'save'
        this.reopenings.reached(step)
        const workerStopped = () =>
          engine.failureCause() ??
          new BrowserRecoveryError('The replayed match closed.', 'replayed-match-closed')
        if (match.source.interrupted.aborted || !match.source.isOpen) {
          throw workerStopped()
        }
        promotionSignal = AbortSignal.any([controller.signal, match.source.interrupted])
        promoting = true
        try {
          rebuiltSave = await commitRebuiltSave(
            this.saved,
            active,
            recovered,
            original,
            promotionSignal,
          )
        } catch (error) {
          if (match.source.interrupted.aborted && error === match.source.interrupted.reason) {
            throw workerStopped()
          }
          if (!recoveringAttempt || promotionSignal.aborted) {
            throw error
          }
          saveError = error instanceof Error ? error.name : 'unknown'
        } finally {
          promoting = false
        }
        // A delayed completion callback does not change a committed transaction into a timeout.
        if (rebuiltSave && 'meta' in rebuiltSave) {
          committedConfig = active
        }
        clearTimeout(timeout)
        if (generation !== this.browserLaunchGeneration || this.config !== config) {
          return 'superseded'
        }
        if (match.source.interrupted.aborted || !match.source.isOpen) {
          throw workerStopped()
        }
      }
      this.browserLastStage = 'match-started'
      const context = this.browserContext(active)
      if (context) {
        trackBrowserLifecycle('match-started', context, {
          durationMs: Math.max(0, Math.round(performance.now() - this.browserStartedAt)),
          ...(this.crashRetry ? { reason: 'crash' } : {}),
        })
      }
      this.store.connectSource(
        match.source,
        {
          ...active,
          fetchCardMeta: (ids) => engine.fetchCardMeta(ids),
        },
        {
          ...recovered,
          ...(rebuiltSave ? { saved: rebuiltSave } : {}),
          continued: this.crashRetry,
        },
      )
      if (saveError && context) {
        trackResume('save-failed', context, { reason: 'save-failed', error: saveError })
      }
      this.config = active
      if (this.store.gameOver) {
        clearGreMatchConfig()
      } else {
        // A reload may return to the older durable attempt while this one plays unsaved.
        const unsaved = previous && saveError ? previous : undefined
        saveGreMatchConfig(unsaved ?? active)
        if (unsaved?.attemptId && this.saved) {
          void markSaveShort(this.saved, unsaved.attemptId)
        }
        if (context) {
          this.markLiveMatch(context)
          this.armBrowserExit(context)
        }
      }
      this.streamedAttemptId = active.attemptId!
      if (!this.store.gameOver) {
        this.keepCopies(engine, match.source, true)
      }
      this.watchBrowserProgress()
      this.browserProgress = undefined
      this.browserPhase = 'active'
      this.browserStatus = ''
      return 'rebuilt'
    } catch (error) {
      if (error instanceof BrowserEngineFailure && error === this.browserEngine?.failureCause()) {
        // Report the engine's failure only once its runtime diagnostic is attached.
        await this.browserEngine.failureCaptured()
      }
      if (generation !== this.browserLaunchGeneration || this.config !== config) {
        return 'superseded'
      }
      const aborted =
        controller.signal.aborted &&
        !committedConfig &&
        (!promotionSignal || promotionSignal.reason === controller.signal.reason)
      return {
        error: aborted ? controller.signal.reason : error,
        committed: committedConfig,
        diagnostic: launch.rebuildFailure(
          error,
          this.browserLastStage,
          aborted ? 'timeout' : step,
          trial?.selected === true,
        ),
      }
    } finally {
      clearTimeout(timeout)
      if (this.browserRecoveryClock === clock) {
        this.browserRecoveryClock = null
      }
      if (this.browserRecoveryController === controller) {
        this.browserRecoveryController = null
      }
    }
  }

  /** Nobody keeps a copy of this match, or one of it already went wrong. */
  private playsUncopied(config: GreStartConfig): boolean {
    const { matchId, attemptId } = config
    return (
      !this.copied ||
      !attemptId ||
      copiesOver(statsId(config)) ||
      (!!matchId && this.reopenings.failed(matchId))
    )
  }

  private keepCopies(engine: BrowserEngine, source: BrowserMatch['source'], rebuilt = false): void {
    if (engine.images) {
      const config = this.config
      this.store.saver.copyWith(
        () => engine.copyMatch(source),
        rebuilt,
        // Not for a page that was told to stop copying while it played.
        (copy, aiCuts) =>
          config?.matchId && this.copies()
            ? void checkLastCopy({
                config,
                matchId: config.matchId,
                copy,
                end: engine.stand(source),
                aiCuts,
                open: () =>
                  this.browserEngineFactory(
                    () => {},
                    () => this.releases.releaseFor(engine.releaseId),
                  ),
              })
            : undefined,
      )
    } else if (this.copied) {
      const game = this.config && statsId(this.config)
      if (game) {
        countCopiesOver(game)
      }
    }
  }

  /**
   * From the save's engine copy when it has one, and `whole` from its inputs alone. So does the
   * resume after a failed one: the copy may be what the page could not hold.
   */
  private savedPlans(saved: SavedMatch) {
    return async (signal: AbortSignal, whole = false) => {
      if (whole || !this.saved || !this.copied || this.replayEngine.replayEngine === 'new') {
        return savedPlan(saved, signal)
      }
      const copy = this.browserEngine?.images ? await savedCopy(this.saved, saved) : 'after-failure'
      const refused = typeof copy === 'string'
      this.replayEngine.engineCopy = refused ? copy : 'used'
      this.replayEngine.copyCutShort = copyCutShort(statsId(saved.config))
      return savedPlan(saved, signal, refused ? undefined : copy)
    }
  }

  /**
   * `engine`, unless it is an earlier release's that speaks another protocol than this page: only
   * its worker can tell, before it downloads the rest. Then today's.
   */
  private async withoutForeignProtocol(
    engine: BrowserEngine,
    engineBuild: string | undefined,
    signal: AbortSignal,
  ): Promise<BrowserEngine> {
    this.replayEngine = {}
    if (!engineBuild) {
      return engine
    }
    const live = await untilAborted(this.releases.releaseFor(undefined), signal)
    const own = await untilAborted(this.releases.releaseFor(engineBuild), signal)
    const lost = () => {
      const ownEngine = this.releases.lossOf(engineBuild)
      this.replayEngine = { replayEngine: 'new', ...(ownEngine ? { ownEngine } : {}) }
    }
    if (own.releaseId !== engineBuild) {
      lost()
      this.earlierEngine = false
      return engine
    }
    this.replayEngine = { replayEngine: own.releaseId === live.releaseId ? 'same' : 'earlier' }
    if (own.releaseId === live.releaseId) {
      this.earlierEngine = false
      return engine
    }
    try {
      await untilAborted(engine.catalogVersion(), signal)
      return engine
    } catch (error) {
      if (!(error instanceof BrowserEngineFailure) || error.diagnostic.kind !== 'stale-page') {
        throw error
      }
    }
    this.releases.refuse(engineBuild)
    lost()
    engine.dispose()
    this.earlierEngine = false
    return (this.browserEngine = this.browserEngineFactory(
      this.onBrowserEvent,
      undefined,
      !engine.images,
    ))
  }

  async browserAdvice(seat = 1): Promise<unknown> {
    if (!this.browserEngine || this.browserPhase !== 'active') {
      throw new Error('No active browser game')
    }
    return this.browserEngine.advice(seat)
  }

  async browserDiagnostics(): Promise<unknown> {
    if (!this.browserEngine) {
      throw new Error('No browser engine')
    }
    return {
      seed: this.config?.seed,
      worker: this.browserEngine.diagnostics(),
      memory: await this.browserEngine.memory(),
    }
  }

  recordMatchId(matchId: string): void {
    if (!this.config || !matchId || this.config.matchId === matchId) {
      return
    }
    this.config = { ...this.config, matchId }
    saveGreMatchConfig(this.config)
    this.notify()
  }

  /**
   * The player's reload of a page the live engine refused: the reloaded page continues the start.
   * Unguarded, since the player asked; the automatic reload already ran or could not.
   */
  reloadOutdatedPage(): void {
    if (this.config?.attemptId) {
      saveGreMatchConfig(this.config)
      saveReleaseResume(this.config.attemptId)
    }
    this.release.reload(true)
  }

  playAgain(): Promise<boolean> {
    return this.transition(!this.config?.courseEvent || !this.store.gameOver)
  }
  leave(destination?: 'result'): Promise<boolean> {
    return this.transition(false, destination === 'result')
  }

  private transition(restart: boolean, showResult = false): Promise<boolean> {
    if (this.transitionPromise) {
      return this.transitionPromise
    }
    const previous = this.config
    if (restart && !previous) {
      return Promise.resolve(false)
    }
    const transition = this.finish(
      previous,
      restart,
      showResult && this.canShowLeaveResult(previous),
    )
    this.transitionPromise = transition
    const settled = () => {
      if (this.transitionPromise === transition) {
        this.transitionPromise = null
      }
    }
    void transition.then(settled, settled)
    return transition
  }

  private canShowLeaveResult(config: GreStartConfig | null): boolean {
    const gameType = this.configGameType(config)
    return (
      config?.execution === 'browser' &&
      !config.privateMatch &&
      !config.courseEvent &&
      gameType !== 'puzzle' &&
      gameType !== 'draft' &&
      gameType !== 'sealed' &&
      this.browserPhase === 'active' &&
      !this.store.connectionClose &&
      !this.browserEngine?.diagnostics().failed &&
      this.store.isBrowserBoardReady &&
      !this.store.gameOver
    )
  }

  private async finish(
    previous: GreStartConfig | null,
    restart: boolean,
    showResult: boolean,
  ): Promise<boolean> {
    if (previous && this.browserPhase !== 'left') {
      await this.retireCurrentMatch(previous, !restart)
    }
    if (this.config !== previous) {
      return false
    }
    if (showResult) {
      // The board and replay stay available, but the match has already been retired as left.
      this.browserPhase = 'left'
      this.notify()
    } else if (restart && previous) {
      const { matchId: _matchId, attemptId: _attemptId, seed: _seed, ...restartConfig } = previous
      const config =
        previous.execution === 'browser' ? browserIdentity(restartConfig) : restartConfig
      this.store.clearSession()
      this.config = config
      this.browserRecovery = null
      this.dropRecoveryEngine()
      this.browserRecoveryAttempted = false
      this.browserRecovered = false
      this.browserSteppedBack = false
      this.browserProgress = undefined
      this.browserPhase = 'idle'
      this.browserStatus = ''
      this.browserError = ''
      attemptVisibility.reset()
      this.launchKey++
      this.dropEarlierEngine()
      saveGreMatchConfig(config)
      if (config.execution === 'browser') {
        const context = this.browserContext()
        if (context) {
          this.browserTerminalAttemptId = ''
          trackBrowserLifecycle('retry', context, { cold: this.browserEngine == null })
          this.armBrowserExit(context)
        }
      }
      this.notify()
    } else {
      const interrupted = this.browserPhase === 'recovering' || this.browserPhase === 'failed'
      const setupPath = previous ? this.returnAfterResume(previous) : this.setupPath(undefined)
      this.clear()
      reactNavigate(setupPath, interrupted)
    }
    return true
  }

  reload(): GreStartConfig | null {
    this.config = loadGreMatchConfig()
    if (this.config?.execution === 'browser' && this.config.matchId) {
      this.browserPhase = 'lost'
    }
    this.notify()
    return this.config
  }

  clear(reason?: 'interrupted'): void {
    this.markers.clear(this.config?.attemptId)
    this.disarmBrowserExit()
    this.disposeBrowserEngine()
    this.store.clearSession(reason)
    this.config = null
    this.browserRecovery = null
    this.browserRecovered = false
    this.browserSteppedBack = false
    this.browserProgress = undefined
    this.browserPhase = 'idle'
    this.browserStatus = ''
    this.browserError = ''
    this.browserEngineBuild = ''
    clearGreMatchConfig()
    this.notify()
  }

  private async retireCurrentMatch(config: GreStartConfig, trackLeave = false): Promise<void> {
    this.markers.clear(config.attemptId)
    if (config.execution === 'browser') {
      const context = this.browserContext(config)
      const game = browserHealthGame(config)
      if (game && trackLeave) {
        gameHealth.left(game)
        // Only the health count: a real concession would wait for an engine that may be stuck.
        if (
          this.browserPhase === 'active' &&
          !this.browserEngine?.diagnostics().failed &&
          this.store.isBrowserBoardReady &&
          !this.store.gameOver
        ) {
          gameHealth.ended(game, 'conceded', this.store.turnNumber, this.store.matchWaits)
        }
      }
      if (context && trackLeave) {
        if (this.browserPhase === 'preparing' || this.browserPhase === 'recovering') {
          this.trackBrowserCancellation(context, 'leave')
        } else if (this.markBrowserTerminal(context)) {
          trackBrowserLifecycle(
            'left',
            context,
            this.store.isBrowserBoardReady && !this.store.gameOver
              ? { ...this.store.matchExitState(), board: this.store.matchBoardWeight }
              : {},
          )
        }
      }
      this.store.disconnect(trackLeave && this.browserPhase === 'active' ? 'left' : 'interrupted')
      if (trackLeave || this.browserPhase === 'recovering') {
        this.disposeBrowserEngine()
      }
      return
    }
  }

  private disposeBrowserEngine(): void {
    this.browserRecoveryController?.abort(new DOMException('Recovery was cancelled', 'AbortError'))
    this.browserLaunchGeneration++
    this.browserWatchdog?.stop()
    this.browserWatchdog = null
    this.browserEngine?.dispose()
    this.browserEngine = null
    if (this.earlierEngine) {
      this.earlierEngine = false
      this.browserEngineBuild = ''
    }
    this.dropRecoveryEngine()
    this.dropDeckEngine()
  }

  private dropDeckEngine(): void {
    this.deckEngine?.dispose()
    this.deckEngine = null
  }

  /** A new game runs on today's engine, also after a game that finished on an earlier one. */
  private dropEarlierEngine(): void {
    if (this.earlierEngine) {
      this.disposeBrowserEngine()
    }
  }

  /** A game that does not recover runs its own engine; the one warmed for Recover would sit idle beside it. */
  private dropRecoveryEngine(): void {
    this.recoveryEngine?.dispose()
    this.recoveryEngine = null
  }

  /**
   * Starts the engine Recover game will need while the player reads the stopped panel, so a
   * recovery waits only for the replay. Its events reach the session once recovery adopts it.
   */
  private warmRecoveryEngine(): void {
    if (!this.browserRecovery || this.recoveryEngine) {
      return
    }
    try {
      let engine: BrowserEngine | null = null
      const engineBuild = this.config?.engineBuild
      engine = this.browserEngineFactory(
        (event) => {
          if (engine && this.browserEngine === engine) {
            this.onBrowserEvent(event)
          }
        },
        () => this.releases.releaseFor(engineBuild),
        !!this.config && this.playsUncopied(this.config),
      )
      this.recoveryEngine = engine
      void engine.catalogVersion().catch(() => {})
    } catch {
      // Recover game starts its own engine.
    }
  }

  /**
   * A start refused before play (an unplayable deck) ends the attempt without a crash report;
   * any engine stays reusable.
   */
  private rejectBrowserStart(): void {
    this.trackStartRefused('deck-rejected')
    this.browserProgress = undefined
    this.browserPhase = 'idle'
    this.browserStatus = ''
    this.notify()
  }

  /**
   * Ends a start in a tab on an older release and reloads the tab. No game exists yet; the
   * reloaded page restores the saved setup under a new attempt and starts it (constructor).
   * False, with nothing changed, when the tab cannot remember the start across the reload.
   */
  /** `refused`: the live engine refused this page, rather than `/version.json` naming another release. */
  private reloadForRelease(config: GreStartConfig, refused = false): boolean {
    if (!saveReleaseResume(config.attemptId!)) {
      return false
    }
    if (!this.release.reload()) {
      takeReleaseResume()
      return false
    }
    this.reloadingForRelease = true
    // The reload navigates once this task ends, so the event and status still go out.
    this.trackStartRefused('stale-release', config, refused ? 'stale-page' : undefined)
    this.browserProgress = undefined
    this.browserStatus = 'Forge Web was updated. Reloading to start your game…'
    this.notify()
    return true
  }

  private trackStartRefused(
    reason: 'deck-rejected' | 'stale-release',
    config?: GreStartConfig,
    kind?: 'stale-page',
  ): void {
    const context = this.browserContext(config)
    const first = !context || this.markBrowserTerminal(context)
    if (context && first) {
      trackBrowserLifecycle('failed', context, {
        reason,
        operation: 'start',
        lastStage: this.browserLastStage,
        ...(kind && { kind }),
      })
    }
    const game = browserHealthGame(config ?? this.config)
    if (game && first) {
      gameHealth.refused(game, reason)
    }
  }

  private async failBrowser(error: unknown, fallback?: BrowserFailureDiagnostic): Promise<void> {
    if (
      this.browserPhase === 'active' &&
      !this.store.gameOver &&
      !this.browserRecoveryAttempted &&
      this.config?.execution === 'browser'
    ) {
      const journal = this.store.browserReplaySnapshot()
      // A match that failed before the player's first decision recovers as its first request.
      this.browserRecovery =
        journal?.context?.engineBuild && !journal.status?.truncated ? journal : null
    }
    const message = error instanceof Error ? error.message : String(error)
    const failure =
      error instanceof BrowserEngineFailure
        ? error.diagnostic
        : (fallback ?? {
            category: 'worker',
            operation: 'worker-load',
            kind: 'unexpected',
            lastStage: this.browserLastStage,
          })
    // Only the failing attempt's own match counts, including expiries while `start` ran. "Recover
    // game" has none of its own; a crash retry carries on the match that counted them.
    const aiTimeouts =
      this.browserPhase === 'recovering' && !this.crashRetry
        ? 0
        : this.store.aiTimeoutsIn(this.config?.matchId ?? '')
    const diagnostic: BrowserFailureDiagnostic =
      aiTimeouts > 0 ? { ...failure, aiTimeouts } : failure
    if (
      this.browserEngine &&
      !this.browserEngine.diagnostics().failed &&
      !this.browserEngine.diagnostics().disposed
    ) {
      this.browserWatchdog?.stop()
      await this.browserEngine.terminateWithFailure(error, diagnostic)
      return
    }
    // The live release's engine refused this page (its release check failed, timed out or was
    // skipped): the start reloads onto the live release, once, and continues there.
    if (
      this.browserPhase === 'preparing' &&
      diagnostic.kind === 'stale-page' &&
      this.config?.execution === 'browser' &&
      this.reloadForRelease(this.config, true)
    ) {
      this.disposeBrowserEngine()
      return
    }
    const context = this.browserContext()
    if (
      this.browserPhase === 'preparing' &&
      this.config?.execution === 'browser' &&
      !this.config.autoRetry &&
      startAutoRetryable(diagnostic)
    ) {
      this.autoRetryStart(error, diagnostic, context)
      return
    }
    if (
      this.browserPhase === 'active' &&
      !this.store.gameOver &&
      this.saved &&
      !this.config?.privateMatch &&
      launch.engineDied(diagnostic) &&
      (await this.retryCrash(error, diagnostic))
    ) {
      return
    }
    const replayContext = this.store.reportingContext()
    // Retire streaming before its final failure upload so teardown cannot replace the reason.
    this.store.disconnect('interrupted')
    const first = !context || this.markBrowserTerminal(context)
    if (context && first) {
      if (this.browserPhase === 'recovering' && !this.crashRetry) {
        trackGameRecovery(
          'failed',
          context,
          performance.now() - this.browserStartedAt,
          diagnostic.recoveryReason,
          undefined,
          diagnostic.recoverySequence,
          diagnostic.recoveryDecision,
        )
      }
      trackBrowserLifecycle('failed', context, this.failureLifecycleDetail(error, diagnostic))
      if (diagnostic.snapshot) {
        this.store.retainBrowserFailure(diagnostic.snapshot)
      }
      this.reportFailure(
        error instanceof Error ? error : new Error(message),
        diagnostic,
        context,
        replayContext,
      )
      void this.uploadBrowserReplay(diagnostic.category)
    }
    const game = browserHealthGame(this.config)
    if (game && first) {
      gameHealth.failed(game, diagnostic.category)
    }
    this.browserPhase = 'failed'
    this.browserError = playerFailureText(message)
    this.browserStatus = ''
    this.disposeBrowserEngine()
    this.warmRecoveryEngine()
    this.notify()
  }

  private failureLifecycleDetail(error: unknown, diagnostic: BrowserFailureDiagnostic) {
    const { exceptionClass, crash } = browserFailureDetails(error)
    return {
      reason: diagnostic.category,
      operation: diagnostic.operation,
      kind: diagnostic.kind,
      lastStage: diagnostic.lastStage,
      commandPhase: diagnostic.commandPhase,
      commandDeadline: diagnostic.commandDeadline,
      downloadedBytes: diagnostic.downloadedBytes,
      downloadIdleMs: diagnostic.downloadIdleMs,
      queueDurationMs: diagnostic.queueDurationMs,
      timerLatenessMs: diagnostic.timerLatenessMs,
      heartbeatState: diagnostic.heartbeatState,
      exception: exceptionClass,
      crash,
      aiTimeouts: diagnostic.aiTimeouts,
      ...attemptVisibility.snapshot(),
      ...(START_OPERATIONS.has(diagnostic.operation)
        ? { failedStage: startStage(diagnostic) }
        : {}),
      recoveryReason: diagnostic.recoveryReason,
      // Only the live match's own board: a start or recovery has not folded one yet.
      ...(this.browserPhase === 'active' && this.store.isBrowserBoardReady
        ? { board: this.store.matchBoardWeight }
        : {}),
    }
  }

  /**
   * The automatic restart that replaced this start, once its first try failed; the caller that
   * launched the start launches it. Null when the start was not replaced.
   */
  restartOf(config: GreStartConfig): GreStartConfig | null {
    return !config.autoRetry && this.config?.autoRetry && this.config.attemptId === config.attemptId
      ? this.config
      : null
  }

  /**
   * Restarts a failed start once on a fresh worker and module before the player sees it. The
   * first failure is reported as `auto-retry`, not `failed`; the restart keeps the attempt.
   */
  private autoRetryStart(
    error: unknown,
    diagnostic: BrowserFailureDiagnostic,
    context: BrowserAnalyticsContext | null,
  ): void {
    if (context) {
      trackBrowserLifecycle('auto-retry', context, this.failureLifecycleDetail(error, diagnostic))
      this.reportFailure(
        error instanceof Error ? error : new Error(String(error)),
        diagnostic,
        context,
        this.store.reportingContext(),
      )
    }
    const game = browserHealthGame(this.config)
    if (game) {
      gameHealth.retrying(game, diagnostic.category)
    }
    this.store.disconnect()
    this.disposeBrowserEngine()
    const config = { ...this.config!, autoRetry: true }
    this.config = config
    saveGreMatchConfig(config)
    this.browserLastStage = 'attempt'
    this.browserEngineBuild = ''
    this.browserProgress = undefined
    this.browserStatus = BROWSER_AUTO_RETRY_STATUS
    const restart = this.browserContext()
    if (restart) {
      // Leaving the page during the restart cancels the restart, under its own context.
      this.armBrowserExit(restart)
    }
    this.launchKey++
    this.notify()
  }

  private get retryingCrash(): boolean {
    return this.crashRetry && this.browserPhase === 'recovering'
  }

  /**
   * Carries a match whose engine died on in a fresh worker, once per answer, before the player
   * sees the stopped panel: the save replays through the last answer. False leaves the crash to
   * the caller; a failed retry ends on the panel, with the save and Recover game kept.
   */
  private async retryCrash(error: unknown, diagnostic: BrowserFailureDiagnostic): Promise<boolean> {
    const config = this.config
    const generation = this.browserLaunchGeneration
    if (this.crashClaimed === generation) {
      // The dead engine failed again while the save is being claimed.
      return true
    }
    this.crashClaimed = generation
    const context = this.browserContext()
    const reporting = this.store.reportingContext()
    const report = () => {
      if (context) {
        const crash = error instanceof Error ? error : new Error(String(error))
        this.reportFailure(crash, diagnostic, context, reporting)
      }
    }
    const game = context && browserHealthGame(config)
    const lost = () => {
      if (game) {
        gameHealth.failed(game, diagnostic.category)
      }
    }
    if (game) {
      gameHealth.retrying(game, diagnostic.category)
    }
    this.browserWatchdog?.stop()
    const saved = await untilAborted(
      this.store.saver.claimCrashRetry(),
      AbortSignal.timeout(CRASH_CLAIM_MS),
    ).catch(() => null)
    if (!config || this.config !== config || generation !== this.browserLaunchGeneration) {
      // The player left first; the crash still happened.
      report()
      lost()
      return true
    }
    if (!saved) {
      return false
    }
    if (context) {
      trackBrowserLifecycle('auto-retry', context, this.failureLifecycleDetail(error, diagnostic))
    }
    this.store.disconnect('interrupted')
    const { matchId } = saved.config
    const detail = {
      via: 'crash' as const,
      ...savedMatchSize(saved),
      reopened: this.reopenings.times(matchId),
    }
    if (context) {
      if (diagnostic.snapshot) {
        this.store.retainBrowserFailure(diagnostic.snapshot)
      }
      report()
      void this.uploadBrowserReplay(diagnostic.category)
      trackResume('started', context, detail)
    }
    this.crashRetry = true
    this.browserStatus = CRASH_RETRY_STATUS
    const endReopening = this.reopenings.start(
      matchId,
      saved.attemptId,
      'crash',
      copiesGate(statsId(config)),
    )
    const outcome = await this.rebuildBrowser(config, this.savedPlans(saved), {
      saved,
    })
    if (outcome === 'superseded') {
      endReopening('left')
      lost()
      return true
    }
    const reached = endReopening(outcome === 'rebuilt' ? 'resumed' : 'failed')
    const durationMs = performance.now() - this.browserStartedAt
    if (outcome === 'rebuilt') {
      this.markers.clear(config.attemptId)
      this.browserRecovery = null
      if (context) {
        trackResume('resumed', context, {
          ...detail,
          ...this.replayEngine,
          durationMs,
          replayMs: this.browserReplayMs,
          ...this.resumeProgress(),
        })
      }
      this.notify()
      return true
    }
    if (context) {
      trackResume('failed', context, {
        ...detail,
        ...this.replayEngine,
        ...reached,
        ...this.resumeProgress(),
        durationMs,
        reason: launch.resumeFailureReason(outcome.diagnostic),
        sequence: outcome.diagnostic.recoverySequence,
        decision: outcome.diagnostic.recoveryDecision,
        ...(outcome.error instanceof Error ? { error: outcome.error.name } : {}),
      })
    }
    await this.failBrowser(outcome.error, outcome.diagnostic)
    if (outcome.committed && this.config === config) {
      // The save already belongs to the rebuilt attempt; Recover and a reload look for that one.
      this.config = outcome.committed
      // Its failure is already reported, so leaving the panel is not a second end.
      this.browserTerminalAttemptId = outcome.committed.attemptId ?? ''
      saveGreMatchConfig(outcome.committed)
      this.notify()
    }
    return true
  }

  async uploadBrowserReplay(reason: string): Promise<boolean> {
    if (this.config?.challengeId && this.config.execution === 'browser') {
      return false
    }
    return this.store.uploadBrowserReplay(reason)
  }

  private browserContext(config = this.config): BrowserAnalyticsContext | null {
    return browserContext(config, this.browserEngineBuild)
  }

  /**
   * Ends the pending attempt of a browser that cannot run the engine, which never starts one, so
   * the funnel does not read it as a player who left during the download.
   */
  rejectUnsupportedBrowser(): void {
    const context = this.browserContext()
    const first = !context || this.markBrowserTerminal(context)
    if (context && first) {
      trackBrowserLifecycle('failed', context, { reason: 'unsupported' })
    }
    const game = browserHealthGame(this.config)
    if (game && first) {
      gameHealth.refused(game, 'unsupported')
    }
  }

  private armBrowserExit(context: BrowserAnalyticsContext): void {
    this.disarmBrowserExit()
    const handler = () => {
      if (this.config?.attemptId !== context.attemptId) {
        return
      }
      if (this.browserPhase !== 'active' || !this.store.isBrowserBoardReady) {
        this.trackBrowserCancellation(context, 'page-exit')
      } else {
        this.trackPageExit(context, 'pagehide')
      }
    }
    this.browserExitHandler = handler
    globalThis.addEventListener?.('pagehide', handler, { once: true })
    // A frozen page may be discarded without another word; a thaw says it came back.
    const lifecycle = (stage: 'page-freeze' | 'page-resume') => () => {
      if (this.config?.attemptId === context.attemptId && this.browserPhase === 'active') {
        trackBrowserLifecycle(stage, context, {})
      }
    }
    const onFreeze = lifecycle('page-freeze')
    const onResume = lifecycle('page-resume')
    globalThis.document?.addEventListener('freeze', onFreeze)
    globalThis.document?.addEventListener('resume', onResume)
    this.stopFreezeListeners = () => {
      globalThis.document?.removeEventListener('freeze', onFreeze)
      globalThis.document?.removeEventListener('resume', onResume)
    }
    // A phone can kill a backgrounded tab without `pagehide`; hiding is the last word it gets.
    this.stopHiddenExit = attemptVisibility.onHidden(() => {
      if (
        this.config?.attemptId === context.attemptId &&
        this.browserPhase === 'active' &&
        this.store.isBrowserBoardReady
      ) {
        this.trackPageExit(context, 'hidden')
      }
    })
  }

  /**
   * A live match's page closes or hides. Not terminal: the player can return, a reload can
   * recover the match, and the next load reports `lost`.
   */
  private trackPageExit(context: BrowserAnalyticsContext, via: 'pagehide' | 'hidden'): void {
    if (this.store.gameOver) {
      return
    }
    if (this.pageExits.matchId !== context.matchId) {
      this.pageExits = { matchId: context.matchId, hidden: 0, pagehide: false }
    }
    // The close is the last word, so tab switching never uses up its event.
    if (
      via === 'pagehide' ? this.pageExits.pagehide : this.pageExits.hidden >= HIDDEN_EXITS_PER_MATCH
    ) {
      return
    }
    if (via === 'pagehide') {
      this.pageExits.pagehide = true
    } else {
      this.pageExits.hidden += 1
    }
    const state = this.store.matchExitState()
    trackBrowserLifecycle('page-exit', context, {
      via,
      ...state,
      ...this.matchNoteFacts(state),
      board: this.store.matchBoardWeight,
      ...this.markers.pageFacts(),
    })
  }

  private disarmBrowserExit(): void {
    if (this.browserExitHandler) {
      globalThis.removeEventListener?.('pagehide', this.browserExitHandler)
      this.browserExitHandler = null
    }
    this.stopHiddenExit?.()
    this.stopHiddenExit = null
    this.stopFreezeListeners?.()
    this.stopFreezeListeners = null
  }

  private markBrowserTerminal(context: BrowserAnalyticsContext): boolean {
    this.markers.clear(context.attemptId)
    if (this.browserTerminalAttemptId === context.attemptId) {
      return false
    }
    this.browserTerminalAttemptId = context.attemptId
    this.disarmBrowserExit()
    return true
  }

  /** The attempt's match is live: a page load that finds its marker reports it `lost`. */
  private markLiveMatch(context: BrowserAnalyticsContext): void {
    this.markers.set(
      {
        attemptId: context.attemptId,
        matchId: context.matchId,
        ...(context.statsId ? { statsId: context.statsId } : {}),
        gameType: context.gameType,
        format: context.format,
        ...(context.engineBuild ? { engineBuild: context.engineBuild } : {}),
        ...(context.frontendBuild ? { frontendBuild: context.frontendBuild } : {}),
        ...(context.deckId ? { deckId: context.deckId } : {}),
        ...featureGates.forGame(context.statsId).message(),
      },
      {
        read: () => this.matchNoteFacts(),
        subscribe: (listener) => this.store.watchMatchNote(listener),
      },
    )
  }

  private matchNoteFacts(
    state: MatchExitState | undefined = this.store.isBrowserBoardReady && !this.store.gameOver
      ? this.store.matchExitState()
      : undefined,
  ): MatchNoteFacts {
    const active = this.browserEngine?.activeOperation?.() ?? 'none'
    const workingOn = MATCH_ENGINE_WORK.find((operation) => operation === active) ?? 'other'
    if (!state) {
      return { workingOn }
    }
    const { turn, waitingOn, idleMs } = state
    return {
      turn,
      waitingOn,
      workingOn,
      idleMs,
      permanents: this.store.matchPermanents,
      peakPermanents: this.store.matchBoardWeight?.peakPermanents,
    }
  }

  private trackBrowserCancellation(context: BrowserAnalyticsContext, reason: string): void {
    gameHealth.left(context)
    if (this.markBrowserTerminal(context)) {
      if (this.browserPhase === 'recovering' && !this.crashRetry) {
        trackGameRecovery('cancelled', context, performance.now() - this.browserStartedAt)
      }
      trackBrowserLifecycle('cancelled', context, { reason })
    }
  }

  canResumeRoute(
    matchId: string | undefined,
    config: GreStartConfig | null = this.config,
  ): boolean {
    if (!matchId || !config) {
      return false
    }
    return matchId === this.configGameType(config)
  }

  /** The page shows `config`'s match: its match route, or its puzzle. */
  private onMatchPage(config: GreStartConfig): boolean {
    const path = globalThis.location?.pathname ?? ''
    return (
      path === this.matchPath(this.configGameType(config) ?? 'constructed') ||
      (!!config.challengeId && path === `/challenge/${config.challengeId}`)
    )
  }

  setupPath(matchId: string | undefined): string {
    if (matchId === 'draft' || matchId === 'sealed') {
      return `/play/limited?mode=${matchId}`
    }
    return '/play/game'
  }

  private returnAfterResume(config: GreStartConfig): string {
    const { returnPath, gameType } = config
    const limited = gameType === 'draft' || gameType === 'sealed'
    return returnPath &&
      !returnPath.startsWith('/challenge/') &&
      !(limited && returnPath === '/play/limited')
      ? returnPath
      : this.setupPath(this.configGameType(config))
  }

  private matchPath(gameType: GreGameType): string {
    return `/match/${gameType}`
  }

  private inferGameType(config: GreStartConfig): GreGameType {
    if (config.challengeId) {
      return 'puzzle'
    }
    return 'constructed'
  }

  private configGameType(config: GreStartConfig | null): GreGameType | undefined {
    if (!config) {
      return undefined
    }
    return config.gameType ?? this.inferGameType(config)
  }
}

export const greSession = new GreSessionStore()

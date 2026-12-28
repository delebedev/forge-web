import {
  clearGreMatchConfig,
  loadGreMatchConfig,
  saveGreMatchConfig,
  savePreviousGameNotice,
  saveReleaseResume,
  takeReleaseResume,
} from './gre-match'
import { isRecord } from '@engine/state/gre-records'
import { ContainedFaultReporter } from './contained-faults'
import {
  BrowserDeckRejected,
  BrowserEngine,
  BrowserEngineFailure,
} from '@engine/worker/browser-engine'
import { beforeRuntimeReady, startStage } from '@engine/worker/browser-runtime'
import {
  BrowserRecoveryError,
  journalPlan,
  replayBrowserMatch,
  type ReplayPlan,
} from '../worker/browser-match-recovery'
import {
  SAVED_MATCH_TTL_MS,
  SavedMatchReplaced,
  savedMatches,
  savedPlan,
  type SavedMatch,
  type SavedMatchStorage,
} from './saved-match'
import type { TranscriptBundle } from '@engine/replay/gre-transcript'
import { browserWarmupState, getBrowserRelease } from '../worker/browser-release'
import type { BrowserEngineEvent } from '../worker/browser-match-source'
import { BrowserProgressWatchdog } from '../worker/browser-progress-watchdog'
import { greStore, type GreStore } from './gre-store'
import { liveMatchMarkers, type LiveMatchMarkers } from './browser-match-marker'
import { browserContext } from './browser-context'
import { attemptVisibility } from './page-visibility'
import { reactNavigate } from '@shared/router'
import {
  ANALYTICS_RELEASE,
  trackBrowserLifecycle,
  trackGameRecovery,
  trackGameResume,
  type GameResumeReason,
  type BrowserAnalyticsContext,
  type BrowserFailureDiagnostic,
  type BrowserFailureStage,
} from '@shared/observability/analytics'
import { reportBrowserFailure } from '@shared/observability/reporting'
import { browserFailureDetails } from '@shared/observability/browser-failure-details'
import { liveRelease } from '@shared/release/live-release'
import { markPlayed } from '@shared/home'
import type { GreGameType, GreStartConfig } from './start'
import {
  CROSS_BUILD_RESUME_MS,
  ResumeTrial,
  crossBuildResumeEnabled,
  isCrossBuildSolo,
} from './cross-build-resume'
import { browserLaunch, checkSavedDecks } from './browser-launch'

/** At most this many `hidden` page exits per match, so switching tabs cannot flood analytics. */
const HIDDEN_EXITS_PER_MATCH = 5

/** React reads this store through `snapshot()`/`subscribe()`. */
export interface GreSessionSnapshot {
  config: GreStartConfig | null
  launchKey: number
  browserPhase: 'idle' | 'preparing' | 'active' | 'recovering' | 'failed' | 'lost'
  browserStatus: string
  browserProgress?: { kind: 'rules' | 'moves'; done: number; total: number } | undefined
  browserError: string
  browserRecoveryAvailable: boolean
  browserRecovered: boolean
  /** The one recovery attempt for this game ran and did not restore it. */
  browserRecoveryFailed: boolean
}

type BrowserEngineFactory = (onEvent: (event: BrowserEngineEvent) => void) => BrowserEngine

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

/** Startup progress copy per worker event. */
export const BROWSER_STATUS: Record<string, string> = {
  'engine-created': 'Starting the local engine…',
  'engine-recycled': 'Restarting the local engine…',
  initializing: 'Downloading the rules engine…',
  'release-ready': 'Release files verified',
  'module-verified': 'Preparing the rules engine…',
  // Sent every 10 s while the browser compiles the engine, so only a slow compile shows it.
  'module-compiling': 'Preparing the rules engine… This can take a few minutes on this device.',
  'runtime-ready': 'Loading game rules…',
  'facade-ready': 'Rules engine ready',
  'catalog-download-start': 'Downloading card data…',
  'asset-retry': 'Connection interrupted, downloading again…',
  'catalog-assets-ready': 'Installing the card catalog…',
  initialized: 'Card catalog ready',
  started: 'Opening the battlefield…',
}
const BROWSER_RECOVERY_TIMEOUT_MS = 240_000
const BROWSER_AUTO_RETRY_STATUS = 'Starting again with a fresh engine…'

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

/** Moves a start in a tab on an older release onto the live release, before it asks for engine files. */
type ReleaseGate = {
  reloadBeforeStart(onto?: string): Promise<boolean> | boolean
  reload(asked?: boolean): boolean
}

export class GreSessionStore {
  config: GreStartConfig | null

  private launchKey = 0
  private transitionPromise: Promise<boolean> | null = null
  private subscribers = new Set<() => void>()
  private browserEngine: BrowserEngine | null = null
  /** The engine Recover game will use, loading while the stopped panel shows. */
  private recoveryEngine: BrowserEngine | null = null
  private browserWatchdog: BrowserProgressWatchdog | null = null
  private readonly containedFaults = new ContainedFaultReporter()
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
  /** The attempt that continues, after a reload, a start whose game did not exist yet. */
  private reloadedStart: { attemptId: string; reason: 'release-reload' | 'reload' } | null = null
  private readonly browserEngineFactory: BrowserEngineFactory
  private readonly store: GreStore
  private readonly reportFailure: typeof reportBrowserFailure
  private readonly markers: LiveMatchMarkers
  private readonly release: ReleaseGate
  private readonly saved: SavedMatchStorage | null
  private readonly crossBuildResume: boolean
  private readonly browserReleaseId: () => Promise<string>

  constructor(
    config: GreStartConfig | null | undefined = undefined,
    browserEngineFactory: BrowserEngineFactory = (onEvent) => new BrowserEngine(onEvent),
    {
      store = greStore,
      reportFailure = reportBrowserFailure,
      markers = liveMatchMarkers,
      release = liveRelease,
      saved = typeof indexedDB === 'undefined' ? null : savedMatches,
      crossBuildResume = crossBuildResumeEnabled(
        import.meta.env.PROD,
        import.meta.env['VITE_CROSS_BUILD_SOLO_RESUME'],
      ),
      browserReleaseId = async () => (await getBrowserRelease()).releaseId,
    }: {
      store?: GreStore
      reportFailure?: typeof reportBrowserFailure
      markers?: LiveMatchMarkers
      release?: ReleaseGate
      /** The match saved for resuming; none when the browser has no IndexedDB. */
      saved?: SavedMatchStorage | null
      crossBuildResume?: boolean
      browserReleaseId?: () => Promise<string>
    } = {},
  ) {
    this.store = store
    this.reportFailure = reportFailure
    this.markers = markers
    this.release = release
    this.saved = saved
    this.crossBuildResume = crossBuildResume
    this.browserReleaseId = browserReleaseId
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
    this.browserProgress = undefined
    this.browserPhase = 'idle'
    this.browserStatus = ''
    this.browserError = ''
    this.browserEngineBuild = ''
    this.browserLastStage = 'attempt'
    attemptVisibility.reset()
    this.launchKey++
    saveGreMatchConfig(config)
    this.store.clearSession()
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
    // A new game replaces the match this browser saved.
    void this.saved?.remove().catch(() => {})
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

  /** Checks a decklist in the engine the next browser match reuses. */
  async checkDecklist(text: string, gameType: string | undefined, isImport: boolean) {
    const engine = (this.browserEngine ??= this.browserEngineFactory(this.onBrowserEvent))
    try {
      return await engine.checkDecklist(text, gameType, isImport)
    } catch (error) {
      // A failed worker cannot host the next match; a running match reports its own failure.
      const idle = !['preparing', 'active', 'recovering'].includes(this.browserPhase)
      if (this.browserEngine === engine && engine.diagnostics().failed && idle) {
        this.browserEngine = null
        engine.dispose()
      }
      throw error
    }
  }

  async connectBrowser(config: GreStartConfig, signal?: AbortSignal): Promise<string> {
    if (this.browserPhase === 'recovering' && config.attemptId === this.config?.attemptId) {
      // A resume or recovery is rebuilding this match; the match view waits for it.
      throw new DOMException('Browser match is being rebuilt', 'AbortError')
    }
    if (config.attemptId && config.attemptId === this.streamedAttemptId) {
      // A remounted match view asks for the match it already runs; launching again would restart it.
      if (
        config.matchId &&
        this.browserPhase === 'active' &&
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
    this.browserProgress = undefined
    this.browserPhase = 'preparing'
    this.browserStartedAt = performance.now()
    this.browserStatus = config.autoRetry
      ? BROWSER_AUTO_RETRY_STATUS
      : 'Preparing the local engine…'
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
      const older = this.release.reloadBeforeStart()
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
      try {
        engine =
          this.browserEngine ??
          (this.browserEngine = this.browserEngineFactory(this.onBrowserEvent))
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
      if (config.savedDecks) {
        await checkSavedDecks(connectedEngine, config)
        signal?.throwIfAborted()
      }
      const match = await connectedEngine.createMatch(...browserLaunch(config))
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
      this.watchBrowserProgress()
      this.browserProgress = undefined
      this.browserPhase = 'active'
      this.browserLastStage = 'match-started'
      this.browserStatus = 'Local game started'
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
        error instanceof BrowserDeckRejected &&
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
      if (BROWSER_STATUS[event.event]) {
        this.browserProgress = undefined
        this.browserStatus = BROWSER_STATUS[event.event]!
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
        this.browserStatus = `Loading game rules · ${Math.round(event.data.loadedBytes / 1_048_576)} of ${Math.round(event.data.totalBytes / 1_048_576)} MB`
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
          ...browserWarmupAnalytics(),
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
    this.browserRecoveryAttempted = true
    this.browserRecovered = false
    // The same match on the same build. The tab holds it only once it plays again: until then a
    // reload has nothing to come back to.
    const config = { ...browserIdentity(previous), engineBuild: previous.engineBuild }
    this.config = config
    this.browserStatus = 'Replaying your moves…'
    const context = this.browserContext()
    if (context) {
      this.browserTerminalAttemptId = ''
      trackBrowserLifecycle('retry', context, { reason: 'recovery', cold: true })
      trackGameRecovery('started', context)
    }
    const outcome = await this.rebuildBrowser(config, () => journalPlan(journal))
    if (outcome === 'superseded') {
      return false
    }
    if (outcome === 'rebuilt') {
      saveGreMatchConfig(config)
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
    await this.failBrowser(outcome.error, outcome.diagnostic)
    return false
  }

  /**
   * Resumes the match this browser saved: straight in on a reloaded match page (`reload`), or
   * when the player takes the offer elsewhere (`offer`). A match that cannot resume ends on the
   * start screen.
   */
  async resumeSaved(saved: SavedMatch, via: 'reload' | 'offer'): Promise<boolean> {
    const config: GreStartConfig = saved.config
    const context = this.browserContext(config)
    if (via === 'offer') {
      this.begin(config, false)
    }
    this.config = config
    saveGreMatchConfig(config)
    this.browserStatus = 'Resuming your game…'
    // The match view waits for a match being rebuilt; an idle one would start it anew.
    this.browserProgress = undefined
    this.browserPhase = 'recovering'
    this.browserStartedAt = performance.now()
    this.notify()
    if (via === 'offer') {
      reactNavigate(
        config.challengeId
          ? `/challenge/${config.challengeId}`
          : this.matchPath(this.configGameType(config) ?? 'constructed'),
      )
    }
    if (await this.reloadForResume(saved)) {
      return false
    }
    const detail = {
      via,
      inputs: saved.inputs.length,
      turn: saved.turn,
      ageMs: Date.now() - saved.savedAt,
    }
    if (context) {
      this.browserTerminalAttemptId = ''
      trackBrowserLifecycle('retry', context, { reason: 'resume', cold: true })
      trackGameResume('started', context, detail)
    }
    if (detail.ageMs > SAVED_MATCH_TTL_MS) {
      return this.endResume(config, 'expired', detail)
    }
    const trial =
      this.crossBuildResume && isCrossBuildSolo(saved) ? new ResumeTrial(saved) : undefined
    const outcome = await this.rebuildBrowser(config, () => savedPlan(saved), trial)
    if (outcome === 'superseded') {
      return false
    }
    if (outcome === 'rebuilt') {
      if (context) {
        const destination = trial?.selected && this.browserContext()
        trackGameResume(
          'resumed',
          destination ? { ...destination, attemptId: context.attemptId } : context,
          {
            ...detail,
            ...(trial?.selected ? { crossBuild: true } : {}),
            durationMs: performance.now() - this.browserStartedAt,
            replayMs: this.browserReplayMs,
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
    const reason =
      outcome.diagnostic.recoveryReason ??
      (outcome.diagnostic.kind === 'timeout' ? 'replay-timeout' : 'engine-failed')
    return this.endResume(
      config,
      reason,
      { ...detail, ...(trial?.selected ? { crossBuild: true } : {}) },
      outcome.error,
      (trial != null && trial.selected !== false) ||
        (reason === 'engine-changed' && isCrossBuildSolo(saved)),
    )
  }

  /**
   * Reloads a page of another release onto the live one when that is the release that saved the
   * match: a browser can bring an old page back from its cache, and its code rebuilds a different
   * board from the same inputs. The save and the tab's config stay as they are, so the reloaded
   * match page resumes. True when this page no longer resumes the match.
   */
  private async reloadForResume({ config, savedBy }: SavedMatch): Promise<boolean> {
    // Saves from before `savedBy` name the release the match started on.
    const release = savedBy ?? config.frontendBuild
    if (!release || release === ANALYTICS_RELEASE) {
      return false
    }
    const reload = await this.release.reloadBeforeStart(release)
    return this.config !== config || (reload && this.release.reload())
  }

  /** Lets the saved match go: the player leaves it, as Leave would. */
  async declineSaved(saved: SavedMatch): Promise<void> {
    const context = this.browserContext(saved.config)
    if (context) {
      trackGameResume('declined', context, {
        via: 'offer',
        turn: saved.turn,
        ageMs: Date.now() - saved.savedAt,
      })
      trackBrowserLifecycle('left', context, {})
    }
    this.markers.clear(saved.attemptId)
    await this.saved?.remove(saved.attemptId).catch(() => {})
  }

  /** The player sees the offer of `saved`. */
  offerShown(saved: SavedMatch): void {
    const context = this.browserContext(saved.config)
    if (context) {
      trackGameResume('offered', context, {
        via: 'offer',
        turn: saved.turn,
        ageMs: Date.now() - saved.savedAt,
      })
    }
  }

  /** The saved match this browser can resume, when the page is not already playing it. */
  async resumableMatch(): Promise<SavedMatch | null> {
    const saved = await this.saved?.load().catch(() => null)
    if (!saved || saved.attemptId === this.config?.attemptId) {
      return null
    }
    if (Date.now() - saved.savedAt > SAVED_MATCH_TTL_MS) {
      await this.saved?.remove(saved.attemptId).catch(() => {})
      return null
    }
    // A match another tab is still playing is not offered here.
    return (await this.markers.runningElsewhere(saved.attemptId)) ? null : saved
  }

  /** A reloaded match page resumes its saved match, or ends on the start screen. */
  private async resumeReloaded(config: GreStartConfig): Promise<void> {
    let saved: SavedMatch | null = null
    let reason: GameResumeReason = 'not-saved'
    try {
      saved = (await this.saved?.load()) ?? null
    } catch {
      reason = 'load-failed'
    }
    if (this.config !== config) {
      return
    }
    if (saved && saved.attemptId === config.attemptId) {
      await this.resumeSaved(saved, 'reload')
    } else {
      await this.endResume(config, reason, { via: 'reload' })
    }
  }

  private async endResume(
    config: GreStartConfig,
    reason: GameResumeReason,
    detail: {
      via: 'reload' | 'offer'
      turn?: number
      inputs?: number
      ageMs?: number
      crossBuild?: true
    },
    error?: unknown,
    preserveSave = false,
  ): Promise<false> {
    const context = this.browserContext(config)
    if (context) {
      trackGameResume('failed', context, {
        ...detail,
        reason,
        durationMs: performance.now() - this.browserStartedAt,
        ...(error instanceof Error ? { error: error.name } : {}),
      })
      this.markBrowserTerminal(context)
    }
    if (!preserveSave) {
      await this.saved?.remove(config.attemptId).catch(() => {})
    }
    if (this.config === config) {
      this.clear()
      if (config.challengeId) {
        // A puzzle's start screen is the puzzle: it starts again.
        this.startBrowser(config, false)
        reactNavigate(`/challenge/${config.challengeId}`)
      } else {
        const setupPath = this.setupPath(this.configGameType(config))
        // Only a setup page that opens now reads it; one already open would say it too late.
        if (globalThis.location?.pathname !== setupPath.split('?')[0]) {
          savePreviousGameNotice(preserveSave ? 'resume-unverified' : 'unavailable')
        }
        reactNavigate(setupPath)
      }
    }
    return false
  }

  /**
   * Starts `config`'s game on a fresh engine and replays the plan into it. `rebuilt` leaves the
   * match active; a failure comes back for the caller to report.
   */
  private async rebuildBrowser(
    config: GreStartConfig,
    makePlan: () => Promise<ReplayPlan>,
    trial?: ResumeTrial,
  ): Promise<'rebuilt' | 'superseded' | { error: unknown; diagnostic: BrowserFailureDiagnostic }> {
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
    const trialDeadlineAt = this.browserStartedAt + CROSS_BUILD_RESUME_MS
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
    const generation = ++this.browserLaunchGeneration
    this.notify()
    let replaying = false
    let promoting = false
    let promotionSignal: AbortSignal | undefined
    let promotionCommitted = false
    try {
      const engine = this.recoveryEngine ?? this.browserEngineFactory(this.onBrowserEvent)
      this.recoveryEngine = null
      // The failed engine, or one a deck check left on the page, would sit idle beside it.
      this.browserEngine?.dispose()
      this.browserEngine = engine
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
      const trialPlan = trial
        ? await trial.plan(
            this.browserReleaseId,
            this.saved,
            controller.signal,
            () => {
              if (this.browserRecoveryClock === clock) {
                this.browserRecoveryClock = null
              }
              clock.deadlineAt = trialDeadlineAt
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
      const plan = trialPlan ?? (await makePlan())
      // An abort while the plan was read has already disposed the engine.
      controller.signal.throwIfAborted()
      const match = await engine.createMatch(...browserLaunch(config, plan.aiCuts))
      controller.signal.throwIfAborted()
      // Older pages guard writes by attempt id alone. Retire that id, not the match.
      const destination =
        trialPlan && trial
          ? {
              ...trial.saved.config,
              matchId: match.matchId,
              attemptId: crypto.randomUUID(),
              engineBuild: engine.releaseId,
              frontendBuild: ANALYTICS_RELEASE,
            }
          : undefined
      const active = destination ?? config
      replaying = true
      const replayFrom = performance.now()
      const recovered = await replayBrowserMatch(
        engine,
        match,
        active,
        plan,
        controller.signal,
        (done, total) => {
          this.browserProgress = { kind: 'moves', done, total }
          this.browserStatus = `Replaying your moves · ${done} of ${total}`
          this.notify()
        },
      )
      if (trialPlan && performance.now() >= clock.deadlineAt) {
        clock.abort()
      }
      controller.signal.throwIfAborted()
      if (generation !== this.browserLaunchGeneration || this.config !== config) {
        return 'superseded'
      }
      this.browserReplayMs = performance.now() - replayFrom
      let committed
      if (destination && trial) {
        const workerStopped = () =>
          engine.failureCause() ??
          new BrowserRecoveryError('The replayed match closed.', 'replayed-match-closed')
        if (match.source.interrupted.aborted || !match.source.isOpen) {
          throw workerStopped()
        }
        promotionSignal = AbortSignal.any([controller.signal, match.source.interrupted])
        promoting = true
        try {
          committed = await this.store.saver.commitResume(
            destination,
            recovered.collector,
            trial.saved,
            promotionSignal,
          )
        } catch (error) {
          if (match.source.interrupted.aborted && error === match.source.interrupted.reason) {
            throw workerStopped()
          }
          throw error
        } finally {
          promoting = false
        }
        // A delayed completion callback does not change a committed transaction into a timeout.
        promotionCommitted = true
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
        })
        this.markLiveMatch(context)
      }
      this.store.connectSource(
        match.source,
        {
          ...active,
          matchId: match.matchId,
          fetchCardMeta: (ids) => engine.fetchCardMeta(ids),
        },
        committed ? { ...recovered, committed } : recovered,
      )
      if (committed) {
        this.config = active
        saveGreMatchConfig(active)
        if (context) {
          this.armBrowserExit(context)
        }
      }
      this.streamedAttemptId = active.attemptId!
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
        !promotionCommitted &&
        (!promotionSignal || promotionSignal.reason === controller.signal.reason)
      return {
        error: aborted ? controller.signal.reason : error,
        diagnostic: aborted
          ? {
              category: 'runtime',
              operation: 'match',
              kind: 'timeout',
              lastStage: this.browserLastStage,
            }
          : error instanceof BrowserEngineFailure
            ? error.diagnostic
            : {
                // Anything other than an engine failure failed the replay.
                category: 'runtime',
                operation: 'recovery',
                kind: 'replay-error',
                lastStage: this.browserLastStage,
                recoveryReason:
                  error instanceof BrowserRecoveryError
                    ? error.reason
                    : error instanceof SavedMatchReplaced
                      ? 'cross-build-save-changed'
                      : replaying
                        ? 'replay-threw'
                        : 'match-start-failed',
              },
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

  browserAdvice(): Promise<unknown> {
    if (!this.browserEngine || this.browserPhase !== 'active') {
      throw new Error('No active browser game')
    }
    return this.browserEngine.advice()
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
  leave(): Promise<boolean> {
    return this.transition(false)
  }

  private transition(restart: boolean): Promise<boolean> {
    if (this.transitionPromise) {
      return this.transitionPromise
    }
    const previous = this.config
    if (restart && !previous) {
      return Promise.resolve(false)
    }
    const transition = this.finish(previous, restart)
    this.transitionPromise = transition
    const settled = () => {
      if (this.transitionPromise === transition) {
        this.transitionPromise = null
      }
    }
    void transition.then(settled, settled)
    return transition
  }

  private async finish(previous: GreStartConfig | null, restart: boolean): Promise<boolean> {
    if (previous) {
      await this.retireCurrentMatch(previous, !restart)
    }
    if (this.config !== previous) {
      return false
    }
    if (restart && previous) {
      const { matchId: _matchId, attemptId: _attemptId, seed: _seed, ...restartConfig } = previous
      const config =
        previous.execution === 'browser' ? browserIdentity(restartConfig) : restartConfig
      this.store.clearSession()
      this.config = config
      this.browserRecovery = null
      this.dropRecoveryEngine()
      this.browserRecoveryAttempted = false
      this.browserRecovered = false
      this.browserProgress = undefined
      this.browserPhase = 'idle'
      this.browserStatus = ''
      this.browserError = ''
      attemptVisibility.reset()
      this.launchKey++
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
      const setupPath = previous?.returnPath ?? this.setupPath(this.configGameType(previous))
      this.clear()
      reactNavigate(setupPath)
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

  clear(): void {
    this.markers.clear(this.config?.attemptId)
    this.disarmBrowserExit()
    this.disposeBrowserEngine()
    this.store.clearSession()
    this.config = null
    this.browserRecovery = null
    this.browserRecovered = false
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
      this.store.disconnect()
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
    this.dropRecoveryEngine()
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
      engine = this.browserEngineFactory((event) => {
        if (engine && this.browserEngine === engine) {
          this.onBrowserEvent(event)
        }
      })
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
    if (context && this.markBrowserTerminal(context)) {
      trackBrowserLifecycle('failed', context, {
        reason,
        operation: 'start',
        lastStage: this.browserLastStage,
        ...(kind && { kind }),
      })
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
    // Only the failing attempt's own match counts, including expiries while `start` ran.
    const aiTimeouts = this.store.aiTimeoutsIn(this.config?.matchId ?? '')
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
    const replayContext = this.store.reportingContext()
    // Retire streaming before its final failure upload so teardown cannot replace the reason.
    this.store.disconnect()
    if (context && this.markBrowserTerminal(context)) {
      if (this.browserPhase === 'recovering') {
        trackGameRecovery(
          'failed',
          context,
          performance.now() - this.browserStartedAt,
          diagnostic.recoveryReason,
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
    this.store.disconnect()
    this.disposeBrowserEngine()
    const config = { ...this.config!, autoRetry: true }
    this.config = config
    saveGreMatchConfig(config)
    this.browserLastStage = 'attempt'
    this.browserEngineBuild = ''
    this.browserStatus = BROWSER_AUTO_RETRY_STATUS
    const restart = this.browserContext()
    if (restart) {
      // Leaving the page during the restart cancels the restart, under its own context.
      this.armBrowserExit(restart)
    }
    this.launchKey++
    this.notify()
  }

  async uploadBrowserReplay(reason: string, reportId?: string): Promise<boolean> {
    if (this.config?.challengeId && this.config.execution === 'browser') {
      return false
    }
    return this.store.uploadBrowserReplay(reason, reportId)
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
    if (context && this.markBrowserTerminal(context)) {
      trackBrowserLifecycle('failed', context, { reason: 'unsupported' })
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
    trackBrowserLifecycle('page-exit', context, {
      via,
      ...this.store.matchExitState(),
      board: this.store.matchBoardWeight,
      ...attemptVisibility.snapshot(),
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
    this.markers.set({
      attemptId: context.attemptId,
      matchId: context.matchId,
      gameType: context.gameType,
      ...(context.engineBuild ? { engineBuild: context.engineBuild } : {}),
      ...(context.frontendBuild ? { frontendBuild: context.frontendBuild } : {}),
      ...(context.deckId ? { deckId: context.deckId } : {}),
    })
  }

  private trackBrowserCancellation(context: BrowserAnalyticsContext, reason: string): void {
    if (this.markBrowserTerminal(context)) {
      if (this.browserPhase === 'recovering') {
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
    if (matchId === 'puzzle') {
      return '/play/puzzle'
    }
    return '/play/game'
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

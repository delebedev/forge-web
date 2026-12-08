import { isRecord } from '@engine/state/gre-records'
import {
  trackEngineRuntimeFallback,
  trackEngineRuntimeSelected,
} from '@shared/observability/analytics'
import type {
  BrowserFailureCategory,
  BrowserFailureDiagnostic,
  BrowserFailureKind,
  BrowserFailureOperation,
  BrowserFailureStage,
} from '@shared/observability/analytics'
import { BrowserDiagnostics } from './browser-diagnostics'
import { parseGreCardMeta } from '../runtime/gre-card-meta'
import { BrowserCommandTracker } from './browser-command-tracker'
import {
  browserWarmupInProgress,
  browserWarmupState,
  getBrowserRelease,
  type BrowserRelease,
} from './browser-release'
import {
  ENGINE_RUNTIMES,
  engineRuntimePolicy,
  fallbackStage,
  type EngineDeviceClass,
  type EngineFallbackStage,
  type EngineRuntime,
  type EngineRuntimePolicy,
  type EngineRuntimeReason,
  type EngineRuntimeSelection,
} from './browser-runtime'
import {
  BrowserMatchSource,
  type BrowserEngineEvent,
  type BrowserMatchHost,
} from './browser-match-source'

export class BrowserEngineFailure extends Error {
  readonly diagnostic: BrowserFailureDiagnostic

  constructor(message: string, diagnostic: BrowserFailureDiagnostic, options?: ErrorOptions) {
    super(message, options)
    this.name = 'BrowserEngineFailure'
    this.diagnostic = diagnostic
  }
}

/** The engine refused a launch deck. The engine stays healthy and no match exists. */
export class BrowserDeckRejected extends Error {
  readonly seat: 1 | 2
  readonly problem: 'no-commander' | 'invalid'

  constructor(seat: 1 | 2, problem: 'no-commander' | 'invalid', detail: string) {
    super(deckRejectionMessage(seat, problem, detail))
    this.name = 'BrowserDeckRejected'
    this.seat = seat
    this.problem = problem
  }
}

function deckRejectionMessage(seat: 1 | 2, problem: string, detail: string): string {
  if (problem === 'no-commander') {
    return seat === 1
      ? 'Your deck has no commander. Open it in Decks and choose a commander, or pick another deck.'
      : 'The opponent deck has no commander. Choose a Commander deck for your opponent.'
  }
  const reason = detail.replace(/\.$/, '')
  return seat === 1
    ? `Your deck can't be played in this game: ${reason}. Open it in Decks to fix it, or pick another deck.`
    : `The opponent deck can't be played in this game: ${reason}. Choose another opponent deck.`
}

function deckRejectionOf(launch: Record<string, unknown>): BrowserDeckRejected | null {
  const rejected = launch['deckRejected']
  if (!isRecord(rejected)) {
    return null
  }
  const seat = rejected['seat'] === 2 ? 2 : 1
  const problem = rejected['problem'] === 'no-commander' ? 'no-commander' : 'invalid'
  return new BrowserDeckRejected(seat, problem, String(rejected['detail'] ?? ''))
}

function hostedRuntimePath(path: unknown): string | undefined {
  return typeof path === 'string' && /^\/[a-zA-Z0-9_./-]{1,199}$/.test(path) ? path : undefined
}

/** The worker's last failed hosted runtime request, kept only as a bounded path and HTTP status. */
function hostedFetchFailure(value: unknown): Partial<BrowserFailureDiagnostic> {
  if (!isRecord(value)) {
    return {}
  }
  const path = hostedRuntimePath(value['path'])
  const status = value['status']
  return path &&
    typeof status === 'number' &&
    Number.isInteger(status) &&
    status >= 0 &&
    status <= 599
    ? { runtimeFetchPath: path, runtimeFetchStatus: status }
    : {}
}

const MAX_MATCHES_PER_WORKER = 5
const COMMAND_TIMEOUT_MS = 60_000
const DIAGNOSTIC_TIMEOUT_MS = 1_000
const HEARTBEAT_INTERVAL_MS = 10_000
const HEARTBEAT_TIMEOUT_MS = 60_000
const createBrowserWorker = (url: string) => new Worker(url)
const injectedWorkerRelease: BrowserRelease = {
  schemaVersion: 2,
  releaseId: 'injected-worker',
  assets: [
    {
      path: 'web/engine-worker.js',
      url: '/browser-engine/web/engine-worker.js',
      bytes: 0,
      sha256: '',
    },
  ],
  startupAssets: [],
}

type BrowserEnginePolicy = {
  maxMatchesPerWorker?: number
  /** Overrides the selected runtime's initialization deadline; tests use it. */
  initializationTimeoutMs?: number
  commandTimeoutMs?: number
  heartbeatIntervalMs?: number
  diagnosticTimeoutMs?: number
  heartbeatTimeoutMs?: number
}

export type BrowserMatch = { matchId: string; source: BrowserMatchSource }

/** Data of the `runtime-fallback` event: Wasm failed and the next worker runs on CheerpJ. */
export type EngineRuntimeFallback = {
  from: EngineRuntime
  to: EngineRuntime
  stage: EngineFallbackStage
  failure: BrowserEngineFailure
}

/** Data of the `runtime-selected` event, sent as each worker is created. */
export type EngineRuntimeSelected = {
  runtime: EngineRuntime
  reason: EngineRuntimeReason
  wasmShare: number
  device: EngineDeviceClass
}

/**
 * Reports the runtime selection and any Wasm fallback for an engine that runs outside a game,
 * such as limited or puzzle validation, and ignores its other events.
 */
export function trackRuntimeEvents(event: BrowserEngineEvent): void {
  if (event.event === 'runtime-selected') {
    trackEngineRuntimeSelected(event.data as EngineRuntimeSelected)
  } else if (event.event === 'runtime-fallback') {
    trackEngineRuntimeFallback(event.data as EngineRuntimeFallback)
  }
}

/**
 * Owns one engine worker at a time, on the runtime `EngineRuntimePolicy` selects, and bounds its
 * lifetime at match boundaries.
 */
export class BrowserEngine implements BrowserMatchHost {
  private worker: Worker | null = null
  private readonly workerFactory: (url: string) => Worker
  private readonly onEvent: (event: BrowserEngineEvent) => void
  private readonly policy: Required<Omit<BrowserEnginePolicy, 'initializationTimeoutMs'>>
  private readonly commands: BrowserCommandTracker
  private readonly history = new BrowserDiagnostics()
  private failureCapture: Promise<void> | null = null
  private diagnosticReply: ((value: unknown) => void) | null = null
  private initialization: Promise<void> | null = null
  private loadedCatalogVersion = ''
  private transition = Promise.resolve()
  private currentSource: BrowserMatchSource | null = null
  private lastGameStateId = 0
  private hasMatchHandle = false
  private disposed = false
  private failure: Error | null = null
  private generation = 0
  private matches = 0
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null
  private heartbeatDeadline: ReturnType<typeof setTimeout> | null = null
  private heartbeatPending: { worker: Worker; nonce: number; sentAt: number } | null = null
  private heartbeatNonce = 0
  private heartbeatResponsive = false
  private lastStage: BrowserFailureStage = 'worker-create'
  private runtimeVersion: string | undefined
  private runtimeLoaderReady = false
  private recycleReason = 'initial'
  private lastStalledPath: string | undefined
  private downloadedBytes = 0
  private readonly releaseProvider: () => Promise<BrowserRelease>
  private readonly warmupInProgress: () => Promise<unknown> | null
  private readonly runtimes: EngineRuntimePolicy
  private selection: EngineRuntimeSelection | null = null
  /** The current worker answered `initialize`; until then a Wasm failure may fall back. */
  private workerReady = false
  private fallingBack = false
  private readonly initializationOverrideMs: number | undefined
  releaseId = ''

  constructor(
    onEvent: (event: BrowserEngineEvent) => void,
    workerFactory: (url: string) => Worker = createBrowserWorker,
    policy: BrowserEnginePolicy = {},
    releaseProvider?: () => Promise<BrowserRelease>,
    warmupInProgress: () => Promise<unknown> | null = browserWarmupInProgress,
    runtimes: EngineRuntimePolicy = engineRuntimePolicy,
  ) {
    this.runtimes = runtimes
    this.warmupInProgress = warmupInProgress
    this.onEvent = onEvent
    this.workerFactory = workerFactory
    this.releaseProvider =
      releaseProvider ??
      (workerFactory === createBrowserWorker
        ? getBrowserRelease
        : () => Promise.resolve(injectedWorkerRelease))
    this.policy = {
      diagnosticTimeoutMs: policy.diagnosticTimeoutMs ?? DIAGNOSTIC_TIMEOUT_MS,
      maxMatchesPerWorker: policy.maxMatchesPerWorker ?? MAX_MATCHES_PER_WORKER,
      commandTimeoutMs: policy.commandTimeoutMs ?? COMMAND_TIMEOUT_MS,
      heartbeatIntervalMs: policy.heartbeatIntervalMs ?? HEARTBEAT_INTERVAL_MS,
      heartbeatTimeoutMs: policy.heartbeatTimeoutMs ?? HEARTBEAT_TIMEOUT_MS,
    }
    this.initializationOverrideMs = policy.initializationTimeoutMs
    for (const value of [...Object.values(this.policy), this.initializationOverrideMs ?? 1]) {
      if (!Number.isSafeInteger(value) || value < 1) {
        throw new Error('Engine limits must be positive integers')
      }
    }
    this.commands = new BrowserCommandTracker({
      timeoutFor: (operation) =>
        operation === 'initialize' ? this.initializationTimeoutMs() : this.policy.commandTimeoutMs,
      ceilingFor: (operation) =>
        operation === 'initialize' ? this.initializationCeilingMs() : undefined,
      onTimeout: ({ commandId, operation, phase, deadline, queueDurationMs, timerLatenessMs }) => {
        this.fail(
          this.failureFor(
            phase === 'dispatch'
              ? `Browser engine ${operation} did not start. Start a new game to retry.`
              : `Browser engine ${operation} timed out. Start a new game to retry.`,
            operation,
            'timeout',
            undefined,
            undefined,
            {
              commandId,
              commandPhase: phase,
              commandDeadline: deadline,
              queueDurationMs,
              timerLatenessMs,
              heartbeatState: this.heartbeatPending
                ? 'pending'
                : this.heartbeatResponsive
                  ? 'responsive'
                  : 'not-started',
            },
          ),
        )
      },
    })
    if (workerFactory !== createBrowserWorker && !releaseProvider) {
      this.createWorker('initial', injectedWorkerRelease)
    }
  }

  createMatch(
    deck1: string,
    deck2: string,
    seed: number,
    gameType: 'constructed' | 'commander' | 'puzzle' = 'constructed',
    matchId?: string,
    puzzle?: { id: string; text: string },
  ): Promise<BrowserMatch> {
    const result = this.transition.then(() =>
      this.launch(deck1, deck2, seed, gameType, matchId, puzzle),
    )
    this.transition = result.then(
      () => undefined,
      () => undefined,
    )
    return result
  }

  async fetchCardMeta(ids: number[]) {
    return parseGreCardMeta(await this.request('metadata', { ids }))
  }
  async validatePuzzle(text: string): Promise<unknown> {
    await this.initialize()
    this.assertAvailable()
    return this.request('validate-puzzle', { text })
  }
  async checkDecklist(text: string, gameType: string | undefined, isImport: boolean) {
    await this.initialize()
    this.assertAvailable()
    return this.request('decklist', { text, gameType, import: isImport })
  }
  /** Runs a draft or sealed command; the worker replays it from the request alone. */
  async limited(
    type: 'draft' | 'draft-complete' | 'sealed',
    request: Record<string, unknown>,
  ): Promise<unknown> {
    await this.initialize()
    this.assertAvailable()
    return this.request(type, { request })
  }
  /** The worker catalog's version, which limited requests must name. */
  async catalogVersion(): Promise<string> {
    await this.initialize()
    return this.loadedCatalogVersion
  }
  async advice(): Promise<unknown> {
    return this.request('advice')
  }
  async memory(): Promise<unknown> {
    return this.request('memory')
  }
  /** The runtime of the current or last worker. */
  get engineRuntime(): EngineRuntime | undefined {
    return this.selection?.runtime
  }

  /** A test's initialization override keeps the default ceiling. */
  private initializationCeilingMs(): number | undefined {
    return this.initializationOverrideMs === undefined
      ? this.selection?.initializationCeilingMs
      : undefined
  }

  private initializationTimeoutMs(): number {
    return (
      this.initializationOverrideMs ??
      this.selection?.initializationTimeoutMs ??
      ENGINE_RUNTIMES.cheerpj.initializationTimeoutMs
    )
  }

  /** The failure that stopped this engine, with its own diagnostic; null while it runs. */
  failureCause(): BrowserEngineFailure | null {
    return this.failure instanceof BrowserEngineFailure ? this.failure : null
  }

  /** Settles once the runtime diagnostic of this engine's failure is attached to it. */
  failureCaptured(): Promise<void> {
    return this.failureCapture ?? Promise.resolve()
  }

  diagnostics() {
    return {
      runtime: this.selection?.runtime,
      generation: this.generation,
      matches: this.matches,
      maxMatchesPerWorker: this.policy.maxMatchesPerWorker,
      failed: this.failure != null,
      disposed: this.disposed,
      warmup: browserWarmupState(),
    }
  }

  send(source: BrowserMatchSource, bytes: Uint8Array): void {
    this.assertCurrentSource(source)
    void this.sendAndWait(source, bytes).catch((error: unknown) => {
      // Retiring a match, such as the recycle before a new one, rejects its unanswered
      // sends. That ends the old match only; the engine has not failed.
      if (source !== this.currentSource || source.isRetired) {
        return
      }
      this.fail(error instanceof Error ? error : new Error(String(error)))
    })
  }

  async sendAndWait(source: BrowserMatchSource, bytes: Uint8Array, silent = false): Promise<void> {
    this.assertCurrentSource(source)
    let binary = ''
    for (const byte of bytes) {
      binary += String.fromCharCode(byte)
    }
    await this.request(
      'send',
      { payload: btoa(binary), ...(silent ? { silent: true } : {}) },
      bytes,
    )
  }

  private assertCurrentSource(source: BrowserMatchSource): void {
    this.assertAvailable()
    if (source !== this.currentSource || source.isRetired) {
      throw new Error('Browser match source is retired')
    }
  }

  dispose(): void {
    if (this.disposed) {
      return
    }
    this.disposed = true
    this.destroyWorker(new Error('Browser engine disposed'))
  }

  private async launch(
    deck1: string,
    deck2: string,
    seed: number,
    gameType: 'constructed' | 'commander' | 'puzzle',
    matchId?: string,
    puzzle?: { id: string; text: string },
  ): Promise<BrowserMatch> {
    if (this.disposed) {
      throw new Error('Browser engine disposed')
    }
    await this.failureCapture
    if (this.disposed) {
      throw new Error('Browser engine disposed')
    }
    if (this.failure || this.matches >= this.policy.maxMatchesPerWorker) {
      const reason = this.failure ? 'recovery' : 'match-limit'
      this.destroyWorker(new Error('Browser engine restarted'))
      this.initialization = null
      this.failure = null
      this.recycleReason = reason
    }
    await this.initialize()
    this.assertAvailable()

    this.currentSource?.stop()
    this.currentSource = null
    this.stopHeartbeat()
    if (this.hasMatchHandle) {
      await this.request('close')
      this.hasMatchHandle = false
    }

    // A failed start may have created a native handle before rejecting. The next
    // launch closes it before retrying.
    this.hasMatchHandle = true
    this.matches += 1
    const launch = await this.request('start', {
      deck1,
      deck2,
      seed,
      gameType,
      ...(puzzle ? { puzzleId: puzzle.id, puzzleText: puzzle.text } : {}),
      ...(matchId ? { matchId } : {}),
      // Only a runtime with its own AI limit sends one; CheerpJ keeps Forge's default.
      ...(this.selection?.aiTimeoutSeconds != null
        ? { aiTimeoutSeconds: this.selection.aiTimeoutSeconds }
        : {}),
    })
    const rejected = isRecord(launch) ? deckRejectionOf(launch) : null
    if (rejected) {
      this.hasMatchHandle = false
      this.matches -= 1
      throw rejected
    }
    if (!isRecord(launch) || typeof launch['matchId'] !== 'string') {
      throw new Error('Missing browser match identity')
    }
    if (matchId && launch['matchId'] !== matchId) {
      throw new Error('Browser match identity mismatch')
    }
    this.lastStage = 'match-started'
    const source = new BrowserMatchSource(this, launch['matchId'])
    this.currentSource = source
    this.lastGameStateId = 0
    this.startHeartbeat(this.worker!)
    return { matchId: launch['matchId'], source }
  }

  private initialize(): Promise<void> {
    this.initialization ??= this.startRuntime()
    return this.initialization
  }

  /** Starts a worker on the selected runtime; a Wasm start that fails retries once on CheerpJ. */
  private startRuntime(): Promise<void> {
    return this.releaseProvider()
      .then((release) => {
        if (this.disposed) {
          throw new Error('Browser engine disposed')
        }
        this.releaseId = release.releaseId
        if (!this.worker) {
          this.createWorker(this.recycleReason, release)
        }
        return this.request('initialize', { release, generation: this.generation })
      })
      .then((version) => {
        this.loadedCatalogVersion = String(version)
        this.workerReady = true
      })
      .catch(async (error: unknown) => {
        this.fail(error instanceof Error ? error : new Error(String(error)))
        await this.failureCapture
        if (this.fallingBack && !this.disposed) {
          this.fallingBack = false
          this.failure = null
          this.recycleReason = 'fallback'
          return this.startRuntime()
        }
        throw this.failure ?? error
      })
  }

  private createWorker(reason: string, release: BrowserRelease): void {
    const selection = this.runtimes.select(release)
    this.selection = selection
    const selected: EngineRuntimeSelected = {
      runtime: selection.runtime,
      reason: selection.reason,
      wasmShare: selection.wasmShare,
      device: selection.device,
    }
    this.onEvent({ event: 'runtime-selected', data: selected, at: performance.now() })
    this.workerReady = false
    this.lastStage = 'worker-create'
    const workerAsset = release.assets.find((asset) => asset.path === selection.entry.worker)
    if (!workerAsset) {
      throw this.failureFor(
        'Release worker asset is missing',
        'worker-create',
        'construction',
        'asset',
      )
    }
    let worker: Worker
    try {
      worker = this.workerFactory(workerAsset.url)
    } catch (error) {
      throw this.failureFor(
        error instanceof Error ? error.message : String(error),
        'worker-create',
        'construction',
        'worker',
        error,
      )
    }
    this.lastStage = 'worker-created'
    this.runtimeVersion = undefined
    this.runtimeLoaderReady = false
    this.heartbeatResponsive = false
    this.history.reset()
    this.lastStalledPath = undefined
    this.downloadedBytes = 0
    this.worker = worker
    this.failure = null
    this.matches = 0
    this.generation += 1
    worker.onmessage = ({ data }: MessageEvent<BrowserEngineEvent>) => {
      if (this.worker === worker) {
        this.receive(data)
      }
    }
    worker.onerror = (event) => {
      if (this.worker === worker) {
        const fallback = this.currentSource
          ? 'Browser engine stopped unexpectedly'
          : 'The browser could not load the game worker. Refresh and retry. If it still fails, check whether an extension blocks Forge Web or try another browser.'
        this.fail(this.failureFor(event.message || fallback, 'worker-load', 'worker-error'))
      }
    }
    worker.onmessageerror = () => {
      if (this.worker === worker) {
        this.fail(
          this.failureFor(
            'Browser engine returned an unreadable message',
            'worker-load',
            'message-error',
          ),
        )
      }
    }
    this.reportWarmup(worker)
    this.onEvent({
      event: reason === 'initial' ? 'engine-created' : 'engine-recycled',
      data: { ...this.diagnostics(), reason },
      at: performance.now(),
    })
  }

  /** The lobby warmup shares the link with worker downloads; the worker counts it as activity. */
  private reportWarmup(worker: Worker): void {
    const warmup = this.warmupInProgress()
    if (!warmup) {
      return
    }
    const post = (running: boolean) => {
      if (this.worker === worker) {
        try {
          worker.postMessage({ type: 'warmup', running })
        } catch {
          /* The worker failure path reports a closed worker. */
        }
      }
    }
    post(true)
    void warmup.then(
      () => post(false),
      () => post(false),
    )
  }

  private destroyWorker(error: Error): void {
    this.stopHeartbeat()
    this.currentSource?.stop()
    this.currentSource = null
    this.hasMatchHandle = false
    if (this.worker) {
      this.worker.onmessage = null
      this.worker.onerror = null
      this.worker.onmessageerror = null
      this.worker.terminate()
      this.worker = null
    }
    this.rejectPending(error)
  }

  private fail(error: Error): void {
    if (this.disposed || this.failure) {
      return
    }
    const failure =
      error instanceof BrowserEngineFailure
        ? error
        : this.failureFor(error.message, 'worker-load', 'unexpected', undefined, error)
    this.failure = failure
    this.currentSource?.receiveError()
    this.stopHeartbeat()
    this.failureCapture = this.captureFailure(failure)
  }

  terminateWithFailure(error: unknown, diagnostic: BrowserFailureDiagnostic): Promise<void> {
    const message = error instanceof Error ? error.message : String(error)
    this.fail(
      this.failureFor(
        message,
        diagnostic.operation,
        diagnostic.kind,
        diagnostic.category,
        error,
        diagnostic,
      ),
    )
    return this.failureCapture ?? Promise.resolve()
  }

  observeBatch(messages: Record<string, unknown>[]): void {
    this.history.output(messages)
    // Only a newer game state extends an executing send's inactivity deadline.
    for (const message of messages) {
      const state = message['gameStateMessage']
      const id = isRecord(state) ? Number(state['gameStateId']) : 0
      if (Number.isSafeInteger(id) && id > this.lastGameStateId) {
        this.lastGameStateId = id
        this.commands.progress()
      }
    }
  }

  private async captureFailure(error: Error): Promise<void> {
    const runtime = await new Promise<unknown>((resolve) => {
      const timer = setTimeout(() => {
        this.diagnosticReply = null
        resolve({ runtime: 'timed-out' })
      }, this.policy.diagnosticTimeoutMs)
      this.diagnosticReply = (value) => {
        clearTimeout(timer)
        this.diagnosticReply = null
        resolve(value)
      }
      try {
        if (this.worker) {
          this.worker.postMessage({ type: 'failure-diagnostic' })
        } else {
          this.diagnosticReply({ runtime: 'unavailable' })
        }
      } catch {
        this.diagnosticReply({ runtime: 'unavailable' })
      }
    })
    const snapshot = this.history.snapshot(
      {
        ...(isRecord(runtime) ? runtime : {}),
        runtimeVersion: this.runtimeVersion,
      },
      error instanceof BrowserEngineFailure &&
        ['initialize', 'worker-load'].includes(error.diagnostic.operation),
    )
    if (error instanceof BrowserEngineFailure) {
      Object.assign(snapshot, {
        commandId: error.diagnostic.commandId,
        commandPhase: error.diagnostic.commandPhase,
        failureOperation: error.diagnostic.operation,
        failureKind: error.diagnostic.kind,
      })
      error.diagnostic.snapshot = snapshot
    }
    if (this.disposed) {
      return
    }
    this.destroyWorker(error)
    const selection = this.selection
    if (selection && error instanceof BrowserEngineFailure) {
      if (!this.workerReady && this.runtimes.canFallBack(selection)) {
        // The pending start retries on CheerpJ; no match exists, so nothing has failed for the player.
        this.runtimes.fallBack()
        this.fallingBack = true
        this.reportFallback(selection, fallbackStage(error.diagnostic), error)
        return
      }
      if (this.workerReady && this.runtimes.noteFailure(selection)) {
        this.reportFallback(selection, 'match', error)
      }
    }
    this.onEvent({ event: 'error', data: error, at: performance.now() })
  }

  private reportFallback(
    selection: EngineRuntimeSelection,
    stage: EngineFallbackStage,
    failure: BrowserEngineFailure,
  ): void {
    const data: EngineRuntimeFallback = { from: selection.runtime, to: 'cheerpj', stage, failure }
    this.onEvent({ event: 'runtime-fallback', data, at: performance.now() })
  }

  private receive(data: BrowserEngineEvent): void {
    if (this.disposed) {
      return
    }
    if (data.event === 'failure-diagnostic') {
      this.diagnosticReply?.(data.data)
      return
    }
    if (this.failure) {
      return
    }
    if (data.event === 'heartbeat') {
      this.receiveHeartbeat(data)
      return
    }
    if (data.event === 'command-start') {
      this.receiveCommandStart(data)
      return
    }
    if (data.event === 'match-error') {
      this.receiveMatchError(data)
      return
    }
    if (data.event === 'download-progress') {
      // A slow download that keeps receiving bytes is not a stalled command.
      const bytes = isRecord(data.data) ? Number(data.data['bytes']) : NaN
      if (Number.isSafeInteger(bytes) && bytes > this.downloadedBytes) {
        this.downloadedBytes = bytes
      }
      this.commands.downloadProgress()
      return
    }
    if (data.event === 'download-stalled') {
      this.receiveDownloadStalled(data)
      return
    }
    this.history.initializeMark(data.event, data.data)
    this.recordStage(data)
    this.onEvent(data)
    if (data.event === 'reply' && isRecord(data.data)) {
      const id = Number(data.data['id'])
      const operation = this.commands.operation(id)
      if (operation) {
        this.history.command(id, operation, data.data['error'] ? 'error' : 'reply')
      }
      if (!operation) {
        return
      }
      if (data.data['error']) {
        this.commands.reject(
          id,
          this.failureFor(
            String(data.data['error']),
            operation,
            'command-error',
            undefined,
            undefined,
            hostedFetchFailure(data.data['hostedFailure']),
          ),
        )
      } else {
        this.commands.resolve(id, data.data['result'])
      }
    } else if (data.event === 'frame' && isRecord(data.data)) {
      const matchId = data.data['matchId']
      const payload = data.data['payload']
      if (
        typeof matchId === 'string' &&
        typeof payload === 'string' &&
        this.currentSource?.matchId === matchId
      ) {
        this.currentSource.receiveFrame(payload)
      }
    } else if (
      data.event === 'closed' &&
      typeof data.data === 'string' &&
      this.currentSource?.matchId === data.data
    ) {
      this.currentSource.receiveClose()
      this.stopHeartbeat()
    }
  }

  private receiveMatchError(data: BrowserEngineEvent): void {
    if (typeof data.data !== 'string') {
      return
    }
    try {
      const [matchId, message] = JSON.parse(data.data) as unknown[]
      const source = this.currentSource
      if (
        typeof matchId !== 'string' ||
        typeof message !== 'string' ||
        source?.matchId !== matchId
      ) {
        return
      }
      this.fail(this.failureFor(message, 'match', 'engine-error'))
    } catch {
      // Ignore malformed native callbacks; command failures arrive through replies.
    }
  }

  private receiveDownloadStalled(data: BrowserEngineEvent): void {
    const stalledPath = hostedRuntimePath(isRecord(data.data) ? data.data['path'] : undefined)
    const operation = this.commands.activeOperation()
    if (!operation) {
      // Nothing waits on a background fetch; keep the path for a later failure report.
      this.lastStalledPath = stalledPath
      return
    }
    this.fail(
      this.failureFor(
        'The game download stopped responding. Check your connection, then start a new game to retry.',
        operation,
        'download-stalled',
        'asset',
        undefined,
        stalledPath ? { stalledPath } : {},
      ),
    )
  }

  private startHeartbeat(worker: Worker): void {
    this.stopHeartbeat()
    const tick = () => {
      if (this.disposed || this.failure || this.worker !== worker || !this.currentSource) {
        return
      }
      if (this.heartbeatPending) {
        return
      }
      const nonce = ++this.heartbeatNonce
      const sentAt = Date.now()
      this.heartbeatPending = { worker, nonce, sentAt }
      this.heartbeatDeadline = setTimeout(() => {
        if (this.heartbeatPending?.worker === worker && this.heartbeatPending.nonce === nonce) {
          if (
            Date.now() - sentAt >
            this.policy.heartbeatTimeoutMs + this.policy.heartbeatIntervalMs
          ) {
            this.heartbeatPending = null
            this.heartbeatDeadline = null
            tick()
            return
          }
          this.fail(
            this.failureFor(
              'Browser engine worker heartbeat timed out. Start a new game to retry.',
              'heartbeat',
              'timeout',
              'heartbeat',
            ),
          )
        }
      }, this.policy.heartbeatTimeoutMs)
      try {
        worker.postMessage({ type: 'heartbeat', nonce })
      } catch (error) {
        this.fail(
          this.failureFor(
            error instanceof Error ? error.message : String(error),
            'heartbeat',
            'post-message',
            'heartbeat',
            error,
          ),
        )
        return
      }
    }
    this.heartbeatTimer = setInterval(tick, this.policy.heartbeatIntervalMs)
    tick()
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer)
    }
    if (this.heartbeatDeadline) {
      clearTimeout(this.heartbeatDeadline)
    }
    this.heartbeatTimer = null
    this.heartbeatDeadline = null
    this.heartbeatPending = null
  }

  private receiveCommandStart(data: BrowserEngineEvent): void {
    if (!isRecord(data.data)) {
      return
    }
    const id = Number(data.data['id'])
    this.history.command(id, this.commands.operation(id) ?? 'unknown', 'start')
    this.commands.started(id, data.data['queueDurationMs'])
  }

  private receiveHeartbeat(data: BrowserEngineEvent): void {
    if (!isRecord(data.data)) {
      return
    }
    const nonce = Number(data.data['nonce'])
    if (!Number.isSafeInteger(nonce) || this.heartbeatPending?.nonce !== nonce) {
      return
    }
    if (this.heartbeatPending.worker !== this.worker) {
      return
    }
    if (this.heartbeatDeadline) {
      clearTimeout(this.heartbeatDeadline)
    }
    this.heartbeatDeadline = null
    this.heartbeatPending = null
    this.heartbeatResponsive = true
  }

  private request(
    type: BrowserFailureOperation,
    args: Record<string, unknown> = {},
    input?: Uint8Array,
  ): Promise<unknown> {
    try {
      this.assertAvailable()
    } catch (error) {
      return Promise.reject(error)
    }
    const { id, promise } = this.commands.enqueue(type)
    this.history.command(id, type, 'enqueue')
    if (type === 'initialize') {
      this.history.initialize(id, this.generation, this.releaseId, this.initializationTimeoutMs())
    }
    if (input) {
      void this.history.input(id, input)
    }
    try {
      this.worker!.postMessage({ type, id, ...args })
    } catch (error) {
      this.commands.reject(
        id,
        this.failureFor(
          error instanceof Error ? error.message : String(error),
          type,
          'post-message',
          undefined,
          error,
        ),
      )
    }
    return promise
  }

  private recordStage(event: BrowserEngineEvent): void {
    const stages: Partial<Record<string, BrowserFailureStage>> = {
      'worker-online': 'worker-online',
      initializing: 'initializing',
      'release-ready': 'release-ready',
      'runtime-ready': 'runtime-ready',
      'jars-ready': 'jars-ready',
      'facade-ready': 'engine-ready',
      'catalog-download-start': 'catalog-download',
      'catalog-assets-ready': 'catalog-assets-ready',
      initialized: 'catalog-ready',
      started: 'match-started',
    }
    this.lastStage = stages[event.event] ?? this.lastStage
    if (event.event === 'worker-online' && isRecord(event.data)) {
      this.runtimeLoaderReady = event.data['runtimeReady'] === true
      this.runtimeVersion =
        typeof event.data['runtimeVersion'] === 'string' ? event.data['runtimeVersion'] : undefined
    }
  }

  private failureFor(
    message: string,
    operation: BrowserFailureOperation,
    kind: BrowserFailureKind,
    category = this.failureCategory(operation),
    cause?: unknown,
    detail: Partial<BrowserFailureDiagnostic> = {},
  ): BrowserEngineFailure {
    return new BrowserEngineFailure(
      message,
      {
        category,
        operation,
        kind,
        lastStage: this.lastStage,
        ...(this.lastStalledPath ? { stalledPath: this.lastStalledPath } : {}),
        ...(operation === 'initialize' || operation === 'worker-load'
          ? { downloadedBytes: this.downloadedBytes }
          : {}),
        snapshot: this.history.snapshot(
          undefined,
          operation === 'initialize' || operation === 'worker-load',
        ),
        ...detail,
      },
      cause === undefined ? undefined : { cause },
    )
  }

  private failureCategory(operation: BrowserFailureOperation): BrowserFailureCategory {
    if (operation === 'heartbeat') {
      return 'heartbeat'
    }
    if (operation === 'metadata') {
      return 'catalog'
    }
    if (operation !== 'initialize') {
      return operation === 'worker-load' ? 'worker' : 'runtime'
    }
    if (!this.runtimeLoaderReady || this.lastStage === 'worker-online') {
      return 'runtime'
    }
    if (this.lastStage.startsWith('catalog')) {
      return 'catalog'
    }
    if (this.lastStage === 'jars-ready' || this.lastStage === 'engine-ready') {
      return 'runtime'
    }
    return 'asset'
  }

  private assertAvailable(): void {
    if (this.disposed) {
      throw new Error('Browser engine disposed')
    }
    if (this.failure) {
      throw this.failure
    }
    if (!this.worker) {
      throw new Error('Browser engine is unavailable')
    }
  }

  private rejectPending(error: Error): void {
    this.commands.rejectAll(error)
  }
}

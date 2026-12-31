import { GuestPrintings } from './guest-printings'
import type { BrowserFriendMatch, FriendMatchState } from './friend-match'
import { isRecord } from '@engine/state/gre-records'
import type {
  BrowserFailureCategory,
  BrowserFailureDiagnostic,
  BrowserFailureKind,
  BrowserFailureOperation,
  BrowserFailureStage,
} from '@shared/observability/analytics'
import { BrowserDiagnostics } from './browser-diagnostics'
import { currentBrowserPreflight, reportUnsupportedBrowser } from './browser-support'
import { parseGreCardMeta } from '../runtime/gre-card-meta'
import { BrowserCommandTracker } from './browser-command-tracker'
import {
  WORKER_PROTOCOL,
  type EngineCommandMessages,
  type EngineCommandType,
} from './engine-commands'
import { browserWarmupState, getBrowserRelease, type BrowserRelease } from './browser-release'
import { EngineTape, type EngineCopy } from './engine-tape'
import { ENGINE_RUNTIME, selectEngineRuntime, type EngineRuntimeSelection } from './browser-runtime'
import {
  BrowserMatchSource,
  type BrowserEngineEvent,
  type BrowserMatchHost,
} from './browser-match-source'

/** An engine's random stream position answer: a draw count, or undefined when it is unknown. */
function streamPosition(answer: unknown): number | undefined {
  const position = Number(answer)
  return Number.isSafeInteger(position) && position >= 0 ? position : undefined
}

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
  readonly seat: number
  readonly problem: 'no-commander' | 'invalid'

  constructor(seat: number, problem: 'no-commander' | 'invalid', detail: string) {
    super(deckRejectionMessage(seat, problem, detail))
    this.name = 'BrowserDeckRejected'
    this.seat = seat
    this.problem = problem
  }
}

function deckRejectionMessage(seat: number, problem: string, detail: string): string {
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
  const seat = Number(rejected['seat'])
  const problem = rejected['problem'] === 'no-commander' ? 'no-commander' : 'invalid'
  return new BrowserDeckRejected(seat, problem, String(rejected['detail'] ?? ''))
}

const MAX_MATCHES_PER_WORKER = 5
const COMMAND_TIMEOUT_MS = 60_000
const DIAGNOSTIC_TIMEOUT_MS = 1_000
// How long past the worker's own compile limit the host waits for its failure reply.
const COMPILE_REPLY_MARGIN_MS = 15_000
const HEARTBEAT_INTERVAL_MS = 10_000
const HEARTBEAT_TIMEOUT_MS = 60_000
// Busy marks keep a silent engine alive for at most this long without a frame or reply, so an
// engine stuck in a loop that keeps marking still fails, on the ordinary deadlines after it.
const BUSY_CAP_MS = 300_000
// Busy marks spanning at least this long are reported as `busy-wait` when the stretch ends.
const BUSY_REPORT_MS = 15_000
const createBrowserWorker = (url: string) => new Worker(url)
const injectedWorkerRelease: BrowserRelease = {
  schemaVersion: 2,
  releaseId: 'injected-worker',
  assets: [
    {
      path: 'web/engine-wasm-worker.js',
      url: '/browser-engine/web/engine-wasm-worker.js',
      bytes: 0,
      sha256: '',
    },
  ],
  startupAssets: [],
  runtimes: { wasm: { worker: 'web/engine-wasm-worker.js', startupAssets: [] } },
}

type BrowserEnginePolicy = {
  maxMatchesPerWorker?: number
  /** Overrides the selected runtime's initialization deadline; tests use it. */
  initializationTimeoutMs?: number
  commandTimeoutMs?: number
  heartbeatIntervalMs?: number
  diagnosticTimeoutMs?: number
  heartbeatTimeoutMs?: number
  busyCapMs?: number
  busyReportMs?: number
}

export type BrowserMatch = { matchId: string; source: BrowserMatchSource }

/**
 * Owns one engine worker at a time and bounds its lifetime at match boundaries. A failed worker
 * is never reused: the next start terminates it and starts a fresh one, module included.
 */
/** Told of every engine that is asked to start something, so that work nobody waits for gives way. */
export const engineWanted = new Set<(engine: BrowserEngine) => void>()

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
  private friendMatch: FriendMatchState | null = null
  private currentSource: BrowserMatchSource | null = null
  private lastGameStateId = 0
  private hasMatchHandle = false
  private disposed = false
  private failure: Error | null = null
  private generation = 0
  private matches = 0
  /** Whether the worker ran anything since it started: an engine copy needs one that did not. */
  private used = false
  private tape: EngineTape | null = null
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null
  private heartbeatDeadline: ReturnType<typeof setTimeout> | null = null
  private heartbeatPending: { worker: Worker; nonce: number; sentAt: number } | null = null
  private heartbeatNonce = 0
  private heartbeatResponsive = false
  /** When the worker last sent a frame or a command answer, by Date.now(). */
  private quietSince = 0
  /** The first counted busy mark since then, by Date.now(). */
  private busySince: number | null = null
  private lastStage: BrowserFailureStage = 'worker-create'
  private runtimeVersion: string | undefined
  private runtimeLoaderReady = false
  private recycleReason = 'initial'
  private downloadedBytes = 0
  /** When the worker last reported download bytes, by Date.now(); null before any. */
  private downloadedAt: number | null = null
  /** When the current start's module passed its check; its compile limit counts from here. */
  private moduleVerifiedAt = 0
  private readonly releaseProvider: () => Promise<BrowserRelease>
  private readonly select: (release: BrowserRelease) => EngineRuntimeSelection | null
  private selection: EngineRuntimeSelection | null = null
  private readonly initializationOverrideMs: number | undefined
  /** Whether its matches are to be copied. */
  readonly images: boolean
  /** The worker said it can: one of an earlier release does not know the command. */
  private imagesReady = false
  releaseId = ''

  constructor(
    onEvent: (event: BrowserEngineEvent) => void,
    workerFactory: (url: string) => Worker = createBrowserWorker,
    policy: BrowserEnginePolicy = {},
    releaseProvider?: () => Promise<BrowserRelease>,
    select: (release: BrowserRelease) => EngineRuntimeSelection | null = selectEngineRuntime,
    /** Start engines that can be copied (`copyMatch`, `restoreMatch`); it costs the start time and memory. */
    images = false,
  ) {
    this.select = select
    this.images = images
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
      busyCapMs: policy.busyCapMs ?? BUSY_CAP_MS,
      busyReportMs: policy.busyReportMs ?? BUSY_REPORT_MS,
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
    /** A replay's recorded AI cuts; see `liveAiClock`. */
    aiCuts?: number[] | null,
    additionalAiDecks?: string[],
  ): Promise<BrowserMatch> {
    return this.scheduleMatch(() =>
      this.launch(
        deck1,
        deck2,
        seed,
        gameType,
        matchId,
        puzzle,
        undefined,
        aiCuts,
        additionalAiDecks,
      ),
    )
  }

  /**
   * Copies the running match with everything its engine holds. The match goes on, and an input sent
   * meanwhile waits for the copy. `refused` says why the engine cannot be copied where it stands.
   */
  async copyMatch(source: BrowserMatchSource): Promise<EngineCopy | { refused: string }> {
    this.assertCurrentSource(source)
    if (!this.tape || !this.imagesReady) {
      return { refused: 'The engine started without images' }
    }
    // Asked first: every command is taken in order, so the image stands where this does.
    const position = this.randomPosition()
    const upTo = this.tape.mark()
    const answer = await this.request('save-image', {})
    const tape = upTo()
    const random = await position
    if (!isRecord(answer) || !(answer['image'] instanceof Uint8Array)) {
      return { refused: isRecord(answer) ? String(answer['refused']) : 'unanswered' }
    }
    return random == null
      ? { refused: 'The random stream has no position' }
      : { engineBuild: this.releaseId, image: answer['image'], tape, random }
  }

  /** All that led to where the match stands, and its random stream there. */
  async stand(source: BrowserMatchSource): Promise<Pick<EngineCopy, 'tape'> & { random?: number }> {
    this.assertCurrentSource(source)
    const upTo = this.tape?.mark()
    const random = await this.randomPosition()
    return { tape: upTo?.() ?? [], random }
  }

  /**
   * Goes on with a copied match in a fresh worker, in place of `createMatch`; the copy must come
   * from this same release. The engine stands where it stood and says nothing until it is sent a
   * message.
   */
  restoreMatch(
    matchId: string,
    copy: EngineCopy,
    /** As in `createMatch`: all of the match's cuts, when inputs sent after the copy follow. */
    aiCuts: number[] | null,
  ): Promise<BrowserMatch> {
    return this.scheduleMatch(async () => {
      await this.ready(this.used)
      // The engine only sees that its data differs, and a release may change nothing but code.
      if (copy.engineBuild !== this.releaseId) {
        throw new Error('The copy is of another engine')
      }
      this.hasMatchHandle = true
      this.matches += 1
      await this.request('load-image', {
        image: copy.image,
        matchId,
        ...(aiCuts ? { aiCuts } : {}),
      })
      return { matchId, source: this.attach(matchId, null, new EngineTape(copy.tape)) }
    })
  }

  /**
   * Ends a replay started with recorded AI cuts: the AI's time limit is the clock's again. True when
   * the replay reached an AI search whose clock its cuts do not record: it may be another game.
   */
  async liveAiClock(): Promise<boolean> {
    return (await this.request('live-ai-clock', {})) === 'unrepeatable'
  }

  /** Where the match's random stream stands; undefined when the engine cannot tell. */
  async randomPosition(): Promise<number | undefined> {
    return streamPosition(await this.request('random-position', {}))
  }

  /** [decks] are in seat order; AI plays the seats that [people] leaves out. */
  createFriendMatch(
    decks: string[],
    people: number[],
    seed: number,
    gameType: 'constructed' | 'commander' | 'draft',
    onGuestFrame: (seat: number, frame: Uint8Array) => void,
    matchId?: string,
  ): Promise<BrowserFriendMatch> {
    return this.scheduleMatch(async () => {
      const [deck1 = '', deck2 = '', ...rest] = decks
      const visible = new Map(people.map((seat) => [seat, new GuestPrintings()]))
      const printed = decks.some((deck) => deck.includes(') '))
      const match = await this.launch(
        deck1,
        deck2,
        seed,
        gameType,
        matchId,
        undefined,
        {
          people,
          onGuestFrame: (seat, frame) => {
            if (printed) {
              visible.get(seat)?.observe(frame)
            }
            onGuestFrame(seat, frame)
          },
        },
        undefined,
        rest.length ? rest : undefined,
      )
      return {
        ...match,
        guestCardMeta: async (seat, ids) => {
          const allowed = await visible.get(seat)?.visible(ids)
          return allowed?.length ? this.fetchCardMeta(allowed) : new Map()
        },
        receiveGuest: async (seat, frame) => {
          await this.sendForSeat(match.source, frame, seat)
        },
        detachGuest: async (seat) => {
          this.assertCurrentSource(match.source)
          await this.request('detach-guest', { seat })
        },
      }
    })
  }

  private scheduleMatch<T extends BrowserMatch>(launch: () => Promise<T>): Promise<T> {
    const result = this.transition.then(launch)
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
    await this.ready()
    return this.request('validate-puzzle', { text })
  }
  async checkDecklist(text: string, gameType: string | undefined, isImport: boolean) {
    await this.ready()
    return this.request('decklist', { text, gameType, import: isImport })
  }
  /** Runs a draft or sealed command; the worker replays it from the request alone. */
  async limited(
    type: 'draft' | 'draft-pod' | 'draft-complete' | 'sealed',
    request: Record<string, unknown>,
  ): Promise<unknown> {
    await this.ready()
    return this.request(type, { request })
  }
  /** The worker catalog's version, which limited requests must name. */
  async catalogVersion(): Promise<string> {
    await this.ready()
    return this.loadedCatalogVersion
  }
  async advice(seat = 1): Promise<unknown> {
    return this.request('advice', { seat })
  }
  async memory(): Promise<unknown> {
    return this.request('memory', {})
  }
  /** A test's initialization override keeps the default ceiling. */
  private initializationCeilingMs(): number | undefined {
    return this.initializationOverrideMs === undefined
      ? this.selection?.initializationCeilingMs
      : undefined
  }

  private moduleCompileLimitMs(): number {
    return this.selection?.moduleCompileLimitMs ?? ENGINE_RUNTIME.moduleCompileLimitMs!
  }

  private initializationTimeoutMs(): number {
    return (
      this.initializationOverrideMs ??
      this.selection?.initializationTimeoutMs ??
      ENGINE_RUNTIME.initializationTimeoutMs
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
    void this.sendAndWait(source, bytes).then(
      (random) => source.inputArrived(bytes, random),
      (error: unknown) => {
        // Retiring a match, such as the recycle before a new one, rejects its unanswered
        // sends. That ends the old match only; the engine has not failed.
        if (source !== this.currentSource || source.isRetired) {
          return
        }
        this.fail(error instanceof Error ? error : new Error(String(error)))
      },
    )
  }

  /** Resolves with where the match's random stream stood when the message arrived, when known. */
  async sendAndWait(
    source: BrowserMatchSource,
    bytes: Uint8Array,
    silent = false,
  ): Promise<number | undefined> {
    return streamPosition(await this.sendForSeat(source, bytes, 1, silent))
  }

  private async sendForSeat(
    source: BrowserMatchSource,
    bytes: Uint8Array,
    seat: number,
    silent = false,
  ): Promise<unknown> {
    this.assertCurrentSource(source)
    const taken = this.tape?.sent(bytes)
    const answer = await this.request(
      'send',
      { payload: bytes, seat, ...(silent ? { silent: true } : {}) },
      this.friendMatch ? undefined : bytes,
    )
    taken?.(streamPosition(answer))
    return answer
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
    gameType: 'constructed' | 'commander' | 'draft' | 'puzzle',
    matchId?: string,
    puzzle?: { id: string; text: string },
    friend?: FriendMatchState,
    aiCuts?: number[] | null,
    additionalAiDecks?: string[],
  ): Promise<BrowserMatch> {
    await this.ready(this.matches >= this.policy.maxMatchesPerWorker)

    this.currentSource?.stop()
    this.currentSource = null
    this.friendMatch = null
    this.tape = null
    this.stopHeartbeat()
    if (this.hasMatchHandle) {
      await this.request('close', {})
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
      ...(friend ? { people: friend.people } : {}),
      ...(puzzle ? { puzzleId: puzzle.id, puzzleText: puzzle.text } : {}),
      ...(matchId ? { matchId } : {}),
      ...(this.selection?.aiTimeoutSeconds != null
        ? { aiTimeoutSeconds: this.selection.aiTimeoutSeconds }
        : {}),
      ...(aiCuts ? { aiCuts } : {}),
      ...(additionalAiDecks ? { additionalAiDecks } : {}),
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
    const tape = this.images ? new EngineTape() : null
    return {
      matchId: launch['matchId'],
      source: this.attach(launch['matchId'], friend ?? null, tape),
    }
  }

  private attach(
    matchId: string,
    friend: FriendMatchState | null,
    tape: EngineTape | null,
  ): BrowserMatchSource {
    this.lastStage = 'match-started'
    const source = new BrowserMatchSource(this, matchId)
    this.currentSource = source
    this.friendMatch = friend
    this.tape = tape
    this.lastGameStateId = 0
    this.startHeartbeat(this.worker!)
    return source
  }

  /**
   * Starts the runtime unless it is running. A failed worker, its start included, is replaced by
   * a fresh one: a Wasm module that trapped stays trapped, so nothing of it is reused.
   */
  private async ready(recycle = false): Promise<void> {
    if (this.disposed) {
      throw new Error('Browser engine disposed')
    }
    engineWanted.forEach((tell) => tell(this))
    await this.failureCapture
    if (this.disposed) {
      throw new Error('Browser engine disposed')
    }
    if (this.failure || recycle) {
      this.recycleReason = this.failure ? 'recovery' : 'match-limit'
      this.destroyWorker(new Error('Browser engine restarted'))
      this.initialization = null
      this.failure = null
    }
    await this.initialize()
    this.assertAvailable()
  }

  private initialize(): Promise<void> {
    this.initialization ??= this.startRuntime()
    return this.initialization
  }

  /** Starts a worker; a failed start ends in the engine's failure, which the next start replaces. */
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
        return this.request('initialize', {
          release,
          generation: this.generation,
          protocol: WORKER_PROTOCOL,
          moduleCompileLimitMs: this.moduleCompileLimitMs(),
          scopedGuestPrintings: true,
          ...(this.images ? { images: true as const } : {}),
        })
      })
      .then((version) => {
        this.loadedCatalogVersion = String(version)
      })
      .catch(async (error: unknown) => {
        this.fail(error instanceof Error ? error : new Error(String(error)))
        await this.failureCapture
        throw this.failure ?? error
      })
  }

  private createWorker(reason: string, release: BrowserRelease): void {
    this.lastStage = 'worker-create'
    // A browser that cannot run the engine starts no worker and selects no runtime, for every
    // engine user (a match, Draft, Sealed, a deck check). Injected test workers skip the check.
    const unsupported = this.workerFactory === createBrowserWorker && currentBrowserPreflight()
    if (unsupported) {
      reportUnsupportedBrowser(unsupported)
      throw this.failureFor(unsupported.message, 'worker-create', 'construction', 'worker')
    }
    const selection = this.select(release)
    if (!selection) {
      throw this.failureFor(
        'The game release has no engine. Refresh and retry.',
        'worker-create',
        'construction',
        'asset',
      )
    }
    this.selection = selection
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
    this.quietSince = Date.now()
    this.busySince = null
    this.history.reset()
    this.downloadedBytes = 0
    this.downloadedAt = null
    this.worker = worker
    this.failure = null
    this.matches = 0
    this.used = false
    this.imagesReady = false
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
    this.onEvent({
      event: reason === 'initial' ? 'engine-created' : 'engine-recycled',
      data: { ...this.diagnostics(), reason },
      at: performance.now(),
    })
  }

  private destroyWorker(error: Error): void {
    this.stopHeartbeat()
    this.currentSource?.stop()
    this.currentSource = null
    this.friendMatch = null
    this.tape = null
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
    if (!this.friendMatch) {
      this.history.output(messages)
    }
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
    this.onEvent({ event: 'error', data: error, at: performance.now() })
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
    if (data.event === 'busy') {
      this.receiveBusy()
      return
    }
    if (data.event === 'reply' || data.event === 'frame' || data.event === 'command-start') {
      this.endQuiet()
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
        this.downloadedAt = Date.now()
      }
      this.commands.downloadProgress()
      return
    }
    if (data.event === 'module-verified') {
      this.moduleVerifiedAt = Date.now()
    }
    if (data.event === 'images-ready') {
      this.imagesReady = true
      return
    }
    if (data.event === 'module-compiling') {
      // A worker still compiling may hold the start open to its own limit, plus time for its
      // failure to arrive, so that failure names the cause rather than a host timeout.
      this.commands.compileProgress(
        this.moduleVerifiedAt,
        this.moduleVerifiedAt + this.moduleCompileLimitMs() + COMPILE_REPLY_MARGIN_MS,
      )
      this.onEvent(data)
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
        const failure = this.failureFor(
          String(data.data['error']),
          operation,
          data.data['stalePage'] === true
            ? 'stale-page'
            : data.data['compileTimedOut'] === true
              ? 'compile-timeout'
              : 'command-error',
          undefined,
          undefined,
          {
            ...(data.data['stalled'] === true && { downloadStalled: true }),
            ...(data.data['trapped'] === true && { engineTrapped: true }),
          },
        )
        this.commands.reject(id, failure)
        if (operation === 'save-image') {
          // The match would only learn at its next move that the engine under it broke.
          this.fail(failure)
        }
      } else {
        this.commands.resolve(id, data.data['result'])
      }
    } else if (data.event === 'frame' && isRecord(data.data)) {
      const matchId = data.data['matchId']
      const payload = data.data['payload']
      if (
        typeof matchId === 'string' &&
        payload instanceof Uint8Array &&
        this.currentSource?.matchId === matchId
      ) {
        const seat = Number(data.data['seat'])
        if (seat === 1) {
          this.tape?.frame(payload)
          this.currentSource.receiveFrame(payload)
        } else {
          this.friendMatch?.onGuestFrame(seat, payload)
        }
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

  /**
   * The engine is inside a long synchronous step: it cannot answer a heartbeat until the step
   * ends, but it posts a busy mark every few seconds. A mark counts as the heartbeat's answer and
   * restarts the executing command's deadline, until the stretch without a frame or reply passes
   * the busy cap. Counted marks go on to the host (`busy`) for its own progress deadline.
   */
  private receiveBusy(): void {
    if (Date.now() - this.quietSince > this.policy.busyCapMs) {
      return
    }
    this.busySince ??= Date.now()
    if (this.heartbeatPending?.worker === this.worker) {
      if (this.heartbeatDeadline) {
        clearTimeout(this.heartbeatDeadline)
      }
      this.heartbeatDeadline = null
      this.heartbeatPending = null
    }
    this.commands.busy()
    this.onEvent({ event: 'busy', at: performance.now() })
  }

  /**
   * A frame or answer ends a busy stretch. One whose marks span the report threshold is reported
   * with the time from its first mark, so one stray mark after a quiet AI turn is not a busy wait.
   */
  private endQuiet(): void {
    const now = Date.now()
    const durationMs = this.busySince === null ? 0 : now - this.busySince
    if (durationMs >= this.policy.busyReportMs) {
      this.onEvent({ event: 'busy-wait', data: { durationMs }, at: performance.now() })
    }
    this.busySince = null
    this.quietSince = now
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

  private request<K extends EngineCommandType>(
    type: K,
    args: EngineCommandMessages[K],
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
    } else {
      this.used = true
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
      'module-verified': 'module-verified',
      'runtime-ready': 'runtime-ready',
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
        ...(operation === 'initialize' || operation === 'worker-load'
          ? {
              downloadedBytes: this.downloadedBytes,
              ...(this.downloadedAt === null
                ? {}
                : { downloadIdleMs: Math.max(0, Date.now() - this.downloadedAt) }),
            }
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
    if (this.lastStage === 'engine-ready' || this.lastStage === 'module-verified') {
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

import type {
  BrowserFailureDiagnostic,
  BrowserFailureStage,
  EngineRuntimeName,
} from '@shared/observability/analytics'

/** How the browser runs the engine: compiled ahead of time to WasmGC. */
export type EngineRuntime = EngineRuntimeName

/**
 * Keys earlier releases kept: a runtime override, which could hold `cheerpj`, and the Wasm
 * rollout bucket. Nothing reads them now; `clearRetiredRuntimeChoice` removes them.
 */
export const RETIRED_RUNTIME_KEYS = ['forgeweb:engine-runtime', 'forgeweb:engine-rollout-bucket']

/** The device class a worker start reports, so telemetry can split phones and tablets from desktops. */
export type EngineDeviceClass = 'desktop' | 'mobile'

/** What the runtime needs from the release: its worker script and the files Play downloads first. */
export type EngineRuntimeEntry = { worker: string; startupAssets: string[] }

export type EngineRuntimeRelease = {
  startupAssets: string[]
  runtimes?: Partial<Record<EngineRuntime, EngineRuntimeEntry>>
}

/** What the page knows about the runtime regardless of the release. */
export type EngineRuntimeDescriptor = {
  /**
   * How long the worker may go without answering `initialize`, and without receiving download
   * bytes, before the start fails.
   */
  initializationTimeoutMs: number
  /** The most download progress can stretch `initialize` to, from its start. */
  initializationCeilingMs?: number
  /**
   * How long the worker gives the verified module to compile and instantiate. Its ticks keep
   * `initialize` open meanwhile, past the idle deadline and the download ceiling.
   */
  moduleCompileLimitMs?: number
  /** Forge's time limit for one AI decision, in seconds. */
  aiTimeoutSeconds?: number
}

/**
 * The 60 s deadline restarts with every downloaded byte, and downloads may stretch it to 540 s,
 * so the clock effectively starts once the module has arrived: a slow connection does not look
 * like a failed start, while a catalog that hangs in its install fails after 60 s and offers a
 * retry. The worker's per-download stall retries (50 s at most) end inside this deadline, so a
 * stalled download fails naming the stall. Compiling the verified module takes seconds, but a
 * browser that compiles it with its optimizing tier only (Firefox on some phones) takes minutes:
 * about 57 s on a fast desktop forced onto that path, so 3-4 times that on a slow phone. The
 * worker reports every 10 s while it compiles, each report restarting the 60 s up to 4 minutes
 * and 15 s after the module arrived; the 540 s does not count that time. It gives up itself at
 * 4 minutes and fails naming the browser, without a restart; a worker that stops reporting fails
 * 60 s later. AI decisions are limited to 15 s, so a single decision stays well inside the 60 s
 * heartbeat and command deadlines.
 */
export const ENGINE_RUNTIME: EngineRuntimeDescriptor = {
  initializationTimeoutMs: 60_000,
  initializationCeilingMs: 540_000,
  moduleCompileLimitMs: 240_000,
  aiTimeoutSeconds: 15,
}

export type EngineRuntimeSelection = EngineRuntimeDescriptor & {
  runtime: EngineRuntime
  entry: EngineRuntimeEntry
  /** Whether a desktop or a phone or tablet started the worker; reported only. */
  device: EngineDeviceClass
}

/** The startup step a failed start reached, as the `failed` lifecycle event reports it. */
export type EngineStartStage = 'worker-load' | 'manifest' | 'module-compile' | 'catalog-init'

// Before the worker reports `runtime-ready`, it is still downloading, compiling and instantiating
// its runtime; after it, a failure is in the engine's start or its catalog install.
const MODULE_STAGES = new Set<BrowserFailureStage>([
  'attempt',
  'worker-create',
  'worker-created',
  'worker-online',
  'initializing',
  'release-ready',
  'module-verified',
])

/** Whether a failed start stopped before the worker's runtime was ready: still loading it. */
export function beforeRuntimeReady(stage: BrowserFailureStage | undefined): boolean {
  return stage !== undefined && MODULE_STAGES.has(stage)
}

/** Names the startup step a failed start reached, from the engine's failure diagnostic. */
export function startStage(
  diagnostic: Pick<BrowserFailureDiagnostic, 'operation' | 'category' | 'lastStage'>,
): EngineStartStage {
  if (diagnostic.operation === 'worker-create' && diagnostic.category === 'asset') {
    return 'manifest'
  }
  if (diagnostic.operation === 'worker-create' || diagnostic.operation === 'worker-load') {
    return 'worker-load'
  }
  return beforeRuntimeReady(diagnostic.lastStage) ? 'module-compile' : 'catalog-init'
}

/** The release's Wasm entry, or null when it has none or a malformed one. */
export function runtimeEntry(release: EngineRuntimeRelease): EngineRuntimeEntry | null {
  return release.runtimes?.wasm ?? null
}

// A struct allocation (WasmGC) and a `try_table` catching a thrown tag (exnref exception
// handling), the encodings the compiled engine uses. Validating it compiles and runs nothing.
const WASM_ENGINE_PROBE = new Uint8Array([
  0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x02, 0x5f, 0x01, 0x7f, 0x00, 0x60,
  0x00, 0x00, 0x03, 0x02, 0x01, 0x01, 0x0d, 0x03, 0x01, 0x00, 0x01, 0x0a, 0x16, 0x01, 0x14, 0x00,
  0x41, 0x00, 0xfb, 0x00, 0x00, 0x1a, 0x02, 0x40, 0x1f, 0x40, 0x01, 0x00, 0x00, 0x00, 0x08, 0x00,
  0x0b, 0x0b, 0x0b,
])

/** Whether this browser validates WasmGC with exception handling. */
export function wasmEngineSupported(
  wasm: Pick<typeof WebAssembly, 'validate'> | undefined = globalThis.WebAssembly,
): boolean {
  try {
    return wasm?.validate(WASM_ENGINE_PROBE) === true
  } catch {
    return false
  }
}

type DeviceNavigator = {
  userAgent?: string
  maxTouchPoints?: number
  userAgentData?: { mobile?: boolean }
}

function coarsePrimaryPointer(): boolean {
  try {
    return globalThis.matchMedia?.('(pointer: coarse)').matches === true
  } catch {
    return false
  }
}

/**
 * Whether this is a desktop browser, for the device class telemetry reports. A tablet asking for
 * desktop sites sends a desktop user agent: iPadOS a Macintosh one, told apart by its touch
 * points, and Android a Linux one, told apart by a touch screen as its primary pointer. A touch
 * laptop's primary pointer stays fine.
 */
export function desktopBrowser(
  nav: DeviceNavigator | undefined = globalThis.navigator as DeviceNavigator | undefined,
  coarsePointer: () => boolean = coarsePrimaryPointer,
): boolean {
  if (!nav || nav.userAgentData?.mobile) {
    return false
  }
  const agent = nav.userAgent ?? ''
  if (/Android|iPhone|iPad|iPod/i.test(agent)) {
    return false
  }
  const touch = (nav.maxTouchPoints ?? 0) > 1
  return !(touch && (/Macintosh/.test(agent) || coarsePointer()))
}

/** This browser's device class. */
export function engineDeviceClass(
  desktop: () => boolean = () => desktopBrowser(),
): EngineDeviceClass {
  return desktop() ? 'desktop' : 'mobile'
}

type RetiredStores = Pick<Storage, 'removeItem'> | undefined

/**
 * Removes the runtime choice earlier releases stored, so a tab or device that kept `cheerpj`
 * (an override, or a session that fell back) is not left holding a value that no longer applies.
 */
export function clearRetiredRuntimeChoice(
  stores: () => RetiredStores[] = () => [readStore('sessionStorage'), readStore('localStorage')],
): void {
  for (const store of stores()) {
    for (const key of RETIRED_RUNTIME_KEYS) {
      try {
        store?.removeItem(key)
      } catch {
        /* Storage may be blocked; there is nothing to clear then. */
      }
    }
  }
}

function readStore(name: 'sessionStorage' | 'localStorage'): Storage | undefined {
  try {
    return globalThis[name]
  } catch {
    return undefined
  }
}

/** The runtime for a new worker: Wasm, with the release's entry, or null when it has none. */
export function selectEngineRuntime(
  release: EngineRuntimeRelease,
  device: () => EngineDeviceClass = engineDeviceClass,
): EngineRuntimeSelection | null {
  const entry = runtimeEntry(release)
  return entry ? { ...ENGINE_RUNTIME, runtime: 'wasm', entry, device: device() } : null
}

import type { Device } from '@contract/table-wire'
import type { BrowserFailureDiagnostic, BrowserFailureStage } from '@shared/observability/analytics'
import type { BrowserRelease } from './browser-release'

/** The device class `engine-unsupported` reports, so telemetry can split phones and tablets from desktops. */
export type EngineDeviceClass = 'desktop' | 'mobile'

/**
 * What the WasmGC engine needs from the release, under `runtimes.wasm`: its worker script and the
 * files Play downloads first.
 */
export type EngineRuntimeEntry = { worker: string; startupAssets: string[] }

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
 * retry. An individual download reports its stall inside the host's idle deadline, keeping the
 * same request open while it is slow. Compiling the verified module takes seconds, but a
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

export const STILL_DOWNLOADING = 'Still downloading game files…'
export const DOWNLOAD_DID_NOT_FINISH = 'The game download didn’t finish.'
export const DOWNLOAD_DID_NOT_LOAD = 'Some game files couldn’t load.'

export function assetWaitState(data: unknown) {
  const state = (data as { state?: unknown } | null)?.state
  return state === 'waiting' ||
    state === 'resumed' ||
    state === 'no-data' ||
    state === 'interrupted'
    ? state
    : undefined
}

export function downloadFailureText(diagnostic: BrowserFailureDiagnostic): string | undefined {
  return diagnostic.downloadStalled
    ? DOWNLOAD_DID_NOT_FINISH
    : diagnostic.downloadFailed
      ? DOWNLOAD_DID_NOT_LOAD
      : undefined
}

export type EngineRuntimeSelection = EngineRuntimeDescriptor & { entry: EngineRuntimeEntry }

/** Release shape for tests that inject a worker without a manifest provider. */
export const injectedWorkerRelease: BrowserRelease = {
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

/** A new worker may help an engine fault, but not an exhausted download or compile. */
export function startAutoRetryable(diagnostic: BrowserFailureDiagnostic): boolean {
  return !(
    diagnostic.commandDeadline === 'ceiling' ||
    diagnostic.downloadStalled === true ||
    diagnostic.downloadFailed === true ||
    diagnostic.kind === 'compile-timeout' ||
    diagnostic.kind === 'stale-page' ||
    (diagnostic.commandDeadline === 'idle' && beforeRuntimeReady(diagnostic.lastStage))
  )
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

export type DeviceNavigator = {
  userAgent?: string
  maxTouchPoints?: number
  userAgentData?: { mobile?: boolean; brands?: { brand: string }[] }
}

/** Chrome itself: other browsers built on it name themselves beside it, or in its place. */
export function isChrome({ userAgent = '', userAgentData }: DeviceNavigator): boolean {
  return userAgentData?.brands
    ? userAgentData.brands.some(({ brand }) => brand === 'Google Chrome')
    : /Chrome\/[\d.]+(?: Mobile)? Safari\/[\d.]+$/.test(userAgent) &&
        !/; wv\)|SamsungBrowser\//.test(userAgent)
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
  return !(desktopModeIpad(nav) || ((nav.maxTouchPoints ?? 0) > 1 && coarsePointer()))
}

export const phoneScreen = (screen: { width: number; height: number } | undefined) =>
  !!screen && Math.min(screen.width, screen.height) < 600

/** What a private table's log says about this device: nothing finer than these three. */
export function deviceClass(
  nav: DeviceNavigator = globalThis.navigator,
  screen: { width: number; height: number } | undefined = globalThis.screen,
): Device {
  if (desktopBrowser(nav)) {
    return 'desktop'
  }
  return phoneScreen(screen) ? 'phone' : 'tablet'
}

/** Firefox and its relatives, by engine: Firefox on iOS runs WebKit and says only `like Gecko`. */
export const geckoBrowser = (nav: DeviceNavigator = globalThis.navigator) =>
  /Gecko\//.test(nav?.userAgent ?? '')

/** Whether this is iPadOS asking for desktop sites: a Macintosh user agent with touch points. */
export function desktopModeIpad(nav: DeviceNavigator): boolean {
  return /Macintosh/.test(nav.userAgent ?? '') && (nav.maxTouchPoints ?? 0) > 1
}

/**
 * The iOS or iPadOS version whose WebKit fails valid WebAssembly casts, or null. iOS 18.4 and
 * 18.5 (WebKit bug 293113, fixed in 18.6) load the type of a function reference wrongly in their
 * optimizing tier, but only on iPhone and iPad, so the engine traps at its first hot loop. Every
 * browser on iOS runs that WebKit; iPadOS asking for desktop sites names only its Safari version.
 * Earlier versions fail the engine probe; a Mac runs the same version correctly.
 */
export function faultyWasmCastVersion(
  nav: DeviceNavigator | undefined = globalThis.navigator as DeviceNavigator | undefined,
): string | null {
  const agent = nav?.userAgent ?? ''
  const version =
    /(?:iPhone|iPad|iPod).* OS (\d+)_(\d+)/.exec(agent) ??
    (nav && desktopModeIpad(nav) ? /Version\/(\d+)\.(\d+)/.exec(agent) : null)
  return version?.[1] === '18' && (version[2] === '4' || version[2] === '5')
    ? `18.${version[2]}`
    : null
}

/** This browser's device class. */
export function engineDeviceClass(
  desktop: () => boolean = () => desktopBrowser(),
): EngineDeviceClass {
  return desktop() ? 'desktop' : 'mobile'
}

/** The engine for a new worker, with the release's Wasm entry, or null when it has none. */
export function selectEngineRuntime(release: {
  runtimes?: { wasm?: EngineRuntimeEntry }
}): EngineRuntimeSelection | null {
  const entry = release.runtimes?.wasm
  return entry ? { ...ENGINE_RUNTIME, entry } : null
}

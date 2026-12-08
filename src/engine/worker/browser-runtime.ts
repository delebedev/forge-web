import type {
  BrowserFailureDiagnostic,
  BrowserFailureStage,
  EngineRuntimeName,
} from '@shared/observability/analytics'
import { parseWasmShare, WASM_SHARE_ENV } from './wasm-share'

/** The two ways the browser can run the engine: a JVM in the browser, or the engine compiled to WasmGC. */
export type EngineRuntime = EngineRuntimeName

/**
 * The percentage of browsers that run Wasm, fixed when the frontend is built
 * (`VITE_ENGINE_WASM_SHARE`, validated by the build; unset is 100). The rest run CheerpJ.
 */
export const ENGINE_WASM_SHARE = parseWasmShare(import.meta.env?.[WASM_SHARE_ENV])

/** Internal override: `?engine-runtime=wasm|cheerpj|auto` for this tab, or the storage key on this device. */
export const ENGINE_RUNTIME_PARAM = 'engine-runtime'
export const ENGINE_RUNTIME_STORAGE_KEY = 'forgeweb:engine-runtime'

/** This browser's rollout bucket, 0 to 99, drawn once; the browser runs Wasm when it is below the share. */
export const ENGINE_ROLLOUT_BUCKET_KEY = 'forgeweb:engine-rollout-bucket'

/**
 * Why a worker runs its runtime: `forced` by the override, `rollout` (unforced Wasm), `holdback`
 * (outside the Wasm share), `unsupported` (no WasmGC), `no-entry` (the release has no Wasm
 * entry) or `fallback` (Wasm failed in this page session).
 */
export type EngineRuntimeReason =
  'forced' | 'rollout' | 'holdback' | 'unsupported' | 'no-entry' | 'fallback'

/** The device class a selection reports, so telemetry can split phones and tablets from desktops. */
export type EngineDeviceClass = 'desktop' | 'mobile'

/**
 * Wasm failures in one page session after which new engines run on CheerpJ. The first failure
 * keeps Wasm so the same-runtime recovery path is unchanged; a second suggests a runtime fault.
 */
const WASM_FAILURES_BEFORE_SWITCH = 2

/** What one runtime needs from the release: its worker script and the files Play downloads first. */
export type EngineRuntimeEntry = { worker: string; startupAssets: string[] }

export type EngineRuntimeRelease = {
  startupAssets: string[]
  runtimes?: Partial<Record<EngineRuntime, EngineRuntimeEntry>>
}

/** What the page knows about a runtime regardless of the release. */
export type EngineRuntimeDescriptor = {
  /**
   * How long the worker may go without answering `initialize`, and without receiving download
   * bytes, before the start fails or falls back.
   */
  initializationTimeoutMs: number
  /**
   * The most download progress can stretch `initialize` to, from its start. Unset, three times
   * `initializationTimeoutMs`, as for every other command.
   */
  initializationCeilingMs?: number
  /** Forge's time limit for one AI decision, in seconds; unset keeps Forge's own default. */
  aiTimeoutSeconds?: number
}

/**
 * CheerpJ keeps the limits it has always had. Wasm's 60 s deadline is provisional, to be tuned
 * from measured start times. It restarts with every downloaded byte, and downloads may stretch
 * it to CheerpJ's ceiling (3 × 180 s), so the clock effectively starts once the module has
 * arrived: a slow connection does not look like a failed Wasm start, while a module that hangs
 * in compilation or a catalog that hangs in its install falls back after 60 s. Wasm's AI
 * decisions are limited to 15 s, so a single decision stays well inside the 60 s heartbeat and
 * command deadlines.
 */
export const ENGINE_RUNTIMES: Record<EngineRuntime, EngineRuntimeDescriptor> = {
  cheerpj: { initializationTimeoutMs: 180_000 },
  wasm: { initializationTimeoutMs: 60_000, initializationCeilingMs: 540_000, aiTimeoutSeconds: 15 },
}

export type EngineRuntimeSelection = EngineRuntimeDescriptor & {
  runtime: EngineRuntime
  entry: EngineRuntimeEntry
  /** Chosen by the internal override; a forced runtime never falls back. */
  forced: boolean
  reason: EngineRuntimeReason
  /** The build's Wasm share, reported with the selection. */
  wasmShare: number
  /** Whether a desktop or a phone or tablet chose; reported only, it does not decide the runtime. */
  device: EngineDeviceClass
}

/** The stage a Wasm start failed at, as the fallback event reports it. */
export type EngineFallbackStage =
  'worker-load' | 'manifest' | 'module-compile' | 'catalog-init' | 'match'

// Before the worker reports `runtime-ready`, it is still downloading, compiling and instantiating
// its runtime; after it, a failure is in the engine's start or its catalog install.
const MODULE_STAGES = new Set<BrowserFailureStage>([
  'attempt',
  'worker-create',
  'worker-created',
  'worker-online',
  'initializing',
  'release-ready',
])

/** Names the startup step a failed Wasm start reached, from the engine's failure diagnostic. */
export function fallbackStage(
  diagnostic: Pick<BrowserFailureDiagnostic, 'operation' | 'category' | 'lastStage'>,
): EngineFallbackStage {
  if (diagnostic.operation === 'worker-create' && diagnostic.category === 'asset') {
    return 'manifest'
  }
  if (diagnostic.operation === 'worker-create' || diagnostic.operation === 'worker-load') {
    return 'worker-load'
  }
  return MODULE_STAGES.has(diagnostic.lastStage) ? 'module-compile' : 'catalog-init'
}

export const CHEERPJ_WORKER = 'web/engine-worker.js'

/**
 * Schema-2 manifests before runtime entries name only the CheerpJ worker and its startup set,
 * and those top-level fields still describe CheerpJ for tabs that predate runtime entries.
 */
export function runtimeEntry(
  release: EngineRuntimeRelease,
  runtime: EngineRuntime,
): EngineRuntimeEntry | null {
  const entry = release.runtimes?.[runtime]
  if (entry) {
    return entry
  }
  return runtime === 'cheerpj'
    ? { worker: CHEERPJ_WORKER, startupAssets: release.startupAssets }
    : null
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
 * Whether this is a desktop browser, for the device class telemetry reports; phones and tablets
 * follow the same Wasm share as desktops. A tablet asking for desktop sites sends a desktop user agent: iPadOS a
 * Macintosh one, told apart by its touch points, and Android a Linux one, told apart by a touch
 * screen as its primary pointer. A touch laptop's primary pointer stays fine.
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

/**
 * This browser's rollout bucket: drawn once from `crypto.getRandomValues` and kept in local
 * storage, so the browser stays in or out of the share between visits, and lowering the share
 * keeps the lower buckets on Wasm. Null when storage is unavailable.
 */
export function engineRolloutBucket(
  storage: Pick<Storage, 'getItem' | 'setItem'> | undefined = readStorage(),
  random: (array: Uint32Array) => Uint32Array = (array) => crypto.getRandomValues(array),
): number | null {
  try {
    if (!storage) {
      return null
    }
    const stored = storage.getItem(ENGINE_ROLLOUT_BUCKET_KEY)
    if (stored !== null && /^[1-9]?[0-9]$/.test(stored)) {
      return Number(stored)
    }
    const bucket = random(new Uint32Array(1))[0]! % 100
    storage.setItem(ENGINE_ROLLOUT_BUCKET_KEY, String(bucket))
    return bucket
  } catch {
    return null
  }
}

function readStorage(): Storage | undefined {
  try {
    return globalThis.localStorage
  } catch {
    return undefined
  }
}

function parseRuntime(value: string | null | undefined): EngineRuntime | null {
  return value === 'cheerpj' || value === 'wasm' ? value : null
}

type OverrideSources = {
  search: string
  session: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | undefined
  local: Pick<Storage, 'getItem'> | undefined
}

function browserOverrideSources(): OverrideSources {
  const read = <T>(get: () => T): T | undefined => {
    try {
      return get()
    } catch {
      return undefined
    }
  }
  return {
    search: read(() => globalThis.location?.search) ?? '',
    session: read(() => globalThis.sessionStorage),
    local: read(() => globalThis.localStorage),
  }
}

/**
 * The internal override. The query parameter lasts for the tab, so it survives navigation;
 * `auto` clears it. Otherwise the device's storage key applies. Unknown values are ignored.
 */
export function engineRuntimeOverride(
  sources: OverrideSources = browserOverrideSources(),
): EngineRuntime | null {
  try {
    const requested = new URLSearchParams(sources.search).get(ENGINE_RUNTIME_PARAM)
    if (requested === 'auto') {
      sources.session?.removeItem(ENGINE_RUNTIME_STORAGE_KEY)
    } else if (parseRuntime(requested)) {
      sources.session?.setItem(ENGINE_RUNTIME_STORAGE_KEY, requested!)
    }
    return (
      parseRuntime(sources.session?.getItem(ENGINE_RUNTIME_STORAGE_KEY)) ??
      parseRuntime(sources.local?.getItem(ENGINE_RUNTIME_STORAGE_KEY))
    )
  } catch {
    return null
  }
}

type EngineRuntimePolicyOptions = {
  /** Percentage of browsers that run Wasm; the build's share by default. */
  wasmShare?: number
  descriptors?: Record<EngineRuntime, EngineRuntimeDescriptor>
  override?: () => EngineRuntime | null
  wasmSupported?: () => boolean
  desktop?: () => boolean
  bucket?: () => number | null
}

/** Chooses the runtime for each new worker and keeps CheerpJ once Wasm has failed this page session. */
export class EngineRuntimePolicy {
  private readonly wasmShare: number
  private readonly override: () => EngineRuntime | null
  private readonly wasmSupported: () => boolean
  private readonly desktop: () => boolean
  private readonly bucket: () => number | null
  private readonly descriptors: Record<EngineRuntime, EngineRuntimeDescriptor>
  private supported: boolean | null = null
  private deviceClass: EngineDeviceClass | null = null
  private drawnBucket: number | null | undefined
  private wasmFailures = 0
  private fellBack = false

  constructor({
    wasmShare = ENGINE_WASM_SHARE,
    override = engineRuntimeOverride,
    wasmSupported = wasmEngineSupported,
    desktop = () => desktopBrowser(),
    bucket = engineRolloutBucket,
    descriptors = ENGINE_RUNTIMES,
  }: EngineRuntimePolicyOptions = {}) {
    this.descriptors = descriptors
    this.wasmShare = wasmShare
    this.override = override
    this.wasmSupported = wasmSupported
    this.desktop = desktop
    this.bucket = bucket
  }

  /**
   * A forced runtime skips every other rule, so a tester can run either on any device and sees
   * its failure. Unforced Wasm needs a manifest entry, no fallback in this page session, a
   * browser that validates WasmGC and a bucket inside the share, on any device; otherwise
   * CheerpJ runs silently.
   */
  select(release: EngineRuntimeRelease): EngineRuntimeSelection {
    const forced = this.override()
    const wasm = runtimeEntry(release, 'wasm')
    const choose = (
      runtime: EngineRuntime,
      entry: EngineRuntimeEntry,
      reason: EngineRuntimeReason,
    ) => ({
      ...this.descriptors[runtime],
      runtime,
      entry,
      forced: reason === 'forced',
      reason,
      wasmShare: this.wasmShare,
      device: this.device(),
    })
    const cheerpj = (reason: EngineRuntimeReason) =>
      choose('cheerpj', runtimeEntry(release, 'cheerpj')!, reason)
    if (forced === 'cheerpj') {
      return cheerpj('forced')
    }
    if (!wasm) {
      return cheerpj('no-entry')
    }
    if (forced === 'wasm') {
      return choose('wasm', wasm, 'forced')
    }
    if (this.fellBack) {
      return cheerpj('fallback')
    }
    if (!this.capable()) {
      return cheerpj('unsupported')
    }
    return this.inShare() ? choose('wasm', wasm, 'rollout') : cheerpj('holdback')
  }

  /** Whether a failed start on this selection retries on CheerpJ. */
  canFallBack(selection: EngineRuntimeSelection): boolean {
    return selection.runtime === 'wasm' && !selection.forced && !this.fellBack
  }

  /** Every later selection in this page session is CheerpJ. */
  fallBack(): void {
    this.fellBack = true
  }

  /**
   * Counts a failure after Wasm started. Returns true when it switches the page session to
   * CheerpJ, which applies to the next worker; the failed game keeps its recovery flow.
   */
  noteFailure(selection: EngineRuntimeSelection): boolean {
    if (!this.canFallBack(selection)) {
      return false
    }
    this.wasmFailures += 1
    if (this.wasmFailures < WASM_FAILURES_BEFORE_SWITCH) {
      return false
    }
    this.fallBack()
    return true
  }

  private capable(): boolean {
    this.supported ??= this.wasmSupported()
    return this.supported
  }

  private device(): EngineDeviceClass {
    this.deviceClass ??= this.desktop() ? 'desktop' : 'mobile'
    return this.deviceClass
  }

  /** Share 100 needs no bucket and share 0 admits nobody; a browser without a bucket is out. */
  private inShare(): boolean {
    if (this.wasmShare >= 100) {
      return true
    }
    if (this.wasmShare <= 0) {
      return false
    }
    if (this.drawnBucket === undefined) {
      this.drawnBucket = this.bucket()
    }
    return this.drawnBucket !== null && this.drawnBucket < this.wasmShare
  }
}

/** The page session's runtime policy, shared by every engine and the lobby warmup. */
export const engineRuntimePolicy = new EngineRuntimePolicy()

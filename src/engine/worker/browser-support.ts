import { trackEngineUnsupported } from '@shared/observability/analytics'
import { engineDeviceClass, wasmEngineSupported } from './browser-runtime'

export type BrowserCapabilities = {
  secureContext: boolean
  hostname: string
  worker: boolean
  wasm: boolean
  /** WebAssembly with garbage collection and exception handling, which the engine is built for. */
  wasmEngine: boolean
  decompressionStream: boolean
  subtleCrypto: boolean
}

export type BrowserPreflightFailure = {
  reason: 'insecure-context' | 'missing-engine-apis' | 'missing-required-apis'
  capability:
    'secure-context' | 'worker' | 'wasm' | 'wasm-gc' | 'decompression-stream' | 'subtle-crypto'
  message: string
}

/** What to do about it; the match view's panel already says the browser can't run the game. */
export const UPDATE_BROWSER_STEPS =
  'Update it to the latest version, or open Forge Web in a current Chrome, Edge, Firefox or Safari.'
/** What a player whose browser cannot run the engine reads on Play. */
export const UPDATE_BROWSER = `This browser can't run the game. ${UPDATE_BROWSER_STEPS}`

export function browserPreflight(
  capabilities: BrowserCapabilities,
): BrowserPreflightFailure | null {
  if (
    !capabilities.secureContext &&
    !['localhost', '127.0.0.1', '[::1]', '::1'].includes(capabilities.hostname)
  ) {
    return {
      reason: 'insecure-context',
      capability: 'secure-context',
      message: 'Open this page over HTTPS or from localhost to run the local engine.',
    }
  }
  if (!capabilities.worker) {
    return {
      reason: 'missing-engine-apis',
      capability: 'worker',
      message: 'This browser cannot run the local engine because Web Workers are unavailable.',
    }
  }
  if (!capabilities.wasm) {
    return { reason: 'missing-engine-apis', capability: 'wasm', message: UPDATE_BROWSER }
  }
  if (!capabilities.wasmEngine) {
    return { reason: 'missing-engine-apis', capability: 'wasm-gc', message: UPDATE_BROWSER }
  }
  if (!capabilities.decompressionStream) {
    return {
      reason: 'missing-required-apis',
      capability: 'decompression-stream',
      message: 'This browser is missing the decompression API required by the local engine.',
    }
  }
  if (!capabilities.subtleCrypto) {
    return {
      reason: 'missing-required-apis',
      capability: 'subtle-crypto',
      message: 'This browser is missing the cryptography API required by the local engine.',
    }
  }
  return null
}

export function browserPreflightFailure(capabilities: BrowserCapabilities): string | null {
  return browserPreflight(capabilities)?.message ?? null
}

export function currentBrowserPreflight(): BrowserPreflightFailure | null {
  return browserPreflight({
    secureContext: window.isSecureContext,
    hostname: location.hostname,
    worker: typeof Worker !== 'undefined',
    wasm: typeof WebAssembly !== 'undefined',
    wasmEngine: wasmEngineSupported(),
    decompressionStream: typeof DecompressionStream !== 'undefined',
    subtleCrypto: typeof crypto !== 'undefined' && crypto.subtle != null,
  })
}

let unsupportedReported = false

/**
 * Sends `engine-unsupported` once per page for a browser that lacks what the engine needs. An
 * insecure context is a deployment fault, not the player's browser, so it is not counted.
 */
export function reportUnsupportedBrowser(failure: BrowserPreflightFailure | null): void {
  if (!failure || failure.reason === 'insecure-context' || unsupportedReported) {
    return
  }
  unsupportedReported = true
  trackEngineUnsupported({ capability: failure.capability, device: engineDeviceClass() })
}

export function resetUnsupportedReportForTest(): void {
  unsupportedReported = false
}

export function currentBrowserPreflightFailure(): string | null {
  return currentBrowserPreflight()?.message ?? null
}

import type { Device } from '@contract/table-wire'
import { trackEngineUnsupported } from '@shared/observability/analytics'
import { unsupportedBrowserHealth } from '../runtime/game-health'
import {
  desktopBrowser,
  desktopModeIpad,
  engineDeviceClass,
  faultyWasmCastVersion,
  wasmEngineSupported,
  type DeviceNavigator,
} from './browser-runtime'

export type BrowserCapabilities = {
  secureContext: boolean
  hostname: string
  worker: boolean
  wasm: boolean
  /** WebAssembly with garbage collection and exception handling, which the engine is built for. */
  wasmEngine: boolean
  /** The iOS version whose WebKit fails the engine's casts (`faultyWasmCastVersion`), or null. */
  faultyWasmCasts: string | null
  subtleCrypto: boolean
}

export type BrowserPreflightFailure = {
  reason: 'insecure-context' | 'missing-engine-apis' | 'missing-required-apis'
  capability: 'secure-context' | 'worker' | 'wasm' | 'wasm-gc' | 'wasm-cast' | 'subtle-crypto'
  message: string
}

/** The system of an iPhone or iPad, or null on any other device. */
function appleSystem(
  nav: DeviceNavigator,
  screen: { width: number; height: number } | undefined,
): 'iOS' | 'iPadOS' | null {
  const agent = nav.userAgent ?? ''
  if (/iPhone|iPod/.test(agent)) {
    return 'iOS'
  }
  if (/iPad/.test(agent)) {
    return 'iPadOS'
  }
  if (!desktopModeIpad(nav)) {
    return null
  }
  // An iPhone asking for desktop sites looks like an iPad doing the same, except for its screen.
  return phoneScreen(screen) ? 'iOS' : 'iPadOS'
}

const phoneScreen = (screen: { width: number; height: number } | undefined) =>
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

/** Chrome itself: other browsers built on it name themselves beside it, or in its place. */
function isChrome({ userAgent = '', userAgentData }: DeviceNavigator): boolean {
  return userAgentData?.brands
    ? userAgentData.brands.some(({ brand }) => brand === 'Google Chrome')
    : /Chrome\/[\d.]+(?: Mobile)? Safari\/[\d.]+$/.test(userAgent) &&
        !/; wv\)|SamsungBrowser\//.test(userAgent)
}

/**
 * The one way out for a player whose browser fails the game, to follow the word "browser". Every
 * browser on an iPhone or iPad runs the system's own engine, so there only the system helps.
 */
export function browserWayOut(
  nav: DeviceNavigator = globalThis.navigator ?? {},
  screen: { width: number; height: number } | undefined = globalThis.screen,
): string {
  const system = appleSystem(nav, screen)
  if (system) {
    return `update ${system} in Settings > General > Software Update.`
  }
  return isChrome(nav) ? 'update it to the latest version.' : 'update it, or use Chrome.'
}

/** What follows "Try again" when this browser's engine failed, though it looks able to run it. */
export const retryWayOut = () => `If this browser keeps failing, ${browserWayOut()}`

/** What to do about it; the match view's panel already says the browser can't run the game. */
export const UPDATE_BROWSER_STEPS = browserWayOut().replace(/^u/, 'U')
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
  if (capabilities.faultyWasmCasts) {
    return {
      reason: 'missing-engine-apis',
      capability: 'wasm-cast',
      message:
        `iOS ${capabilities.faultyWasmCasts} has a WebAssembly fault, fixed in iOS 18.6, that stops ` +
        'the game engine from starting. Update in Settings > General > Software Update, then ' +
        'reopen this page.',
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

export function currentBrowserPreflight(): BrowserPreflightFailure | null {
  return browserPreflight({
    secureContext: window.isSecureContext,
    hostname: location.hostname,
    worker: typeof Worker !== 'undefined',
    wasm: typeof WebAssembly !== 'undefined',
    wasmEngine: wasmEngineSupported(),
    faultyWasmCasts: faultyWasmCastVersion(),
    subtleCrypto: typeof crypto !== 'undefined' && crypto.subtle != null,
  })
}

// Safari's own user agent, to its end: other iOS browsers add or swap in a name of their own. The
// OS version in it stays at 18 from Safari 26 on, so only `Version` tells.
const SAFARI_26 = /Version\/26[\d.]* (?:Mobile\/\w+ )?Safari\/[\d.]+$/

/**
 * A line for a browser that runs the game but is known to do worse at what the player is setting
 * up, or null. Several iPads on iPadOS 26 cannot get 27; every iPhone on iOS 26 can.
 */
export function browserHint(
  place: 'duel' | 'four-player' | 'table' | 'four-player-table' | 'draft-opponents',
  nav: DeviceNavigator = globalThis.navigator,
  screen: { width: number; height: number } | undefined = globalThis.screen,
): string | null {
  const agent = nav.userAgent ?? ''
  const hosting = place === 'table' || place === 'four-player-table'
  const desktop = desktopBrowser(nav)
  if (hosting && !desktop) {
    return (
      "You're hosting on a phone or tablet, so the connection may be unstable. Keep this page open " +
      "and the screen on until you finish. We're working on making this better."
    )
  }
  if (place === 'draft-opponents') {
    // Either player's page may run the game: the earlier seat hosts it.
    return desktop
      ? null
      : 'On a phone or tablet the connection may be unstable. Keep this page open and the screen on until your game ends.'
  }
  const smallBoard =
    place === 'four-player' && !desktop
      ? "We're still improving the four-player board for phones and tablets, so it may feel cramped."
      : null
  const system = appleSystem(nav, screen)
  if (!hosting && system && SAFARI_26.test(agent)) {
    const update = `Safari 26 often closes games before they end. ${
      system === 'iPadOS'
        ? 'If your iPad can update to iPadOS 27, that helps.'
        : 'Updating to iOS 27 helps.'
    }`
    return smallBoard ? `${update} ${smallBoard}` : update
  }
  if (place.startsWith('four-player') && /Firefox\//.test(agent) && desktop) {
    return place === 'four-player'
      ? 'Four-player games run slower in Firefox. Chrome or Edge is faster.'
      : "You're hosting in Firefox, where four-player games run slower. Chrome or Edge is faster."
  }
  return smallBoard
}

let unsupportedReported = false

/**
 * Sends `engine-unsupported` once per page for a browser that lacks what the engine needs. An
 * insecure context is a deployment fault, not the player's browser, so it is not counted.
 */
export function reportUnsupportedBrowser(
  failure: BrowserPreflightFailure | null,
  send?: (message: object) => void,
): void {
  if (!failure || failure.capability === 'secure-context' || unsupportedReported) {
    return
  }
  unsupportedReported = true
  trackEngineUnsupported({ capability: failure.capability, device: engineDeviceClass() })
  unsupportedBrowserHealth(failure.capability, send)
}

export function resetUnsupportedReportForTest(): void {
  unsupportedReported = false
}

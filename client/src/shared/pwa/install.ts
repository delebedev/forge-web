import { desktopBrowser, desktopModeIpad, isChrome } from '@engine/worker/browser-runtime'
import { useEffect, useSyncExternalStore } from 'react'
import { localStore, sessionStore } from '@shared/browser-storage'
import { EVENTS, track } from '@shared/observability/analytics'
import { browserEnvironment } from '@shared/observability/browser-environment'

export function installed() {
  return (
    (globalThis.navigator as (Navigator & { standalone?: boolean }) | undefined)?.standalone ===
      true ||
    globalThis.matchMedia?.('(display-mode: standalone), (display-mode: window-controls-overlay)')
      .matches === true
  )
}

export type InstallSource = 'menu' | 'after-game' | 'four-player-setup'

type AndroidInstallEvent = Event & {
  prompt(): Promise<{ outcome: 'accepted' | 'dismissed' }>
}

let androidPrompt: AndroidInstallEvent | null = null
let androidAppInstalled = false
let requestedFrom: InstallSource | null = null
const installListeners = new Set<() => void>()

function subscribeToInstall(listener: () => void) {
  installListeners.add(listener)
  return () => installListeners.delete(listener)
}

function androidChrome() {
  const nav = globalThis.navigator
  if (!nav || !isChrome(nav)) {
    return false
  }
  const { os_family } = browserEnvironment(nav.userAgent)
  return os_family === 'Android' || (os_family === 'Linux' && !desktopBrowser(nav))
}

export type InstallPlatform = 'ios' | 'android'

export function installPlatform(): InstallPlatform | null {
  if (installed()) {
    return null
  }
  if (androidChrome()) {
    return androidAppInstalled ? null : 'android'
  }
  const { os_family, browser_family } = browserEnvironment()
  if (
    browser_family === 'Safari' &&
    (os_family === 'iOS' || (globalThis.navigator && desktopModeIpad(navigator)))
  ) {
    return 'ios'
  }
  return null
}

export function useInstallPlatform() {
  return useSyncExternalStore(subscribeToInstall, installPlatform, installPlatform)
}

// Keep Chrome's one-use prompt until the player chooses Install, even across in-app navigation.
export function startAndroidInstall() {
  if (!androidChrome() || installed()) {
    return
  }
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault()
    androidPrompt = event as AndroidInstallEvent
  })
  window.addEventListener('appinstalled', () => {
    androidPrompt = null
    const firstInstall = !androidAppInstalled
    androidAppInstalled = true
    if (firstInstall) {
      // Chrome can also install from its own menu, without a request here.
      track(EVENTS.APP_INSTALLED, { source: requestedFrom ?? 'browser' })
    }
    markInstallSeen()
    for (const listener of installListeners) {
      listener()
    }
  })
}

/** Whether Chrome's own install window opened; reports the player's answer to it. */
export async function promptAndroidInstall(source: InstallSource): Promise<boolean> {
  requestedFrom = source
  const event = androidPrompt
  if (!event) {
    return false
  }
  androidPrompt = null
  try {
    const { outcome } = await event.prompt()
    track(EVENTS.INSTALL_PROMPT, { source, outcome })
    return true
  } catch {
    return false
  }
}

// A suggestion is consumed on display. Opening the guide from More also counts.
const installPolicy = {
  minimumTurn: 3,
  routes: ['game', 'puzzles', 'limited', 'decks', 'challenges'],
  seenStore: localStore, // Use sessionStore to suggest once per tab instead.
}

const pending = 'forge:install-pending'
const seen = 'forge:install-guide-seen'

type PlayProgress = { boardReady?: boolean; gameOver: boolean; turnNumber: number }

export function qualifiesForInstall(board: PlayProgress, playing: boolean, puzzle: boolean) {
  if (!playing) {
    return false
  }
  return (
    board.gameOver ||
    (!!board.boardReady && (puzzle || board.turnNumber >= installPolicy.minimumTurn))
  )
}

// Queue once at the threshold, even if the player leaves with browser navigation.
export function useInstallAfterPlay(board: PlayProgress, playing: boolean, puzzle: boolean) {
  const eligible = qualifiesForInstall(board, playing, puzzle)
  useEffect(() => {
    if (eligible) {
      queueInstallSuggestion()
    }
  }, [eligible])
}

export function queueInstallSuggestion() {
  if (installPlatform() && !installPolicy.seenStore.getItem(seen)) {
    sessionStore.setItem(pending, 'true')
  }
}

export function suggestInstall(route: string) {
  return (
    installPolicy.routes.includes(route) &&
    installPlatform() !== null &&
    !!sessionStore.getItem(pending) &&
    !installPolicy.seenStore.getItem(seen)
  )
}

export function markInstallSeen() {
  sessionStore.removeItem(pending)
  installPolicy.seenStore.setItem(seen, 'true')
}

/** Safari takes a screen-sized portrait launch image when adding the app to Home Screen. */
export function prepareLaunchImage(icon: HTMLImageElement) {
  if (document.querySelector('link[rel="apple-touch-startup-image"]')) {
    return
  }
  const scale = window.devicePixelRatio
  const canvas = document.createElement('canvas')
  canvas.width = Math.min(screen.width, screen.height) * scale
  canvas.height = Math.max(screen.width, screen.height) * scale
  const context = canvas.getContext('2d')
  if (!context) {
    return
  }
  context.fillStyle = '#1b1a19'
  context.fillRect(0, 0, canvas.width, canvas.height)
  const size = 96 * scale
  context.drawImage(icon, (canvas.width - size) / 2, (canvas.height - size) / 2, size, size)
  const link = document.createElement('link')
  link.rel = 'apple-touch-startup-image'
  link.href = canvas.toDataURL()
  canvas.width = 0
  document.head.append(link)
}

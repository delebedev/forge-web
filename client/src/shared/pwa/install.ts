import { useEffect } from 'react'
import { localStore, sessionStore } from '@shared/browser-storage'
import { browserEnvironment } from '@shared/observability/browser-environment'

export function installed() {
  return (
    (globalThis.navigator as (Navigator & { standalone?: boolean }) | undefined)?.standalone ===
      true ||
    globalThis.matchMedia?.('(display-mode: standalone), (display-mode: window-controls-overlay)')
      .matches === true
  )
}

export function canShowInstallGuide() {
  const { os_family, browser_family } = browserEnvironment()
  return os_family === 'iOS' && browser_family === 'Safari' && !installed()
}

// A suggestion is consumed on display. Opening the guide from More also counts.
const installPolicy = {
  minimumTurn: 3,
  includePuzzles: true,
  includeCompletedGames: true,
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
  if (puzzle) {
    return installPolicy.includePuzzles && !!(board.boardReady || board.gameOver)
  }
  return (
    (installPolicy.includeCompletedGames && board.gameOver) ||
    (!!board.boardReady && board.turnNumber >= installPolicy.minimumTurn)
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
  if (canShowInstallGuide() && !installPolicy.seenStore.getItem(seen)) {
    sessionStore.setItem(pending, 'true')
  }
}

export function suggestInstall(route: string) {
  return (
    installPolicy.routes.includes(route) &&
    canShowInstallGuide() &&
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

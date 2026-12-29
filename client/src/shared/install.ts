import { localStore, sessionStore } from './browser-storage'
import { browserEnvironment } from './observability/browser-environment'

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

const completed = 'forge:finished-on-phone'
const seen = 'forge:install-guide-seen'

export function finishedOnPhone() {
  if (canShowInstallGuide()) {
    sessionStore.setItem(completed, 'true')
  }
}

export function suggestInstall() {
  return canShowInstallGuide() && !!sessionStore.getItem(completed) && !localStore.getItem(seen)
}

export function dismissInstall() {
  localStore.setItem(seen, 'true')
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

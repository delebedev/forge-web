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

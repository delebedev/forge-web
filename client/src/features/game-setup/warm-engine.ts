import { warmBrowserRelease } from '@engine/worker/browser-release'
import { currentBrowserPreflight } from '@engine/worker/browser-support'

/** Warm the desktop picker. On a phone, wait until a supported game is actually started. */
export function canWarmEngine(): boolean {
  const saveData = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection
    ?.saveData
  // Keep the portrait and landscape conditions in sync with GameSetup.module.css.
  const phone = window.matchMedia(
    '(pointer: coarse) and (max-width: 600px), (pointer: coarse) and (orientation: landscape) and (max-height: 500px)',
  ).matches
  return !phone && !currentBrowserPreflight() && saveData !== true
}

export function warmEngine(signal: AbortSignal): void {
  if (!canWarmEngine()) {
    return
  }
  void warmBrowserRelease(signal).catch(() => undefined)
}

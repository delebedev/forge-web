import { warmBrowserRelease } from '@engine/worker/browser-release'
import { currentBrowserPreflight } from '@engine/worker/browser-support'

/** Whether setup may load the engine before the player asks for it. False on phones and with Save-Data. */
export function canWarmEngine(): boolean {
  const saveData = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection
    ?.saveData
  // Keep the portrait and landscape conditions in sync with GameSetup.module.css.
  const phone = window.matchMedia(
    '(pointer: coarse) and (max-width: 600px), (pointer: coarse) and (orientation: landscape) and (max-height: 500px)',
  ).matches
  return !phone && !currentBrowserPreflight() && saveData !== true
}

/** Warm the desktop picker. A phone waits until a game starts or a Commander list is opened. */
export function warmEngine(signal: AbortSignal): void {
  if (!canWarmEngine()) {
    return
  }
  void warmBrowserRelease(signal).catch(() => undefined)
}

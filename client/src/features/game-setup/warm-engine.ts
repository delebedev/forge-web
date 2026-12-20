import { warmBrowserRelease } from '@engine/worker/browser-release'
import { currentBrowserPreflight } from '@engine/worker/browser-support'

/** Starts downloading the engine ahead of a game, unless the browser cannot run it or saves data. */
export function warmEngine(signal: AbortSignal): void {
  const saveData = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection
    ?.saveData
  if (currentBrowserPreflight() || saveData === true) {
    return
  }
  void warmBrowserRelease(signal).catch(() => undefined)
}

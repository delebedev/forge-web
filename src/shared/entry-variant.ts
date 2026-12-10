import { desktopBrowser } from '@engine/worker/browser-runtime'
import { deviceIdOrigin } from './device-id'
import { analyticsTraffic } from './observability/analytics'

export type EntryVariant = 'deck-box' | 'control'

/** Share of new eligible desktop devices that see the deck box. 100 and 0 stop new draws. */
export const DECK_BOX_SHARE_PERCENT: 0 | 50 | 100 = 50

const DRAW_KEY = 'forgeweb:entry-variant'
const OVERRIDE_KEY = 'forgeweb:entry-variant:override'
const PRODUCTION_HOST = 'forgeweb.app'

/** The page facts the split reads; the browser page by default. */
export type EntryVariantInputs = {
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
  search: string
  hostname: string
  production: boolean
  desktop: boolean
  smoke: boolean
  /** Whether this page load created the device id, and whether it outlives the page. */
  newDevice: { created: boolean; storage: 'persistent' | 'memory' }
  random: () => number
  share: 0 | 50 | 100
}

export type EntryDecision = { shown: EntryVariant; reported: EntryVariant | null }

function variantOf(value: string | null): EntryVariant | null {
  return value === 'deck-box' || value === 'control' ? value : null
}

/** Decides what this page shows and what `visit-start` reports. Never throws. */
export function decideEntry(inputs: EntryVariantInputs): EntryDecision {
  try {
    const { storage, share } = inputs
    const entry = new URLSearchParams(inputs.search).get('entry')
    if (entry === 'default') {
      storage.removeItem(OVERRIDE_KEY)
    } else if (variantOf(entry)) {
      storage.setItem(OVERRIDE_KEY, entry as EntryVariant)
    }
    const pinned = variantOf(storage.getItem(OVERRIDE_KEY))
    if (pinned) {
      return { shown: pinned, reported: null }
    }
    let stored = variantOf(storage.getItem(DRAW_KEY))
    if (
      !stored &&
      share === 50 &&
      inputs.newDevice.created &&
      inputs.newDevice.storage === 'persistent' &&
      inputs.desktop &&
      inputs.production &&
      inputs.hostname === PRODUCTION_HOST &&
      !inputs.smoke
    ) {
      stored = inputs.random() < share / 100 ? 'deck-box' : 'control'
      storage.setItem(DRAW_KEY, stored)
    }
    const shown: EntryVariant =
      share === 0
        ? 'control'
        : share === 100
          ? inputs.desktop
            ? 'deck-box'
            : 'control'
          : (stored ?? 'control')
    return { shown, reported: stored }
  } catch {
    return { shown: 'control', reported: null }
  }
}

/** The page facts from the browser; null when they cannot be read. */
export function entryVariantInputs(): EntryVariantInputs | null {
  try {
    return {
      storage: localStorage,
      search: window.location.search,
      hostname: window.location.hostname,
      production: import.meta.env.PROD,
      desktop: desktopBrowser(),
      smoke: analyticsTraffic() === 'smoke',
      newDevice: deviceIdOrigin(),
      random: Math.random,
      share: DECK_BOX_SHARE_PERCENT,
    }
  } catch {
    return null
  }
}

let decided: EntryDecision | undefined

function pageDecision(): EntryDecision {
  if (!decided) {
    const inputs = entryVariantInputs()
    decided = inputs ? decideEntry(inputs) : { shown: 'control', reported: null }
  }
  return decided
}

/** What this page shows. Decided once per page load, before the first render. */
export function entryVariant(): EntryVariant {
  return pageDecision().shown
}

/** What `visit-start` reports: an assigned, non-overridden device's stored draw, else null. */
export function reportedEntryVariant(): EntryVariant | null {
  return pageDecision().reported
}

import type { AnalyticsProps } from './analytics'
import { positionDocument } from './private-path'

/** Send only these fields, before the tracker's production/smoke filter. */
export function sendAnalyticsEvent(name: string, payload: AnalyticsProps): void {
  try {
    if (positionDocument || typeof window === 'undefined') {
      return
    }
    const result = window.umami?.track(name, payload)
    if (result) {
      void result.catch(() => undefined)
    }
  } catch {
    // Analytics is optional and never changes the outcome of an action.
  }
}

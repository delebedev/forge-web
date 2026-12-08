import type { Page } from '@playwright/test'

/** Keeps the page's analytics events in `window.__engineEvents` instead of sending them. */
export async function recordAnalytics(page: Page): Promise<() => Promise<string[]>> {
  await page.addInitScript(() => {
    const events: string[] = []
    Object.assign(window, { __engineEvents: events })
    const umami = { track: (name: string) => void events.push(name), identify: () => undefined }
    Object.defineProperty(window, 'umami', { configurable: false, get: () => umami, set: () => {} })
  })
  return () =>
    page.evaluate(() => (window as unknown as { __engineEvents: string[] }).__engineEvents)
}

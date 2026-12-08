import type { Page } from '@playwright/test'

/** Keeps the page's analytics events in `window.__engineEvents` instead of sending them. */
export type RecordedEvent = { name: string; data?: Record<string, unknown> }

/** Records the page's analytics events; the reader returns their names, or with `true` whole. */
export async function recordAnalytics(page: Page): Promise<{
  (): Promise<string[]>
  (full: true): Promise<RecordedEvent[]>
}> {
  await page.addInitScript(() => {
    const events: { name: string; data?: Record<string, unknown> }[] = []
    Object.assign(window, { __engineEvents: events })
    const umami = {
      track: (name: string, data?: Record<string, unknown>) => void events.push({ name, data }),
      identify: () => undefined,
    }
    Object.defineProperty(window, 'umami', { configurable: false, get: () => umami, set: () => {} })
  })
  const read = () =>
    page.evaluate(() => (window as unknown as { __engineEvents: RecordedEvent[] }).__engineEvents)
  return (async (full?: true) => {
    const events = await read()
    return full ? events : events.map((event) => event.name)
  }) as { (): Promise<string[]>; (full: true): Promise<RecordedEvent[]> }
}

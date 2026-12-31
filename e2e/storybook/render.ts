import { expect, test, type Page } from '@playwright/test'
import { cardArtRequests } from '../support/card-art'

export type Mode = {
  args?: string
  viewport?: { width: number; height: number }
  prefersReducedMotion?: 'reduce'
} & Record<string, unknown>
type Outcome = { event: string; detail: unknown }

// Events that end a story render: the outcome of its render and play function, or an error.
const outcomes = [
  'storyFinished',
  'storyErrored',
  'storyThrewException',
  'playFunctionThrewException',
  'storyMissing',
]

export async function observeStory({ page }: { page: Page }) {
  // The preview assigns its channel once; listen from that moment so no outcome is missed.
  await page.addInitScript((events) => {
    const outcomes: Outcome[] = []
    Object.assign(window, { __storyOutcomes: outcomes })
    let channel: { on(event: string, listener: (detail: unknown) => void): void } | undefined
    Object.defineProperty(window, '__STORYBOOK_ADDONS_CHANNEL__', {
      configurable: true,
      get: () => channel,
      set: (next: typeof channel) => {
        channel = next
        for (const event of events) {
          next?.on(event, (detail) => outcomes.push({ event, detail }))
        }
      },
    })
  }, outcomes)
}

export async function render(page: Page, id: string, mode: Mode = {}) {
  const { viewport, prefersReducedMotion, args, ...globals } = mode
  const desktop = test.info().project.use.viewport
  if (!desktop) {
    throw new Error('storybook.config.ts sets no viewport')
  }
  await page.setViewportSize(viewport ?? desktop)
  await page.emulateMedia({ reducedMotion: prefersReducedMotion ?? 'no-preference' })
  const pageErrors: string[] = []
  const cardArt = cardArtRequests(page)
  page.on('pageerror', (error) => pageErrors.push(error.message))
  const url = new URLSearchParams({
    id,
    viewMode: 'story',
    globals: Object.entries({ cardArt: 'off', ...globals })
      .map(([key, value]) => `${key}:${String(value)}`)
      .join(';'),
  })
  if (args) {
    url.set('args', args)
  }
  await page.goto(`/iframe.html?${url.toString()}`)
  const outcome = await page.waitForFunction(
    () => (window as unknown as { __storyOutcomes: Outcome[] }).__storyOutcomes[0],
  )
  expect(await outcome.jsonValue()).toEqual({
    event: 'storyFinished',
    detail: expect.objectContaining({ storyId: id, status: 'success' }) as unknown,
  })
  expect(pageErrors).toEqual([])
  expect(cardArt).toEqual([])
}

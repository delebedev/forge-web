import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import { cardArtRequests } from '../support/card-art'

type Entry = { id: string; type: 'story' | 'docs' }
type Mode = {
  viewport?: { width: number; height: number }
  prefersReducedMotion?: 'reduce'
} & Record<string, unknown>
type Outcome = { event: string; detail: unknown }

const index = JSON.parse(readFileSync('storybook-static/index.json', 'utf8')) as {
  entries: Record<string, Entry>
}
const stories = Object.values(index.entries).filter((entry) => entry.type === 'story')
// Card art loads from a remote image host; the catalogue's other images are bundled.
const baseGlobals = { cardArt: 'off' }
// Events that end a story render: the outcome of its render and play function, or an error.
const outcomes = [
  'storyFinished',
  'storyErrored',
  'storyThrewException',
  'playFunctionThrewException',
  'storyMissing',
]

test.beforeEach(async ({ page }) => {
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
})

async function render(page: Page, id: string, mode: Mode = {}) {
  const { viewport, prefersReducedMotion, ...globals } = mode
  // A mode without a viewport renders at the configured desktop size.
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
    globals: Object.entries({ ...baseGlobals, ...globals })
      .map(([key, value]) => `${key}:${String(value)}`)
      .join(';'),
  })
  await page.goto(`/iframe.html?${url.toString()}`)
  const outcome = await page.waitForFunction(
    () => (window as unknown as { __storyOutcomes: Outcome[] }).__storyOutcomes[0],
  )
  expect(await outcome.jsonValue()).toEqual({
    event: 'storyFinished',
    detail: expect.objectContaining({ storyId: id, status: 'success' }) as unknown,
  })
  expect(pageErrors).toEqual([])
  // Every story renders with card art hidden, so a picture that ignores the switch shows up here.
  expect(cardArt).toEqual([])
}

for (const { id } of stories) {
  test(id, async ({ page }) => {
    await render(page, id)
    // A story may declare modes: the viewports, globals and reduced motion it must also render in.
    const modes = await page.evaluate(
      () =>
        (
          window as unknown as {
            __STORYBOOK_PREVIEW__: {
              currentRender?: { story?: { parameters?: { modes?: Record<string, Mode> } } }
            }
          }
        ).__STORYBOOK_PREVIEW__.currentRender?.story?.parameters?.modes ?? {},
    )
    for (const [name, mode] of Object.entries(modes)) {
      await test.step(name, () => render(page, id, mode))
    }
  })
}

// Only a fresh page proves the guest editor kept the changes outside its live session.
test('an unfinished guest deck survives reload and waits for fresh validation', async ({
  page,
}) => {
  const startup: string[] = []
  page.on('worker', (worker) => startup.push(worker.url()))
  page.on('request', (request) => {
    if (/\.wasm|\/release\.json/.test(request.url())) {
      startup.push(request.url())
    }
  })
  await render(page, 'decks-saved-deck--unfinished')
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const play = button('Play')
  const accept = button('Accept validation')
  await expect(page.getByText('42/60', { exact: true })).toBeVisible()
  await expect(page.getByText('Constructed · saved')).toBeVisible()
  // A fresh copy of the fixture would have the same count, but not this name.
  await button('Woodland: deck actions').click()
  await page.getByText('Rename', { exact: true }).click()
  await page.getByRole('textbox', { name: 'Deck name' }).fill('Later')
  await button('Save name').click()
  await expect(page.getByText('Constructed · saved')).toBeVisible()
  await page.reload()
  const deck = page.getByRole('region', { name: 'Later', exact: true })
  await expect(deck).toContainText('42/60')
  await accept.click()
  await button('Add cards').click()
  await expect(play).toBeDisabled()
  await page.getByRole('button', { name: /^Fill with lands/ }).click()
  await expect(deck).toContainText('60 cards')
  await expect(accept).toBeVisible()
  await expect(play).toBeDisabled()
  await accept.click()
  await expect(play).toBeEnabled()
  await page.reload()
  await expect(deck).toContainText('60 cards')
  await expect(play).toBeDisabled()
  await accept.click()
  await expect(play).toBeEnabled()
  expect(startup).toEqual([])
})

test('a chosen mode draft survives both sides of a tabletop resize', async ({ page }) => {
  const wide = { width: 1280, height: 720 }
  await render(page, 'decisions--resize-draft', { viewport: wide })
  const dialog = page.getByRole('dialog', { name: /Choose 1–2 modes/ })
  await expect(dialog).toHaveAttribute('data-beside', 'true')
  const artifact = dialog.getByRole('button', { name: /Destroy target artifact/ })
  const counter = dialog.getByRole('button', { name: /Put a \+1\/\+1 counter/ })
  await artifact.click()
  await counter.click()
  const submit = dialog.getByRole('button', { name: 'Submit modes (2)' })

  await page.setViewportSize({ width: 390, height: 844 })
  await expect(page.locator('dialog.casting:modal')).toBeVisible()
  await expect(artifact).toHaveAttribute('aria-pressed', 'true')
  await expect(counter).toHaveAttribute('aria-pressed', 'true')
  await expect(submit).toBeEnabled()

  await page.setViewportSize(wide)
  await expect(dialog).toHaveAttribute('data-beside', 'true')
  await expect(artifact).toHaveAttribute('aria-pressed', 'true')
  await expect(counter).toHaveAttribute('aria-pressed', 'true')
  await submit.click()
  await expect(page.getByLabel('Submitted modes')).toHaveText('0,1')
})

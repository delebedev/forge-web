import { expect, test, type Page } from '@playwright/test'
import { stubCardArt } from '../support/card-art'

/**
 * Feature gates around a page load (docs/feature-gates.md). The site ships without a gate now and
 * then, so these give it one: the development server sends each module on its own.
 */

async function openWithGate(page: Page, answer: () => Promise<Record<string, number>>) {
  await stubCardArt(page)
  await page.route(
    (url) => url.pathname.startsWith('/api/'),
    (route) => route.fulfill({ status: 204 }),
  )
  await page.route('**/api/gates', async (route) => route.fulfill({ json: await answer() }))
  await page.route('**/server/contract/feature-gates.ts*', (route) =>
    route.fulfill({
      contentType: 'text/javascript',
      body: `export const GATES = { example: { removeBy: '2099-01-01' } }
        export const GATE_ANSWERS = ['on', 'off', 'late']`,
    }),
  )
}

const start = (page: Page) => page.getByRole('button', { name: 'Start game', exact: true })
const saved = (page: Page) => page.evaluate(() => localStorage.getItem('forge.gates'))

test('the first draw does not wait for the shares', async ({ page }) => {
  let answer = (_shares: Record<string, number>) => {}
  const held = new Promise<Record<string, number>>((resolve) => (answer = resolve))
  await openWithGate(page, () => held)

  const asked = page.waitForRequest('**/api/gates')
  await page.goto('/play/game?format=constructed')
  await asked
  // The first page of a suite also waits for the development server to compile it.
  await expect(start(page)).toBeVisible({ timeout: 15_000 })
  expect(await saved(page)).toBeNull()

  answer({ example: 100 })
  await expect.poll(() => saved(page)).toBe('{"example":100}')
})

test('a feature that breaks the page as it loads is off at the next load', async ({ page }) => {
  let answer = Promise.resolve({ example: 100 })
  await openWithGate(page, () => answer)
  await page.route('**/src/app/mount.tsx*', async (route) => {
    const response = await route.fetch()
    const body = `${await response.text()}
      if (featureGates.isOn('example')) throw new Error('The feature is broken')`
    await route.fulfill({ response, body })
  })
  await page.addInitScript(
    () =>
      localStorage.getItem('forge.gates') ?? localStorage.setItem('forge.gates', '{"example":100}'),
  )

  await page.goto('/play/game?format=constructed')
  await expect(page.getByRole('heading', { name: 'Forge Web could not load' })).toBeVisible({
    timeout: 15_000,
  })

  // The stop comes too late for the next load, which breaks as well.
  let stop = () => {}
  answer = new Promise((resolve) => (stop = () => resolve({ example: 0 })))
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Forge Web could not load' })).toBeVisible()
  stop()
  await expect.poll(() => saved(page)).toBe('{"example":0}')

  await page.reload()
  await expect(start(page)).toBeVisible()
})

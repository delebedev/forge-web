import assert from 'node:assert/strict'
import { expect } from '@playwright/test'
import { launchEngineBrowser } from '../lib/engine-browser'
import { preview } from 'vite'
import {
  dailyBrowserChallengeId,
  nextBrowserChallenge,
} from '../../src/features/challenges/browser-challenges'

const first = 'bolt-at-three-v1'
// A fixed day whose daily puzzle is neither the one played here nor the one after it, so
// victory always offers Another challenge.
const today = new Date('2026-01-01T12:00:00Z')
const daily = dailyBrowserChallengeId(today)
assert.notEqual(daily, first)
assert.notEqual(daily, nextBrowserChallenge(first).id)
const server = await preview({ preview: { host: '127.0.0.1', port: 0, strictPort: true } })
const browser = await launchEngineBrowser()
const base = server.resolvedUrls!.local[0]!
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })

try {
  const requests: string[] = []
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname
    requests.push(path)
    if (path === '/api/auth/me') {
      return route.fulfill({ json: { playerId: null, guest: false } })
    }
    return route.fulfill({ status: 404 })
  })
  await page.clock.setFixedTime(today)
  await page.addInitScript(() =>
    localStorage.setItem('forge:gre:priority-flag:hideCardArt', 'true'),
  )

  // A link to a puzzle that is not bundled explains itself without asking the server.
  await page.goto(new URL('/challenge/123e4567-e89b-42d3-a456-426614174000', base).href)
  const alert = page.getByRole('alert')
  await expect(alert).toContainText('This puzzle is no longer available.')
  // With nothing played yet, Another challenge opens today's puzzle.
  await alert.getByRole('button', { name: 'Another challenge' }).click()
  await expect(page).toHaveURL(new RegExp(`/challenge/${daily}$`))

  await page.goto(new URL(`/challenge/${first}`, base).href)
  await expect(page.locator('[data-board][data-turn="1"]')).toBeVisible({ timeout: 240_000 })
  await page
    .locator('[data-zone="hand"][data-owner="self"]')
    .getByRole('button', { name: 'Cast Lightning Bolt' })
    .click()
  await page.locator('[data-prompt]').getByRole('button', { name: 'Opponent' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('heading', { name: 'Solved' })).toBeVisible({ timeout: 60_000 })
  await expect(dialog.getByText('Was this challenge fun?')).toHaveCount(0)
  // Next steps to the next unsolved bundled puzzle.
  await dialog.getByRole('button', { name: `Next: ${nextBrowserChallenge(first).name}` }).click()
  await expect(page).toHaveURL(new RegExp(`/challenge/${nextBrowserChallenge(first).id}$`))
  assert.deepEqual(
    requests.filter((path) => path.startsWith('/api/puzzles')),
    [],
  )
  console.log('Bundled puzzle play and the next challenge passed.')
} catch (error) {
  console.error(
    await page
      .evaluate(() => ({
        url: location.href,
        text: document.body.innerText,
        state: window.__greState?.(),
        browser: window.__greBrowserDiagnostics?.(),
      }))
      .catch(() => null),
  )
  throw error
} finally {
  await browser.close()
  await server.httpServer.close()
}

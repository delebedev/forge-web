import { expect } from '@playwright/test'
import { launchEngineBrowser } from '../../tools/lib/engine-browser'
import { nextUnsolvedPuzzle } from '../../client/src/features/challenges/puzzle-progress'
import { challengePreview } from './challenge-preview'

const first = 'bolt-at-three-v1'
const server = await challengePreview()
const { dailyId: daily, puzzles } = await server.catalog()
const next = nextUnsolvedPuzzle(puzzles, first, {})!
const browser = await launchEngineBrowser()
const { base } = server
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })

try {
  await page.addInitScript(() =>
    localStorage.setItem('forge:gre:priority-flag:hideCardArt', 'true'),
  )

  // An unknown puzzle stays at the same address and offers the daily as another challenge.
  await page.goto(new URL('/challenge/123e4567-e89b-42d3-a456-426614174000', base).href)
  const alert = page.getByRole('alert')
  await expect(alert).toContainText('The puzzle could not be loaded.')
  // With nothing played yet, Another challenge opens today's puzzle.
  await alert.getByRole('button', { name: 'Another challenge' }).click()
  await expect(page).toHaveURL(new RegExp(`/challenge/${daily}$`))

  await page.goto(new URL(`/challenge/${first}`, base).href)
  await expect(page.locator('[data-board][data-turn="1"]')).toBeVisible({ timeout: 240_000 })
  await page
    .locator('[data-zone="hand"][data-owner="self"]')
    .getByRole('button', { name: 'Cast Lightning Bolt' })
    .click()
  await page.getByRole('button', { name: 'Target opponent', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('heading', { name: 'Solved' })).toBeVisible({ timeout: 60_000 })
  await expect(dialog.getByText('Was this challenge fun?')).toHaveCount(0)
  await dialog.getByRole('button', { name: `Next: ${next.name}` }).click()
  await expect(page).toHaveURL(new RegExp(`/challenge/${next.id}$`))
  console.log('Published puzzle play and the next challenge passed.')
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
  await server.close()
}

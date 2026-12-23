import { authenticateShell, expect, handZone } from '../support/gre-test'
import { test, recordDemos, readyForVideo } from '../support/demo-test'
import { startScenario } from '../support/gre-scenario'

test('a cast no source can pay is not offered and leaves the board unchanged', async ({
  page,
}, info) => {
  test.setTimeout(180_000)
  await page.addInitScript(() =>
    localStorage.setItem('forge:gre:priority-flag:hideCardArt', 'true'),
  )
  await authenticateShell(page, 'unpayable-cast')
  await startScenario(page, 'unpayable-orchard-cast', 42)
  await expect(page.locator('[data-board]')).toHaveAttribute('data-card-art', 'off')
  const lions = handZone(page).filter({ hasText: 'Savannah Lions' })
  await expect(lions).toBeVisible({ timeout: 60_000 })
  const notice = page
    .locator('[data-board]')
    .getByRole('status')
    .filter({ hasText: 'mana sources' })
  const before = await page.evaluate(() => window.__greState()!)
  expect(before.actions.some((action) => action.includes('Savannah Lions'))).toBe(false)
  readyForVideo.add(page)
  await lions.click()
  await expect(lions).toBeVisible()
  await expect(notice).toHaveCount(0)
  const orchard = page.locator(
    '[data-zone="battlefield"][data-owner="self"] [data-card="Exotic Orchard"]',
  )
  await expect(orchard).toBeVisible()
  await expect(orchard).not.toHaveAttribute('data-tapped', 'true')
  const state = await page.evaluate(() => window.__greState()!)
  expect(state.diagnostics.errorCount).toBe(0)
  await page.mouse.move(640, 200)
  await page.screenshot({ path: info.outputPath('unpayable-not-offered.png'), scale: 'css' })
  if (recordDemos) {
    await page.waitForTimeout(2500)
  }
})

import { authenticateShell, expect } from '../support/gre-test'
import { test, readyForVideo, recordDemos } from '../support/demo-test'
import { startScenario } from '../support/gre-scenario'
import { runGreAcceptanceSteps } from '../support/gre-acceptance'

test('legend rule marks the token copy beside its same-named original', async ({ page }, info) => {
  test.setTimeout(300_000)
  await page.addInitScript(() =>
    localStorage.setItem('forge:gre:priority-flag:hideCardArt', 'true'),
  )
  await authenticateShell(page, 'legend-rule-token-copy')
  await startScenario(page, 'legend-rule-token-copy', 42)
  await expect(page.locator('[data-board]')).toHaveAttribute('data-card-art', 'off')
  readyForVideo.add(page)
  await runGreAcceptanceSteps(page, {
    steps: [{ cast: 'Heat Shimmer' }, { targets: [{ card: 'Isamaru, Hound of Konda' }] }],
  })
  const prompt = page.locator('[data-prompt="selectN"]')
  await expect(prompt).toBeVisible({ timeout: 30_000 })
  const choices = prompt.locator('[data-choice-id]')
  await expect(choices).toHaveCount(2)
  await expect(choices.filter({ hasText: 'Isamaru, Hound of Konda' })).toHaveCount(2)
  await page.mouse.move(20, 200)
  await page.screenshot({ path: info.outputPath('legend-rule-choice.png') })
  const copy = choices.filter({ hasText: 'Token copy' })
  const original = choices.filter({ hasNotText: 'Token copy' })
  await expect(copy).toHaveCount(1)
  await expect(original).toHaveCount(1)
  await expect(original).not.toContainText('Token')
  if (recordDemos) {
    await page.waitForTimeout(1500)
  }
  const originalId = await original.getAttribute('data-choice-id')
  await original.click()
  await prompt.getByRole('button', { name: 'Submit selection' }).click()
  await runGreAcceptanceSteps(page, {
    steps: [{ expect: { stack_empty: true } }, { play_land: 'Mountain' }],
  })
  const kept = page.locator(`[data-board] [data-instance-id="${originalId}"]`).first()
  await expect(kept).toBeVisible()
  expect((await page.evaluate(() => window.__greState()!)).diagnostics.errorCount).toBe(0)
})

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
  // The original's id comes from the board before Heat Shimmer creates the copy.
  const isamaru = page
    .locator('[data-zone="battlefield"] [data-instance-id]')
    .filter({ hasText: 'Isamaru, Hound of Konda' })
  await expect(isamaru).toHaveCount(1)
  const originalId = await isamaru.getAttribute('data-instance-id')
  expect(originalId).toBeTruthy()
  await runGreAcceptanceSteps(page, {
    steps: [{ cast: 'Heat Shimmer' }, { targets: [{ card: 'Isamaru, Hound of Konda' }] }],
  })
  const prompt = page.locator('[data-prompt="selectN"]')
  await expect(prompt).toBeVisible({ timeout: 30_000 })
  const choices = prompt.locator('[data-choice-id]')
  await expect(choices).toHaveCount(2)
  await expect(choices.filter({ hasText: 'Isamaru, Hound of Konda' })).toHaveCount(2)
  await page.mouse.move(20, 200)
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)))
  await page.screenshot({ path: info.outputPath('legend-rule-choice.png') })
  const original = prompt.locator(`[data-choice-id="${originalId}"]`)
  await expect(original).toHaveCount(1)
  const copyId = await choices.evaluateAll(
    (nodes, id) =>
      nodes.map((node) => node.getAttribute('data-choice-id')).find((value) => value !== id),
    originalId,
  )
  expect(copyId).toBeTruthy()
  await expect(original).not.toContainText('Token')
  const copyChoice = prompt.locator(`[data-choice-id="${copyId}"]`)
  await expect(copyChoice).toContainText('Token copy')
  // The marker describes the control; both names stay the card name.
  await expect(copyChoice).toHaveAccessibleName('Isamaru, Hound of Konda')
  await expect(copyChoice).toHaveAccessibleDescription('Token copy')
  await expect(original).toHaveAccessibleName('Isamaru, Hound of Konda')
  if (recordDemos) {
    await page.waitForTimeout(1500)
  }
  await original.click()
  await prompt.getByRole('button', { name: 'Confirm (1)', exact: true }).click()
  await runGreAcceptanceSteps(page, {
    steps: [{ expect: { stack_empty: true } }, { play_land: 'Mountain' }],
  })
  const battlefield = page.locator('[data-zone="battlefield"]')
  await expect(battlefield.locator(`[data-instance-id="${originalId}"]`).first()).toBeVisible()
  await expect(battlefield.locator(`[data-instance-id="${copyId}"]`)).toHaveCount(0)
  expect((await page.evaluate(() => window.__greState()!)).diagnostics.errorCount).toBe(0)
})

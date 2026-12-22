import { expect, authenticateShell, test } from '../support/gre-test'
import {
  loadAcceptanceSuite,
  runGreAcceptanceSteps,
  startAcceptanceGame,
} from '../support/gre-acceptance'

// Leyline's shared distribution scenarios. Where the targets leave one legal
// split, the prompt opens at it so one confirm answers.
const ONLY_SPLIT = new Set([
  'distribution-arc-lightning-one-target',
  'distribution-inferno-titan-one-target',
  'distribution-lathiel-one-each',
])

for (const scenario of loadAcceptanceSuite('interactions-warmup').scenarios.filter((entry) =>
  entry.id.startsWith('distribution-'),
)) {
  test(`${scenario.id} resolves through the distribution prompt`, async ({ page }, info) => {
    await authenticateShell(page)
    await startAcceptanceGame(page, scenario)
    await page.getByRole('button', { name: 'Board options', exact: true }).click()
    await page.getByRole('checkbox', { name: 'Hide card art', exact: true }).check()
    await page.keyboard.press('Escape')
    const split = scenario.steps.findIndex((step) => 'distribute' in step)
    await runGreAcceptanceSteps(page, { ...scenario, steps: scenario.steps.slice(0, split) })
    const prompt = page.locator('[data-prompt="distribution"]')
    await expect(prompt).toBeVisible({ timeout: 20_000 })
    await page.screenshot({ path: info.outputPath(`${scenario.id}.png`), scale: 'css' })
    if (ONLY_SPLIT.has(scenario.id)) {
      const amounts = scenario.steps[split]!['distribute'] as Array<{ amount: number }>
      await expect(prompt.locator('[data-instance-id] strong')).toHaveText(
        amounts.map(({ amount }) => String(amount)),
      )
      await expect(prompt.getByRole('button', { name: 'Confirm split' })).toBeEnabled()
    }
    await runGreAcceptanceSteps(page, { ...scenario, steps: scenario.steps.slice(split) })
  })
}

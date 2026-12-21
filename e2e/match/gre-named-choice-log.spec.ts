import { authenticateShell, expect } from '../support/gre-test'
import { test, recordDemos, readyForVideo } from '../support/demo-test'
import { startScenario } from '../support/gre-scenario'
import { runGreAcceptanceSteps } from '../support/gre-acceptance'

test('game log names the creature type and color the opponent chose', async ({ page }, info) => {
  test.setTimeout(180_000)
  await page.addInitScript(() =>
    localStorage.setItem('forge:gre:priority-flag:hideCardArt', 'true'),
  )
  await authenticateShell(page, 'named-choice-log')
  await startScenario(page, 'named-choice-log')
  readyForVideo.add(page)
  await runGreAcceptanceSteps(page, {
    steps: [
      {
        pass_until: {
          zone_contains: { side: 'opponent', zone: 'battlefield', card: 'Heraldic Banner' },
          max_passes: 20,
        },
      },
    ],
  })
  await page.getByRole('button', { name: 'Game log', exact: true }).click()
  const log = page.getByRole('dialog', { name: 'Game log', exact: true })
  await expect(log).toContainText('Heraldic Banner resolves.')
  await page.screenshot({ path: info.outputPath('named-choice-log.png'), scale: 'css' })
  await expect(log).toContainText(/Opponent chooses [A-Z][\w ]+ for Cavern of Souls\./)
  await expect(log).toContainText(
    /Opponent chooses (White|Blue|Black|Red|Green) for Heraldic Banner\./,
  )
  if (recordDemos) {
    await page.waitForTimeout(2500)
  }
})

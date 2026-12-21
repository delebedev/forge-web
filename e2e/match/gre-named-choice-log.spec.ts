import { authenticateShell, expect } from '../support/gre-test'
import { test, recordDemos, readyForVideo } from '../support/demo-test'
import { startScenario } from '../support/gre-scenario'
import { runGreAcceptanceSteps } from '../support/gre-acceptance'

test('the game log and the card detail name the creature type and color the opponent chose', async ({
  page,
}, info) => {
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
  await page.keyboard.press('Escape')
  await expect(log).toBeHidden()
  const theirs = (name: string) =>
    page.locator(`[data-zone="battlefield"][data-owner="opponent"] [data-card="${name}"]`)
  await theirs('Cavern of Souls').hover()
  const cavern = page.getByRole('complementary', { name: 'Cavern of Souls inspection' })
  await expect(cavern.getByLabel(/^Chosen type: [A-Z][\w ]+$/)).toBeVisible()
  await page.screenshot({ path: info.outputPath('cavern-detail.png'), scale: 'css' })
  await theirs('Heraldic Banner').hover()
  const banner = page.getByRole('complementary', { name: 'Heraldic Banner inspection' })
  await expect(banner.getByLabel(/^Chosen color: (White|Blue|Black|Red|Green)$/)).toBeVisible()
  await page.screenshot({ path: info.outputPath('banner-detail.png'), scale: 'css' })
  if (recordDemos) {
    await page.waitForTimeout(2500)
  }
})

test('the game log names the number chosen at random', async ({ page }, info) => {
  test.setTimeout(180_000)
  await page.addInitScript(() =>
    localStorage.setItem('forge:gre:priority-flag:hideCardArt', 'true'),
  )
  await authenticateShell(page, 'random-number-log')
  await startScenario(page, 'random-number-log')
  readyForVideo.add(page)
  await runGreAcceptanceSteps(page, {
    steps: [
      { cast: 'Haktos the Unscarred' },
      { resolve_stack: {} },
      {
        expect: {
          zone_contains: { side: 'self', zone: 'battlefield', card: 'Haktos the Unscarred' },
        },
      },
    ],
  })
  await page.getByRole('button', { name: 'Game log', exact: true }).click()
  const log = page.getByRole('dialog', { name: 'Game log', exact: true })
  await expect(log).toContainText('Haktos the Unscarred resolves.')
  await page.screenshot({ path: info.outputPath('random-number-log.png'), scale: 'css' })
  await expect(log).toContainText(/You choose [234] at random for Haktos the Unscarred\./)
  await expect(log).not.toContainText('chooses a card for Haktos')
  if (recordDemos) {
    await page.waitForTimeout(2500)
  }
})

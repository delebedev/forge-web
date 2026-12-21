import { test } from '../support/demo-test'
import { authenticateShell, expect, startPuzzleGame } from '../support/gre-test'
import { loadAcceptanceScenarios, runGreAcceptanceSteps } from '../support/gre-acceptance'

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() =>
    localStorage.setItem('forge:gre:priority-flag:hideCardArt', 'true'),
  )
})

test('a granted loyalty ability spends the shared use and explains the right emblem', async ({
  page,
}, info) => {
  test.setTimeout(300_000)
  await authenticateShell(page, 'granted-loyalty')
  await startPuzzleGame(page, 'teferis-talent-loyalty-emblem')
  const walker = page.locator(
    '[data-zone="battlefield"][data-owner="self"] [data-card="Garruk, Apex Predator"]',
  )
  await expect(walker).toContainText('1 use left')
  await expect(walker).toHaveAttribute('data-counter-count', '16')
  await walker.hover()
  await expect(
    page.getByRole('complementary', { name: 'Garruk, Apex Predator inspection' }),
  ).toContainText('1 activation left this turn.')
  await page.screenshot({ path: info.outputPath('loyalty.png') })
  // The emblem allows activations on the opponent's turn. Hold the ability
  // on the stack to inspect the cost before the next turn restores the use.
  await page.getByRole('button', { name: 'Full control', exact: true }).click()
  await walker.click()
  const menu = page.getByRole('dialog', { name: 'Choose an action for Garruk, Apex Predator' })
  const grant = menu.locator('[data-action-type="2"]').filter({ hasText: /any player.s turn/i })
  await expect(grant).toBeVisible()
  await grant.click()
  await expect(page.locator('[data-board]')).toHaveAttribute('data-stack', '1')
  await expect(walker).toHaveAttribute('data-counter-count', '4')
  await expect(walker).not.toContainText('1 use left')
  await runGreAcceptanceSteps(page, { steps: [{ resolve_stack: {} }] })
  await expect(walker).toHaveAttribute('data-counter-count', '4')
  const emblem = page.getByRole('button', { name: "Your emblem: Teferi's Talent", exact: true })
  await expect(emblem).toBeVisible()
  await emblem.click()
  await expect(
    page.getByRole('complementary', { name: "Teferi's Talent inspection", exact: true }),
  ).toContainText('You may activate loyalty abilities')
  await page.screenshot({ path: info.outputPath('granted-emblem.png') })
})

test('Vivi inspection explains the spent mana ability and clears it next turn', async ({
  page,
}, info) => {
  test.setTimeout(300_000)
  await authenticateShell(page, 'limited-ability')
  const scenario = loadAcceptanceScenarios('mana-activation-limits').find(
    (s) => s.id === 'vivi-once-per-turn',
  )!
  await startPuzzleGame(page, scenario.puzzle)
  const boundary = scenario.steps.findIndex((step) => 'pass_until' in step)
  expect(boundary).toBeGreaterThan(0)
  await runGreAcceptanceSteps(page, { ...scenario, steps: scenario.steps.slice(0, boundary) })
  const vivi = page.locator(
    '[data-zone="battlefield"][data-owner="self"] [data-card="Vivi Ornitier"]',
  )
  await vivi.hover()
  const preview = page.getByRole('complementary', { name: 'Vivi Ornitier inspection' })
  await expect(preview).toContainText('Already used')
  await page.screenshot({ path: info.outputPath('vivi-spent.png') })
  await runGreAcceptanceSteps(page, {
    ...scenario,
    steps: scenario.steps.slice(boundary, boundary + 1),
  })
  await vivi.hover()
  await expect(preview).toBeVisible()
  await expect(preview).not.toContainText('Already used')
})

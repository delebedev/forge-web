import { authenticateShell, expect, startPuzzleGame, test } from '../support/gre-test'
import { loadAcceptanceSuite, runGreAcceptanceSteps } from '../support/gre-acceptance'
import { collectConsoleErrors } from '../support/gre-browser-observations'
test('handles GroupReq scry selection', async ({ page }, info) => {
  test.setTimeout(90_000)
  const consoleErrors = collectConsoleErrors(page)

  await authenticateShell(page)
  await page.addInitScript(() =>
    localStorage.setItem('forge:gre:priority-flag:hideCardArt', 'true'),
  )
  await startPuzzleGame(page, 'scry-wall-of-runes')
  await runGreAcceptanceSteps(page, {
    steps: [
      { pass_until: { action: { type: 'cast', card: 'Wall of Runes' } } },
      { cast: 'Wall of Runes' },
      { pass_until: { prompt: 'GroupReq' } },
    ],
  })

  await expect(
    page.locator('[data-prompt="group"] [data-card="Grizzly Bears"]').first(),
  ).toBeVisible({ timeout: 20_000 })
  await page
    .locator('[data-prompt="group"] [data-card="Grizzly Bears"]')
    .first()
    .getByRole('button', { name: 'Bottom of library' })
    .click()
  await expect(page.getByRole('button', { name: 'Done', exact: true })).toBeEnabled({
    timeout: 10_000,
  })
  await page.screenshot({ path: info.outputPath('grouping-chosen.png') })
  await page.getByRole('button', { name: 'Done', exact: true }).click()

  await expect(page.locator('[data-prompt="group"]')).toBeHidden({ timeout: 20_000 })
  await expect(
    page
      .locator('[data-zone="battlefield"][data-owner="self"] [data-card]')
      .filter({ hasText: 'Wall of Runes' })
      .first(),
  ).toBeVisible({
    timeout: 20_000,
  })
  expect(consoleErrors).toEqual([])
})

test('ordering controls stage a complete top order and retire after submission', async ({
  page,
}, info) => {
  const consoleErrors = collectConsoleErrors(page)
  await authenticateShell(page, 'ordering')
  await page.addInitScript(() =>
    localStorage.setItem('forge:gre:priority-flag:hideCardArt', 'true'),
  )
  const scenario = loadAcceptanceSuite('mechanics-protocol').scenarios.find(
    (entry) => entry.id === 'brainstorm-top-order',
  )!
  const ordering = scenario.steps.findIndex((step) => 'order_cards' in step)
  expect(ordering).toBeGreaterThan(0)
  await startPuzzleGame(page, scenario.puzzle)
  await runGreAcceptanceSteps(page, { steps: scenario.steps.slice(0, ordering) })
  const prompt = page.locator('[data-prompt="order"]')
  const submit = prompt.getByRole('button', { name: 'Confirm order', exact: true })
  await expect(submit).toBeDisabled()
  await expect(prompt).toContainText('Choose an order')
  await prompt.getByRole('button', { name: 'Forest', exact: true }).click()
  await expect(submit).toBeDisabled()
  await prompt.getByRole('button', { name: 'Island', exact: true }).click()
  await expect(prompt.getByRole('button', { name: 'Forest', exact: true })).toContainText('1')
  await expect(prompt.getByRole('button', { name: 'Island', exact: true })).toContainText('2')
  await expect(submit).toBeEnabled()
  await expect(page.locator('[data-board]')).toHaveAttribute('data-card-art', 'off')
  await page.screenshot({ path: info.outputPath('ordering-chosen.png') })
  await submit.click()
  await expect(prompt).toBeHidden()
  await runGreAcceptanceSteps(page, { steps: scenario.steps.slice(ordering + 1) })
  expect(consoleErrors).toEqual([])
})

import { expect, test } from '@playwright/test'
import { hideCardArt } from '../support/card-art'
import { runGreAcceptanceSteps } from '../support/gre-acceptance'
import { signIn } from '../support/sign-in'

// Focused desktop check: FORGE_WEB_PLAYWRIGHT_SUITE=attack-tax node node_modules/@playwright/test/cli.js test
test('an attack tax can be declined after tapping and then paid with different lands', async ({
  page,
}) => {
  await hideCardArt(page)
  await signIn(page, 'attack-tax')
  await page.goto('/dev/puzzle/attack-tax-archon')
  await page.waitForURL(/\/match\/puzzle/)
  // Stop at the post-declaration priority window before the Archon can block.
  await runGreAcceptanceSteps(
    page,
    { steps: [{ pass_until: { prompt: 'DeclareAttackersReq', max_passes: 8 } }] },
    { fullControl: true },
  )

  const payment = page.locator('[data-prompt="payCosts"]')
  const field = page.getByRole('region', { name: 'Battlefield lanes', exact: true })
  const card = (name: string) => field.locator(`[data-card="${name}"][data-tapped]`)
  const submit = page.getByRole('button', { name: 'Attack with 2', exact: true })
  const goblin = field.getByRole('button', { name: /^Raging Goblin,/ })
  const elves = field.getByRole('button', { name: /^Llanowar Elves,/ })
  await goblin.click()
  await expect(page.getByText('Attack cost: {1}', { exact: true })).toBeVisible()
  await elves.click()
  const quote = page.getByText('Attack cost: {2}', { exact: true })
  await expect(quote).toBeVisible()
  await submit.click()

  await expect(payment.getByRole('button', { name: 'Tap Llanowar Elves' })).toHaveCount(0)
  await payment.getByRole('button', { name: 'Tap Forest', exact: true }).click()
  await expect(payment.getByRole('button', { name: 'Pay {1}', exact: true })).toBeVisible()
  await expect(card('Forest')).toHaveAttribute('data-tapped', 'true')
  await payment.getByRole('button', { name: 'Back to attackers' }).click()
  await expect(goblin).toHaveAttribute('aria-pressed', 'true')
  await expect(elves).toHaveAttribute('aria-pressed', 'true')
  await expect(quote).toBeVisible()
  await expect(card('Forest')).toHaveAttribute('data-tapped', 'false')

  await submit.click()
  // The source we used before cancelling is available again and remains unused.
  await expect(payment.getByRole('button', { name: 'Tap Forest', exact: true })).toBeEnabled()
  await payment.getByRole('button', { name: 'Tap Mountain', exact: true }).click()
  await payment.getByRole('button', { name: 'Tap Plains', exact: true }).click()
  await expect(payment).toBeHidden()
  await expect(submit).toBeHidden()
  await expect(card('Mountain')).toHaveAttribute('data-tapped', 'true')
  await expect(card('Plains')).toHaveAttribute('data-tapped', 'true')
  await expect(card('Forest')).toHaveAttribute('data-tapped', 'false')
  await expect(card('Raging Goblin')).toHaveAttribute('data-tapped', 'true')
  await expect(card('Llanowar Elves')).toHaveAttribute('data-tapped', 'true')
  await expect(card('Raging Goblin')).toHaveClass(/\battacking\b/)
  await expect(card('Llanowar Elves')).toHaveClass(/\battacking\b/)
})

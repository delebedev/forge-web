import { signIn } from '../support/sign-in'
import { expect, test } from '../support/gre-test'

test('the declare-blockers window marks the creatures that can block', async ({ page }) => {
  await signIn(page, 'block-discovery')
  await page.goto('/dev/puzzle/declare-blockers')
  await expect(page.locator('#headline')).toHaveText('Declare blockers', { timeout: 240_000 })
  await expect(page.locator('#hint')).toHaveText('Tap yours, then theirs. Or drag.')
  await expect(page.getByRole('button', { name: 'No blocks' })).toBeVisible()
  const blockers = page.locator(
    '[data-zone="battlefield"][data-owner="self"] [data-card="Centaur Courser"]',
  )
  await expect(blockers).toHaveCount(2)
  await expect(blockers.first()).toHaveClass(/possible/)
  await expect(blockers.last()).toHaveClass(/possible/)
  const assignments = page.getByRole('complementary', { name: 'Combat assignments' })
  await expect(assignments).toHaveText('Juggernaut · Unblocked')
  const attacker = page.locator('[data-piece="attacker"][data-card="Juggernaut"]')
  await blockers.first().click()
  await attacker.click()
  await expect(assignments).toHaveText('Juggernaut · 1 blocker')
  await blockers.last().click()
  await attacker.click()
  await expect(assignments).toHaveText('Juggernaut · 2 blockers')
  await blockers.first().click()
  await expect(assignments).toHaveText('Juggernaut · 1 blocker')
  const remaining = page.locator('[data-kind="block"] [data-from]')
  await expect(remaining).toHaveCount(1)
  await expect(remaining).toHaveAttribute(
    'data-from',
    (await blockers.last().getAttribute('data-instance-id'))!,
  )
})

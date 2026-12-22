import { expect, test } from '../support/gre-test'

for (const [size, viewport] of [
  ['desktop', { width: 1440, height: 900 }],
  ['phone', { width: 390, height: 844 }],
] as const) {
  test(`a player finds how to attack from the first main phase on ${size}`, async ({ page }) => {
    await page.setViewportSize(viewport)
    const email = `attack-discovery-${crypto.randomUUID()}@example.test`
    await page.request.post('/api/auth/request-code', { data: { email } })
    const response = await page.request.post('/api/auth/verify', {
      data: { email, code: '123456' },
    })
    expect(response.ok()).toBe(true)
    await page.goto('/dev/puzzle/warmup-attack-main2')
    await expect(page.getByRole('button', { name: 'To combat', exact: true })).toBeEnabled({
      timeout: 240_000,
    })
    await expect(page.locator('#hint')).toContainText('Go to combat to attack.')

    const lions = page.locator(
      '[data-zone="battlefield"][data-owner="self"] [data-card="Savannah Lions"]',
    )
    await lions.click()
    const toCombat = page.getByRole('button', { name: 'To combat: attack with this' })
    await expect(toCombat).toBeVisible()
    await toCombat.click()

    await expect(page.locator('#headline')).toHaveText('Declare attackers', { timeout: 30_000 })
    await expect(page.locator('#hint')).toHaveText('Tap a creature to attack.')
    await expect(page.getByRole('button', { name: 'No attacks' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Attack with all' })).toBeVisible()

    await lions.click()
    await expect(page.getByRole('button', { name: 'Attack 1' })).toBeEnabled()
    await expect(page.locator('#hint')).toHaveText('Tap to add or remove.')
  })
}

test('the declare-blockers window marks the creatures that can block', async ({ page }) => {
  const email = `block-discovery-${crypto.randomUUID()}@example.test`
  await page.request.post('/api/auth/request-code', { data: { email } })
  const response = await page.request.post('/api/auth/verify', { data: { email, code: '123456' } })
  expect(response.ok()).toBe(true)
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
})

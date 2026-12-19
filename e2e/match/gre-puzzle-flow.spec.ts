import { test } from '../support/demo-test'
import { authenticateShell, expect } from '../support/gre-test'

// A bundled puzzle's end on an upright phone: the win shows on the board first, the result speaks
// in puzzle terms and leads to the next unsolved puzzle, a loss goes straight to Retry, and progress
// stays on the device.
test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })

test('a solved puzzle leads to the next one, and a missed one to Retry @cold', async ({ page }) => {
  test.setTimeout(180_000)
  await authenticateShell(page, 'puzzle-flow')
  await page.goto('/challenge/bolt-at-three-v1')

  const hand = page.locator('[data-zone="hand"][data-owner="self"]')
  const result = page.getByRole('dialog')
  await hand.getByRole('button', { name: 'Cast Lightning Bolt' }).click({ timeout: 90_000 })
  await page.locator('[data-prompt]').getByRole('button', { name: 'Opponent' }).click()

  // The win holds on the board until its motion has played or the player taps.
  await expect(page.getByRole('button', { name: 'Show the result' })).toBeVisible()
  await expect(result).toBeHidden()
  await expect(result.getByRole('heading', { name: 'Solved' })).toBeVisible({ timeout: 10_000 })
  await expect(result.getByText('The opponent went from 3 life to 0.')).toBeVisible()
  await expect(result.getByText('First try')).toBeVisible()
  await expect(result.getByRole('list', { name: '1 of 8 puzzles solved' })).toBeVisible()

  const next = result.getByRole('button', { name: 'Next: Clear the Way' })
  await expect(next).toBeFocused()
  await next.click()
  await expect(page).toHaveURL(/\/challenge\/clear-the-way-v1$/)
  await expect(hand.getByRole('button', { name: 'Cast Pacifism' })).toBeVisible({
    timeout: 30_000,
  })

  // Ending the turn without the line loses the puzzle; the result opens at once, on Retry.
  await page.getByRole('button', { name: 'Pass turn', exact: true }).click()
  await expect(result.getByRole('heading', { name: 'Not solved yet' })).toBeVisible({
    timeout: 30_000,
  })
  await expect(result.getByRole('button', { name: 'Skip to Grow for Lethal' })).toBeVisible()
  const retry = result.getByRole('button', { name: 'Retry' })
  await expect(retry).toBeFocused()
  await retry.click()
  await expect(hand.getByRole('button', { name: 'Cast Pacifism' })).toBeVisible({
    timeout: 30_000,
  })

  expect(
    await page.evaluate(() => JSON.parse(localStorage.getItem('forge:puzzles:progress') ?? '{}')),
  ).toEqual({
    'bolt-at-three-v1': { tries: 1, solved: expect.any(String) },
    'clear-the-way-v1': { tries: 2 },
  })
})

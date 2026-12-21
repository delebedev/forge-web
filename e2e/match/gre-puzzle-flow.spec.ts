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
  await page
    .locator('[data-prompt]')
    .getByRole('button', { name: 'Target opponent', exact: true })
    .click()

  // The win holds on the board until its motion has played; a tap on the board shows the result
  // at once, well inside the 1.2 s hold.
  const showResult = page.getByRole('button', { name: 'Show the result' })
  await expect(showResult).toBeVisible()
  await expect(result).toBeHidden()
  await showResult.click()
  await expect(result.getByRole('heading', { name: 'Solved' })).toBeVisible({ timeout: 500 })
  await expect(
    result.getByText('Lightning Bolt went straight at the opponent for their last three life.'),
  ).toBeVisible()
  await expect(result.getByText('First try')).toBeVisible()
  await expect(result.getByRole('list', { name: '1 of 16 puzzles solved' })).toBeVisible()

  const next = result.getByRole('button', { name: 'Next: Grow for Lethal' })
  await expect(next).toBeFocused()
  await next.click()
  await expect(page).toHaveURL(/\/challenge\/grow-for-lethal-v1$/)
  await expect(hand.getByRole('button', { name: 'Cast Giant Growth' })).toBeVisible({
    timeout: 30_000,
  })

  // Ending the turn without the line loses the puzzle; the result opens at once, on Retry.
  await page.evaluate(() => {
    const seen = window as Window & { heldMiss?: boolean }
    seen.heldMiss = false
    new MutationObserver(() => {
      seen.heldMiss ||= document.querySelector('[aria-label="Show the result"]') !== null
    }).observe(document.body, { childList: true, subtree: true })
  })
  await page.getByRole('button', { name: 'Pass turn', exact: true }).click()
  await expect(result.getByRole('heading', { name: 'Not solved yet' })).toBeVisible({
    timeout: 30_000,
  })
  expect(await page.evaluate(() => (window as Window & { heldMiss?: boolean }).heldMiss)).toBe(
    false,
  )
  await expect(result.getByRole('button', { name: 'Skip to Fresh Ground' })).toBeVisible()
  const retry = result.getByRole('button', { name: 'Retry' })
  await expect(retry).toBeFocused()
  await retry.click()
  await expect(hand.getByRole('button', { name: 'Cast Giant Growth' })).toBeVisible({
    timeout: 30_000,
  })

  // The set's dots choose a puzzle: the current one retries, another opens it.
  await page.getByRole('button', { name: 'Board options' }).click()
  await expect(page.getByRole('button', { name: 'Home', exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
  const dots = result.getByRole('list', { name: '1 of 16 puzzles solved' })
  const current = dots.getByRole('button', { name: 'Grow for Lethal' })
  await page.getByRole('button', { name: 'Pass turn', exact: true }).click()
  await expect(current).toHaveAttribute('aria-current', 'page')
  // Every dot keeps a 44px target on the phone card, down to a 360px wide phone.
  const dotWidths = () =>
    dots
      .getByRole('button')
      .evaluateAll((buttons) => buttons.map((button) => button.getBoundingClientRect().width))
  for (const width of await dotWidths()) {
    expect(width, 'dot width at 390px').toBeGreaterThanOrEqual(44)
  }
  await page.setViewportSize({ width: 360, height: 800 })
  await current.click()
  await expect(result).toBeHidden()
  await expect(hand.getByRole('button', { name: 'Cast Giant Growth' })).toBeVisible({
    timeout: 30_000,
  })
  await page.getByRole('button', { name: 'Pass turn', exact: true }).click()
  await expect(current).toBeVisible()
  for (const width of await dotWidths()) {
    expect(width, 'dot width at 360px').toBeGreaterThanOrEqual(44)
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await dots.getByRole('button', { name: 'Fresh Ground' }).click()
  await expect(page).toHaveURL(/\/challenge\/fresh-ground-v1$/)
  await expect(hand.getByRole('button', { name: 'Play Evolving Wilds' })).toBeVisible({
    timeout: 30_000,
  })

  expect(
    await page.evaluate(() => JSON.parse(localStorage.getItem('forge:puzzles:progress') ?? '{}')),
  ).toEqual({
    'bolt-at-three-v1': { tries: 1, solved: expect.any(String) },
    'grow-for-lethal-v1': { tries: 3 },
    'fresh-ground-v1': { tries: 1 },
  })

  // Home leaves through the app, not a page load, so the finished game is cleared.
  await page.evaluate(() => ((window as Window & { samePage?: boolean }).samePage = true))
  await page.getByRole('button', { name: 'Pass turn', exact: true }).click()
  await result.getByRole('link', { name: 'Home' }).click()
  await expect(page).toHaveURL(/\/$/)
  expect(await page.evaluate(() => (window as Window & { samePage?: boolean }).samePage)).toBe(true)
})

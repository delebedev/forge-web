import { expect, test } from '../support/gre-test'

test('development challenges launcher lists pinned puzzles', async ({ page }) => {
  await page.goto('/challenges')

  await expect(page).not.toHaveURL(/\/login/)
  await expect(page.getByRole('heading', { name: 'Challenges' })).toBeVisible({ timeout: 10_000 })
  await expect(page.getByRole('list').getByRole('link').first()).toBeVisible({ timeout: 10_000 })
})

test('unknown development challenge can return to the launcher', async ({ page }) => {
  await page.goto('/challenges/not-a-fixture')
  await expect(page.getByRole('alert')).toContainText('Challenge not found')
  await page.getByRole('button', { name: 'Return to Challenges' }).click()
  await expect(page.getByRole('heading', { name: 'Challenges' })).toBeVisible()
})

// A release replaces the site's files, so an open tab may ask for a page that is gone.
for (const released of [true, false]) {
  test(`a puzzle page whose files are gone ${released ? 'reloads a tab from before the release once' : 'offers to try again'}`, async ({
    page,
  }) => {
    await page.route('**/version.json', (route) =>
      released ? route.fulfill({ json: { revision: 'a-newer-release' } }) : route.continue(),
    )
    let gone = true
    let asked = 0
    await page.route(
      /\/(assets\/BrowserChallenge-[^/]*\.js|features\/challenges\/BrowserChallenge\.tsx)/,
      (route) => {
        asked += 1
        return gone ? route.fulfill({ status: 404, body: '' }) : route.continue()
      },
    )
    await page.goto('/play/game')
    let loads = 0
    page.on('load', () => {
      loads += 1
      // The reloaded page is the new release's, whose files are there.
      gone = false
    })
    await page.getByRole('link', { name: 'Daily puzzle' }).first().click()
    await expect(page).toHaveURL(/\/challenge\//)
    const again = page.getByRole('button', { name: 'Try again' })
    if (!released) {
      await expect(page.getByRole('heading', { name: 'This page did not load' })).toBeVisible()
      expect(loads).toBe(0)
      gone = false
      await again.click()
    }
    await expect(page.locator('body')).toHaveClass(/match-route/)
    await expect(again).toHaveCount(0)
    await expect(page.getByText('Something went wrong')).toHaveCount(0)
    expect(loads).toBe(1)
    expect(asked).toBeGreaterThan(1)
  })
}

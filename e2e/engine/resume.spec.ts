import { expect, test } from '@playwright/test'
import { hideCardArt } from '../support/card-art'
import { horizon, pinSeed, playOne, startGame, state } from '../support/engine-match'
import { signIn } from '../support/sign-in'

// A real reload must use browser storage to rebuild the same match and accept its next move.
test('a reloaded match page resumes the match (constructed turn 2)', async ({ page }) => {
  test.setTimeout(900_000)
  await hideCardArt(page)
  await pinSeed(page, 42)
  await signIn(page, 'browser-resume')
  await startGame(page, { format: 'Constructed', seed: 42 })
  const keep = page.getByRole('button', { name: 'Keep hand', exact: true })
  if (await keep.isVisible()) {
    await keep.click()
    await horizon(page)
  }

  let current = await state(page)
  for (let played = 0; current.turn < 2 && !current.gameOver && played < 20; played++) {
    await playOne(page)
    current = await state(page)
  }
  expect(current.turn).toBeGreaterThanOrEqual(2)
  expect(current.gameOver).toBe(false)
  await playOne(page)
  const before = await state(page)
  expect(before.matchId).toBeTruthy()
  const url = page.url()

  await page.reload()
  await expect
    .poll(() => page.evaluate(() => window.__greState?.()?.positionKey), { timeout: 240_000 })
    .toBe(before.positionKey)
  await horizon(page)
  await expect(page).toHaveURL(url)
  const resumed = await state(page)
  expect(resumed).toMatchObject({
    matchId: before.matchId,
    actions: before.actions,
    gameOver: false,
  })
  expect(resumed.horizon).not.toBeNull()

  await playOne(page)
  const next = await state(page)
  expect(next.matchId).toBe(before.matchId)
  expect(next.horizon?.promptKey).not.toBe(resumed.horizon?.promptKey)
  expect(next.diagnostics.errorCount).toBe(0)
})

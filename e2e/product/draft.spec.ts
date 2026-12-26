import type { Locator, Page } from '@playwright/test'
import { expect, test } from '../support/gre-test'
import { completionState } from '../support/gre-action-completion'
import { uniqueEmail } from '../support/sign-in'

test.setTimeout(600_000)
test.use({ actionTimeout: 10_000 })

async function signIn(page: Page): Promise<void> {
  const email = uniqueEmail('draft')
  await page.request.post('/api/auth/request-code', { data: { email } })
  const response = await page.request.post('/api/auth/verify', {
    data: { email, code: '123456' },
  })
  expect(response.ok()).toBe(true)
}

const EVENT = 'QuickDraft_FDN_20260223'

async function poolNames(pool: Locator): Promise<string[]> {
  return (await pool.getByRole('listitem').allInnerTexts()).map((name) => name.trim()).sort()
}

test('a draft pick survives a reload and resumes the same pool and pack', async ({
  page,
}, testInfo) => {
  await signIn(page)
  await page.goto('/play/game')
  await page
    .getByRole('navigation', { name: 'Main navigation' })
    .getByRole('link', {
      name: 'Draft',
    })
    .click()

  await expect(page).toHaveURL(/\/play\/limited\?mode=draft$/)
  await expect(page.getByRole('heading', { name: 'Booster Draft' })).toBeVisible()
  await page.getByRole('button', { name: 'Change set', exact: true }).click()
  await page.getByRole('textbox', { name: 'Search sets' }).fill('FDN')
  await page.getByRole('button', { name: /FDN.*Foundations/ }).click()
  await page.getByRole('button', { name: 'Start Draft' }).click()

  const firstCard = page.locator('button[data-card]').first()
  // The first pack waits for the browser engine's cold start.
  await expect(firstCard).toBeVisible({ timeout: 120_000 })
  await expect(page.getByRole('button', { name: 'Get Advice' })).toHaveCount(0)
  await expect(page.getByText('Pack 1', { exact: true })).toBeVisible()
  await firstCard.click()
  const pool = page.getByRole('complementary', { name: 'Draft pool' })
  await expect(pool).toContainText('1 card')
  await expect(page.getByText('Pick 2', { exact: true })).toBeVisible()
  await expect
    .poll(() =>
      page
        .locator('button[data-card] img')
        .first()
        .evaluate((image) => {
          const cardImage = image as HTMLImageElement
          return cardImage.complete && cardImage.naturalWidth > 1
        }),
    )
    .toBe(true)
  await page.screenshot({ path: testInfo.outputPath('draft-pick.png') })
  const pickedBefore = await poolNames(pool)
  expect(pickedBefore).toHaveLength(1)
  const packBefore = await page
    .locator('button[data-card]')
    .evaluateAll((cards) => cards.map((card) => card.getAttribute('data-card')))

  // The saved pick replays to the same pool and pack.
  await page.reload()
  await page.getByRole('button', { name: 'Resume draft' }).click()
  await expect(page.getByText('Pick 2', { exact: true })).toBeVisible({ timeout: 60_000 })
  expect(await poolNames(pool)).toEqual(pickedBefore)
  expect(
    await page
      .locator('button[data-card]')
      .evaluateAll((cards) => cards.map((card) => card.getAttribute('data-card'))),
  ).toEqual(packBefore)

  // A failed save pauses auto-pick. Retry the same recommendation and pause
  // before its response completes so the next recommendation remains untouched.
  const record = `**/api/course-records/${EVENT}`
  await page.route(record, (route) => route.fulfill({ status: 503 }), { times: 1 })
  const autoPick = page.getByRole('button', { name: 'Auto-pick draft' })
  await autoPick.click()
  const failedSave = page.getByText('The course could not be saved (503).')
  await expect(failedSave).toBeVisible()
  await expect(page.getByText('Pick 2', { exact: true })).toBeVisible()

  let releaseSave!: () => void
  const paused = new Promise<void>((resolve) => (releaseSave = resolve))
  await page.route(
    record,
    async (route) => {
      await paused
      await route.continue()
    },
    { times: 1 },
  )
  try {
    const retry = page.waitForRequest(
      (request) => request.url().endsWith(EVENT) && request.method() === 'PUT',
    )
    await autoPick.click()
    await retry
    await page.getByRole('button', { name: 'Pause auto-pick' }).click()
  } finally {
    releaseSave()
  }
  await expect(failedSave).not.toBeVisible()
  await expect(page.getByText('Pick 3', { exact: true })).toBeVisible()
  await expect(pool).toContainText('2 cards')
})

test('a complete draft course plays its three games and saves the result', async ({
  page,
}, testInfo) => {
  // Pull requests prove the pick and resume above; the full course runs on main.
  test.skip(process.env['GITHUB_EVENT_NAME'] === 'pull_request', 'The full course runs on main.')
  const journalUploads: { status: number; format?: string; complete: boolean }[] = []
  page.on('response', (response) => {
    if (!/\/api\/browser-replays\/[^/]+\/chunks$/.test(new URL(response.url()).pathname)) {
      return
    }
    const chunk = response.request().postDataJSON() as {
      context?: { gameType?: string }
      status?: { complete?: boolean }
    }
    journalUploads.push({
      status: response.status(),
      format: chunk.context?.gameType,
      complete: chunk.status?.complete === true,
    })
  })
  await signIn(page)
  await page.goto('/play/limited?mode=draft')
  await page.getByRole('button', { name: 'Change set', exact: true }).click()
  await page.getByRole('textbox', { name: 'Search sets' }).fill('FDN')
  await page.getByRole('button', { name: /FDN.*Foundations/ }).click()
  await page.getByRole('button', { name: 'Start Draft' }).click()
  // The first pack waits for the browser engine's cold start.
  await expect(page.locator('button[data-card]').first()).toBeVisible({ timeout: 120_000 })
  await page.getByRole('button', { name: 'Auto-pick draft' }).click()
  await expect(page.getByRole('region', { name: 'Draft deck', exact: true })).toBeVisible({
    timeout: 120_000,
  })
  await page.reload()
  await page.getByRole('button', { name: 'Resume draft' }).click()
  await expect(page.getByRole('region', { name: 'Draft deck', exact: true })).toBeVisible({
    timeout: 30_000,
  })
  await page.getByRole('button', { name: 'Auto-build', exact: true }).click()
  await expect(page.getByText('40 cards', { exact: true })).toBeVisible()
  await page.screenshot({ path: testInfo.outputPath('draft-deck.png') })
  await page.getByRole('button', { name: 'Play', exact: true }).click()

  await expect(page).toHaveURL(/\/match\/draft$/, { timeout: 30_000 })
  await expect(page.getByRole('region', { name: 'Battlefield', exact: true })).toBeVisible({
    timeout: 240_000,
  })
  await page.getByRole('button', { name: 'Board options', exact: true }).click()
  await page.getByRole('checkbox', { name: 'Hide card art', exact: true }).check()
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-board]')).toHaveAttribute('data-card-art', 'off')
  await expect
    .poll(() => page.evaluate(() => Boolean(window.__greState()?.connected)), {
      timeout: 240_000,
    })
    .toBe(true)

  const keep = page.getByRole('button', { name: 'Keep hand', exact: true })
  await expect(keep).toBeVisible({ timeout: 30_000 })
  await keep.click()
  const pass = page.getByRole('button', { name: /^(Pass|Next|End turn|Resolve)$/ }).first()
  const choice = page.locator('[data-prompt="selectN"]')
  const openingHand = page.locator('[data-prompt="openingHand"]')
  await expect
    .poll(
      async () => {
        // A random hand can hold a card that may begin the game on the battlefield.
        if (await openingHand.isVisible()) {
          await openingHand.getByRole('button', { name: 'Done', exact: true }).click()
          await expect(openingHand).toBeHidden({ timeout: 20_000 })
          return false
        }
        return (
          (await choice.isVisible()) || (await pass.isEnabled({ timeout: 100 }).catch(() => false))
        )
      },
      {
        timeout: 60_000,
      },
    )
    .toBe(true)
  await expect(page.getByText('Catching up...')).not.toBeVisible({ timeout: 20_000 })
  await page.screenshot({ path: testInfo.outputPath('draft-match.png') })
  const before = await completionState(page)
  if (await choice.isVisible()) {
    // An unplayable random opening can auto-pass to the cleanup discard.
    await expect(page.getByRole('status', { name: 'Match status' })).toContainText('Cleanup')
    await choice.locator('[data-choice-id]').first().click()
    await choice.getByRole('button', { name: 'Confirm (1)', exact: true }).click()
  } else {
    await pass.click()
  }
  await expect
    .poll(
      async () => {
        const after = await completionState(page)
        return (
          after.request > before.request &&
          after.decision !== before.decision &&
          !after.waiting &&
          !after.lagging
        )
      },
      { timeout: 20_000 },
    )
    .toBe(true)
  await expect(page.getByText('Catching up...')).not.toBeVisible({ timeout: 20_000 })
  expect(await page.evaluate(() => window.__greState()!.matchId)).toMatch(/^browser-/)
  await expect
    .poll(
      () => journalUploads.some((upload) => upload.status === 200 && upload.format === 'draft'),
      {
        timeout: 30_000,
      },
    )
    .toBe(true)
  expect((await page.evaluate(() => window.__greActWait('concede'))).ok).toBe(true)
  await expect(
    page.getByText('Course result saved: 0 wins · 1 losses.', { exact: true }),
  ).toBeVisible()
  await expect
    .poll(() => journalUploads.some((upload) => upload.status === 200 && upload.complete), {
      timeout: 30_000,
    })
    .toBe(true)
  await page.screenshot({ path: testInfo.outputPath('draft-course-result.png') })
  await page.getByRole('button', { name: 'Play Again', exact: true }).click()
  await expect(page).toHaveURL(/\/play\/limited/)
  // Games two and three start from the saved course.
  for (const losses of [2, 3]) {
    await page
      .getByRole('group', { name: EVENT })
      .getByRole('button', { name: 'Play', exact: true })
      .click()
    await expect(page).toHaveURL(/\/match\/draft$/, { timeout: 30_000 })
    // The browser engine reports connected before it deals the opening hands; a
    // concede sent in that window is never answered, so wait for the mulligan.
    await expect(page.getByRole('button', { name: 'Keep hand', exact: true })).toBeVisible({
      timeout: 120_000,
    })
    expect((await page.evaluate(() => window.__greActWait('concede'))).ok).toBe(true)
    await expect(
      page.getByText(`Course result saved: 0 wins · ${losses} losses.`, { exact: true }),
    ).toBeVisible()
    await page.getByRole('button', { name: 'Back to Play', exact: true }).click()
    await expect(page).toHaveURL(/\/play\/limited/)
  }
  const course = await (await page.request.get(`/api/course-records/${EVENT}`)).json()
  expect(JSON.parse(course.document)).toMatchObject({ phase: 'finished', wins: 0, losses: 3 })
  expect(journalUploads.filter((upload) => upload.status < 200 || upload.status >= 300)).toEqual([])
})

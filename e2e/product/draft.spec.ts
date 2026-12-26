import { pageAnswer } from '../../tools/browser-driver/page-answer'
import { playOne } from '../support/engine-match'
import { expect, test } from '../support/gre-test'
import { signIn } from '../support/sign-in'

const EVENT = 'QuickDraft_FDN_20260223'

// Picking, building, and playing use the real worker; the result must reach account storage.
test('a draft auto-picks, auto-builds, and saves the result of its first game', async ({
  page,
}) => {
  test.setTimeout(420_000)
  await signIn(page, 'draft')
  await page.goto('/play/limited?mode=draft')
  await page.getByRole('button', { name: 'Change set', exact: true }).click()
  await page.getByRole('textbox', { name: 'Search sets' }).fill('FDN')
  await page.getByRole('button', { name: /FDN.*Foundations/ }).click()
  await page.getByRole('button', { name: 'Start Draft', exact: true }).click()
  const autoPick = page.getByRole('button', { name: 'Auto-pick draft', exact: true })
  await autoPick.click({ timeout: 120_000 })

  const deck = page.getByRole('region', { name: 'Draft deck', exact: true })
  await expect(deck).toBeVisible({ timeout: 120_000 })
  await deck.getByRole('button', { name: 'Auto-build', exact: true }).click()
  await expect(deck.getByText('40 cards', { exact: true })).toBeVisible()
  await deck.getByRole('button', { name: 'Play', exact: true }).click()

  await expect(page).toHaveURL(/\/match\/draft$/, { timeout: 30_000 })
  const keep = page.getByRole('button', { name: 'Keep hand', exact: true })
  await keep.click({ timeout: 120_000 })
  await expect(keep).toBeHidden()
  await playOne(page)
  // Finish without waiting for a full draft game; the result still comes from the engine.
  expect(await pageAnswer(page, () => ({ answer: window.__greActWait('concede') }))).toMatchObject({
    ok: true,
  })
  await expect(page.getByRole('status').filter({ hasText: 'Course result saved:' })).toContainText(
    '0 wins · 1 losses',
  )
  const result = await page.request.get(`/api/course-records/${EVENT}`)
  expect(result.ok()).toBe(true)
  expect(JSON.parse((await result.json()).document)).toMatchObject({ wins: 0, losses: 1 })
})

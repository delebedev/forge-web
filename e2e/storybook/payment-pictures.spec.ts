import { expect, test } from '@playwright/test'
import { observeStory, render } from './render'

test.beforeEach(observeStory)

test('desktop payment before and after', async ({ page }, info) => {
  const picture = process.env['PAYMENT_PICTURE']
  await render(page, 'engine-prompts--payment-mana-picture', { prefersReducedMotion: 'reduce' })
  const prompt = page.locator('[data-prompt="payCosts"]')
  await expect(prompt.getByRole('button', { name: 'Done paying' })).toBeVisible()
  const mana = prompt.getByRole('button', { name: 'Tap Sol Ring', exact: true })
  if (picture === 'before') {
    await expect(prompt.getByRole('button', { name: 'Sol Ring', exact: true })).toBeVisible()
    await expect(mana).toHaveCount(0)
  } else {
    await expect(prompt.getByRole('button', { name: 'Use Sol Ring as a helper' })).toBeVisible()
    await expect(mana).toBeVisible()
  }
  await page.screenshot({ path: info.outputPath(`${picture}.png`), animations: 'disabled' })
})

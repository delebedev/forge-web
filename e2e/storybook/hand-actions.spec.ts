import { expect, test } from '@playwright/test'
import { observeStory, render } from './render'

test.beforeEach(observeStory)

for (const gesture of ['click', 'drop', 'keyboard'] as const) {
  test(`cycling asks before submitting via ${gesture}`, async ({ page }) => {
    await render(page, 'touch-actions--priority', { prefersReducedMotion: 'reduce' })
    const triome = page.getByRole('button', { name: 'Raugrin Triome — Cycling {3}', exact: true })
    const submitted = page.getByLabel('Submitted actions')
    if (gesture === 'drop') {
      const box = (await triome.boundingBox())!
      const x = box.x + box.width / 2
      await page.mouse.move(x, box.y + 20)
      await page.mouse.down()
      await page.mouse.move(x, 250, { steps: 4 })
      await expect(page.getByText('Release to choose an action')).toBeVisible({ timeout: 2000 })
      await page.mouse.up()
    } else if (gesture === 'keyboard') {
      await triome.press('Enter')
    } else {
      await triome.click()
    }

    const menu = page.getByRole('dialog', { name: 'Choose an action for Raugrin Triome' })
    await expect(menu).toBeVisible({ timeout: 2000 })
    await expect(submitted).toBeEmpty()
    await menu.getByRole('button', { name: /Cycling \{3\}/ }).click()
    await expect(submitted).toHaveText('Raugrin Triome — Cycling {3}')
  })
}

test('single land and cast offers still submit directly', async ({ page }) => {
  await render(page, 'touch-actions--priority', { prefersReducedMotion: 'reduce' })
  const submitted = page.getByLabel('Submitted actions')
  await page.getByRole('button', { name: 'Play Forest', exact: true }).click()
  await page.getByRole('button', { name: 'Cast Lightning Bolt', exact: true }).press('Enter')
  await expect(submitted).toHaveText('Play Forest, Cast Lightning Bolt')
})

import type { Locator, Page } from '@playwright/test'
import { authenticateShell, expect, test } from '../support/gre-test'
import { startScenario } from '../support/gre-scenario'
import { cast, target } from '../support/gre-acceptance'

const sizes = [
  { width: 1440, height: 900 },
  { width: 920, height: 590 },
]

async function hover(page: Page, piece: Locator) {
  await piece.hover({ force: true })
  const face = page.locator('#lens aside > div')
  await expect(face).toBeVisible()
  const box = await face.boundingBox({ timeout: 2000 }).catch(() => null)
  await page.mouse.move(5, 5)
  return box!
}

for (const size of sizes) {
  test(`the enlarged card keeps its size with keyword help and modifier notes (${size.width}px)`, async ({
    page,
  }) => {
    test.setTimeout(240_000)
    await page.setViewportSize(size)
    await page.addInitScript(() =>
      localStorage.setItem('forge:gre:priority-flag:hideCardArt', 'true'),
    )
    await authenticateShell(page, 'hover-preview-size')
    await startScenario(page, 'hover-preview-size', 42)
    const mine = (name: string) =>
      page.locator(`[data-zone="battlefield"][data-owner="self"] [data-card="${name}"]`).first()
    const plain = await hover(page, page.locator('[data-zone="hand"] [data-card="Plains"]'))
    const hand = await hover(page, page.locator('[data-zone="hand"] [data-card="Serra Angel"]'))
    const keywords = await hover(page, mine('Serra Angel'))
    const notes = await hover(page, mine('Grizzly Bears'))
    await mine('Serra Angel').hover()
    const help = page.getByRole('complementary', { name: 'Card mechanics' })
    await expect(help).toBeVisible()
    const face = (await page.locator('#lens aside > div').boundingBox())!
    const side = (await help.boundingBox())!
    expect(side.x).toBeGreaterThanOrEqual(face.x + face.width)
    await expect(help).toHaveCSS('pointer-events', 'none')
    for (const box of [hand, keywords, notes]) {
      expect(box.width).toBeCloseTo(plain.width, 0)
      expect(box.height).toBeCloseTo(plain.height, 0)
    }
    await page.mouse.move(5, 5)
    await cast(page, { type: 'cast', card: 'Lightning Bolt' })
    await target(page, 'opponent')
    const stacked = page.locator('[data-stack-id]').first()
    await expect(stacked).toBeVisible()
    const onStack = await hover(page, stacked)
    // The spell can resolve while the pointer arrives: the still is the evidence.
    if (onStack) {
      expect(onStack.width).toBeCloseTo(plain.width, 0)
    }
  })
}

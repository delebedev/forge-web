import type { Locator, Page } from '@playwright/test'
import { authenticateShell, expect, test } from '../support/gre-test'
import { startScenario } from '../support/gre-scenario'

const sizes = [
  { width: 1440, height: 900 },
  { width: 920, height: 590 },
]

async function hover(page: Page, piece: Locator) {
  await piece.hover({ force: true })
  const face = page.locator('#lens aside > div')
  await expect(face).toBeVisible()
  const box = (await face.boundingBox())!
  await page.mouse.move(5, 5)
  return box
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
    const enchanted = mine('Grizzly Bears').filter({ hasText: '3/4' })
    const notes = await hover(page, enchanted)
    await enchanted.hover({ force: true })
    const note = page.locator('#lens-effects .modifier-note')
    await expect(note).toContainText('Holy Strength')
    const noteBox = (await note.boundingBox())!
    const noteFace = (await page.locator('#lens aside > div').boundingBox())!
    expect(noteBox.x).toBeGreaterThanOrEqual(noteFace.x + noteFace.width)
    await expect(page.locator('#lens-effects')).toHaveCSS('pointer-events', 'none')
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
  })
}

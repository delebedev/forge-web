import type { Locator, Page } from '@playwright/test'
import { authenticateShell, expect, test } from '../support/gre-test'
import { startScenario } from '../support/gre-scenario'
import { castSpell } from '../support/gre-actions'

const sizes = [
  { width: 1440, height: 900 },
  { width: 920, height: 590 },
]

// The DOM reports the battlefield slot beneath the raised mesh. Only a real
// pointer click at their overlap proves which card receives the play.
test('a raised hand card receives clicks over a scrolling battlefield lane', async ({ page }) => {
  await page.setViewportSize({ width: 920, height: 590 })
  await startScenario(page, 'hover-preview-size', 42)
  const plains = page.locator('#hand [data-card="Plains"]')
  await plains.hover()
  const raised = page.locator('[data-hand-face="Plains"][data-lifted]')
  await expect(raised).toBeVisible()
  const overlap = await raised.evaluate((face) => {
    const box = face.getBoundingClientRect()
    for (let y = Math.ceil(box.top) + 2; y < box.bottom; y += 4) {
      for (let x = Math.ceil(box.left) + 2; x < box.right; x += 4) {
        if (
          document.elementFromPoint(x, y)?.closest('[data-scroll] > [data-id]:not([data-moving])')
        ) {
          return { x, y }
        }
      }
    }
    return null
  })
  expect(overlap).not.toBeNull()
  await page.mouse.move(overlap!.x, overlap!.y)
  await expect(raised).toBeVisible()
  await page.mouse.click(overlap!.x, overlap!.y)
  await expect(plains).toHaveCount(0)
})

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
    for (const name of ['Plains', 'Serra Angel']) {
      const slot = page.locator(`#hand [data-card="${name}"]`)
      await slot.hover()
      const face = page.locator(`[data-hand-face="${name}"][data-lifted]`)
      await expect(face).toBeInViewport({ ratio: 0.99 })
      await expect(page.locator('#preview')).toHaveAttribute('aria-hidden', 'true')
      await expect(page.locator('[data-lifted]')).toHaveCount(1)
      const box = (await face.boundingBox())!
      expect(box.height).toBeGreaterThan(215)
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 3)
      await expect(face).toBeVisible()
    }
    await page.mouse.move(5, 5)
    await expect(page.locator('[data-lifted]')).toHaveCount(0)
    const plain = await hover(page, mine('Mountain'))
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
    for (const box of [keywords, notes]) {
      expect(box.width).toBeCloseTo(plain.width, 0)
      expect(box.height).toBeCloseTo(plain.height, 0)
    }

    // Real browser focus order and hit testing keep an overflowing panel usable over the board.
    const atraxa = mine("Atraxa, Praetors' Voice")
    await atraxa.focus()
    const last = help.getByRole('heading', { name: 'Proliferate', exact: true })
    await expect(last).toBeVisible()
    await expect(help).toHaveCSS('pointer-events', 'none')
    await expect
      .poll(() => help.evaluate((panel) => panel.scrollHeight - panel.clientHeight))
      .toBeGreaterThan(0)
    await page.keyboard.press('Tab')
    await expect(help).toBeFocused()
    await page.keyboard.press('End')
    await expect(last).toBeInViewport({ ratio: 1 })
    await page.keyboard.press('Escape')
    await expect(atraxa).toBeFocused()
    const helpBox = (await help.boundingBox())!
    const effectBox = (await note.boundingBox())!
    expect(helpBox.y + helpBox.height).toBeLessThanOrEqual(effectBox.y)
    await help.evaluate((panel) => {
      panel.scrollTop = 0
    })
    const coveredCard = await help.evaluate((panel) => {
      const box = panel.getBoundingClientRect()
      for (const candidate of document.querySelectorAll(
        '[data-zone="battlefield"] button[data-id]',
      )) {
        const card = candidate.getBoundingClientRect()
        const left = Math.max(box.left, card.left)
        const right = Math.min(box.right, card.right)
        const top = Math.max(box.top, card.top)
        const bottom = Math.min(box.bottom, card.bottom)
        const x = (left + right) / 2
        const y = (top + bottom) / 2
        if (right > left && bottom > top && candidate.contains(document.elementFromPoint(x, y))) {
          return { x, y }
        }
      }
      return null
    })
    expect(coveredCard).not.toBeNull()
    await page.mouse.move(coveredCard!.x, coveredCard!.y)
    await page.mouse.wheel(0, 800)
    await expect(last).toBeInViewport({ ratio: 1 })

    if (size.height === 590) {
      const handAtraxa = page.locator('[data-zone="hand"] [data-card^="Atraxa"]')
      await handAtraxa.focus()
      await expect(last).toBeVisible()
      await page.keyboard.press('Tab')
      await expect(help).toBeFocused()
      await page.keyboard.press('Tab')
      await expect(page.locator('[data-zone="hand"] [data-card="Plains"]')).toBeFocused()
    }
  })
}

test('hovering a face-down permanent reads its turn-up action and cost', async ({ page }, info) => {
  test.setTimeout(180_000)
  await page.setViewportSize(sizes[0]!)
  await page.addInitScript(() =>
    localStorage.setItem('forge:gre:priority-flag:hideCardArt', 'true'),
  )
  await authenticateShell(page, 'hover-turn-up')
  await startScenario(page, 'hover-turn-up', 42)
  const plain = await hover(
    page,
    page.locator('[data-zone="battlefield"] [data-card="Forest"]').first(),
  )
  await castSpell(page, {
    card: 'Cryptic Coat',
    until: {
      all: [{ zone_count: { side: 'ours', zone: 'battlefield', count: 8 } }, { stack_empty: true }],
    },
  })
  const cloaked = page.locator(
    '[data-zone="battlefield"][data-owner="self"] [data-card="Face-down card"]',
  )
  const help = page.getByRole('complementary', { name: 'Card mechanics' })
  await cloaked.hover()
  const offer = help.getByRole('heading', { name: 'Turn Centaur Courser face up 2 G' })
  await expect(offer).toBeVisible()
  await expect(help).toHaveCSS('pointer-events', 'none')
  const face = (await page.locator('#lens aside > div').boundingBox())!
  expect(face.width).toBeCloseTo(plain.width, 0)
  expect((await help.boundingBox())!.x).toBeGreaterThanOrEqual(face.x + face.width)
  await page.screenshot({ path: info.outputPath('hover-turn-up.png') })

  // Once it is face up there is no offer, so there is no line.
  await page.mouse.move(5, 5)
  await cloaked.click()
  const turned = page.locator(
    '[data-zone="battlefield"][data-owner="self"] [data-card="Centaur Courser"]',
  )
  await expect(turned).toBeVisible()
  await turned.hover()
  await expect(page.locator('#lens aside')).not.toHaveCount(0)
  await expect(page.locator('#lens')).not.toContainText('Turn Centaur Courser')
})

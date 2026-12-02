import type { Locator, Page } from '@playwright/test'
import { test } from '../support/demo-test'
import { authenticateShell, expect, handZone } from '../support/gre-test'
import { startScenario } from '../support/gre-scenario'

type Point = { x: number; y: number }
type Box = { x: number; y: number; width: number; height: number }

const viewports = [
  { name: 'phone 390x844', size: { width: 390, height: 844 }, phone: true },
  { name: 'phone 412x915', size: { width: 412, height: 915 }, phone: true },
  { name: 'desktop 1280x800', size: { width: 1280, height: 800 }, phone: false },
]

async function startCommanderHand(page: Page, slug: string): Promise<void> {
  await page.addInitScript(() =>
    localStorage.setItem('forge:gre:priority-flag:hideCardArt', 'true'),
  )
  await authenticateShell(page, slug)
  await startScenario(page, 'phone-commander-hand', 42)
  await expect(handZone(page)).toHaveCount(7)
  await expect(page.getByRole('button', { name: 'Pass', exact: true })).toBeEnabled()
}

/** The topmost element at a point must belong to the element the player aims at. */
async function expectTopmostAt(target: Locator, point: Point, label: string): Promise<void> {
  const viewport = target.page().viewportSize()!
  expect(point.x, `${label} is on screen`).toBeGreaterThanOrEqual(0)
  expect(point.x, `${label} is on screen`).toBeLessThanOrEqual(viewport.width)
  expect(point.y, `${label} is on screen`).toBeGreaterThanOrEqual(0)
  expect(point.y, `${label} is on screen`).toBeLessThanOrEqual(viewport.height)
  const owned = await target.evaluate((element, at) => {
    const hit = document.elementFromPoint(at.x, at.y)
    return hit !== null && element.contains(hit)
  }, point)
  expect(owned, `${label} is not covered`).toBe(true)
}

async function expectControlReachable(control: Locator, label: string): Promise<void> {
  const box = await control.boundingBox()
  if (!box) {
    throw new Error(`${label} is not rendered`)
  }
  const viewport = control.page().viewportSize()!
  expect(box.x, `${label} starts on screen`).toBeGreaterThanOrEqual(0)
  expect(box.x + box.width, `${label} ends on screen`).toBeLessThanOrEqual(viewport.width + 0.5)
  expect(box.y + box.height, `${label} ends on screen`).toBeLessThanOrEqual(viewport.height + 0.5)
  await expectTopmostAt(control, { x: box.x + box.width / 2, y: box.y + box.height / 2 }, label)
}

function intersects(a: Box, b: Box): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
}

for (const viewport of viewports) {
  test.describe(viewport.name, () => {
    test.use({
      viewport: viewport.size,
      isMobile: viewport.phone,
      hasTouch: viewport.phone,
    })

    // Phones need a cold page: a warm page keeps the project viewport and no touch.
    const title = `hand, commander and table controls stay reachable${viewport.phone ? ' @cold' : ''}`
    test(title, async ({ page }) => {
      test.setTimeout(180_000)
      await startCommanderHand(page, `phone-layout-${viewport.size.width}`)

      // Each card tucks under its left neighbour, so aim into the strip it shows.
      const hand = handZone(page)
      const height = page.viewportSize()!.height
      let previous: Box | null = null
      for (let index = 0; index < 7; index++) {
        const card = hand.nth(index)
        const box = (await card.boundingBox())!
        const left = previous ? previous.x + previous.width : box.x
        await expectTopmostAt(
          card,
          {
            x: left + (box.x + box.width - left) * 0.3,
            y: (box.y + Math.min(box.y + box.height, height)) / 2,
          },
          `hand card ${index + 1}`,
        )
        previous = box
      }

      const commander = page.locator('[aria-label="Cards outside your hand"] [data-card]')
      await expect(commander).toHaveCount(1)
      await expectControlReachable(commander, 'commander')

      for (const name of ['Pass', 'Pass turn', 'Full control', 'Game log', 'Board options']) {
        await expectControlReachable(page.getByRole('button', { name, exact: true }), name)
      }
      await expectControlReachable(page.getByRole('button', { name: /Leave Match/ }), 'Leave Match')
      await expectControlReachable(
        page.getByRole('button', { name: 'Connection details' }),
        'Connection details',
      )

      const leave = (await page.getByRole('button', { name: /Leave Match/ }).boundingBox())!
      const status = (await page.getByRole('status', { name: 'Match status' }).boundingBox())!
      expect(intersects(leave, status), 'Leave Match clears the turn line').toBe(false)

      const phases = page.locator('nav[aria-label="Turn phases"] summary')
      await expect(phases).toHaveCount(5)
      for (let index = 0; index < 5; index++) {
        await expectControlReachable(phases.nth(index), `phase ${index + 1}`)
      }
      await phases.last().click()
      for (const scope of ['Your', 'Opponent']) {
        await expectControlReachable(
          page.getByRole('button', { name: `${scope} End step stop` }),
          `${scope} End step stop`,
        )
      }
    })
  })
}

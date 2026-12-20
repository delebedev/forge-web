import type { Locator, Page } from '@playwright/test'
import { test } from '../support/demo-test'
import { authenticateShell, expect, handZone } from '../support/gre-test'
import { ENGINE_WORKER } from '../support/engine-worker'
import { startScenario } from '../support/gre-scenario'

type Point = { x: number; y: number }
type Box = { x: number; y: number; width: number; height: number }

// Both phones sit below the board's 600 px breakpoint, but cards size by board height: the taller one
// caps its creature cards. Checks that fix the height or the sizes run on the first phone only.
const phones = [
  { name: 'phone 390x844', size: { width: 390, height: 844 }, phone: true },
  { name: 'phone 412x915', size: { width: 412, height: 915 }, phone: true },
]
const viewports = [
  ...phones,
  { name: 'desktop 1280x800', size: { width: 1280, height: 800 }, phone: false },
]

async function startCommanderHand(
  page: Page,
  slug: string,
  launch: Record<string, unknown> = {},
): Promise<void> {
  await page.addInitScript(() =>
    localStorage.setItem('forge:gre:priority-flag:hideCardArt', 'true'),
  )
  await authenticateShell(page, slug)
  await startScenario(page, 'phone-commander-hand', 42, launch)
  await expect(handZone(page)).toHaveCount(7)
  await expect(page.getByRole('button', { name: 'Pass', exact: true })).toBeEnabled()
}

async function box(target: Locator, label: string): Promise<Box> {
  const found = await target.boundingBox()
  if (!found) {
    throw new Error(`${label} is not rendered`)
  }
  return found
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
  const found = await box(control, label)
  const viewport = control.page().viewportSize()!
  expect(found.x, `${label} starts on screen`).toBeGreaterThanOrEqual(0)
  expect(found.x + found.width, `${label} ends on screen`).toBeLessThanOrEqual(viewport.width + 0.5)
  expect(found.y + found.height, `${label} ends on screen`).toBeLessThanOrEqual(
    viewport.height + 0.5,
  )
  await expectTopmostAt(
    control,
    { x: found.x + found.width / 2, y: found.y + found.height / 2 },
    label,
  )
}

/** Each card tucks under its left neighbour, so aim into the strip it shows. */
async function handCardPoints(page: Page): Promise<Point[]> {
  const hand = handZone(page)
  const height = page.viewportSize()!.height
  const points: Point[] = []
  let previous: Box | null = null
  for (let index = 0; index < (await hand.count()); index++) {
    const card = await box(hand.nth(index), `hand card ${index + 1}`)
    const left = previous ? previous.x + previous.width : card.x
    points.push({
      x: left + (card.x + card.width - left) * 0.3,
      y: (card.y + Math.min(card.y + card.height, height)) / 2,
    })
    previous = card
  }
  return points
}

async function expectHandReachable(page: Page): Promise<void> {
  // A warm page keeps the last test's pointer, and a hovered card rises over its neighbours.
  await page.mouse.move(0, 0)
  const points = await handCardPoints(page)
  for (const [index, point] of points.entries()) {
    await expectTopmostAt(handZone(page).nth(index), point, `hand card ${index + 1}`)
  }
  const commander = page.locator('[aria-label="Cards outside your hand"] [data-card]')
  await expect(commander).toHaveCount(1)
  await expectControlReachable(commander, 'commander')
}

function intersects(a: Box, b: Box): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
}

async function expectApart(a: Locator, b: Locator, label: string): Promise<void> {
  expect(intersects(await box(a, label), await box(b, label)), label).toBe(false)
}

function button(page: Page, name: string): Locator {
  return page.getByRole('button', { name, exact: true })
}

for (const viewport of viewports) {
  test.describe(viewport.name, () => {
    test.use({
      viewport: viewport.size,
      isMobile: viewport.phone,
      hasTouch: viewport.phone,
    })
    // Phones need a cold page: a warm page keeps the project viewport and no touch.
    const cold = viewport.phone ? ' @cold' : ''

    test(`hand, commander and table controls stay reachable${cold}`, async ({ page }) => {
      test.setTimeout(180_000)
      await startCommanderHand(page, `phone-layout-${viewport.size.width}`)
      await expectHandReachable(page)

      for (const name of ['Pass', 'Pass turn', 'Full control', 'Game log', 'Board options']) {
        await expectControlReachable(button(page, name), name)
      }
      const leave = page.getByRole('button', { name: /Leave Match/ })
      await expectControlReachable(leave, 'Leave Match')
      await expectControlReachable(
        page.getByRole('button', { name: 'Connection details' }),
        'Connection details',
      )

      const status = page.getByRole('status', { name: 'Match status' })
      await expectApart(leave, status, 'Leave Match clears the turn line')
      // Status text, not a control: it must show on screen and clear of the turn line.
      const priority = page.getByRole('status').filter({ hasText: 'Your priority' })
      await expect(priority).toBeVisible()
      const shown = await box(priority, 'priority status')
      expect(shown.x).toBeGreaterThanOrEqual(0)
      expect(shown.x + shown.width).toBeLessThanOrEqual(viewport.size.width + 0.5)
      expect(shown.y + shown.height).toBeLessThanOrEqual(viewport.size.height + 0.5)
      await expectApart(priority, status, 'priority status clears the turn line')
      await expectApart(priority, button(page, 'Pass'), 'priority status clears Pass')

      const opponentHand = page.getByRole('region', { name: 'Opponent hand: 5 cards' })
      await expectApart(opponentHand, status, 'opponent hand clears the turn line')
      for (const lane of ['Opponent lands', 'Opponent creatures']) {
        const cards = page.getByRole('region', { name: lane, exact: true }).locator('[data-card]')
        for (let index = 0; index < (await cards.count()); index++) {
          await expectApart(opponentHand, cards.nth(index), `opponent hand clears ${lane}`)
        }
      }

      const phases = page
        .getByRole('navigation', { name: 'Turn phases' })
        .getByTitle(/^Set stops in /)
      await expect(phases).toHaveCount(5)
      for (let index = 0; index < 5; index++) {
        await expectControlReachable(phases.nth(index), `phase ${index + 1}`)
      }
      await phases.last().click()
      for (const scope of ['Your', 'Opponent']) {
        await expectControlReachable(
          button(page, `${scope} End step stop`),
          `${scope} End step stop`,
        )
      }
    })

    // Both phones run at 664 px tall here, so the second adds nothing.
    if (viewport !== phones[1]) {
      test(`a stopped game's choices sit above the board${cold}`, async ({ page }) => {
        test.setTimeout(180_000)
        await startCommanderHand(page, `phone-stopped-${viewport.size.width}`)
        if (viewport.phone) {
          // A phone with browser bars open (iPhone 13 in Safari): the board's phase rail meets the panel.
          await page.setViewportSize({ width: viewport.size.width, height: 664 })
        }
        const worker = page.workers().find((candidate) => ENGINE_WORKER.test(candidate.url()))
        expect(worker).toBeDefined()
        await worker!.evaluate(() => {
          setTimeout(() => {
            throw new Error('Phone layout worker crash')
          }, 0)
        })
        const panel = page.getByRole('alert').filter({ hasText: 'Browser game stopped' })
        await expect(panel).toBeVisible()
        // No board layer may draw over any part of the panel.
        const area = await box(panel, 'stopped panel')
        for (const fx of [0.1, 0.3, 0.5, 0.7, 0.9]) {
          for (const fy of [0.1, 0.3, 0.5, 0.7, 0.9]) {
            await expectTopmostAt(
              panel,
              { x: area.x + area.width * fx, y: area.y + area.height * fy },
              `stopped panel at ${fx},${fy}`,
            )
          }
        }
        const choices = panel.locator('button, a')
        expect(await choices.count()).toBeGreaterThan(0)
        for (let index = 0; index < (await choices.count()); index++) {
          const choice = choices.nth(index)
          await expectControlReachable(choice, (await choice.textContent()) ?? `choice ${index}`)
        }
        // The board's connection dialog opens over the panel, not under it.
        await page.getByRole('button', { name: 'Connection details' }).click()
        const dialog = page.getByRole('dialog', { name: 'Connection details' })
        await expect(dialog).toBeVisible()
        const shown = await box(dialog, 'Connection details dialog')
        await expectTopmostAt(
          dialog,
          { x: shown.x + shown.width / 2, y: shown.y + shown.height / 2 },
          'Connection details dialog',
        )
      })
    }

    test(`a spell on the stack and a tapped land leave the hand reachable${cold}`, async ({
      page,
    }) => {
      test.setTimeout(180_000)
      await startCommanderHand(page, `phone-stack-${viewport.size.width}`)
      await button(page, 'Full control').click()
      await expect(button(page, 'Full control · On')).toHaveAttribute('aria-pressed', 'true')

      const elves = (await handCardPoints(page))[1]!
      await expect(handZone(page).nth(1)).toHaveAttribute('data-card', 'Llanowar Elves')
      await page.mouse.click(elves.x, elves.y)
      await expect
        .poll(async () => (await page.evaluate(() => window.__greState()!)).stack.length)
        .toBe(1)
      await expect(page.getByText('1 tapped land', { exact: true })).toBeVisible()
      await expect(handZone(page)).toHaveCount(6)

      await expectHandReachable(page)
      for (const name of ['Resolve', 'Resolve all', 'Pass turn', 'Full control · On']) {
        await expectControlReachable(button(page, name), name)
      }
    })
  })
}

// A revealed opponent hand gets its own band on a phone: its faces and count line stay clear of the
// opponent's battlefield.
for (const viewport of phones) {
  test.describe(`revealed hand ${viewport.name}`, () => {
    test.use({ viewport: viewport.size, isMobile: true, hasTouch: true })

    test('a revealed opponent hand clears the battlefield @cold', async ({ page }) => {
      test.setTimeout(240_000)
      await page.addInitScript(() =>
        localStorage.setItem('forge:gre:priority-flag:hideCardArt', 'true'),
      )
      await authenticateShell(page, `phone-revealed-hand-${viewport.size.width}`)
      await page.goto('/challenge/one-more-turn-v1')

      const hand = page.getByRole('region', { name: /^Opponent hand:/ })
      await expect(hand.getByRole('button', { name: /Lava Axe/ })).toBeVisible({ timeout: 150_000 })
      const count = hand.getByText('1 known · 0 concealed')
      await expect(count).toBeVisible()
      for (const lane of ['Opponent lands', 'Opponent creatures']) {
        const cards = page.getByRole('region', { name: lane, exact: true }).locator('[data-card]')
        await expect(cards.first()).toBeVisible()
        for (let index = 0; index < (await cards.count()); index++) {
          await expectApart(hand, cards.nth(index), `revealed hand clears ${lane}`)
          await expectApart(count, cards.nth(index), `known count clears ${lane}`)
        }
      }
    })
  })
}

// The puzzle header is fixed-size: both phones gave the same numbers.
for (const viewport of phones.slice(0, 1)) {
  test.describe(`challenge ${viewport.name}`, () => {
    test.use({ viewport: viewport.size, isMobile: true, hasTouch: true })

    // A puzzle board shares the phone layout; its header puts the match status beside the opponent and its
    // hand is smaller, so the battlefield keeps the room.
    test('challenge board keeps its phone layout @cold', async ({ page }) => {
      test.setTimeout(180_000)
      await startCommanderHand(page, `phone-challenge-${viewport.size.width}`, {
        label: 'Commander hand on a phone',
        objective: 'Survive.',
        turnLimit: 3,
      })
      await expect(page.getByRole('region', { name: 'Puzzle objective' })).toBeVisible()
      await expect(page.getByRole('navigation', { name: 'Turn phases' })).toBeHidden()

      const status = await box(page.getByRole('status', { name: 'Match status' }), 'turn line')
      const opponent = await box(page.locator('[data-player="opponent"]').first(), 'opponent')
      expect(status.y).toBeGreaterThanOrEqual(opponent.y)
      expect(status.y + status.height).toBeLessThanOrEqual(opponent.y + opponent.height)
      expect(status.x + status.width).toBeCloseTo(viewport.size.width - 10, 0)

      const pass = await box(button(page, 'Pass'), 'Pass')
      const control = await box(button(page, 'Full control'), 'Full control')
      expect(pass.x + pass.width).toBeCloseTo(viewport.size.width - 10, 0)
      expect(control.x + control.width).toBeCloseTo(viewport.size.width - 10, 0)

      // Seven cards are capped by the hand's width either way; the row it reserves is the puzzle's own:
      // 112px here, against 129px in a match.
      const hand = await box(page.locator('[data-zone="hand"][data-owner="self"]'), 'hand')
      expect(hand.height).toBeCloseTo(112, 0)
    })
  })
}

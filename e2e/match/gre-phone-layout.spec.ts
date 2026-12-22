import type { Locator, Page } from '@playwright/test'
import { test } from '../support/demo-test'
import { authenticateShell, expect, handZone } from '../support/gre-test'
import { ENGINE_WORKER } from '../support/engine-worker'
import { startScenario } from '../support/gre-scenario'
import { recordAnalytics } from '../support/engine-runtime'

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
  await expect(page.getByRole('button', { name: /^(?:Pass|To combat)$/ })).toBeEnabled()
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
  // A first main phase with a ready creature names combat on the pass control.
  return page.getByRole('button', {
    name: name === 'Pass' ? /^(?:Pass|To combat)$/ : name,
    exact: name !== 'Pass',
  })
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

      for (const name of ['Pass', 'Pass turn', 'Board options']) {
        await expectControlReachable(button(page, name), name)
      }
      const turn = page.locator('[data-player="opponent"]').getByText(/^Turn \d+$/)
      const phase = page.getByRole('heading', { level: 1 })
      const zones = page.getByRole('button', { name: /^Opponent zones, Hand 5/ })
      await expect(turn).toBeVisible()
      await expect(phase).toBeVisible()
      await expectApart(phase, button(page, 'Pass'), 'phase clears Pass')
      await expectApart(zones, turn, 'opponent counts clear the turn line')
      await expectApart(zones, button(page, 'Board options'), 'opponent counts clear the menu')
      for (const lane of ['Opponent lands', 'Opponent creatures']) {
        const cards = page.getByRole('region', { name: lane, exact: true }).locator('[data-card]')
        for (let i = 0; i < (await cards.count()); i++) {
          await expectApart(zones, cards.nth(i), 'opponent hand clears ' + lane)
        }
      }
      if (!viewport.phone) {
        await expectControlReachable(button(page, 'Full control'), 'Full control')
      }
      await button(page, 'Board options').click()
      const options = page.getByRole('group', { name: 'Board options' })
      const leave = options.getByRole('button', { name: /Leave Match|End Match/ })
      await expectControlReachable(leave, 'Exit match')
      await expectControlReachable(button(page, 'Game log'), 'Game log')
      const details = options.getByRole('button', { name: 'Connection details' })
      await details.scrollIntoViewIfNeeded()
      await expectControlReachable(details, 'Connection details')
      if (viewport.phone) {
        await button(page, 'Full control').scrollIntoViewIfNeeded()
        await expectControlReachable(button(page, 'Full control'), 'Full control')
        await options.getByText('Turn stops', { exact: true }).click()
      } else {
        await page.keyboard.press('Escape')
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

    if (viewport === phones[0]) {
      test('losing the graphics context keeps the hand and mana playable @cold', async ({
        page,
      }) => {
        await startCommanderHand(page, 'phone-context-loss')
        await page.locator('canvas#board').dispatchEvent('webglcontextlost')
        await expect(page.locator('canvas#board')).toHaveCount(0)
        // WebGL worked on this page, so the no-WebGL notice stays hidden.
        await expect(page.getByText('3D graphics are unavailable')).toBeHidden()
        await expect(handZone(page)).toHaveCount(7)
        const lands = page.getByRole('region', { name: 'Your lands' })
        await expect(lands.getByText('Forest', { exact: true }).first()).toBeVisible()
        await handZone(page).nth(1).tap()
        await expect(handZone(page)).toHaveCount(6)
        await expect(lands).toHaveAccessibleDescription('1 tapped land')
      })

      test('a restored graphics context draws the same board and play continues @cold', async ({
        page,
      }) => {
        const recorded = await recordAnalytics(page)
        await startCommanderHand(page, 'phone-context-restore')
        const board = page.locator('canvas#board')
        await board.evaluate(
          (canvas: HTMLCanvasElement) =>
            new Promise<void>((resolve, reject) => {
              canvas.dataset['kept'] = 'yes'
              const context = canvas.getContext('webgl2')!.getExtension('WEBGL_lose_context')!
              canvas.addEventListener('webglcontextrestored', () => resolve(), { once: true })
              // Restore after the loss event has finished, as a browser would.
              canvas.addEventListener(
                'webglcontextlost',
                () => setTimeout(() => context.restoreContext(), 100),
                { once: true },
              )
              setTimeout(() => reject(new Error('the graphics context was not restored')), 10_000)
              context.loseContext()
            }),
        )
        // Outlast the board's wait for a restore, which would otherwise swap in the card layout.
        await page.waitForTimeout(3500)
        await expect(page.locator('[data-renderer]')).toHaveAttribute('data-renderer', 'three')
        await expect(board).toHaveCount(1)
        expect(await board.evaluate((canvas: HTMLCanvasElement) => canvas.dataset['kept'])).toBe(
          'yes',
        )
        const lands = page.getByRole('region', { name: 'Your lands' })
        await handZone(page).nth(1).tap()
        await expect(handZone(page)).toHaveCount(6)
        await expect(lands).toHaveAccessibleDescription('1 tapped land')
        await expect(page.locator('[data-renderer]')).toHaveAttribute('data-renderer', 'three')
        const cases = (await recorded(true))
          .filter((event) => event.name === 'board-graphics')
          .map((event) => event.data?.['case'])
        expect(cases).toEqual(['lost', 'restored'])
      })

      test('a browser without WebGL explains the card layout once @cold', async ({ page }) => {
        const recorded = await recordAnalytics(page)
        await page.addInitScript(() => {
          const getContext = HTMLCanvasElement.prototype.getContext
          HTMLCanvasElement.prototype.getContext = function (
            this: HTMLCanvasElement,
            type: string,
            ...rest: unknown[]
          ) {
            return type.startsWith('webgl') ? null : getContext.call(this, type, ...rest)
          } as typeof getContext
        })
        await startCommanderHand(page, 'phone-no-webgl')
        await expect(page.locator('[data-renderer]')).toHaveAttribute('data-renderer', 'dom')
        await expect(
          page.getByRole('status').filter({ hasText: '3D graphics are unavailable' }),
        ).toBeVisible()
        await handZone(page).nth(1).tap()
        await expect(handZone(page)).toHaveCount(6)
        const cases = (await recorded(true))
          .filter((event) => event.name === 'board-graphics')
          .map((event) => event.data?.['case'])
        expect(cases).toEqual(['unavailable'])
      })

      // Browsers that drop the board stylesheet's nested rules leave its timings unset.
      test('a board without its motion timings still animates play without errors @cold', async ({
        page,
      }) => {
        const errors: string[] = []
        page.on('pageerror', (error) => errors.push(error.message))
        await page.addInitScript(() =>
          document.addEventListener('DOMContentLoaded', () => {
            const style = document.createElement('style')
            style.textContent = `.tabletop-surface {
              --speed: initial !important; --place: initial !important;
              --deal: initial !important; --lift: initial !important;
            }`
            document.head.append(style)
          }),
        )
        await startCommanderHand(page, 'phone-unset-timings')
        await handZone(page).nth(1).tap()
        await expect(handZone(page)).toHaveCount(6)
        await expect(page.getByRole('region', { name: 'Your lands' })).toHaveAccessibleDescription(
          '1 tapped land',
        )
        expect(errors).toEqual([])
      })
    }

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
        await button(page, 'Board options').click()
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
      if (viewport.phone) {
        await button(page, 'Board options').click()
      }
      await button(page, 'Full control').click()
      await expect(button(page, 'Full control · On')).toHaveAttribute('aria-pressed', 'true')

      if (viewport.phone) {
        await button(page, 'Board options').click()
      }
      const elves = (await handCardPoints(page))[1]!
      await expect(handZone(page).nth(1)).toHaveAttribute('data-card', 'Llanowar Elves')
      await page.mouse.click(elves.x, elves.y)
      await expect
        .poll(async () => (await page.evaluate(() => window.__greState()!)).stack.length)
        .toBe(1)
      await expect(page.getByRole('region', { name: 'Your lands' })).toHaveAccessibleDescription(
        '1 tapped land',
      )
      await expect(
        page.getByRole('region', { name: 'Your lands' }).locator('[data-tapped=true]'),
      ).toBeVisible()
      await expect(handZone(page)).toHaveCount(6)

      await expectHandReachable(page)
      for (const name of [
        'Resolve',
        'Resolve all',
        'Pass turn',
        viewport.phone ? 'Board options' : 'Full control · On',
      ]) {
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

      const objective = page.getByRole('region', { name: 'Puzzle objective' })
      await expectApart(
        objective,
        page.locator('[data-player="opponent"]'),
        'objective clears the opponent',
      )
      await expectControlReachable(button(page, 'Pass'), 'Pass')
      await expectControlReachable(button(page, 'Board options'), 'Board options')
      await expectHandReachable(page)
      await button(page, 'Board options').click()
      await expectControlReachable(button(page, 'Full control'), 'Full control')
    })
  })
}

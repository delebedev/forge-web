import { expect, type Page } from '@playwright/test'
import { test } from '../support/demo-test'
import { CURATED_REPLAYS } from '../../client/src/features/replay/curated-replays'

async function publicViewer(page: Page) {
  await page.route('**/api/auth/me', (route) => route.fulfill({ status: 401, body: '{}' }))
  await page.addInitScript(() =>
    localStorage.setItem('forge:gre:priority-flag:hideCardArt', 'true'),
  )
}

test('full games rotate after the outcome, pause while hidden, and stop on unmount', async ({
  page,
}, info) => {
  test.setTimeout(60_000)
  await publicViewer(page)
  // Exercise every replay step without making a software renderer draw all
  // the in-between animation frames as the clock advances through a full game.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.clock.install()
  const first = CURATED_REPLAYS[0]!
  const next = CURATED_REPLAYS[1]!
  const response = await page.request.get(first.url)
  expect(response.ok()).toBe(true)
  const bundle = (await response.json()) as {
    batches: { messages: unknown[] }[]
  }
  const frames = bundle.batches.reduce((sum, batch) => sum + batch.messages.length, 0)
  const requests: string[] = []
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.startsWith('/replays/')) {
      requests.push(new URL(request.url()).pathname)
    }
  })
  await page.goto('/')
  const board = page.locator('[data-board]')
  await expect(board.locator('[data-card]').first()).toBeVisible()
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  const replay = page.locator(`[data-replay-id="${first.id}"]`)
  const frozen = (await replay.getAttribute('data-replay-frame'))!
  await page.clock.runFor(frames * 200 + 4_000)
  await expect(replay).toHaveAttribute('data-replay-frame', frozen)
  expect(requests).toEqual([first.url])
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: false })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await page.clock.runFor(frames * 200)
  await expect(page.locator(`[data-replay-id="${first.id}"]`)).toBeVisible()
  await page.screenshot({ path: info.outputPath('completed-game-before-rotation.png') })
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await page.clock.runFor(4_000)
  await expect(page.locator(`[data-replay-id="${first.id}"]`)).toBeVisible()
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: false })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await page.clock.runFor(3_000)
  await expect(page.locator(`[data-replay-id="${next.id}"]`)).toBeVisible()
  await expect.poll(() => requests).toEqual([first.url, next.url])
  await page.getByRole('link', { name: 'Play a game' }).click()
  await expect(page.getByRole('heading', { name: 'What are you playing?' })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Continuous gameplay' })).toHaveCount(0)
  const afterUnmount = requests.length
  await page.clock.runFor(frames * 200 + 4_000)
  expect(requests).toHaveLength(afterUnmount)
})

test('landing plays without controls and suspends its hidden table on About', async ({
  page,
}, info) => {
  await publicViewer(page)
  const forbidden: string[] = []
  page.on('request', (request) => {
    const { pathname } = new URL(request.url())
    if (
      pathname.startsWith('/browser-engine/') ||
      (pathname.startsWith('/api/') &&
        !['/api/auth/me', '/api/friends/availability'].includes(pathname))
    ) {
      forbidden.push(pathname)
    }
  })
  await page.clock.install()
  await page.goto('/')
  await expect(page.getByRole('region', { name: 'Continuous gameplay' })).toBeVisible()
  const board = page.locator('[data-board]')
  await expect(board.locator('[data-card]').first()).toBeVisible()
  await expect(page.getByRole('slider')).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Replay transport' })).toHaveCount(0)
  const card = board.locator('[data-zone="hand"][data-owner="self"] [data-card]').first()
  const cardName = await card.getAttribute('data-card')
  await card.hover()
  await page.clock.runFor(1_000)
  await expect(page.getByRole('complementary', { name: `${cardName} inspection` })).toBeVisible()
  await page.mouse.move(0, 0)
  await page.clock.runFor(10_000)
  expect(forbidden).toEqual([])
  await page.screenshot({ path: info.outputPath('landing-automatic-gameplay.png') })
  await page.getByRole('link', { name: 'About', exact: true }).click()
  const replay = page.locator('[data-replay-id]')
  const game = await replay.getAttribute('data-replay-id')
  const frozen = (await replay.getAttribute('data-replay-frame'))!
  await page.clock.runFor(20_000)
  expect(await replay.getAttribute('data-replay-id')).toBe(game)
  await expect(replay).toHaveAttribute('data-replay-frame', frozen)
  await page.getByRole('link', { name: 'Forge Web home', exact: true }).click()
  await page.clock.runFor(4_000)
  await expect
    .poll(async () => Number(await replay.getAttribute('data-replay-frame')))
    .toBeGreaterThan(Number(frozen))
  await page.goto(`/watch/${CURATED_REPLAYS[0]!.id}`)
  await expect(page).toHaveURL('/')
  expect(
    (
      await page.goto('/play/replay?src=/replays/green-stompy-v-red-burn-v1.greplay.json')
    )?.status(),
  ).toBe(404)
})

import { expect, type Page } from '@playwright/test'
import { test } from '../support/demo-test'
import { LANDING_GAME } from '../../client/src/features/replay/curated-replays'

async function publicViewer(page: Page) {
  await page.route('**/api/auth/me', (route) => route.fulfill({ status: 401, body: '{}' }))
  await page.addInitScript(() =>
    localStorage.setItem('forge:gre:priority-flag:hideCardArt', 'true'),
  )
}

function setHidden(page: Page, hidden: boolean) {
  return page.evaluate((value) => {
    Object.defineProperty(document, 'hidden', { configurable: true, value })
    document.dispatchEvent(new Event('visibilitychange'))
  }, hidden)
}

/** Counts the playback timers that run; call it after the page's clock is installed. */
async function playbackTimers(page: Page) {
  await page.addInitScript((stepMs) => {
    const running = new Set<number>()
    const { setInterval: start, clearInterval: stop } = window
    Object.assign(window, {
      playbackTimers: running,
      setInterval: (run: () => void, ms?: number) => {
        const id = start(run, ms)
        if (ms === stepMs) {
          running.add(id)
        }
        return id
      },
      clearInterval: (id?: number) => {
        running.delete(id!)
        stop(id)
      },
    })
  }, 200)
  return () =>
    page.evaluate(() => (window as unknown as { playbackTimers: Set<number> }).playbackTimers.size)
}

test('the recorded game loops, waits while hidden and stops on unmount', async ({ page }) => {
  test.setTimeout(60_000)
  await publicViewer(page)
  // Exercise every replay step without making a software renderer draw all
  // the in-between animation frames as the clock advances through the game.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.clock.install()
  const timers = await playbackTimers(page)
  const response = await page.request.get(LANDING_GAME.url)
  expect(response.ok()).toBe(true)
  const { batches } = (await response.json()) as { batches: { messages: unknown[] }[] }
  const frames = batches.reduce((sum, batch) => sum + batch.messages.length, 0)
  const requests: string[] = []
  page.on('request', (request) => {
    const { pathname } = new URL(request.url())
    if (pathname.startsWith('/replays/')) {
      requests.push(pathname)
    }
  })
  await page.goto('/')
  const replay = page.locator(`[data-replay-id="${LANDING_GAME.id}"]`)
  const frame = async () => Number(await replay.getAttribute('data-replay-frame'))
  await expect(replay.locator('[data-card]').first()).toBeVisible()
  await setHidden(page, true)
  const frozen = await frame()
  await page.clock.runFor(frames * 200 + 4_000)
  expect(await frame()).toBe(frozen)
  await setHidden(page, false)
  for (let step = 0; step < 100 && (await frame()) < frames; step += 1) {
    await page.clock.runFor(2_000)
  }
  expect(await frame()).toBe(frames)
  await setHidden(page, true)
  await page.clock.runFor(4_000)
  expect(await frame()).toBe(frames)
  await setHidden(page, false)
  await page.clock.runFor(3_500)
  await expect.poll(frame).toBeLessThan(frames)
  const restarted = await frame()
  await page.clock.runFor(2_000)
  await expect.poll(frame).toBeGreaterThan(restarted)
  expect(await timers()).toBe(1)
  await page.getByRole('link', { name: 'Play a game' }).click()
  await expect(page.getByRole('region', { name: 'Choose your deck' })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Continuous gameplay' })).toHaveCount(0)
  expect(await timers()).toBe(0)
  expect(requests).toEqual([LANDING_GAME.url])
})

test('the landing board shows only the game: nothing to press, focus or type at', async ({
  page,
}, info) => {
  await publicViewer(page)
  let arrive = () => {}
  const arrived = new Promise<void>((resolve) => {
    arrive = resolve
  })
  await page.route(`**${LANDING_GAME.url}`, async (route) => {
    await arrived
    await route.continue()
  })
  await page.goto('/')
  const board = page.locator('[data-board]')
  // Until the game arrives there is only the page's background.
  await expect(board).toBeAttached()
  await expect(page.getByText('Joining the table…')).toHaveCount(0)
  arrive()
  await expect(board.locator('[data-card]').first()).toBeVisible()
  // The near hand is left out, its count is not.
  await expect(board.locator('#own-zones')).toContainText(/Hand [1-9]/)
  const hidden = '#timing, .opponent-heading small, #keys, #plays, #decision, footer, #palm, #look'
  for (const part of await board.locator(hidden).all()) {
    await expect(part).toBeHidden()
  }
  await expect(board.locator('.pile-toggle, .token-toggle').filter({ visible: true })).toHaveCount(
    0,
  )
  for (const name of ['Game log', 'Game menu']) {
    await expect(page.getByRole('button', { name })).toHaveCount(0)
  }
  // The cards stay in the page, under an inert table.
  await expect(board.locator('button:not([inert] *), [tabindex]:not([inert] *)')).toHaveCount(0)

  const inside = () => page.evaluate(() => !!document.activeElement?.closest('[data-board]'))
  await page.locator('body').click({ position: { x: 5, y: 5 } })
  for (let stop = 0; stop < 12; stop += 1) {
    await page.keyboard.press('Tab')
    expect(await inside()).toBe(false)
  }
  const card = (await board.locator('[data-card]').first().boundingBox())!
  const [x, y] = [card.x + card.width / 2, card.y + card.height / 2]
  await page.mouse.click(x, y)
  expect(await inside()).toBe(false)
  await page.mouse.move(0, 0)
  for (const key of ['i', 'z', 'r', 'l', 'ArrowRight', 'Enter', ' ']) {
    await page.keyboard.press(key)
  }
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByRole('complementary', { name: /inspection$/ })).toHaveCount(0)
  await expect(page).toHaveURL('/')
  // Reading a card by pointing at it is all that is left.
  await page.mouse.move(x, y)
  await page.mouse.move(x + 2, y)
  await expect(page.getByRole('complementary', { name: /inspection$/ })).toBeVisible()
  await page.screenshot({ path: info.outputPath('landing-board.png') })
})

/** The scripts a page downloaded that hold the board, found by a class name that only the board has. */
function boardScripts(page: Page) {
  const found: Promise<string[]>[] = []
  page.on('response', (response) => {
    if (response.request().resourceType() === 'script') {
      found.push(
        response.text().then((text) => (text.includes('tabletop-surface') ? [response.url()] : [])),
      )
    }
  })
  return async () => (await Promise.all(found)).flat()
}

test('a phone gets a picture and downloads neither the board nor the game', async ({ page }) => {
  await publicViewer(page)
  await page.setViewportSize({ width: 390, height: 844 })
  const requests: string[] = []
  page.on('request', (request) => requests.push(new URL(request.url()).pathname))
  const scripts = boardScripts(page)
  await page.goto('/')
  await expect(page.getByRole('img', { name: 'A Commander game in Forge Web' })).toBeVisible()
  await page.waitForLoadState('networkidle')
  await expect(page.locator('[data-board]')).toHaveCount(0)
  expect(requests.filter((path) => path.startsWith('/replays/'))).toEqual([])
  expect(await scripts()).toEqual([])
  // A wider window does download it, so the check above can fail.
  await page.setViewportSize({ width: 1440, height: 900 })
  await expect(page.locator('[data-card]').first()).toBeVisible()
  expect(await scripts()).not.toEqual([])
})

test('landing plays without controls and suspends its hidden table on About', async ({
  page,
}, info) => {
  test.setTimeout(60_000)
  await publicViewer(page)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const forbidden: string[] = []
  page.on('request', (request) => {
    const { pathname } = new URL(request.url())
    if (
      pathname.startsWith('/browser-engine/') ||
      (pathname.startsWith('/api/') &&
        // Shared app startup requests run even with no board mounted.
        ![
          '/api/auth/me',
          '/api/friends/availability',
          '/api/gates',
          '/api/loading-messages',
        ].includes(pathname))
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
  await page.goto(`/watch/${LANDING_GAME.id}`)
  await expect(page).toHaveURL('/')
  expect((await page.goto(`/play/replay?src=${LANDING_GAME.url}`))?.status()).toBe(404)
})

test('a published game opens paused, links to an exact frame and works inside an article', async ({
  page,
  context,
}) => {
  await publicViewer(page)
  const path = '/replay/' + LANDING_GAME.id
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  expect((await page.goto('/replay/unknown'))?.status()).toBe(404)
  expect((await page.goto(path + '#turn=24'))?.status()).toBe(200)
  const scrub = page.getByRole('slider', { name: 'Scrub' })
  await expect(page.locator('[data-card]').first()).toBeVisible()
  await expect(page.getByLabel('Turn', { exact: true }).locator('option:checked')).toHaveText(
    'Turn 24',
  )
  await page.screenshot({ path: test.info().outputPath('replay.png') })
  const start = await scrub.inputValue()
  await page.getByLabel('Playback speed').selectOption('2')
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await expect(scrub).not.toHaveValue(start)
  await page.getByRole('button', { name: 'Pause', exact: true }).click()
  const paused = Number(await scrub.inputValue())
  await page.getByRole('button', { name: 'Step back' }).click()
  await expect(scrub).toHaveValue(String(paused - 1))
  await page.getByRole('button', { name: 'Copy link' }).click()
  const link = await page.evaluate(() => navigator.clipboard.readText())
  expect(link).toBe(new URL(path + '#f=' + (paused - 1), page.url()).href)
  await page.evaluate((url) => {
    const frame = document.createElement('iframe')
    frame.width = '1200'
    frame.height = '750'
    frame.src = url
    document.body.replaceChildren(frame)
  }, link)
  const embed = page.frameLocator('iframe')
  await expect(embed.getByRole('slider', { name: 'Scrub' })).toHaveValue(String(paused - 1))
  await expect(embed.getByRole('link', { name: 'Expand' })).toHaveAttribute('href', link)
  await expect(embed.getByRole('button', { name: 'Play', exact: true })).toBeVisible()
  await expect(embed.locator('input[type=file]')).toHaveCount(0)
})

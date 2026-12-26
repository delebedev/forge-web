import { expect, test } from '../support/gre-test'
import { signIn } from '../support/sign-in'

test('landing shows a public replay without starting an engine', async ({ page }) => {
  const gameplay: string[] = []
  page.on('request', (request) => {
    if (/\/api\/(?:gre|public\/spectator)\/|\/browser-engine\//.test(request.url())) {
      gameplay.push(request.url())
    }
  })
  await page.goto('/')
  await expect(page).not.toHaveURL(/\/login/)
  await expect(page.getByRole('link', { name: 'Play a game', exact: true })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Continuous gameplay' })).toBeVisible()
  await expect(page.locator('[data-board] [data-card]').first()).toBeVisible()
  await expect(
    page.getByRole('button', { name: /^(Play|Pause|Step back|Step forward)$/ }),
  ).toHaveCount(0)
  const turn = await page.locator('[data-board]').getAttribute('data-turn')
  await expect
    .poll(() => page.locator('[data-board]').getAttribute('data-turn'), { timeout: 30_000 })
    .not.toBe(turn)
  expect(gameplay).toEqual([])
})

test('public header fits upright phones without wrapping a link', async ({ page }, testInfo) => {
  for (const width of [320, 390, 430]) {
    await page.setViewportSize({ width, height: 844 })
    for (const path of ['/', '/about', '/privacy', '/login', '/changelog', '/no-such-page']) {
      await page.goto(path)
      const nav = page.getByRole('navigation', { name: 'Main navigation' })
      await expect(nav.getByRole('link').first()).toBeVisible({ timeout: 10_000 })
      if (path === '/') {
        await expect(nav.getByRole('link')).toHaveText(['About'])
        await expect(page.getByRole('link', { name: 'Play a game' })).toBeInViewport({ ratio: 1 })
        await page.screenshot({ path: testInfo.outputPath(`home-phone-${width}.png`) })
      }
      const layout = await nav.evaluate((element) => ({
        scrollWidth: document.documentElement.scrollWidth,
        // Each link's own text on one line and inside the page.
        broken: [...element.children].flatMap((item) => {
          const { right } = item.getBoundingClientRect()
          const walker = document.createTreeWalker(item, NodeFilter.SHOW_TEXT)
          let lines = 0
          for (let node = walker.nextNode(); node; node = walker.nextNode()) {
            const range = document.createRange()
            range.selectNodeContents(node)
            const tops = [...range.getClientRects()].filter((rect) => rect.width > 0)
            lines = Math.max(lines, new Set(tops.map((rect) => Math.round(rect.top))).size)
          }
          return lines > 1 || right > window.innerWidth ? [item.textContent] : []
        }),
      }))
      expect(layout, `${path} at ${width} px`).toEqual({ scrollWidth: width, broken: [] })
      if (['/', '/about', '/login'].includes(path)) {
        expect((await page.getByRole('banner').boundingBox())!.height, path).toBeLessThanOrEqual(64)
      }
    }
  }
})

test('public navigation preserves the replay through sign-in and About', async ({ page }) => {
  await page.goto('/login')
  await expect(page.getByTestId('auth-email')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Play without an account' })).toHaveAttribute(
    'href',
    '/play/game',
  )
  await expect(page.getByRole('main')).toHaveCount(1)
  const table = await page
    .getByRole('region', { name: 'Continuous gameplay', exact: true })
    .elementHandle()
  expect(table).not.toBeNull()
  await expect(page.getByRole('region', { name: 'Battlefield', exact: true })).toBeVisible()
  await page.getByRole('link', { name: 'Back', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Play Magic in your browser' })).toBeVisible()
  expect(await table!.evaluate((node) => node.isConnected)).toBe(true)
  await page.getByRole('link', { name: 'About', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'About Forge Web' })).toBeVisible()
  await expect(
    page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link'),
  ).toHaveText(['Get in touch', 'Play'])
  await expect(page.getByTitle('Contact Forge Web')).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'Forge Web’s contact page' })).toHaveAttribute(
    'href',
    'https://forgeweb.app/about',
  )
  expect(await table!.evaluate((node) => node.isConnected)).toBe(true)
  await page.getByRole('link', { name: 'Forge Web home', exact: true }).click()
  expect(await table!.evaluate((node) => node.isConnected)).toBe(true)
  await expect(page.getByRole('link', { name: 'Play a game', exact: true })).toBeVisible()
})

test('Home is the landing until this browser picks a deck, then Play', async ({ page }) => {
  const landing = page.getByRole('heading', { name: 'Play Magic in your browser' })
  const setup = page.getByRole('region', { name: 'Choose your deck' })
  const home = page.getByRole('link', { name: 'Forge Web home', exact: true })
  await signIn(page, 'product')
  await page.goto('/')
  await page.getByRole('link', { name: 'Play a game', exact: true }).click()
  await expect(setup).toBeVisible()
  // Looking at Play is not playing, even once setup has offered one of the account's decks.
  await expect(page.getByRole('button', { name: 'Krenko - Goblin Swarm 100 cards' })).toBeVisible()
  await expect(page.getByText('Loading your decks…')).toBeHidden()
  await page.getByRole('button', { name: 'Constructed', exact: true }).click()
  await home.click()
  await expect(landing).toBeVisible()

  await page.goto('/play/game')
  await page.getByRole('button', { name: 'Krenko - Goblin Swarm 100 cards' }).click()
  // The landing asks for its recorded game as soon as it renders, however briefly.
  const recordings: string[] = []
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.startsWith('/replays/')) {
      recordings.push(request.url())
    }
  })
  await page.goto('/changelog')
  await page.goto('/')
  await expect(setup).toBeVisible()
  await expect(page).toHaveURL(/\/play\/game$/)
  // The logo on Play leads nowhere new, and Back leaves instead of returning to Home.
  await home.click()
  await page.goBack()
  await expect(page).toHaveURL(/\/changelog$/)
  await home.click()
  await expect(setup).toBeVisible()
  await page.goBack()
  await expect(page).toHaveURL(/\/changelog$/)
  expect(recordings).toEqual([])
})

test('the landing fits one screen with its button beside the words', async ({ page }) => {
  await page.route('**/api/friends/availability', (route) =>
    route.fulfill({ json: { enabled: true } }),
  )
  const play = page.getByRole('link', { name: 'Play a game', exact: true })
  const friend = page.getByRole('link', { name: 'Play with a friend', exact: true })
  const game = page.getByRole('region', { name: 'Continuous gameplay', exact: true })
  const words = page.getByText('Commander and 60-card games on the Forge rules engine.')
  await page.setViewportSize({ width: 1366, height: 768 })
  await page.goto('/')
  await expect(friend).toBeVisible()
  const size = () =>
    page.evaluate(() => {
      const { scrollWidth, scrollHeight } = document.documentElement
      return { scrollWidth, scrollHeight }
    })
  expect(await size()).toEqual({ scrollWidth: 1366, scrollHeight: 768 })
  await expect(page.getByText('Not affiliated with or endorsed by')).toBeInViewport({ ratio: 1 })
  const boxes = () =>
    Promise.all([words, play, friend, game].map(async (part) => (await part.boundingBox())!))
  const [wordsBox, besideBox, quietBox, wideBox] = await boxes()
  expect(wideBox!.width).toBe(1366)
  // One group in the middle: words, a fixed gap, Play a game, Play with a friend.
  expect(besideBox!.x - (wordsBox!.x + wordsBox!.width)).toBeCloseTo(40, 0)
  expect(besideBox!.y).toBeLessThan(wordsBox!.y + wordsBox!.height)
  expect(quietBox!.x).toBeGreaterThan(besideBox!.x + besideBox!.width)
  expect(wordsBox!.x).toBeCloseTo(1366 - (quietBox!.x + quietBox!.width), 0)

  await page.setViewportSize({ width: 701, height: 900 })
  expect((await size()).scrollWidth).toBe(701)

  await page.setViewportSize({ width: 390, height: 844 })
  const [, playBox, friendBox, gameBox] = await boxes()
  expect(friendBox!.x).toBeLessThan(playBox!.x)
  expect(friendBox!.y).toBe(playBox!.y)
  expect(gameBox!.y).toBeLessThanOrEqual(844 * 0.3)
  expect((await size()).scrollWidth).toBe(390)
})

test('the app menu fits one row on a tablet and opens More by keyboard and touch', async ({
  browser,
}, testInfo) => {
  const context = await browser.newContext({
    baseURL: testInfo.project.use.baseURL,
    viewport: { width: 768, height: 1024 },
    hasTouch: true,
  })
  try {
    const page = await context.newPage()
    // The widest menu includes the invite, which this server leaves out.
    await page.route('**/api/friends/availability', (route) =>
      route.fulfill({ json: { enabled: true } }),
    )
    await page.goto('/play/game')
    const nav = page.getByRole('navigation', { name: 'Main navigation' })
    const more = page.getByRole('button', { name: 'More', exact: true })
    const about = page.getByRole('link', { name: 'About', exact: true })
    for (const signedIn of [false, true]) {
      if (signedIn) {
        await signIn(page, 'product')
        await page.goto('/play/game')
        await expect(page.getByRole('button', { name: 'Account', exact: true })).toBeVisible()
      }
      await expect(nav.getByRole('link').first()).toHaveText('Play')
      await expect(nav.getByRole('link', { name: 'Play with a friend' })).toBeVisible()
      const header = (await page.getByRole('banner').boundingBox())!
      expect(header.height).toBeLessThanOrEqual(64)
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(768)
      await more.tap()
      await expect(page.getByRole('button', { name: "What's new", exact: true })).toBeVisible()
      await expect(about).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(about).toBeHidden()
      await expect(more).toBeFocused()
    }
    await page.keyboard.press('Enter')
    await expect(about).toBeVisible()
    await about.focus()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('heading', { name: 'About Forge Web' })).toBeVisible()
    await expect(page.getByRole('button', { name: "What's new", exact: true })).toHaveCount(0)
  } finally {
    await context.close()
  }
})

test('replay download failure does not block sign-in', async ({ page }) => {
  await page.route('**/replays/*.greplay.json', (route) =>
    route.fulfill({ status: 503, body: '{}' }),
  )
  await page.goto('/login')
  await expect(page.getByRole('alert')).toContainText(/could not be loaded/)
  await expect(page.getByTestId('auth-email')).toBeEnabled()
})

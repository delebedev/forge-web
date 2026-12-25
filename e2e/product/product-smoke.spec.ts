import { endMatch } from '../support/engine-match'
import type { Page } from '@playwright/test'
import type { DeckView } from '../../server/contract/wire-schemas'
import { checkDeck, expect, test } from '../support/gre-test'
import { dailyBrowserChallengePath } from '../../client/src/features/challenges/browser-challenges'
import { uniqueEmail } from '../support/sign-in'
import { chooseDeck, mirrorDeck } from '../support/choose-deck'

async function signIn(page: Page): Promise<string> {
  const email = uniqueEmail('product')
  await page.request.post('/api/auth/request-code', { data: { email } })
  const response = await page.request.post('/api/auth/verify', { data: { email, code: '123456' } })
  expect(response.ok()).toBe(true)
  const playerId = ((await response.json()) as { playerId: string }).playerId
  return playerId
}

function localStart(page: Page) {
  return page.getByRole('button', { name: 'Start game', exact: true })
}

async function waitForLocalBoard(page: Page): Promise<void> {
  // A cold worker start can take most of a minute on CI; give the wait below room to run.
  test.setTimeout(180_000)
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const state = window.__greState?.()
          return Boolean(state?.connected && state.gsId > 0 && state.hand.length > 0)
        }),
      { timeout: 120_000 },
    )
    .toBe(true)
}

async function savedConfig(page: Page) {
  return page.evaluate(
    () =>
      JSON.parse(sessionStorage.getItem('forge:gre:lastMatchConfig') ?? '{}') as {
        seat1Deck?: string
        seat2Deck?: string
        gameType?: string
        execution?: string
      },
  )
}

test('landing shows a public replay without starting an engine', async ({ page }) => {
  const gameplay: string[] = []
  page.on('request', (request) => {
    if (/\/api\/(?:gre|public\/spectator)\/|\/browser-engine\//.test(request.url())) {
      gameplay.push(request.url())
    }
  })
  await page.goto('/')
  await expect(page).not.toHaveURL(/\/login/)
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

// A phone should explain the desktop table before spending bandwidth on its engine.
test('a phone can return from four-player setup to a duel without downloading the engine', async ({
  browser,
}, testInfo) => {
  const context = await browser.newContext({
    baseURL: testInfo.project.use.baseURL,
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  })
  try {
    const page = await context.newPage()
    const engineRequests: string[] = []
    page.on('request', (request) => {
      if (request.url().includes('/browser-engine/objects/')) {
        engineRequests.push(request.url())
      }
    })
    await page.goto('/play/game')
    const size = page.getByRole('combobox', { name: 'Commander table' })
    await size.selectOption('pod')
    const notice = page.getByText('Open Forge Web on a desktop to play four-player Commander.')
    await expect(notice).toBeVisible()
    await expect(localStart(page)).toBeHidden()
    await page.setViewportSize({ width: 844, height: 390 })
    await expect(notice).toBeVisible()
    await expect(localStart(page)).toBeHidden()
    await page.getByRole('button', { name: 'Set up a duel' }).click()
    await expect(size).toHaveValue('duel')
    await expect(localStart(page)).toBeEnabled()
    expect(engineRequests).toEqual([])
  } finally {
    await context.close()
  }
})

test('constructed setup shell renders with authenticated web user', async ({ page }, testInfo) => {
  await signIn(page)
  await page.goto('/play/game')

  await expect(page.getByRole('heading', { name: 'What are you playing?' })).toBeVisible({
    timeout: 20_000,
  })
  await expect(page).not.toHaveURL(/\/login/)
  const dailyLink = page
    .getByRole('navigation', { name: 'Main navigation' })
    .getByRole('link', { name: 'Daily puzzle' })
  await expect(dailyLink).toHaveAttribute('href', dailyBrowserChallengePath())
  await page.screenshot({ path: testInfo.outputPath('game-setup-desktop.png') })
  // Upright iPad mini and iPad Pro 11: the shell clips sideways, so the controls must fit whole.
  for (const viewport of [
    { width: 768, height: 1024 },
    { width: 834, height: 1194 },
  ]) {
    await page.setViewportSize(viewport)
    await expect(page.getByRole('button', { name: 'Constructed', exact: true })).toBeInViewport({
      ratio: 1,
    })
    await expect(page.getByRole('button', { name: 'Start game' })).toBeInViewport({ ratio: 1 })
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(dailyLink).toBeInViewport()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  await page.screenshot({ path: testInfo.outputPath('daily-puzzle-lobby-phone.png') })
})

test('public header fits upright phones without wrapping a link', async ({ page }, testInfo) => {
  for (const width of [320, 390, 430]) {
    await page.setViewportSize({ width, height: 844 })
    for (const path of ['/', '/about', '/privacy', '/login', '/roadmap', '/no-such-page']) {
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

test('development challenges launcher lists pinned puzzles', async ({ page }) => {
  await page.goto('/challenges')

  await expect(page).not.toHaveURL(/\/login/)
  await expect(page.getByRole('heading', { name: 'Challenges' })).toBeVisible({ timeout: 10_000 })
  await expect(page.getByRole('list').getByRole('link').first()).toBeVisible({ timeout: 10_000 })
})

test('unknown development challenge can return to the launcher', async ({ page }) => {
  await page.goto('/challenges/not-a-fixture')
  await expect(page.getByRole('alert')).toContainText('Challenge not found')
  await page.getByRole('button', { name: 'Return to Challenges' }).click()
  await expect(page.getByRole('heading', { name: 'Challenges' })).toBeVisible()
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
  const setup = page.getByRole('heading', { name: 'What are you playing?' })
  const home = page.getByRole('link', { name: 'Forge Web home', exact: true })
  await signIn(page)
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
  await page.goto('/roadmap')
  await page.goto('/')
  await expect(setup).toBeVisible()
  await expect(page).toHaveURL(/\/play\/game$/)
  // The logo on Play leads nowhere new, and Back leaves instead of returning to Home.
  await home.click()
  await page.goBack()
  await expect(page).toHaveURL(/\/roadmap$/)
  await home.click()
  await expect(setup).toBeVisible()
  await page.goBack()
  await expect(page).toHaveURL(/\/roadmap$/)
  expect(recordings).toEqual([])
})

test('switching format keeps the deck the player picked', async ({ page }) => {
  const home = page.getByRole('link', { name: 'Forge Web home', exact: true })
  const setup = page.getByRole('heading', { name: 'What are you playing?' })
  const format = (name: string) => page.getByRole('button', { name, exact: true }).click()
  const krenko = page.getByRole('button', { name: 'Krenko - Goblin Swarm 100 cards' })
  const burn = page.getByRole('button', { name: 'Red Burn 60 cards' })
  const homeOpensPlay = async () => {
    await home.click()
    await expect(setup).toBeVisible()
    await page.goto('/')
    await expect(setup).toBeVisible()
  }

  // A Constructed pick survives a look at Commander.
  await page.goto('/play/game')
  await format('Constructed')
  await burn.click()
  await format('Commander')
  await homeOpensPlay()

  // A Commander pick survives a look at Constructed, with or without a pick made there.
  for (const pickThere of [false, true]) {
    await page.evaluate(() => localStorage.clear())
    await page.goto('/play/game')
    await expect(krenko).toHaveAttribute('aria-pressed', 'false')
    await krenko.click()
    await format('Constructed')
    if (pickThere) {
      await burn.click()
    }
    await format('Commander')
    await expect(krenko).toHaveAttribute('aria-pressed', 'true')
    await homeOpensPlay()
    await expect(krenko).toHaveAttribute('aria-pressed', 'true')
  }

  // Looking back at an earlier Constructed pick does not replace the newer Commander one.
  await page.evaluate(() => localStorage.clear())
  await page.goto('/play/game')
  await format('Constructed')
  await burn.click()
  await format('Commander')
  await krenko.click()
  await format('Constructed')
  await expect(burn).toHaveAttribute('aria-pressed', 'true')
  await homeOpensPlay()
  await expect(krenko).toHaveAttribute('aria-pressed', 'true')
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
    const roadmap = page.getByRole('link', { name: 'Roadmap', exact: true })
    const about = page.getByRole('link', { name: 'About', exact: true })
    for (const signedIn of [false, true]) {
      if (signedIn) {
        await signIn(page)
        await page.goto('/play/game')
        await expect(page.getByRole('button', { name: 'Account', exact: true })).toBeVisible()
      }
      await expect(nav.getByRole('link').first()).toHaveText('Play')
      await expect(nav.getByRole('link', { name: 'Invite a friend' })).toBeVisible()
      const header = (await page.getByRole('banner').boundingBox())!
      expect(header.height).toBeLessThanOrEqual(64)
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(768)
      await more.tap()
      await expect(page.getByRole('button', { name: "What's new", exact: true })).toBeVisible()
      await expect(roadmap).toBeVisible()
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
    await expect(roadmap).toBeHidden()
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

test('a player without an account plays from the landing page and uploads the replay', async ({
  page,
}) => {
  const guests: string[] = []
  page.on('request', (request) => {
    if (request.url().endsWith('/api/auth/guest')) {
      guests.push(request.url())
    }
  })
  const chunk = page.waitForResponse(
    (response) => /\/api\/browser-replays\/[^/]+\/chunks$/.test(new URL(response.url()).pathname),
    { timeout: 120_000 },
  )
  await page.goto('/')
  await page.getByRole('link', { name: 'Play a game', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'What are you playing?' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Sign in', exact: true })).toBeVisible()
  await localStart(page).click()
  await page.waitForURL(/\/match\/(?:commander|constructed)$/)
  await waitForLocalBoard(page)
  const upload = await chunk
  expect(upload.status()).toBe(200)
  expect(upload.request().headers()['x-device-id']).toBe(
    await page.evaluate(() => localStorage.getItem('forge.deviceId')),
  )
  // A first game with the deck setup offers counts as having played.
  await page.goto('/')
  await expect(page).toHaveURL(/\/play\/game$/)
  expect(guests).toEqual([])
  expect(await (await page.request.get('/api/auth/me')).json()).toMatchObject({ playerId: null })
})

test('a player without an account plays a pasted decklist without saving it', async ({ page }) => {
  await page.goto('/play/game')
  await page.getByRole('button', { name: 'Constructed', exact: true }).click()
  await page.getByRole('button', { name: 'Import a deck', exact: true }).click()
  await page.getByRole('textbox', { name: 'Deck list', exact: true }).fill('60 Forest')
  await checkDeck(page)
  await page.getByRole('textbox', { name: 'Deck name', exact: true }).fill('Pasted forests')
  await page.getByRole('button', { name: 'Import and select', exact: true }).click()
  await expect(
    page.getByText('Ready for this game. Sign in to save decks to your library.', { exact: true }),
  ).toBeVisible()
  await localStart(page).click()
  await page.waitForURL(/\/match\/constructed$/)
  expect((await savedConfig(page)).seat1Deck).toBe('[Deck]\n60 Forest')
  await waitForLocalBoard(page)
})

test('account routes ask for sign-in and return the player there', async ({ page }) => {
  await page.goto('/play/limited?mode=draft')
  await expect(
    page.getByRole('heading', { name: 'Sign in to play draft and sealed.' }),
  ).toBeVisible()
  await page.goto('/decks/saved-deck')
  await expect(page.getByRole('heading', { name: 'Sign in to save decks.' })).toBeVisible()
  await page.getByTestId('auth-email').fill(uniqueEmail('decks'))
  await page.getByTestId('auth-start').click()
  await page.getByTestId('auth-code').fill('123456')
  await page.getByTestId('auth-verify').click()
  await expect(page).toHaveURL(/\/decks\/saved-deck$/)
  await expect(page.getByRole('button', { name: 'Import' })).toBeVisible()
})

test('lobby selects a ready-made deck and starts a mirrored game', async ({ page }) => {
  const journeyEvents = await captureJourneyEvents(page)
  await signIn(page)
  await page.goto('/play/game')
  await page.getByRole('button', { name: 'Constructed', exact: true }).click()
  await page.getByRole('button', { name: 'Green Stompy 60 cards' }).click()
  await mirrorDeck(page)
  await localStart(page).click()
  await page.waitForURL(/\/match\/(?:commander|constructed)$/)
  const body = await savedConfig(page)
  expect(body.seat1Deck).toContain('Llanowar Elves')
  expect(body.seat2Deck).toBe(body.seat1Deck)
  await expect(page.getByRole('region', { name: 'Battlefield', exact: true })).toBeVisible()
  await waitForLocalBoard(page)
  await expectReadinessPairedWithAttempt(journeyEvents)
  await endMatch(page)
  await expect(page.getByRole('heading', { name: 'What are you playing?' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Commander', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
})

test('lobby imports a playable deck and launches it against a saved one', async ({ page }) => {
  const playerId = await signIn(page)
  const rival = await page.request.post('/api/decks', {
    data: {
      playerId,
      name: 'Plains rival',
      format: 'Standard',
      mainDeck: [{ cardName: 'Plains', quantity: 60 }],
      commandZone: [],
    },
  })
  expect(rival.ok()).toBe(true)
  await page.goto('/play/game')
  await page.getByRole('button', { name: 'Import a deck', exact: true }).click()
  await page.getByRole('button', { name: 'Close', exact: true }).click()
  await page.getByRole('button', { name: 'Constructed', exact: true }).click()
  await page.getByRole('button', { name: 'Import a deck', exact: true }).click()
  await page
    .getByRole('textbox', { name: 'Deck list', exact: true })
    .fill('45 Forest\n[Sideboard]\n15 Plains')
  await checkDeck(page)
  await page.getByRole('button', { name: 'Import and select', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('at least 60 main-deck cards')
  await page.getByRole('button', { name: 'Back', exact: true }).click()
  await page
    .getByRole('textbox', { name: 'Deck list', exact: true })
    .fill('60 Forest\n[Sideboard]\n15 Plains')
  await checkDeck(page)
  await page.getByRole('textbox', { name: 'Deck name', exact: true }).fill('Forest test deck')
  await page.getByRole('button', { name: 'Import and select', exact: true }).click()
  await expect(page.getByText('Imported and saved to your library.', { exact: true })).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  const tiles = page.getByRole('region', { name: 'Choose your deck' }).getByRole('button')
  await expect(tiles.first()).toHaveAccessibleName('Import a deck')
  await expect(tiles.nth(1)).toHaveAccessibleName('Forest test deck 60 cards')
  await page.getByRole('button', { name: 'Forest test deck 60 cards' }).last().click()
  await chooseDeck(page, 'Opponent’s deck', 'Plains rival')
  await localStart(page).click()
  await page.waitForURL(/\/match\/(?:commander|constructed)$/)
  const launched = await savedConfig(page)
  expect(launched.seat1Deck).toContain('60 Forest')
  expect(launched.seat2Deck).toContain('60 Plains')
  await waitForLocalBoard(page)
})

test('lobby resolves a case-insensitive commander name, persists it and launches Commander', async ({
  page,
}, info) => {
  // Import and saved-deck reopen each start a fresh browser runtime.
  test.setTimeout(300_000)
  await signIn(page)
  await page.goto('/play/game')
  await page.getByRole('button', { name: 'Commander', exact: true }).click()
  await page.getByRole('button', { name: 'Import a deck', exact: true }).click()
  await page
    .getByRole('textbox', { name: 'Deck list', exact: true })
    .fill('99 Plains\n1 kenrith, the returned king')
  await checkDeck(page)
  // The first decklist check starts the browser engine.
  await expect(page.getByRole('combobox', { name: 'Choose commander', exact: true })).toHaveValue(
    '',
    { timeout: 60_000 },
  )
  await page.getByRole('button', { name: 'Import and select', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('Choose a commander')
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.getByRole('textbox', { name: 'Deck name', exact: true }).fill('Kenrith')
  await page
    .getByRole('combobox', { name: 'Choose commander', exact: true })
    .selectOption({ label: 'Kenrith, the Returned King' })
  await page.getByRole('dialog').screenshot({ path: info.outputPath('commander-import.png') })
  await page.getByRole('button', { name: 'Import and select', exact: true }).click()
  await expect(page.getByText('Imported and saved to your library.', { exact: true })).toBeVisible()
  await localStart(page).click()
  await page.waitForURL(/\/match\/(?:commander|constructed)$/)
  expect((await savedConfig(page)).seat1Deck).toBe(
    '[Commander]\n1 Kenrith, the Returned King\n[Deck]\n99 Plains',
  )
  await waitForLocalBoard(page)
  await endMatch(page)
  const imported = (await (await page.request.get('/api/decks')).json()).find(
    (deck: { name: string }) => deck.name === 'Kenrith',
  )
  await page.goto(`/decks/${imported.id}`)
  await page.getByRole('button', { name: 'Edit', exact: true }).click()
  await expect(
    page
      .getByRole('region', { name: 'Commander', exact: true })
      .getByRole('article', { name: 'Kenrith, the Returned King' }),
  ).toBeVisible()
  await page.getByRole('textbox', { name: 'Deck name', exact: true }).fill('Kenrith saved')
  const updated = page.waitForResponse(
    (response) =>
      response.request().method() === 'PUT' && response.url().endsWith(`/api/decks/${imported.id}`),
  )
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  expect((await updated).ok()).toBe(true)
  const persisted = await (await page.request.get(`/api/decks/${imported.id}`)).json()
  expect(persisted.commandZone).toEqual(imported.commandZone)
  expect(persisted.format).toBe('Commander')
  await page.evaluate(() => localStorage.clear())
  await page.goto('/play/game')
  await page.getByRole('button', { name: 'Commander', exact: true }).click()
  await page.getByRole('button', { name: 'Kenrith saved 100 cards', exact: true }).click()
  await localStart(page).click()
  await page.waitForURL(/\/match\/(?:commander|constructed)$/)
  expect((await savedConfig(page)).gameType).toBe('commander')
  await waitForLocalBoard(page)
  await expect(page.getByRole('region', { name: 'Battlefield', exact: true })).toContainText('40')
})

test('an exported Commander list with set codes, tags and a bare card name imports', async ({
  page,
}, info) => {
  test.setTimeout(300_000)
  await page.addInitScript(() =>
    localStorage.setItem('forge:gre:priority-flag:hideCardArt', 'true'),
  )
  await signIn(page)
  await page.goto('/play/game')
  await page.getByRole('button', { name: 'Commander', exact: true }).click()
  await page.getByRole('button', { name: 'Import a deck', exact: true }).click()
  await page
    .getByRole('textbox', { name: 'Deck list', exact: true })
    .fill(
      [
        'Commander (1)',
        '1x Kenrith, the Returned King (eld) 303 *F* [Commander{top}]',
        '',
        'Creature (1)',
        '1x Isamaru, Hound of Konda (chk) 35 [Creature] ^Have,#37d67a^',
        'Artifact',
        'Sol Ring',
        'Lands (97)',
        '97x Plains (eld) 250 [Land]',
      ].join('\n'),
    )
  await checkDeck(page)
  // The first decklist check starts the browser engine.
  await expect(page.getByRole('button', { name: 'Import and select', exact: true })).toBeEnabled({
    timeout: 60_000,
  })
  await expect(page.getByRole('alert')).toHaveCount(0)
  await page.getByRole('textbox', { name: 'Deck name', exact: true }).fill('Kenrith export')
  await page.getByRole('dialog').screenshot({ path: info.outputPath('exported-list-import.png') })
  await page.getByRole('button', { name: 'Import and select', exact: true }).click()
  await expect(page.getByText('Imported and saved to your library.', { exact: true })).toBeVisible()
  const saved = (await (await page.request.get('/api/decks')).json()).find(
    (deck: DeckView) => deck.name === 'Kenrith export',
  ) as DeckView
  const cards = (zone: DeckView['mainDeck']) =>
    zone.map((card) => `${card.quantity} ${card.cardName}`)
  expect(cards(saved.commandZone)).toEqual(['1 Kenrith, the Returned King'])
  expect(cards(saved.mainDeck)).toEqual(['1 Isamaru, Hound of Konda', '1 Sol Ring', '97 Plains'])
})

const commanderFixtures = [
  'Atraxa - Counter Growth',
  'Giada - Angel Tribal',
  'Teval - Graveyard Lands',
  'Vivi - Spellslinger',
  "Y'shtola - Spell Control",
  'Cloud - Equipment',
  'The Ur-Dragon - Dragon Tribal',
  'Hearthhull - Land Sacrifice',
  'Krenko - Goblin Swarm',
]
const constructedFixtures = [
  'Black Sacrifice',
  'Blue Tempo',
  'Green Stompy',
  'Red Burn',
  'White Lifegain',
]

/** Saves a Krenko list under the ready-made deck's name, like the copies older accounts keep. */
async function saveKrenko(page: Page, playerId: string, mainDeck: DeckView['mainDeck']) {
  const response = await page.request.post('/api/decks', {
    data: {
      playerId,
      name: 'Krenko - Goblin Swarm',
      format: 'Commander',
      commandZone: [{ cardName: 'Krenko, Mob Boss', quantity: 1 }],
      mainDeck,
    },
  })
  expect(response.ok()).toBe(true)
  return (await response.json()) as DeckView
}

// The account's empty library and the bundled lists meet only in the browser: a break in either
// leaves a new player without a deck to play. The lobby tests start the game.
test('a new account has no saved decks and can choose every ready-made one', async ({
  page,
}, testInfo) => {
  await signIn(page)
  expect(await (await page.request.get('/api/decks')).json()).toEqual([])
  await page.goto('/decks')
  const readyMade = page.getByRole('region', { name: 'Ready-made decks' })
  await expect(readyMade.getByRole('button')).toHaveCount(14)
  await expect(page.locator('[data-deck-id]')).toHaveCount(14)
  await expect(page.getByText('14 decks', { exact: true })).toBeVisible()
  await page.screenshot({ path: testInfo.outputPath('new-account-decks.png') })

  await page.goto('/play/game')
  const decks = page.getByRole('region', { name: 'Choose your deck' })
  const nextGame = page.getByRole('complementary', { name: 'Next game' })
  for (const [format, names, cards] of [
    ['Commander', commanderFixtures, 100],
    ['Constructed', constructedFixtures, 60],
  ] as const) {
    await page.getByRole('button', { name: format, exact: true }).click()
    await expect(decks.getByRole('button', { name: / cards$/ })).toHaveCount(names.length)
    for (const name of names) {
      await decks.getByRole('button', { name: `${name} ${cards} cards`, exact: true }).click()
      await expect(nextGame.getByRole('heading', { name, exact: true })).toBeVisible()
      await expect(localStart(page)).toBeEnabled()
    }
  }
})

test('a guest returning to a bundled Commander deck gets the current list', async ({ page }) => {
  await page.goto('/play/game')
  await page.getByRole('button', { name: 'Krenko - Goblin Swarm 100 cards' }).click()
  await page.evaluate(() => {
    const key = 'forge:game:playerDeck'
    const saved = JSON.parse(localStorage.getItem(key)!)
    localStorage.setItem(
      key,
      JSON.stringify({ ...saved, content: '[Commander]\n1 Krenko, Mob Boss\n[Deck]\n99 Mountain' }),
    )
  })
  await page.reload()
  await page.getByRole('button', { name: 'View deck: Your deck' }).click()
  await expect(page.getByRole('region', { name: 'Your deck' })).toContainText(
    'Broadside Bombardiers',
  )
})

test('an edited Commander deck can play the current starter and keep its saved list', async ({
  page,
}) => {
  const playerId = await signIn(page)
  const mainDeck = [{ cardName: 'Mountain', quantity: 99 }]
  const saved = await saveKrenko(page, playerId, mainDeck)
  const path = `/api/decks/${saved.id}`
  await Promise.all([
    page.waitForResponse((response) => new URL(response.url()).pathname === '/api/decks'),
    page.goto('/play/game'),
  ])
  await expect(page.getByText('Loading your decks…')).toBeHidden()
  await page.getByRole('button', { name: `${saved.name} 100 cards`, exact: true }).click()
  await page.getByRole('button', { name: 'View deck: Your deck' }).click()
  const deck = page.getByRole('region', { name: 'Your deck' })
  await expect(deck.getByRole('region', { name: 'Lands' })).toContainText('×99')
  await deck.getByRole('button', { name: 'Play the current starter list' }).click()
  await expect(deck).toContainText('Broadside Bombardiers')
  expect((await (await page.request.get(path)).json()).mainDeck).toEqual(mainDeck)
})

test('Commander selection waits for detail before launching the saved deck', async ({ page }) => {
  const playerId = await signIn(page)
  const deck = await saveKrenko(page, playerId, [{ cardName: 'Mountain', quantity: 99 }])
  await page.goto('/play/game')
  await page.getByRole('button', { name: 'Commander', exact: true }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Loading your decks' })).toBeHidden({
    timeout: 20_000,
  })
  let releaseDeckDetail = () => {}
  const deckDetailGate = new Promise<void>((resolve) => {
    releaseDeckDetail = resolve
  })
  await page.route(`**/api/decks/${deck.id}`, async (route) => {
    await deckDetailGate
    await route.continue()
  })
  const browserStart = page.getByRole('button', { name: 'Start game', exact: true })
  await expect(browserStart).toBeEnabled()
  await page.getByRole('button', { name: `${deck.name} 100 cards`, exact: true }).click()
  await expect(browserStart).toBeDisabled()
  releaseDeckDetail()
  await expect(
    page.getByRole('group', { name: 'Opponent’s deck' }).getByRole('heading'),
  ).toHaveText('A random deck')
  await localStart(page).click()
  await page.waitForURL(/\/match\/(?:commander|constructed)$/)
  expect((await savedConfig(page)).seat2Deck).toContain('[Commander]')
  await waitForLocalBoard(page)
  await expect(page.getByRole('region', { name: 'Battlefield', exact: true })).toContainText('40')
  await expect
    .poll(async () => page.evaluate(() => window.__greState()?.hand.length ?? 0))
    .toBeGreaterThan(0)
  const matchContext = await page.evaluate(
    () =>
      JSON.parse(sessionStorage.getItem('forge:gre:lastMatchConfig') ?? '{}') as {
        matchId?: string
        deckId?: string
      },
  )
  expect(matchContext.deckId).toBe(deck.id)
  // This copy sends no reports, and says so without leaving the match.
  await page.getByRole('button', { name: 'Report a bug', exact: true }).click()
  const feedback = page.getByRole('dialog', { name: 'Feedback' })
  await expect(feedback).toContainText('This copy does not send reports')
  await page.keyboard.press('Escape')
  await expect(feedback).toBeHidden()
})

test('lobby fits a laptop viewport and imports through a card dialog', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await signIn(page)
  await page.goto('/play/game')
  await expect(page.getByRole('button', { name: 'Commander', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await expect(
    page.getByRole('button', { name: 'Atraxa - Counter Growth 100 cards', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('button', { name: /100 cards$/ })).toHaveCount(
    commanderFixtures.length,
  )
  await expect(
    page.getByRole('group', { name: 'Opponent’s deck' }).getByRole('heading'),
  ).toHaveText('A random deck')
  await expect(page.getByText('Choose a deck or bring your own.', { exact: true })).toBeVisible()
  await expect(page.getByText(/take a seat|private game against/i)).toHaveCount(0)
  await page.getByRole('button', { name: 'Constructed', exact: true }).click()
  await expect(
    page.getByRole('button', { name: 'Green Stompy 60 cards', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true')
  await expect(localStart(page)).toBeEnabled()
  await page.getByRole('button', { name: 'Commander', exact: true }).click()
  await expect(
    page.getByRole('button', { name: 'Atraxa - Counter Growth 100 cards', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true')
  expect(await localStart(page).evaluate((el) => el.getBoundingClientRect().bottom)).toBeLessThan(
    720,
  )
  expect(
    await page.evaluate(
      () =>
        Array.from(document.querySelectorAll('*')).filter((el) => {
          const style = getComputedStyle(el)
          return (
            !el.closest('details:not([open])') &&
            el.getClientRects().length &&
            ['auto', 'scroll'].includes(style.overflowY) &&
            el.scrollHeight > el.clientHeight + 2
          )
        }).length,
    ),
  ).toBe(0)
  await page.getByRole('button', { name: 'Import a deck', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'Import Commander deck' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Import a deck', exact: true })).toBeFocused()
  await localStart(page).click()
  await page.waitForURL(/\/match\/(?:commander|constructed)$/)
  await waitForLocalBoard(page)
})

test('return to game resumes a local match and stays hidden after leaving', async ({ page }) => {
  await signIn(page)
  await page.goto('/play/game')
  await page.getByRole('button', { name: 'Atraxa - Counter Growth 100 cards', exact: true }).click()
  await localStart(page).click()
  await page.waitForURL(/\/match\/(?:commander|constructed)$/)
  await waitForLocalBoard(page)
  const savedMatchId = () =>
    page.evaluate(
      () => JSON.parse(sessionStorage.getItem('forge:gre:lastMatchConfig') ?? '{}').matchId,
    )
  const matchId = await savedMatchId()
  expect(matchId).toBeTruthy()
  await page.goBack()
  await page.getByRole('link', { name: 'Return to game' }).click()
  await expect(page).toHaveURL(/\/match\/commander$/)
  await waitForLocalBoard(page)
  expect(await savedMatchId()).toBe(matchId)
  await endMatch(page)
  await expect(page.getByRole('link', { name: 'Return to game' })).toHaveCount(0)
  await page.getByRole('link', { name: 'Forge Web home' }).click()
  await expect(page.getByRole('heading', { name: 'What are you playing?' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Return to game' })).toHaveCount(0)
})

test('failed application preload offers an explicit refresh without looping', async ({
  page,
}, testInfo) => {
  let navigations = 0
  page.on('framenavigated', (frame) => {
    if (frame === page.mainFrame()) {
      navigations++
    }
  })
  await page.route('**/src/app/mount.tsx*', (route) => route.abort('failed'))
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Forge Web could not load' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Refresh page' })).toBeEnabled()
  await expect(page.getByRole('alert')).toContainText('Forge Web could not load')
  await page.waitForTimeout(1000)
  await expect(page.getByRole('heading', { name: 'Forge Web could not load' })).toBeVisible()
  expect(navigations).toBe(1)
  await page.screenshot({ path: testInfo.outputPath('bootstrap-recovery.png') })
  await page.unroute('**/src/app/mount.tsx*')
  await page.getByRole('button', { name: 'Refresh page' }).click()
  await expect(page.getByRole('heading', { name: 'Forge Web could not load' })).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'About', exact: true }).first()).toBeVisible()
  expect(navigations).toBe(2)
})

/** Record Umami journey events so a launch can assert its lifecycle telemetry. */
async function captureJourneyEvents(page: Page) {
  await page.addInitScript(() => {
    const events: { event: string; props: Record<string, unknown> }[] = []
    Object.assign(window, {
      journeyEvents: events,
      umami: {
        identify: () => undefined,
        track: (event: string, props: Record<string, unknown>) => {
          events.push({ event, props })
        },
      },
    })
  })
  return () =>
    page.evaluate(
      () =>
        (
          window as unknown as {
            journeyEvents: { event: string; props: Record<string, unknown> }[]
          }
        ).journeyEvents,
    )
}

/** Engine readiness is reported once, paired with the attempt that launched it. */
async function expectReadinessPairedWithAttempt(
  events: () => Promise<{ event: string; props: Record<string, unknown> }[]>,
) {
  const started = (rows: { event: string; props: Record<string, unknown> }[]) =>
    rows.filter(
      (row) => row.event === 'browser-lifecycle' && row.props['stage'] === 'match-started',
    )
  await expect.poll(async () => started(await events()).length).toBe(1)
  const rows = await events()
  const ready = started(rows)[0]!
  expect(ready.props['duration_ms']).toEqual(expect.any(Number))
  expect(ready.props['duration_ms']).toBeGreaterThanOrEqual(0)
  expect(
    rows.filter(
      (row) =>
        row.event === 'browser-lifecycle' &&
        row.props['stage'] === 'attempt' &&
        row.props['attempt_id'] === ready.props['attempt_id'],
    ),
  ).toHaveLength(1)
}

// A release replaces the site's files, so an open tab may ask for a page that is gone.
for (const released of [true, false]) {
  test(`a puzzle page whose files are gone ${released ? 'reloads a tab from before the release once' : 'offers to try again'}`, async ({
    page,
  }) => {
    await page.route('**/version.json', (route) =>
      released ? route.fulfill({ json: { revision: 'a-newer-release' } }) : route.continue(),
    )
    let gone = true
    let asked = 0
    await page.route(
      /\/(assets\/BrowserChallenge-[^/]*\.js|features\/challenges\/BrowserChallenge\.tsx)/,
      (route) => {
        asked += 1
        return gone ? route.fulfill({ status: 404, body: '' }) : route.continue()
      },
    )
    await page.goto('/play/game')
    let loads = 0
    page.on('load', () => {
      loads += 1
      // The reloaded page is the new release's, whose files are there.
      gone = false
    })
    await page.getByRole('link', { name: 'Daily puzzle' }).first().click()
    await expect(page).toHaveURL(/\/challenge\//)
    const again = page.getByRole('button', { name: 'Try again' })
    if (!released) {
      await expect(page.getByRole('heading', { name: 'This page did not load' })).toBeVisible()
      expect(loads).toBe(0)
      gone = false
      await again.click()
    }
    await expect(page.locator('body')).toHaveClass(/match-route/)
    await expect(again).toHaveCount(0)
    await expect(page.getByText('Something went wrong')).toHaveCount(0)
    expect(loads).toBe(1)
    expect(asked).toBeGreaterThan(1)
  })
}

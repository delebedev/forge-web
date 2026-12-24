import { endMatch } from '../support/engine-match'
import type { Page } from '@playwright/test'
import type { DeckView } from '../../server/contract/wire-schemas'
import { checkDeck, expect, test } from '../support/gre-test'
import { dailyBrowserChallengePath } from '../../client/src/features/challenges/browser-challenges'
import { curatedReplay } from '../../client/src/features/replay/curated-replays'
import { uniqueEmail } from '../support/sign-in'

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
  await expect(
    page.locator('[data-zone="hand"][data-owner="self"] [data-card]').first(),
  ).toBeVisible()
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

// The landing page's header carries the most links; /about adds Get in touch.
test('public header fits upright phones without wrapping a link', async ({ page }, testInfo) => {
  for (const width of [320, 390, 430]) {
    await page.setViewportSize({ width, height: 844 })
    for (const path of ['/', '/about', '/roadmap', '/watch', '/no-such-page']) {
      await page.goto(path)
      const nav = page.getByRole('navigation', { name: 'Main navigation' })
      await expect(nav.getByRole('link').first()).toBeVisible({ timeout: 10_000 })
      // The widest link appears once the session check answers.
      if (path === '/' || path === '/about') {
        await expect(nav.getByRole('link', { name: 'Sign in to save decks' })).toBeVisible()
      }
      if (path === '/') {
        await expect(nav.getByRole('link', { name: /^Daily puzzle/ })).toBeInViewport({ ratio: 1 })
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

test('public navigation preserves the replay through sign-in, About and expansion', async ({
  page,
}) => {
  await page.goto('/')
  await expect(page.getByRole('main')).toHaveCount(1)
  const table = await page
    .getByRole('region', { name: 'Continuous gameplay', exact: true })
    .elementHandle()
  expect(table).not.toBeNull()
  await expect(page.getByRole('region', { name: 'Battlefield', exact: true })).toBeVisible()
  await page.getByRole('link', { name: 'Sign in to save decks', exact: true }).click()
  await expect(page.getByTestId('auth-email')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Back', exact: true })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Play without an account' })).toHaveAttribute(
    'href',
    '/play/game',
  )
  expect(await table!.evaluate((node) => node.isConnected)).toBe(true)
  await page.getByRole('link', { name: 'About', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'About Forge Web' })).toBeVisible()
  await expect(page.getByTitle('Contact Forge Web')).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'Forge Web’s contact page' })).toHaveAttribute(
    'href',
    'https://forgeweb.app/about',
  )
  expect(await table!.evaluate((node) => node.isConnected)).toBe(true)
  await page.getByRole('link', { name: 'Home', exact: true }).click()
  await page.getByRole('button', { name: 'Expand game', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Play Magic in your browser' })).toBeHidden()
  expect(await table!.evaluate((node) => node.isConnected)).toBe(true)
  await page.getByRole('button', { name: 'Shrink game', exact: true }).click()
  await expect(page.getByRole('link', { name: 'Play a game', exact: true })).toBeVisible()
})

test('replay download failure does not block sign-in', async ({ page }) => {
  await page.route('**/replays/*.greplay.json', (route) =>
    route.fulfill({ status: 503, body: '{}' }),
  )
  await page.goto('/')
  await expect(page.getByRole('alert')).toContainText(/could not be loaded/)
  await page.getByRole('link', { name: 'Sign in to save decks', exact: true }).click()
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

test('watching hands the current decks to a local game without an account', async ({ page }) => {
  const sample = curatedReplay('krenko-v-atraxa-v1')!
  await page.goto(`/watch/${sample.id}`)
  await page.getByRole('link', { name: 'Play these decks', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'What are you playing?' })).toBeVisible()
  await expect(page).toHaveURL(`/play/game?replay=${sample.id}`)
  await expect(page.getByRole('combobox', { name: 'AI opponent' })).toHaveValue('pick')
  await localStart(page).click()
  await page.waitForURL(/\/match\/commander$/)
  expect(await savedConfig(page)).toMatchObject({
    seat1Deck: sample.seat1Deck.trim(),
    seat2Deck: sample.seat2Deck.trim(),
    gameType: 'commander',
    execution: 'browser',
  })
  await waitForLocalBoard(page)
})

test('lobby selects a ready-made deck and starts a mirrored game', async ({ page }) => {
  const journeyEvents = await captureJourneyEvents(page)
  await signIn(page)
  await page.goto('/play/game')
  await page.getByRole('button', { name: 'Constructed', exact: true }).click()
  await page.getByRole('button', { name: 'Green Stompy 60 cards' }).click()
  await page.getByRole('combobox', { name: 'AI opponent' }).selectOption('mirror')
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

test('lobby imports a playable deck into the library and launches it', async ({ page }) => {
  await signIn(page)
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
  await localStart(page).click()
  await page.waitForURL(/\/match\/(?:commander|constructed)$/)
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
    page.getByText('Commander: Kenrith, the Returned King', { exact: true }),
  ).toBeVisible()
  await page.getByPlaceholder('Deck name...').fill('Kenrith saved')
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
test('all Commander starters have playable saved deck contents', async ({ page }) => {
  await signIn(page)
  const response = await page.request.get('/api/decks')
  expect(response.ok()).toBe(true)
  const saved = (await response.json()) as DeckView[]
  for (const name of commanderFixtures) {
    const deck = saved.find((deck) => deck.name === name)!
    expect(deck, name).toBeTruthy()
    const detailResponse = await page.request.get(`/api/decks/${deck.id}`)
    expect(detailResponse.ok(), name).toBe(true)
    const detail = (await detailResponse.json()) as DeckView
    expect(detail.id).toBe(deck.id)
    expect(
      detail.mainDeck.reduce((n, card) => n + card.quantity, 0),
      name,
    ).toBe(99)
    const commandZone = detail.commandZone ?? []
    expect(commandZone, name).toHaveLength(1)
    expect(commandZone[0]!.quantity, name).toBe(1)
    for (const card of [...detail.mainDeck, ...commandZone]) {
      expect(card.cardName, name).toBeTruthy()
      expect(card.quantity, name).toBeGreaterThan(0)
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
  await page.getByText('View deck list', { exact: true }).click()
  await expect(page.locator('details pre')).toContainText('1 Broadside Bombardiers')
})

test('an edited Commander deck can play the current starter and keep its saved list', async ({
  page,
}) => {
  const playerId = await signIn(page)
  const list = (await (await page.request.get('/api/decks')).json()) as DeckView[]
  const saved = list.find((deck) => deck.name === 'Krenko - Goblin Swarm')!
  const mainDeck = [{ cardName: 'Mountain', quantity: 99 }]
  const path = `/api/decks/${saved.id}`
  const edit = await page.request.put(path, {
    data: {
      playerId,
      name: saved.name,
      format: saved.format,
      commandZone: saved.commandZone,
      mainDeck,
    },
  })
  expect(edit.ok()).toBe(true)
  await Promise.all([
    page.waitForResponse((response) => new URL(response.url()).pathname === '/api/decks'),
    page.goto('/play/game'),
  ])
  await expect(page.getByText('Loading your decks…')).toBeHidden()
  await page.getByRole('button', { name: `${saved.name} 100 cards`, exact: true }).click()
  await page.getByText('View deck list', { exact: true }).click()
  const detail = page.locator('details', { hasText: 'View deck list' })
  await expect(detail.locator('pre')).toContainText('99 Mountain')
  await detail.getByRole('button', { name: 'Play the current starter list' }).click()
  await expect(detail.locator('pre')).toContainText('1 Broadside Bombardiers')
  expect((await (await page.request.get(path)).json()).mainDeck).toEqual(mainDeck)
})

test('Commander selection waits for detail before launching the saved deck', async ({ page }) => {
  const name = commanderFixtures[0]!
  await signIn(page)
  const saved = await (await page.request.get('/api/decks')).json()
  const deck = saved.find((deck: { name: string }) => deck.name === name)
  expect(deck).toBeTruthy()
  expect(
    deck.mainDeck.reduce((n: number, card: { quantity: number }) => n + card.quantity, 0),
  ).toBe(99)
  expect(deck.commandZone).toHaveLength(1)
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
  await page.getByRole('button', { name: `${name} 100 cards`, exact: true }).click()
  await expect(browserStart).toBeDisabled()
  releaseDeckDetail()
  await expect(page.getByRole('combobox', { name: 'AI opponent' })).toHaveValue('random')
  await localStart(page).click()
  await page.waitForURL(/\/match\/(?:commander|constructed)$/)
  expect((await savedConfig(page)).seat2Deck).toContain('[Commander]')
  await waitForLocalBoard(page)
  await expect(page.getByRole('region', { name: 'Battlefield', exact: true })).toContainText('40')
  await expect
    .poll(async () => page.evaluate(() => window.__greState()?.hand.length ?? 0))
    .toBeGreaterThan(0)
  const reportLink = page.getByRole('link', { name: 'Report a bug ↗' })
  await expect(reportLink).toHaveAttribute('href', '/about#contact-title')
  const matchContext = await page.evaluate(
    () =>
      JSON.parse(sessionStorage.getItem('forge:gre:lastMatchConfig') ?? '{}') as {
        matchId?: string
        deckId?: string
      },
  )
  expect(matchContext.deckId).toBe(deck.id)
  await reportLink.click({ trial: true })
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
  await expect(page.getByRole('combobox', { name: 'AI opponent' })).toHaveValue('random')
  await expect(page.getByText('Choose a deck or bring your own.', { exact: true })).toBeVisible()
  await expect(page.getByText(/take a seat|private game against/i)).toHaveCount(0)
  await page.getByRole('button', { name: 'Constructed', exact: true }).click()
  await expect(
    page.getByRole('button', { name: 'Pauper Green Stompy 60 cards', exact: true }),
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

test('return to game resumes a local match and stays hidden after leaving and watching', async ({
  page,
}) => {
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
  await expect(page.getByRole('region', { name: 'Continuous gameplay' })).toBeVisible()
  await page.getByRole('link', { name: 'Play a game', exact: true }).click()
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

import { expect, test } from '../support/gre-test'
import { dailyBrowserChallengePath } from '../../client/src/features/challenges/browser-challenges'
import { signIn } from '../support/sign-in'
import { localStart, saveKrenko } from './play-setup'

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
      // The card list that draws the deck tiles is not the engine.
      const url = request.url()
      if (url.includes('/browser-engine/objects/') && !/\/card-(index|images)\.json/.test(url)) {
        engineRequests.push(request.url())
      }
    })
    await page.goto('/play/game')
    const table = (name: string) => page.getByRole('button', { name, exact: true })
    await table('Four players').click()
    const notice = page.getByText('Open Forge Web on a desktop to play four-player Commander.')
    await expect(notice).toBeVisible()
    await expect(localStart(page)).toBeHidden()
    await page.setViewportSize({ width: 844, height: 390 })
    await expect(notice).toBeVisible()
    await expect(localStart(page)).toBeHidden()
    await page.getByRole('button', { name: 'Set up a duel' }).click()
    await expect(table('Duel')).toHaveAttribute('aria-pressed', 'true')
    await expect(localStart(page)).toBeEnabled()
    expect(engineRequests).toEqual([])
  } finally {
    await context.close()
  }
})

test('constructed setup shell renders with authenticated web user', async ({ page }, testInfo) => {
  await signIn(page, 'product')
  await page.goto('/play/game')

  await expect(page.getByRole('region', { name: 'Choose your deck' })).toBeVisible({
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

test('switching format keeps the deck the player picked', async ({ page }) => {
  const home = page.getByRole('link', { name: 'Forge Web home', exact: true })
  const setup = page.getByRole('region', { name: 'Choose your deck' })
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

// The account's empty library and the bundled lists meet only in the browser: a break in either
// leaves a new player without a deck to play. The lobby tests start the game.
test('a new account has no saved decks and can choose every ready-made one', async ({
  page,
}, testInfo) => {
  await signIn(page, 'product')
  expect(await (await page.request.get('/api/decks')).json()).toEqual([])
  await page.goto('/decks')
  const readyMade = page
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: 'Ready-made decks' }) })
  await expect(readyMade.getByRole('button', { name: / cards$/ })).toHaveCount(14)
  await expect(page.getByRole('heading', { name: 'Your decks' })).toHaveCount(0)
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
  await expect(
    page.getByRole('region', { name: 'Krenko - Goblin Swarm', exact: true }),
  ).toContainText('Broadside Bombardiers')
})

test('an edited Commander deck can play the current starter and keep its saved list', async ({
  page,
}) => {
  const { playerId } = await signIn(page, 'product')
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
  const deck = page.getByRole('region', { name: 'Krenko - Goblin Swarm', exact: true })
  await expect(deck.getByRole('region', { name: 'Lands' })).toContainText('×99')
  await deck.getByRole('button', { name: 'Play the current starter list' }).click()
  await expect(deck).toContainText('Broadside Bombardiers')
  expect((await (await page.request.get(path)).json()).mainDeck).toEqual(mainDeck)
})

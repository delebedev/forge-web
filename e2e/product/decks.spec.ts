import { expect } from '../support/gre-test'
import { test } from '../support/demo-test'
import { cardArtRequests, hideCardArt, stubCardArt } from '../support/card-art'
import { signIn, uniqueEmail } from '../support/sign-in'
import { chooseDeck } from '../support/choose-deck'

test.use({ actionTimeout: 10_000 })

test('a deck edited from Play comes back to its seat with the changes', async ({ page }) => {
  // The start loads the browser engine cold.
  test.setTimeout(120_000)
  await stubCardArt(page)
  const { playerId } = await signIn(page, 'edit-from-play')
  const created = await page.request.post('/api/decks', {
    data: {
      playerId,
      name: 'Elves',
      format: 'Timeless',
      mainDeck: [
        { cardName: 'Llanowar Elves', quantity: 4 },
        { cardName: 'Forest', quantity: 56 },
      ],
    },
  })
  expect(created.ok()).toBe(true)
  await page.goto('/play/game?format=constructed')
  const setupUrl = page.url()
  await page.getByRole('button', { name: 'Elves 60 cards' }).click()
  await chooseDeck(page, 'Opponent', 'Elves')
  const add = async (name: string) => {
    await page.getByRole('button', { name: /^(Add cards|Fix \d+)$/ }).click()
    await page.getByRole('textbox', { name: 'Card name' }).fill(name)
    await page.getByRole('button', { name: `Add ${name}`, exact: true }).click()
  }
  const deck = page.getByRole('region', { name: 'Elves', exact: true })
  await page.getByRole('button', { name: 'View deck: Your deck' }).click()
  await add('Forest')
  await expect(deck).toContainText('61 cards')
  await expect(deck).toContainText('saved')
  await page.keyboard.press('Escape')
  const mine = page.getByRole('group', { name: 'Your deck' }).getByRole('heading')
  await expect(mine).toHaveText('Elves')
  // The opponent's deck is looked at, not changed.
  await page.getByRole('button', { name: 'View deck: Opponent' }).click()
  await expect(deck).toContainText('61 cards')
  await expect(deck.getByRole('button', { name: 'Add cards' })).toHaveCount(0)
  await page.keyboard.press('Escape')
  // A deck saved with cards the rules refuse waits for a fix instead of starting a game.
  await page.getByRole('button', { name: 'View deck: Your deck' }).click()
  await add('Llanowar Elves')
  await expect(deck).toContainText('62 cards')
  await expect(deck).toContainText('saved')
  await expect(deck.getByRole('button', { name: 'Play', exact: true })).toBeDisabled()
  await page.keyboard.press('Escape')
  // Also when the library does not load.
  await page.route('**/api/decks**', (route) => route.abort())
  await page.goto(setupUrl)
  await expect(page.getByRole('alert')).toBeVisible()
  await page.getByRole('button', { name: 'Start game', exact: true }).click()
  const refusal = page.getByRole('alert').filter({ hasText: "This deck can't be played" })
  await expect(refusal).toContainText('Llanowar Elves allows at most 4 copies', { timeout: 60_000 })
  await page.unroute('**/api/decks**')
  await page.goto(setupUrl)
  // A deck saved unfinished says so where it is chosen.
  await page.getByRole('button', { name: 'View deck: Your deck' }).click()
  await page.getByRole('button', { name: /^(Add cards|Fix \d+)$/ }).click()
  await deck.getByRole('button', { name: 'Take out Llanowar Elves' }).click()
  for (let left = 3; left > 0; left--) {
    await deck.getByRole('button', { name: 'Take out Forest' }).click()
  }
  await expect(deck).toContainText('58/60')
  await expect(deck).toContainText('saved')
  await page.keyboard.press('Escape')
  // The same deck is on the player's own seat, so nothing starts until one is chosen.
  await expect(page.getByRole('button', { name: 'Elves 58 cards' })).toContainText('58/60 cards')
  await expect(page.getByRole('button', { name: 'Start game', exact: true })).toBeDisabled()
  expect(page.url()).toBe(setupUrl)
})

test('a deck in the library is played, renamed, duplicated, deleted and copied as text', async ({
  page,
}) => {
  await stubCardArt(page)
  const { playerId } = await signIn(page, 'library-actions')
  const created = await page.request.post('/api/decks', {
    data: {
      playerId,
      name: 'Elves',
      format: 'Commander',
      mainDeck: [
        { cardName: 'Llanowar Elves', quantity: 1 },
        { cardName: 'Forest', quantity: 98 },
      ],
      sideboard: [],
      commandZone: [{ cardName: 'Ezuri, Renegade Leader', quantity: 1 }],
    },
  })
  const { id } = (await created.json()) as { id: string }
  const heading = page.locator('[data-deck-screen] header h2')
  const act = async (name: string) => {
    await heading.getByRole('button').click()
    await page.getByRole('button', { name, exact: true }).click()
  }
  const named = async () =>
    ((await (await page.request.get('/api/decks')).json()) as { name: string }[])
      .map((deck) => deck.name)
      .sort()
  await page.goto(`/decks/${id}`)

  // Escape keeps the old name.
  const name = page.getByRole('textbox', { name: 'Deck name' })
  await act('Rename')
  await expect(name).toBeFocused()
  await name.fill('Other')
  await page.keyboard.press('Escape')
  await expect(heading).toHaveText('Elves')
  await act('Rename')
  await expect(name).toBeFocused()
  await name.fill('Elf army')
  await page.keyboard.press('Enter')
  await expect(heading).toHaveText('Elf army')
  await expect(page).toHaveURL(new RegExp(`/decks/${id}$`))
  await expect.poll(named).toEqual(['Elf army'])

  await act('Duplicate')
  await expect(heading).toHaveText('Elf army copy')
  await expect(page).not.toHaveURL(new RegExp(`/decks/${id}$`))
  await expect.poll(named).toEqual(['Elf army', 'Elf army copy'])

  await act('Delete')
  await expect(page.getByText('Elf army copy is deleted.')).toBeVisible()
  await expect(page).toHaveURL(/\/decks$/)
  await expect.poll(named).toEqual(['Elf army'])
  await page.getByRole('button', { name: 'Elf army 100 cards' }).click()
  // A browser that blocks the clipboard gets the list to copy by hand.
  await page.evaluate(() => {
    navigator.clipboard.writeText = () => Promise.reject(new Error('blocked'))
  })
  await act('Copy as text')
  const text = page.getByRole('textbox', { name: 'Deck list to copy' })
  await expect(text).toBeFocused()
  await expect(text).toHaveValue(/Ezuri, Renegade Leader[\s\S]*98 Forest/)
  await page.getByRole('button', { name: 'Done' }).click()
  await page.evaluate(() => {
    navigator.clipboard.writeText = (list) => {
      document.body.setAttribute('data-copied', list)
      return Promise.resolve()
    }
  })
  await act('Copy as text')
  await expect(page.getByText('Copied as text.')).toBeVisible()
  await expect(page.locator('body')).toHaveAttribute('data-copied', /98 Forest/)

  // Play opens setup with the deck chosen, in its own format.
  const own = page.getByRole('group', { name: 'Your deck' }).getByRole('heading')
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await expect(own).toHaveText('Elf army')
  await expect(page.getByRole('button', { name: 'Start game', exact: true })).toBeEnabled()
  await page.goto('/decks')
  await page.getByRole('button', { name: 'Red Burn 60 cards' }).click()
  await page.getByRole('button', { name: 'Copy to my decks' }).click()
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await expect(own).toHaveText('Red Burn')
  await expect(page.getByRole('button', { name: 'Constructed', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  )

  // The address follows the format, so a reload keeps it, with a deck of that format.
  await page.getByRole('button', { name: 'Commander', exact: true }).click()
  await expect(page).toHaveURL(/\/play\/game$/)
  await page.getByRole('button', { name: 'Krenko - Goblin Swarm 100 cards' }).click()
  await page.reload()
  await expect(own).toHaveText('Krenko - Goblin Swarm')
  await page.getByRole('button', { name: 'Constructed', exact: true }).click()
  await expect(page).toHaveURL(/format=constructed/)
  await page.evaluate(() => localStorage.removeItem('forge:game:playerDeck'))
  await page.reload()
  await expect(own).not.toBeEmpty()
  await expect(page.getByRole('button', { name: 'Start game', exact: true })).toBeEnabled()
})

test('an opponent plays any deck of the format, saved or ready-made', async ({ page }) => {
  // A new guest can choose an explicit matchup before creating a deck or account.
  await page.goto('/play/game')
  for (const [format, name, cards] of [
    ['Commander', 'Krenko - Goblin Swarm', 'Krenko, Mob Boss'],
    ['Constructed', 'Red Burn', 'Lightning Strike'],
  ] as const) {
    await page.getByRole('button', { name: format, exact: true }).click()
    await chooseDeck(page, 'Opponent', name)
    // Two decks to compare show their brackets under the seats before either is open.
    if (format === 'Commander') {
      await expect(
        page
          .getByRole('complementary', { name: 'Next game' })
          .getByRole('button', { name: /^Minimum bracket \d/ }),
      ).toHaveCount(2, { timeout: 90_000 })
    }
    await page.getByRole('button', { name: 'View deck: Opponent' }).click()
    const deck = page.getByRole('region', { name, exact: true })
    await expect(deck).toContainText(cards)
    // Only a real worker loads the packaged combo lists that explain this minimum.
    if (format === 'Commander') {
      const help = deck.getByRole('button', { name: 'Minimum bracket 4' })
      await help.click({ timeout: 90_000 })
      const explanation = page.getByRole('dialog', { name: 'Minimum bracket 4' })
      await expect(explanation).toContainText('Blasphemous Act')
      await expect(explanation).toContainText('Repercussion')
      await expect(explanation).not.toContainText('None')
      await page.keyboard.press('Escape')
      await expect(explanation).toBeHidden()
      // Escape closed the explanation, not the deck behind it.
      await expect(deck).toBeVisible()
    }
    await expect(page.getByRole('button', { name: 'Start game', exact: true })).toBeEnabled()
    await page.keyboard.press('Escape')
    await expect(deck).toHaveCount(0)
  }
  const email = uniqueEmail('picker-format')
  await page.request.post('/api/auth/request-code', { data: { email } })
  const login = await page.request.post('/api/auth/verify', { data: { email, code: '123456' } })
  expect(login.ok()).toBe(true)
  const playerId = ((await login.json()) as { playerId: string }).playerId
  const decks = []
  for (const [name, format, mainDeck, commandZone] of [
    ['Constructed fixture', 'Standard', [{ cardName: 'Forest', quantity: 60 }], []],
    ['Short fixture', 'Standard', [{ cardName: 'Forest', quantity: 40 }], []],
    [
      'Commander fixture',
      'Commander',
      [{ cardName: 'Forest', quantity: 99 }],
      [{ cardName: 'Ezuri, Renegade Leader', quantity: 1 }],
    ],
  ] as const) {
    const saved = await page.request.post('/api/decks', {
      data: { playerId, name, format, mainDeck, commandZone },
    })
    expect(saved.ok()).toBe(true)
    decks.push(await saved.json())
  }
  await page.goto('/play/game')
  for (const [format, compatible, incompatible] of [
    ['Constructed', decks[0], decks[2]],
    ['Commander', decks[2], decks[0]],
  ] as const) {
    await page.getByRole('button', { name: format, exact: true }).click()
    // The last deck chosen for the opponent is remembered, and waits for its own format.
    const opponent = page.getByRole('group', { name: 'Opponent' })
    await expect(opponent.getByRole('heading')).toHaveText(
      format === 'Constructed' ? 'Red Burn' : 'A random deck',
    )
    await opponent.getByRole('button', { name: /^(Choose|Change): / }).click()
    const tiles = page.getByRole('region', { name: 'Choose a deck: Opponent' })
    await expect(
      tiles.getByRole('button', { name: new RegExp(`^${compatible.name} `) }),
    ).toBeVisible()
    await expect(tiles).not.toContainText(incompatible.name)
    if (format === 'Constructed') {
      // A deck of the wrong size says so and cannot be chosen.
      await expect(tiles.getByRole('button', { name: /^Short fixture/ })).toContainText('40/60')
    }
    await page.keyboard.press('Escape')
    await expect(tiles).toHaveCount(0)
  }
  // A remembered deck is gone once it is deleted.
  await chooseDeck(page, 'Opponent', 'Commander fixture')
  const duel = page.getByRole('group', { name: 'Opponent' }).getByRole('heading')
  await page.reload()
  await expect(duel).toHaveText('Commander fixture')
  // It follows an edit in Decks that keeps the card count.
  const swapped = await page.request.put(`/api/decks/${decks[2].id}`, {
    data: {
      playerId,
      name: 'Commander fixture',
      format: 'Commander',
      mainDeck: [
        { cardName: 'Forest', quantity: 98 },
        { cardName: 'Llanowar Elves', quantity: 1 },
      ],
      commandZone: [{ cardName: 'Ezuri, Renegade Leader', quantity: 1 }],
    },
  })
  expect(swapped.ok()).toBe(true)
  await page.reload()
  await page.getByRole('button', { name: 'View deck: Opponent' }).click()
  const edited = page.getByRole('region', { name: 'Commander fixture', exact: true })
  await expect(edited.getByRole('region', { name: 'Lands' })).toContainText('×98')
  await page.keyboard.press('Escape')
  const kept = await page.request.post('/api/decks', {
    data: {
      playerId,
      name: 'Commander fixture 2',
      format: 'Commander',
      mainDeck: [{ cardName: 'Forest', quantity: 99 }],
      commandZone: [{ cardName: 'Ezuri, Renegade Leader', quantity: 1 }],
    },
  })
  expect(kept.ok()).toBe(true)
  expect((await page.request.delete(`/api/decks/${decks[2].id}`)).ok()).toBe(true)
  await page.reload()
  await expect(duel).toHaveText('A random deck')
  // A deck chosen for one opponent leaves the others as they were.
  await page.getByRole('button', { name: 'Four players', exact: true }).click()
  const opponents = page.getByRole('group', { name: /^Opponent \d$/ }).getByRole('heading')
  const before = await opponents.allTextContents()
  await chooseDeck(page, 'Opponent 2', 'Commander fixture 2')
  await page.getByRole('button', { name: 'View deck: Opponent 2' }).click()
  const saved = page.getByRole('region', { name: 'Commander fixture 2', exact: true })
  await expect(saved.getByRole('region', { name: 'Commander' })).toContainText('Ezuri')
  await expect(saved.getByRole('region', { name: 'Lands' })).toContainText('×99')
  await expect(saved.getByRole('button', { name: 'Minimum bracket 1' })).toBeVisible({
    timeout: 90_000,
  })
  await page.getByRole('button', { name: '← Play' }).click()
  await expect(opponents).toHaveText([before[0]!, 'Commander fixture 2', before[2]!])
})

// The route's access, the bundled lists, the card index and the return from sign-in meet only in
// the browser: a break in any of them leaves a visitor without decks or without a way to keep one.
test('a visitor without an account explores ready-made decks and keeps a copy', async ({
  page,
}, testInfo) => {
  // Browsing asks for no saved decks and never starts the game engine.
  const unexpectedRequests: string[] = []
  page.on('request', (request) => {
    const { pathname } = new URL(request.url())
    if (pathname.startsWith('/api/decks') || pathname.includes('/engine-wasm')) {
      unexpectedRequests.push(pathname)
    }
  })
  await page.route('**/card-index.json*', (route) => route.abort())
  await page.goto('/decks')
  const navigation = page.getByRole('navigation', { name: 'Main navigation' })
  await expect(navigation.getByRole('link').nth(0)).toHaveText('Play')
  await expect(navigation.getByRole('link').nth(1)).toHaveText('Decks')
  const readyMade = page
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: 'Ready-made decks' }) })
  await expect(readyMade.getByRole('button')).toHaveCount(14)

  // Without the card index the decks still list; opening one asks for its details again.
  const burnColors = readyMade
    .getByRole('button', { name: /^Red Burn / })
    .getByRole('img', { name: 'Colors: Red' })
  await expect(burnColors).toHaveCount(0)
  await page.unroute('**/card-index.json*')
  // Browsing has asked for no saved decks and no engine; an open Commander deck states its bracket.
  expect(unexpectedRequests).toEqual([])
  await readyMade.getByRole('button', { name: /^Green Stompy / }).click()
  await page.getByRole('button', { name: '← Decks' }).click()
  await expect(burnColors).toBeVisible()

  await page.getByRole('button', { name: 'Red', exact: true }).click()
  await expect(readyMade.getByRole('button', { name: 'Red Burn 60 cards' })).toBeVisible()
  await expect(readyMade.getByRole('button', { name: 'Green Stompy 60 cards' })).toHaveCount(0)
  await page.getByRole('textbox', { name: 'Search decks' }).fill('krenko')
  await expect(readyMade.getByRole('button')).toHaveCount(1)
  await readyMade.getByRole('button', { name: 'Krenko - Goblin Swarm 100 cards' }).click()

  const open = page.getByRole('region', { name: 'Krenko - Goblin Swarm', exact: true })
  const expectKrenko = async () => {
    await expect(open.getByRole('region', { name: 'Commander' })).toContainText('Krenko, Mob Boss')
    await expect(open).toContainText('100/100')
    await expect(open.getByRole('button', { name: 'Add cards' })).toHaveCount(0)
  }
  await expectKrenko()
  await page.getByRole('button', { name: 'Krenko - Goblin Swarm: deck actions' }).click()
  await expect(page.getByRole('button', { name: 'Copy as text' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Delete' })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await page.screenshot({ path: testInfo.outputPath('guest-ready-made-deck.png') })
  await page.reload()
  await expectKrenko()
  // A copy is the visitor's own to change, without an account.
  await page.getByRole('button', { name: 'Copy to my decks' }).click()
  await expect(open.getByRole('button', { name: 'Add cards' })).toBeVisible()
  await expect(open).toContainText('saved')
})

// The box can be opened before the account is known, and what was typed must outlive the answer.
test('a pasted list survives the session resolving after the box opens', async ({ page }) => {
  await signIn(page, 'paste-session')
  let answer = () => {}
  const held = new Promise<void>((resolve) => (answer = resolve))
  await page.route('**/api/auth/me', async (route) => {
    await held
    await route.continue()
  })
  await page.goto('/play/game')
  await page.getByRole('button', { name: 'Import deck' }).first().click()
  const list = page.getByRole('textbox', { name: 'Paste your deck list' })
  await list.fill('60 Forest')
  const library = page.waitForResponse((response) => response.url().includes('/api/decks?'))
  answer()
  await library
  await expect(list).toHaveValue('60 Forest')
})

test('hidden card art leaves blank pictures on the landing page, Decks and Game setup', async ({
  page,
}) => {
  await hideCardArt(page)
  const asked = cardArtRequests(page)
  const desktop = page.viewportSize()!
  // Only a narrow landing page shows the board as a still.
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')
  await expect(page.getByAltText('A Commander game in Forge Web')).toHaveAttribute(
    'src',
    /^data:image\/svg/,
  )
  await page.setViewportSize(desktop)
  await signIn(page, 'hidden-art')
  const blank = page.locator('img[src^="data:image/svg+xml"]')

  await page.goto('/decks')
  await expect(blank).toHaveCount(14)
  await page.getByRole('button', { name: 'Atraxa - Counter Growth 100 cards' }).click()
  await expect(
    page.locator('[data-deck-screen] img[src^="data:image/svg+xml"]').first(),
  ).toBeAttached()

  await page.goto('/play/game')
  await expect(blank.first()).toBeVisible()
  expect(asked).toEqual([])
})

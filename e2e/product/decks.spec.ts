import type { Request } from '@playwright/test'
import { checkDeck, expect } from '../support/gre-test'
import { test, readyForVideo, recordDemos } from '../support/demo-test'
import { cardArtRequests, hideCardArt, stubCardArt } from '../support/card-art'
import { signIn, uniqueEmail } from '../support/sign-in'
import { chooseDeck } from '../support/choose-deck'

test('imported sideboard cards move, edit, save and reopen with their quantities', async ({
  page,
}, info) => {
  const email = uniqueEmail('sideboard-edit')
  await page.request.post('/api/auth/request-code', { data: { email } })
  expect(
    (await page.request.post('/api/auth/verify', { data: { email, code: '123456' } })).ok(),
  ).toBe(true)
  await page.route('https://cards.scryfall.io/**', (route) => route.fulfill({ status: 204 }))
  await page.route('**/api/public/cards/image?**', (route) => route.fulfill({ status: 204 }))
  await page.goto('/decks')
  await page.getByRole('button', { name: 'Import', exact: true }).click()
  await page
    .getByRole('textbox', { name: 'Deck list' })
    .fill('Deck\n2 Grizzly Bears\n10 Forest\nSideboard\n2 Grizzly Bears\n2 Island')
  await checkDeck(page)
  await expect(page.getByPlaceholder('Deck name...')).toBeVisible({ timeout: 60_000 })
  await page.getByPlaceholder('Deck name...').fill('Sideboard editing')
  readyForVideo.add(page)
  if (recordDemos) {
    await page.waitForTimeout(1000)
  }
  await page.getByRole('button', { name: 'Open in Editor', exact: true }).click()
  const copies = (pile: string, name: string) =>
    page
      .getByRole('region', { name: pile, exact: true })
      .getByRole('listitem')
      .filter({ has: page.getByRole('button', { name: `Remove one ${name}`, exact: true }) })
  await expect(copies('2', 'Grizzly Bears')).toContainText('×2')
  await page
    .getByRole('button', { name: 'Move one Grizzly Bears to main deck', exact: true })
    .click()
  // A right click and a drag move a card too.
  await copies('Lands', 'Forest').click({ button: 'right' })
  await expect(copies('Sideboard', 'Forest')).toBeVisible()
  await copies('Sideboard', 'Forest').dragTo(page.getByRole('region', { name: 'Lands' }))
  await expect(copies('Sideboard', 'Forest')).toHaveCount(0)
  await copies('Lands', 'Forest').dragTo(page.getByRole('region', { name: 'Sideboard' }))
  await copies('Sideboard', 'Island')
    .getByRole('button', { name: 'Remove one Island' })
    // The next card of the pile covers all but the title.
    .click({ position: { x: 20, y: 10 } })
  await page.screenshot({ path: info.outputPath('edited-sideboard.png') })
  if (recordDemos) {
    await page.waitForTimeout(1000)
  }
  // A card the deck may not have is marked with the reason, and the deck still saves.
  const refused = page.getByRole('img', { name: /Grizzly Bears allows at most 4 copies/ })
  await page.getByRole('textbox', { name: 'Search cards', exact: true }).fill('Grizzly Bears')
  await page.getByRole('button', { name: 'Add Grizzly Bears', exact: true }).click()
  await expect(refused).toHaveCount(2, { timeout: 60_000 })
  await expect(page.getByRole('status')).toContainText('at most 4 copies')
  await page.screenshot({ path: info.outputPath('copy-limit.png') })
  if (recordDemos) {
    await page.waitForTimeout(1000)
  }
  await page.getByRole('button', { name: 'Create', exact: true }).click()
  await page.getByRole('button', { name: 'Edit', exact: true }).click()
  await expect(refused).toHaveCount(2, { timeout: 60_000 })
  await copies('2', 'Grizzly Bears')
    .getByRole('button', { name: /^Remove/ })
    .click()
  await expect(refused).toHaveCount(0)
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Edit', exact: true })).toBeVisible()
  await page.reload()
  await page.getByRole('button', { name: 'Edit', exact: true }).click()
  await expect(copies('2', 'Grizzly Bears')).toContainText('×3')
  await expect(copies('Lands', 'Forest')).toContainText('×9')
  for (const name of ['Grizzly Bears', 'Forest', 'Island']) {
    await expect(copies('Sideboard', name)).toBeVisible()
    await expect(copies('Sideboard', name)).not.toContainText('×')
  }
  await page.screenshot({ path: info.outputPath('reopened-sideboard.png') })
  if (recordDemos) {
    await page.waitForTimeout(1000)
  }
})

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
  await chooseDeck(page, 'Opponent’s deck', 'Elves')
  const edit = () => page.getByRole('button', { name: 'Edit', exact: true }).click()
  const add = page.getByRole('button', { name: 'Add Forest', exact: true })
  for (const [seat, before, after] of [
    ['Your deck', '60 cards', '61 cards'],
    ['Opponent’s deck', '61 cards', '62 cards'],
  ] as const) {
    await page.getByRole('button', { name: `View deck: ${seat}` }).click()
    const deck = page.getByRole('region', { name: `${seat}: Elves` })
    await edit()
    await add.click()
    await page.getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect(deck).toContainText(before)
    await edit()
    await add.click()
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(deck).toContainText(after)
    await page.keyboard.press('Escape')
    await expect(page.getByRole('group', { name: seat }).getByRole('heading')).toHaveText('Elves')
  }
  // A deck saved with cards the rules refuse waits for a fix instead of starting a game.
  await page.getByRole('button', { name: 'View deck: Your deck' }).click()
  await edit()
  await page.getByRole('textbox', { name: 'Search cards', exact: true }).fill('Llanowar Elves')
  await page.getByRole('button', { name: 'Add Llanowar Elves', exact: true }).click()
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Your deck: Elves' })).toContainText('63 cards')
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
  // A deck that cannot be read for editing says so.
  await page.getByRole('button', { name: 'View deck: Opponent’s deck' }).click()
  await page.route('**/api/decks/*', (route) => route.abort())
  await edit()
  await expect(
    page.getByRole('region', { name: 'Opponent’s deck: Elves' }).getByRole('alert'),
  ).toBeVisible()
  await page.unroute('**/api/decks/*')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'View deck: Your deck' }).click()
  const mine = page.getByRole('region', { name: 'Your deck: Elves' })
  await expect(mine).toBeVisible()
  await expect(mine.getByRole('alert')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'View deck: Opponent’s deck' }).click()
  // A deck saved unfinished says so where it is chosen.
  await edit()
  await page.getByRole('button', { name: 'Remove one Llanowar Elves', exact: true }).click()
  for (let cards = 62; cards > 59; cards--) {
    await page.getByRole('button', { name: 'Remove Forest', exact: true }).click()
  }
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  const unfinished = page.getByRole('group', { name: "Elves can't be played yet: 59/60 cards" })
  await expect(
    page.getByRole('region', { name: 'Choose a deck: Opponent’s deck' }).locator(unfinished),
  ).toBeVisible()
  await page.keyboard.press('Escape')
  // The same deck is on the player's own seat, so nothing starts until one is chosen.
  await expect(unfinished).toBeVisible()
  await expect(page.getByRole('button', { name: 'Start game', exact: true })).toBeDisabled()
  expect(page.url()).toBe(setupUrl)
})

test('deck library import, editing and selection retain their controls at laptop size', async ({
  page,
}, testInfo) => {
  // Import validation starts the browser engine cold, which takes 20-30 seconds on a CI runner.
  test.setTimeout(150_000)
  const retiredRequests: string[] = []
  page.on('request', (request) => {
    if (request.url().includes('/api/legacy-decks')) {
      retiredRequests.push(request.url())
    }
  })
  // Search, card display, import and validation read the card index and the browser engine.
  const cardRequests: string[] = []
  await page.route(/\/api\/(?:cards|public\/cards)\//, (route) => {
    cardRequests.push(new URL(route.request().url()).pathname)
    return route.abort()
  })
  await page.setViewportSize({ width: 1280, height: 720 })
  const email = uniqueEmail('deck-style')
  await page.request.post('/api/auth/request-code', { data: { email } })
  const login = await page.request.post('/api/auth/verify', { data: { email, code: '123456' } })
  expect(login.ok()).toBe(true)
  await page.goto('/decks')
  await expect(page.getByText('14 decks', { exact: true })).toBeVisible()
  await expect(page.getByText('Previous decks', { exact: true })).toHaveCount(0)
  await page.getByRole('textbox', { name: 'Search decks' }).fill('no-such-deck')
  await expect(page.getByText('No decks found.', { exact: true })).toBeVisible()
  await page.getByRole('textbox', { name: 'Search decks' }).fill('')
  await page.getByRole('button', { name: 'Import', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Import a deck' })
  await expect(dialog).toBeVisible()
  await expect(dialog).not.toContainText('Arena cards only')
  const formats = page.getByText('Supported formats', { exact: true })
  await formats.press('Enter')
  await expect(dialog).toContainText('1x Card Name (SET) 18a')
  await page
    .getByRole('textbox', { name: 'Deck list', exact: true })
    .fill('[Deck]\n4 Jungle Lion\n56x Forest (ARENA)\n[Sideboard]\n2 Negate')
  await checkDeck(page)
  await expect(page.getByRole('textbox', { name: 'Deck name', exact: true })).toBeVisible({
    timeout: 60_000,
  })
  await page.getByRole('textbox', { name: 'Deck name', exact: true }).fill('Forest library')
  await expect(dialog.getByText('Jungle Lion', { exact: true }).last()).toBeVisible()
  await page.screenshot({ path: testInfo.outputPath('forge-deck-import.png') })
  await page.getByRole('button', { name: 'Open in Editor', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Create', exact: true })).toBeInViewport()
  await page.getByRole('button', { name: 'Add Island', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Remove Island', exact: true })).toBeEnabled()
  await expect(page.getByRole('button', { name: 'Create', exact: true })).toBeEnabled()
  await page.getByRole('button', { name: 'Remove Island', exact: true }).click()
  await page.getByRole('button', { name: 'Create', exact: true }).click()
  await page.waitForURL(/\/decks\/[^/]+$/)
  await page.goto('/decks')
  let detailReads = 0
  const countDetail = (request: Request) => {
    if (/\/api\/decks\/[^/?]+$/.test(request.url()) && request.method() === 'GET') {
      detailReads++
    }
  }
  page.on('request', countDetail)
  const savedButton = page.getByRole('button', { name: 'Forest library 60 cards', exact: true })
  await expect(savedButton).toHaveAccessibleDescription('Colors: Green')
  await savedButton.click()
  await expect(page.getByRole('heading', { name: 'Forest library', exact: true })).toBeVisible()
  const open = page.getByRole('region', { name: 'Your deck: Forest library' })
  await expect(open).toContainText('60 cards')
  await expect(open.getByRole('region', { name: '1', exact: true })).toContainText('×4')
  await expect(open.getByRole('region', { name: 'Lands' })).toContainText('×56')
  await expect(open.getByRole('region', { name: 'Sideboard' })).toContainText('Negate')
  expect(detailReads).toBe(1)
  page.off('request', countDetail)
  await page.screenshot({ path: testInfo.outputPath('deck-library.png') })
  const savedDecks = (await (await page.request.get('/api/decks')).json()) as Array<{
    id: string
    name: string
  }>
  const deckId = savedDecks.find(({ name }) => name === 'Forest library')?.id
  expect(deckId).toBeTruthy()
  expect(new URL(page.url()).pathname).toBe(`/decks/${deckId}`)
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Forest library', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Feedback', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Edit', exact: true }).click()
  await page.getByRole('textbox', { name: 'Search cards', exact: true }).fill('  Llanowar Elves  ')
  await expect(page.getByRole('button', { name: 'Add Llanowar Elves', exact: true })).toBeVisible({
    timeout: 15_000,
  })
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  await page.getByRole('button', { name: 'Edit', exact: true }).click()
  await page.getByRole('button', { name: 'Remove Forest', exact: true }).click()
  await page.getByRole('button', { name: 'Add Forest', exact: true }).click()
  await page.getByRole('textbox', { name: 'Deck name', exact: true }).fill('Forest library renamed')
  let finishSave!: () => void
  const saveGate = new Promise<void>((resolve) => {
    finishSave = resolve
  })
  await page.route(`**/api/decks/${deckId}`, async (route) => {
    if (route.request().method() === 'PUT') {
      await saveGate
    }
    await route.continue()
  })
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Cancel', exact: true })).toBeDisabled()
  await expect(page.getByRole('textbox', { name: 'Deck name', exact: true })).toBeDisabled()
  finishSave()
  await expect(page.getByRole('button', { name: 'Edit', exact: true })).toBeVisible()
  expect(new URL(page.url()).pathname).toBe(`/decks/${deckId}`)
  await page.reload()
  await expect(
    page.getByRole('heading', { name: 'Forest library renamed', exact: true }),
  ).toBeVisible()
  const reopened = await (await page.request.get(`/api/decks/${deckId}`)).json()
  expect(
    reopened.mainDeck.reduce((sum: number, card: { quantity: number }) => sum + card.quantity, 0),
  ).toBe(60)
  expect(reopened.sideboard).toHaveLength(1)
  expect(reopened.sideboard[0].quantity).toBe(2)
  await expect(open.getByRole('region', { name: 'Sideboard' })).toContainText('Negate')
  await page.goto('/play/game', { waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: 'Constructed', exact: true }).click()
  await chooseDeck(page, 'Opponent’s deck', 'Forest library renamed')
  await page.getByRole('button', { name: 'View deck: Opponent’s deck' }).click()
  const opponentDeck = page.getByRole('region', { name: 'Opponent’s deck' })
  await expect(opponentDeck.getByRole('region', { name: '1', exact: true })).toContainText('×4')
  await expect(opponentDeck.getByRole('region', { name: 'Lands' })).toContainText('×56')
  await expect(opponentDeck.getByRole('region', { name: 'Sideboard' })).toContainText('Negate')
  await page.screenshot({ path: testInfo.outputPath('forge-opponent-deck.png') })
  expect(retiredRequests).toEqual([])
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
  const act = async (name: string) => {
    await page.getByRole('button', { name: 'Deck actions' }).click()
    await page.getByRole('button', { name, exact: true }).click()
  }
  const heading = page
    .getByRole('region', { name: /^Your deck: / })
    .getByRole('heading')
    .first()
  const named = async () =>
    ((await (await page.request.get('/api/decks')).json()) as { name: string }[])
      .map((deck) => deck.name)
      .sort()
  await page.goto(`/decks/${id}`)

  // The name is the way to change it. Escape keeps the old one.
  const name = page.getByRole('textbox', { name: 'Deck name' })
  await heading.getByRole('button').click()
  await expect(name).toBeFocused()
  await name.fill('Other')
  await page.keyboard.press('Escape')
  await expect(heading).toHaveText('Elves')
  await act('Rename')
  await expect(name).toBeFocused()
  await name.fill('Elf army')
  await page.keyboard.press('Enter')
  await expect(heading).toHaveText('Elf army')
  await expect(heading.getByRole('button')).toBeFocused()
  await expect(page).toHaveURL(new RegExp(`/decks/${id}$`))
  expect(await named()).toEqual(['Elf army'])

  await act('Duplicate')
  await expect(heading).toHaveText('Elf army copy')
  await expect(heading.getByRole('button')).toBeFocused()
  await expect(page).not.toHaveURL(new RegExp(`/decks/${id}$`))
  expect(await named()).toEqual(['Elf army', 'Elf army copy'])

  await act('Delete')
  await expect(page.getByRole('status')).toContainText('Elf army copy is deleted.')
  await expect(page).toHaveURL(/\/decks$/)
  expect(await named()).toEqual(['Elf army'])
  await expect(page.getByRole('button', { name: 'Undo' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(heading).toHaveText('Elf army copy')
  await expect(heading.getByRole('button')).toBeFocused()
  await expect(page.getByRole('region', { name: 'Lands' })).toContainText('×98')
  expect(await named()).toEqual(['Elf army', 'Elf army copy'])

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
  await expect(page.getByRole('status')).toHaveText('Copied')
  await expect(page.locator('body')).toHaveAttribute('data-copied', /98 Forest/)

  // Play opens setup with the deck chosen, in its own format, ready-made decks too.
  const own = page.getByRole('group', { name: 'Your deck' }).getByRole('heading')
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await expect(own).toHaveText('Elf army copy')
  await expect(page.getByRole('button', { name: 'Start game', exact: true })).toBeEnabled()
  await page.goto('/decks')
  await page.getByRole('button', { name: 'Red Burn 60 cards' }).click()
  await act('Duplicate')
  await expect(heading).toHaveText('Red Burn copy')
  expect(await named()).toContain('Red Burn copy')
  // Undo outlives the way to another deck, taken before the server has answered.
  await page.route('**/api/decks/*', async (route) => {
    await opened
    await route.continue()
  })
  let open = () => {}
  const opened = new Promise<void>((resolve) => (open = resolve))
  await act('Delete')
  await page.getByRole('button', { name: 'Red Burn 60 cards' }).click()
  await expect(page.getByRole('region', { name: 'Ready-made deck: Red Burn' })).toBeVisible()
  // One change at a time: the menu says so instead of dropping the next one.
  await page.getByRole('button', { name: 'Deck actions' }).click()
  await expect(page.getByRole('button', { name: 'Duplicate', exact: true })).toBeDisabled()
  await expect(page.getByRole('button', { name: 'Copy as text' })).toBeEnabled()
  open()
  await expect(page.getByRole('button', { name: 'Duplicate', exact: true })).toBeEnabled()
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(heading).toHaveText('Red Burn copy')
  await page.unroute('**/api/decks/*')
  await page.getByRole('button', { name: 'Red Burn 60 cards' }).click()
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

// A player who looks at a deck and comes back must find the game as they set it up. The browser's
// own Back button and the pictures it asks for need a real page.
test('every way back from an open deck keeps the game as it was set up', async ({ page }) => {
  await stubCardArt(page)
  await page.goto('/play/game')
  await page.getByRole('button', { name: 'Krenko - Goblin Swarm 100 cards' }).click()
  await page.getByRole('combobox', { name: 'Commander table' }).selectOption('pod')
  await chooseDeck(page, 'Opponent 2’s deck', 'Cloud - Equipment')
  const seats = page.getByRole('complementary', { name: 'Next game' }).getByRole('heading')
  const chosen = await seats.allTextContents()
  const view = page.getByRole('button', { name: 'View deck: Opponent 2’s deck' })
  const deck = page.getByRole('region', { name: 'Opponent 2’s deck' })
  for (const back of [
    () => page.getByRole('button', { name: 'All decks' }).click(),
    () => page.keyboard.press('Escape'),
    () => page.goBack(),
  ]) {
    await view.click()
    // The first deck waits for the card index.
    await expect(deck.getByRole('region', { name: 'Commander' })).toContainText('Cloud', {
      timeout: 30_000,
    })
    // Only the uncovered card of a pile loads its picture.
    await expect(deck.locator('li:last-child img').first()).toBeAttached()
    await expect(deck.locator('li:not(:last-child) img')).toHaveCount(0)
    // From one seat's deck to another's is still one step from the setup.
    await page.getByRole('button', { name: 'View deck: Your deck' }).click()
    await expect(deck).toHaveCount(0)
    await expect(page.getByRole('region', { name: 'Your deck' })).toContainText('Krenko, Mob Boss')
    await back()
    await expect(page.getByRole('heading', { name: 'What are you playing?' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'View deck: Your deck' })).toBeFocused()
    await expect(seats).toHaveText(chosen)
    await expect(page).toHaveURL(/\/play\/game$/)
  }
  // The choice of another deck closes the same ways, and changes nothing.
  await page.getByRole('button', { name: 'Change: Opponent 2’s deck' }).click()
  await expect(page.getByRole('heading', { name: 'Choose a deck' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('button', { name: 'Change: Opponent 2’s deck' })).toBeFocused()
  await expect(seats).toHaveText(chosen)
})

test('an opponent plays any deck of the format, saved or ready-made', async ({ page }) => {
  // A new guest can choose an explicit matchup before creating a deck or account.
  await page.goto('/play/game')
  for (const [format, name, cards] of [
    ['Commander', 'Krenko - Goblin Swarm', 'Krenko, Mob Boss'],
    ['Constructed', 'Red Burn', 'Lightning Strike'],
  ] as const) {
    await page.getByRole('button', { name: format, exact: true }).click()
    await chooseDeck(page, 'Opponent’s deck', name)
    // Two decks to compare show their brackets under the seats before either is open.
    if (format === 'Commander') {
      await expect(
        page
          .getByRole('complementary', { name: 'Next game' })
          .getByRole('button', { name: /^Minimum bracket \d/ }),
      ).toHaveCount(2, { timeout: 90_000 })
    }
    await page.getByRole('button', { name: 'View deck: Opponent’s deck' }).click()
    const deck = page.getByRole('region', { name: 'Opponent’s deck' })
    await expect(deck).toContainText(cards)
    // Only a real worker loads the packaged combo lists that explain this minimum.
    if (format === 'Commander') {
      const help = deck.getByRole('button', { name: 'Minimum bracket 4' })
      await help.click({ timeout: 90_000 })
      const explanation = page.getByRole('dialog', { name: 'Commander brackets' })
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
    const opponent = page.getByRole('group', { name: 'Opponent’s deck' })
    await expect(opponent.getByRole('heading')).toHaveText(
      format === 'Constructed' ? 'Red Burn' : 'A random deck',
    )
    await opponent.getByRole('button', { name: /^(Choose|Change): / }).click()
    const tiles = page.getByRole('region', { name: 'Choose a deck: Opponent’s deck' })
    await expect(
      tiles.getByRole('button', { name: new RegExp(`^${compatible.name} `) }),
    ).toBeVisible()
    await expect(tiles).not.toContainText(incompatible.name)
    if (format === 'Constructed') {
      // A deck of the wrong size says so and cannot be chosen.
      await expect(tiles.getByRole('group', { name: /^Short fixture .*40\/60/ })).toBeVisible()
      await expect(tiles.getByRole('button', { name: /^Short fixture/ })).toHaveCount(0)
    }
    await page.keyboard.press('Escape')
    await expect(tiles).toHaveCount(0)
  }
  // A remembered deck is gone once it is deleted.
  await chooseDeck(page, 'Opponent’s deck', 'Commander fixture')
  const duel = page.getByRole('group', { name: 'Opponent’s deck' }).getByRole('heading')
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
  await page.getByRole('button', { name: 'View deck: Opponent’s deck' }).click()
  const edited = page.getByRole('region', { name: 'Opponent’s deck' })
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
  await page.getByRole('combobox', { name: 'Commander table' }).selectOption('pod')
  const opponents = page.getByRole('group', { name: /^Opponent \d’s deck$/ }).getByRole('heading')
  const before = await opponents.allTextContents()
  await chooseDeck(page, 'Opponent 2’s deck', 'Commander fixture 2')
  await page.getByRole('button', { name: 'View deck: Opponent 2’s deck' }).click()
  const saved = page.getByRole('region', { name: 'Opponent 2’s deck' })
  await expect(saved.getByRole('region', { name: 'Commander' })).toContainText('Ezuri')
  await expect(saved.getByRole('region', { name: 'Lands' })).toContainText('×99')
  await expect(saved.getByRole('button', { name: 'Minimum bracket 1' })).toBeVisible({
    timeout: 90_000,
  })
  await page.getByRole('button', { name: 'All decks' }).click()
  await expect(opponents).toHaveText([before[0]!, 'Commander fixture 2', before[2]!])
})

// The route's access, the bundled lists, the card index and the return from sign-in meet only in
// the browser: a break in any of them leaves a visitor without decks or without a way to add one.
test('a visitor without an account explores ready-made decks and signs in to add one', async ({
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
  const readyMade = page.getByRole('region', { name: 'Ready-made decks' })
  await expect(readyMade.getByRole('button')).toHaveCount(14)

  // Without the card index the decks still list; opening one asks for its details again.
  const burnColors = readyMade
    .getByRole('button', { name: 'Red Burn 60 cards' })
    .getByRole('img', { name: 'Colors: Red' })
  await expect(burnColors).toHaveCount(0)
  await page.unroute('**/card-index.json*')
  await readyMade.getByRole('button', { name: 'Green Stompy 60 cards' }).click()
  await expect(burnColors).toBeVisible()

  await page.getByRole('button', { name: 'Red', exact: true }).click()
  await expect(readyMade.getByRole('button', { name: 'Red Burn 60 cards' })).toBeVisible()
  await expect(readyMade.getByRole('button', { name: 'Green Stompy 60 cards' })).toHaveCount(0)
  await page.getByRole('textbox', { name: 'Search decks' }).fill('krenko')
  await expect(readyMade.getByRole('button')).toHaveCount(1)
  await readyMade.getByRole('button', { name: 'Krenko - Goblin Swarm 100 cards' }).click()

  const expectKrenko = async () => {
    await expect(page.getByRole('heading', { name: 'Krenko - Goblin Swarm' })).toBeVisible()
    const open = page.getByRole('region', { name: 'Ready-made deck: Krenko - Goblin Swarm' })
    await expect(open.getByRole('region', { name: 'Commander' })).toContainText('Krenko, Mob Boss')
    await expect(open).toContainText('100 cards')
    await expect(page.getByRole('button', { name: 'Edit', exact: true })).toHaveCount(0)
  }
  await expectKrenko()
  await page.getByRole('button', { name: 'Deck actions' }).click()
  await expect(page.getByRole('dialog', { name: 'Deck actions' }).getByRole('button')).toHaveText([
    'Copy as text',
    'Duplicate',
  ])
  await page.keyboard.press('Escape')
  await page.screenshot({ path: testInfo.outputPath('guest-ready-made-deck.png') })
  await page.reload()
  await expectKrenko()
  const deckUrl = page.url()
  await expect(page.getByRole('link', { name: 'Sign in', exact: true })).toHaveAttribute(
    'href',
    `/login?returnTo=${encodeURIComponent(new URL(deckUrl).pathname)}`,
  )

  await page.getByRole('button', { name: 'New', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Sign in to save decks.' })).toBeVisible()
  await page.getByRole('link', { name: 'Back', exact: true }).click()
  await expect(page).toHaveURL(/\/decks$/)
  await expect(readyMade.getByRole('button')).toHaveCount(14)
  await page.goto(deckUrl)
  await page.getByRole('button', { name: 'Import', exact: true }).click()
  expect(unexpectedRequests).toEqual([])
  await page.getByTestId('auth-email').fill(uniqueEmail('guest-decks'))
  await page.getByTestId('auth-start').click()
  await page.getByTestId('auth-code').fill('123456')
  await page.getByTestId('auth-verify').click()
  await expect(page).toHaveURL(deckUrl)
  await expectKrenko()
  await page.getByRole('button', { name: 'Import', exact: true }).click()

  // A session that ends under an open editor asks for sign-in, not silently the guest list.
  await page.getByRole('textbox', { name: 'Deck list', exact: true }).fill('60 Forest')
  await checkDeck(page)
  await page.getByRole('button', { name: 'Open in Editor', exact: true }).click()
  await page.context().clearCookies()
  await page.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Sign in to save decks.' })).toBeVisible()
})

// The pages Storybook has no story for; the catalogue's own run checks the board, draft and tables.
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
  await page.getByRole('button').filter({ has: blank }).first().click()
  await expect(page.getByRole('button', { name: 'Deck actions' })).toBeVisible()
  // The open deck's cards come after the pictures in the list.
  await expect(blank.nth(14)).toBeVisible()

  await page.goto('/play/game')
  await expect(blank.first()).toBeVisible()
  expect(asked).toEqual([])
})

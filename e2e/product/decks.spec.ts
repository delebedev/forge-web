import type { Request } from '@playwright/test'
import { checkDeck, expect } from '../support/gre-test'
import { test, readyForVideo, recordDemos } from '../support/demo-test'
import { cardArtRequests, hideCardArt, stubCardArt } from '../support/card-art'
import { signIn, uniqueEmail } from '../support/sign-in'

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
  await page.screenshot({ path: info.outputPath('imported-editor.png') })
  await expect(page.getByRole('button', { name: /^Sideboard \(/ })).toBeVisible()
  await page.getByRole('button', { name: /^Sideboard \(/ }).click()
  await page
    .getByRole('button', { name: 'Move one Grizzly Bears to main deck', exact: true })
    .click()
  await page.getByRole('button', { name: /^Main deck \(/ }).click()
  await page.getByRole('button', { name: 'Move one Forest to sideboard', exact: true }).click()
  await page.getByRole('button', { name: /^Sideboard \(/ }).click()
  await page.getByRole('button', { name: 'Remove one Island', exact: true }).click()
  await page.screenshot({ path: info.outputPath('edited-sideboard.png') })
  if (recordDemos) {
    await page.waitForTimeout(1000)
  }
  await page.getByRole('textbox', { name: 'Search cards', exact: true }).fill('Grizzly Bears')
  await page.getByRole('button', { name: /^Grizzly Bears/ }).click()
  await page.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('at most 4 copies')
  await expect(page.getByRole('textbox', { name: 'Deck name', exact: true })).toHaveValue(
    'Sideboard editing',
  )
  await page.screenshot({ path: info.outputPath('copy-limit-error.png') })
  if (recordDemos) {
    await page.waitForTimeout(1000)
  }
  await page.getByRole('button', { name: 'Remove one Grizzly Bears', exact: true }).click()
  await page.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Edit', exact: true })).toBeVisible()
  await page.reload()
  await page.getByRole('button', { name: 'Edit', exact: true }).click()
  await expect(
    page.getByRole('button', { name: 'Remove one Grizzly Bears', exact: true }),
  ).toContainText('x3')
  await expect(page.getByRole('button', { name: 'Remove one Forest', exact: true })).toContainText(
    'x9',
  )
  await page.getByRole('button', { name: /^Sideboard \(/ }).click()
  await expect(
    page.getByRole('button', { name: 'Remove one Grizzly Bears', exact: true }),
  ).toContainText('x1')
  await expect(page.getByRole('button', { name: 'Remove one Forest', exact: true })).toContainText(
    'x1',
  )
  await expect(page.getByRole('button', { name: 'Remove one Island', exact: true })).toContainText(
    'x1',
  )
  await page.screenshot({ path: info.outputPath('reopened-sideboard.png') })
  if (recordDemos) {
    await page.waitForTimeout(1000)
  }
})

test('deck library import, editing and selection retain their controls at laptop size', async ({
  page,
}, testInfo) => {
  // Import validation and the post-reload save each start the browser engine cold,
  // which takes 20-30 seconds apiece on a CI runner.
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
  await expect(page.getByText('56', { exact: true })).toBeVisible()
  await expect(page.getByText('1.0', { exact: true })).toBeVisible()
  await expect(page.getByText('Negate', { exact: true })).toBeVisible()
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
  await expect(page.getByRole('button', { name: /Llanowar Elves/ }).first()).toBeVisible({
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
  // After the reload, the save's legality check starts the browser engine cold.
  await expect(page.getByRole('button', { name: 'Edit', exact: true })).toBeVisible({
    timeout: 60_000,
  })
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
  await expect(page.getByText('Negate', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Confirm Delete', exact: true })).toBeInViewport()
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  await page.goto('/play/game', { waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: 'Constructed', exact: true }).click()
  await page.getByRole('combobox', { name: 'AI opponent' }).selectOption('pick')
  await page.getByRole('combobox', { name: 'Opponent deck', exact: true }).focus()
  await page.getByRole('combobox', { name: 'Opponent deck', exact: true }).selectOption('library')
  const picker = page.getByRole('dialog', { name: 'Choose a Deck' })
  await picker.getByRole('button', { name: 'Forest library renamed 60 cards', exact: true }).click()
  await expect(
    picker.getByRole('button', { name: 'Select This Deck', exact: true }),
  ).toBeInViewport()
  await page.keyboard.press('Escape')
  await expect(picker).toHaveCount(0)
  await expect(page.getByRole('combobox', { name: 'Opponent deck', exact: true })).toBeFocused()
  await page.getByRole('combobox', { name: 'Opponent deck', exact: true }).selectOption('library')
  await picker.getByRole('button', { name: 'Forest library renamed 60 cards', exact: true }).click()
  await picker.getByRole('button', { name: 'Select This Deck', exact: true }).click()
  await expect(picker).toHaveCount(0)
  await expect(
    page.getByRole('combobox', { name: 'Opponent deck', exact: true }).locator('option:checked'),
  ).toHaveText('Forest library renamed')
  await page.getByRole('button', { name: 'View deck: Opponent’s deck' }).click()
  const opponentDeck = page.getByRole('region', { name: 'Opponent’s deck' })
  await expect(opponentDeck.getByRole('region', { name: '1', exact: true })).toContainText('×4')
  await expect(opponentDeck.getByRole('region', { name: 'Lands' })).toContainText('×56')
  await expect(opponentDeck.getByRole('region', { name: 'Sideboard' })).toContainText('Negate')
  await page.screenshot({ path: testInfo.outputPath('forge-opponent-deck.png') })
  expect(retiredRequests).toEqual([])

  await page.goto(`/decks/${deckId}`)
  await page.getByRole('button', { name: 'Delete', exact: true }).click()
  await page.getByRole('button', { name: 'Confirm Delete', exact: true }).click()
  await expect(page).toHaveURL(/\/decks$/)
  await expect(page.getByText('14 decks', { exact: true })).toBeVisible()
  expect((await page.request.get(`/api/decks/${deckId}`)).status()).toBe(404)
})

// A player who looks at a deck and comes back must find the game as they set it up. The browser's
// own Back button and the pictures it asks for need a real page.
test('every way back from an open deck keeps the game as it was set up', async ({ page }) => {
  await stubCardArt(page)
  await page.goto('/play/game')
  await page.getByRole('button', { name: 'Krenko - Goblin Swarm 100 cards' }).click()
  await page.getByRole('combobox', { name: 'Commander table' }).selectOption('pod')
  const opponent = page.getByRole('combobox', { name: 'Opponent 2' })
  await opponent.selectOption({ label: 'Cloud, Ex-SOLDIER' })
  const chosen = await page.locator('option:checked').allTextContents()
  const view = page.getByRole('button', { name: 'View deck: Opponent 2’s deck' })
  const deck = page.getByRole('region', { name: 'Opponent 2’s deck' })
  for (const back of [
    () => page.getByRole('button', { name: 'All decks' }).click(),
    () => page.keyboard.press('Escape'),
    () => page.goBack(),
  ]) {
    await view.click()
    await expect(deck.getByRole('region', { name: 'Commander' })).toContainText('Cloud')
    // Only the uncovered card of a pile loads its picture.
    await expect(deck.locator('li:last-child img').first()).toBeAttached()
    await expect(deck.locator('li:not(:last-child) img')).toHaveCount(0)
    // From one seat's deck to another's is still one step from the setup.
    // Another choice for the open seat shows its deck and leaves the focus where it was.
    await opponent.selectOption({ label: 'Giada, Font of Hope' })
    await opponent.focus()
    await opponent.selectOption({ label: 'Cloud, Ex-SOLDIER' })
    await expect(deck.getByRole('region', { name: 'Commander' })).toContainText('Cloud')
    await expect(opponent).toBeFocused()
    await page.getByRole('button', { name: 'View deck: Your deck' }).click()
    await expect(deck).toHaveCount(0)
    await expect(page.getByRole('region', { name: 'Your deck' })).toContainText('Krenko, Mob Boss')
    await back()
    await expect(page.getByRole('heading', { name: 'What are you playing?' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'View deck: Your deck' })).toBeFocused()
    expect(await page.locator('option:checked').allTextContents()).toEqual(chosen)
    await expect(page).toHaveURL(/\/play\/game$/)
  }
})

test('opponent picker excludes incompatible decks and guards stale details in both formats', async ({
  page,
}) => {
  // A new guest can choose an explicit matchup before creating a deck or account.
  await page.goto('/play/game')
  for (const [format, name, cards] of [
    ['Commander', 'Krenko - Goblin Swarm', 'Krenko, Mob Boss'],
    ['Constructed', 'Red Burn', 'Lightning Strike'],
  ] as const) {
    await page.getByRole('button', { name: format, exact: true }).click()
    await page.getByRole('combobox', { name: 'AI opponent' }).selectOption('pick')
    const opponent = page.getByRole('combobox', { name: 'Opponent deck', exact: true })
    await expect(opponent.locator('option[value="library"]')).toHaveCount(0)
    await opponent.selectOption({ label: name })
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
    await page.getByRole('combobox', { name: 'AI opponent' }).selectOption('pick')
    await page.getByRole('combobox', { name: 'Opponent deck', exact: true }).selectOption('library')
    const picker = page.getByRole('dialog', { name: 'Choose a Deck' })
    const compatibleRow = picker.getByRole('button', { name: new RegExp(`^${compatible.name} `) })
    await expect(compatibleRow).toBeVisible()
    await expect(
      picker.getByRole('button', { name: new RegExp(`^${incompatible.name} `) }),
    ).toHaveCount(0)
    // A shared library detail can change independently of the picker list.
    const staleDetailId = await page.evaluate(async (id) => {
      const modulePath = '/src/features/decks/decks-store.ts'
      const { decksStore } = await import(modulePath)
      await decksStore.fetchDeckDetail(id)
      return decksStore.snapshot().selectedDeck?.id
    }, incompatible.id)
    expect(staleDetailId).toBe(incompatible.id)
    await expect(picker.getByRole('heading', { name: incompatible.name, exact: true })).toHaveCount(
      0,
    )
    await expect(picker.getByRole('button', { name: 'Select This Deck', exact: true })).toHaveCount(
      0,
    )
    await compatibleRow.click()
    await expect(
      picker.getByRole('button', { name: 'Select This Deck', exact: true }),
    ).toBeEnabled()
    await page.keyboard.press('Escape')
    await expect(picker).toHaveCount(0)
  }
  // A saved pick belongs to the seat that opened the shared library, even after the duel picker was used.
  await page.getByRole('combobox', { name: 'Commander table' }).selectOption('pod')
  const lineup = page.getByRole('group', { name: 'Opposing commanders' })
  const before = await lineup.locator('option:checked').allTextContents()
  await lineup.getByRole('combobox', { name: 'Opponent 2' }).selectOption('library')
  const library = page.getByRole('dialog', { name: 'Choose a Deck' })
  await library.getByRole('button', { name: /^Commander fixture / }).click()
  await library.getByRole('button', { name: 'Select This Deck' }).click()
  await expect(lineup.getByText('Saved · Commander fixture')).toBeVisible()
  await lineup.getByRole('button', { name: 'View deck: Opponent 2’s deck' }).click()
  const saved = page.getByRole('region', { name: 'Opponent 2’s deck' })
  await expect(saved.getByRole('region', { name: 'Commander' })).toContainText('Ezuri')
  await expect(saved.getByRole('region', { name: 'Lands' })).toContainText('×99')
  await expect(saved.getByRole('button', { name: 'Minimum bracket 1' })).toBeVisible({
    timeout: 90_000,
  })
  await page.getByRole('button', { name: 'All decks' }).click()
  await expect(lineup.locator('option:checked')).toHaveText([
    before[0]!,
    'Ezuri, Renegade Leader',
    before[2]!,
  ])

  // An error about one format's deck goes away with the format.
  await page.getByRole('button', { name: 'Constructed', exact: true }).click()
  await page.getByRole('combobox', { name: 'AI opponent' }).selectOption('pick')
  await page.getByRole('combobox', { name: 'Opponent deck', exact: true }).selectOption('library')
  const picker = page.getByRole('dialog', { name: 'Choose a Deck' })
  await picker.getByRole('button', { name: /^Short fixture / }).click()
  await picker.getByRole('button', { name: 'Select This Deck', exact: true }).click()
  const sizeError = page.getByText('Short fixture can’t be played yet: 40/60 cards')
  await expect(sizeError).toBeVisible()
  await page.getByRole('button', { name: 'Commander', exact: true }).click()
  await expect(sizeError).toHaveCount(0)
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
    await expect(page.getByText('Commanders', { exact: true })).toBeVisible()
    await expect(page.getByText('Krenko, Mob Boss', { exact: true })).toBeVisible()
    // Every listed copy counts: a cover-only or partly loaded list falls short of 100.
    const quantities = await page.getByText(/^\d+x$/).allTextContents()
    expect(quantities.reduce((sum, text) => sum + parseInt(text), 0)).toBe(100)
    await expect(page.getByText('Others', { exact: true })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Edit', exact: true })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Delete', exact: true })).toHaveCount(0)
  }
  await expectKrenko()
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
  await expect(page.getByRole('button', { name: 'Copy Decklist' })).toBeVisible()
  await expect(blank).toHaveCount(15)

  await page.goto('/play/game')
  await expect(blank.first()).toBeVisible()
  expect(asked).toEqual([])
})

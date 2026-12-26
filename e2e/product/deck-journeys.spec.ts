/**
 * A player's ways through the one deck screen, at tablet size. Each needs the
 * engine that reads and checks lists, the storage that keeps decks and the page between them.
 */
import type { Page } from '@playwright/test'
import { expect, test } from '../support/gre-test'
import { stubCardArt } from '../support/card-art'
import { chooseDeck } from '../support/choose-deck'
import { signIn } from '../support/sign-in'

const COMMANDER = 'Commander\n1 Ezuri, Renegade Leader\n\nDeck\n1 Llanowar Elves\n98 Forest'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const screen = (page: Page, name: string) => page.getByRole('region', { name, exact: true })
const pile = (page: Page, name: string) => page.getByRole('region', { name, exact: true })
const column = (page: Page) => page.getByRole('complementary', { name: 'Add cards' })
const inColumn = (page: Page, name: string) =>
  column(page).getByRole('button', { name: new RegExp(`^${name}`) })
const count = (page: Page, text: string) =>
  expect(page.locator('[data-deck-screen] header').first()).toContainText(text)

/** Opens the paste box, pastes [list] and waits for what it says or opens. */
async function paste(page: Page, list: string): Promise<void> {
  await button(page, 'Import deck').click()
  await page.getByRole('textbox', { name: 'Paste your deck list' }).fill(list)
  await button(page, 'Open').click()
}

async function opened(page: Page, name: string): Promise<void> {
  // The first list waits for the browser engine's cold start.
  await expect(screen(page, name)).toBeVisible({ timeout: 60_000 })
}

async function reachesTheGame(page: Page): Promise<void> {
  await button(page, 'Start game').click()
  await expect(page.getByRole('region', { name: 'Battlefield', exact: true })).toBeVisible({
    timeout: 60_000,
  })
}

test.use({ viewport: { width: 1180, height: 740 }, actionTimeout: 10_000 })
test.beforeEach(async ({ page }) => {
  test.setTimeout(150_000)
  await stubCardArt(page)
})

test('journey 1: a clean list is pasted, played and reaches the game', async ({ page }) => {
  await page.goto('/decks')
  await paste(page, COMMANDER)
  await opened(page, 'Ezuri, Renegade Leader')
  await count(page, '100/100')
  await button(page, 'Play').click()
  await expect(page.getByRole('group', { name: 'Your deck' }).getByRole('heading')).toHaveText(
    'Ezuri, Renegade Leader',
  )
  await reachesTheGame(page)
})

test('journey 2: everything wrong with a list is settled on the screen', async ({ page }) => {
  await page.goto('/decks')
  await paste(
    page,
    '1 Llanowar Elfs\n1 Thrasios, Triton Hero\n1 Tymna the Weaver\n' +
      '1 Definitely Not A Card\n1 Lightning Bolt\n95 Forest',
  )
  await opened(page, 'Imported Commander deck')
  await expect(column(page)).toContainText('You had “Llanowar Elfs”')
  await expect(button(page, 'Play')).toBeDisabled()
  await inColumn(page, 'Choose Thrasios').click()
  await expect(column(page)).toContainText('Second commander?')
  await inColumn(page, 'Choose Tymna').click()
  await expect(column(page)).toContainText('Not in Thrasios and Tymna the Weaver’s colors')
  await button(page, 'Leave out Definitely Not A Card').click()
  await inColumn(page, 'Take out Lightning Bolt').click()
  await count(page, '98/100')
  await inColumn(page, 'Fill with lands').click()
  await count(page, '100/100')
  await button(page, 'Play').click()
  await expect(button(page, 'Start game')).toBeEnabled()
})

test('journey 3: a link says what to copy, then the real list opens', async ({ page }) => {
  await page.goto('/decks')
  await paste(page, 'https://www.moxfield.com/decks/abc123')
  await expect(page.getByRole('alert')).toContainText('That is a link.')
  await page.keyboard.press('Escape')
  await paste(
    page,
    '4 Llanowar Elves (FDN) 227\n56 Forest (FDN) 280 *F*\n\nSIDEBOARD:\n2 Negate (FDN) 710',
  )
  await opened(page, 'Imported deck')
  await count(page, '60 cards')
  await expect(pile(page, 'Sideboard')).toContainText('Negate')
  await expect(pile(page, 'Lands')).toContainText('×56')
})

for (const account of [false, true]) {
  test(`journey 4: swapped cards are there on return, ${account ? 'signed in' : 'signed out'}`, async ({
    page,
  }) => {
    if (account) {
      await signIn(page, 'journey-swap')
    }
    await page.goto('/decks')
    await paste(page, COMMANDER)
    await opened(page, 'Ezuri, Renegade Leader')
    await button(page, 'Add cards').click()
    await page.getByRole('button', { name: /^Take out Llanowar Elves/ }).click()
    await page.getByRole('button', { name: /^Take out Forest/ }).click()
    await page.getByRole('textbox', { name: 'Card name' }).fill('Elvish Mystic')
    await inColumn(page, 'Add Elvish Mystic').click()
    await page.getByRole('textbox', { name: 'Card name' }).fill('')
    await inColumn(page, 'Add Forest').click()
    await button(page, '← Decks').click()
    await expect(screen(page, 'Ezuri, Renegade Leader')).toHaveCount(0)
    const tile = button(page, 'Ezuri, Renegade Leader 100 cards')
    await tile.click()
    const check = async () => {
      await expect(screen(page, 'Ezuri, Renegade Leader')).toContainText('saved')
      await expect(
        page.locator('[data-deck-screen]').getByRole('button', { name: /^Elvish Mystic/ }),
      ).toBeVisible()
      await expect(
        page.locator('[data-deck-screen]').getByRole('button', { name: /^Llanowar Elves/ }),
      ).toHaveCount(0)
      await count(page, '100/100')
    }
    await check()
    await page.reload()
    await check()
  })
}

test('journey 5: an unfinished deck waits and is finished later', async ({ page }) => {
  await page.goto('/decks')
  await paste(page, '42 Forest')
  await opened(page, 'Imported deck')
  await count(page, '42/60')
  await expect(button(page, 'Play')).toBeDisabled()
  await button(page, '← Decks').click()
  await page.reload()
  const tile = button(page, 'Imported deck 42 cards')
  await expect(tile).toContainText('42/60 cards')
  await tile.click()
  await button(page, 'Add cards').click()
  await inColumn(page, 'Fill with lands').click()
  await count(page, '60 cards')
  // Play waits for the engine to read the deck, and the reload made it start again.
  await expect(button(page, 'Play')).toBeEnabled({ timeout: 60_000 })
  await button(page, '← Decks').click()
  await expect(button(page, 'Imported deck 60 cards')).toBeVisible()
})

test('journey 6: a sealed pool is built into a deck', async ({ page }) => {
  await page.goto('/play/limited?mode=sealed')
  await button(page, 'Open Packs').click()
  await expect(screen(page, 'Sealed deck')).toBeVisible({ timeout: 60_000 })
  const spell = column(page)
    .getByRole('button', { name: /^Add (?!Plains|Island|Swamp|Mountain|Forest)/ })
    .first()
  await spell.click()
  await count(page, '1/40')
  await page
    .locator('[data-deck-screen]')
    .getByRole('button', { name: /^Take out / })
    .first()
    .click()
  await count(page, '0/40')
  await inColumn(page, 'Fill with lands').click()
  await count(page, '40 cards')
  await expect(button(page, 'Play')).toBeEnabled({ timeout: 60_000 })
})

// The browser's own Back button and the pictures it asks for need a real page.
test('journey 7: a computer opponent’s deck opens from Play and returns', async ({ page }) => {
  await page.goto('/play/game')
  await page.getByRole('button', { name: 'Krenko - Goblin Swarm 100 cards' }).click()
  await button(page, 'Four players').click()
  await chooseDeck(page, 'Opponent 2', 'Cloud - Equipment')
  const seats = page.getByRole('complementary', { name: 'Next game' }).getByRole('heading')
  const chosen = await seats.allTextContents()
  const view = button(page, 'View deck: Opponent 2')
  const deck = screen(page, 'Cloud - Equipment')
  for (const back of [
    () => button(page, '← Play').click(),
    () => page.keyboard.press('Escape'),
    () => page.goBack(),
  ]) {
    await view.click()
    // The first deck waits for the card index.
    await expect(pile(page, 'Commander')).toContainText('Cloud', { timeout: 30_000 })
    // Only the uncovered card of a pile loads its picture.
    await expect(deck.locator('li:last-child img').first()).toBeAttached()
    await expect(deck.locator('li:not(:last-child):not([aria-label]) img')).toHaveCount(0)
    await back()
    await expect(deck).toHaveCount(0)
    await expect(page.getByRole('region', { name: 'Choose your deck' })).toBeVisible()
    await expect(view).toBeFocused()
    await expect(seats).toHaveText(chosen)
    await expect(page).toHaveURL(/\/play\/game$/)
  }
  // The choice of another deck closes the same ways, and changes nothing.
  await button(page, 'Change: Opponent 2').click()
  await expect(page.getByRole('region', { name: 'Choose a deck: Opponent 2' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(button(page, 'Change: Opponent 2')).toBeFocused()
  await expect(seats).toHaveText(chosen)
})

test('a full Commander deck and Play fit a desktop window', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const overflow = () =>
    page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  await page.goto('/decks')
  await button(page, 'Atraxa - Counter Growth 100 cards').click()
  await button(page, 'Copy to my decks').click()
  // Play waits for the engine's first start to read the deck.
  await expect(button(page, 'Play')).toBeEnabled({ timeout: 60_000 })
  await count(page, '100/100')
  await expect(page.locator('[data-deck-screen] [data-column]')).toHaveCount(7)
  expect(await overflow()).toBe(0)
  await button(page, 'Play').click()
  await expect(button(page, 'Start game')).toBeInViewport({ ratio: 1 })
  expect(await overflow()).toBe(0)
})

import type { Page } from '@playwright/test'
import { stubCardArt } from '../support/card-art'
import { expect, test } from '../support/gre-test'
import { signInWithCode, uniqueEmail } from '../support/sign-in'

const DECK_NAME = 'Ezuri, Renegade Leader'
const LIST = `Commander\n1 ${DECK_NAME}\n\nDeck\n1 Llanowar Elves\n98 Forest`

async function login(page: Page, email: string): Promise<void> {
  await page.goto('/login')
  await signInWithCode(page, email, '123456')
}

// A second browser session must get the imported deck from the account and deal it into a real game.
test('an imported deck survives a fresh sign-in and starts a match', async ({
  page,
  browser,
  baseURL,
}) => {
  test.setTimeout(300_000)
  const email = uniqueEmail('deck-journey')
  await login(page, email)
  await page.goto('/playtest')
  const field = page.getByRole('textbox', { name: 'Deck list' })
  const saved = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === '/api/decks' && response.request().method() === 'POST',
    { timeout: 120_000 },
  )
  await field.evaluate((input, list) => {
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/plain', list)
    input.dispatchEvent(
      new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }),
    )
  }, LIST)
  const { id: deckId } = await (await saved).json()
  expect(deckId).toBeTruthy()
  await expect(page.getByRole('region', { name: DECK_NAME, exact: true })).toContainText(
    'Commander · saved',
    { timeout: 120_000 },
  )

  await page.getByRole('button', { name: '← Playtest' }).click()
  await expect(field).toHaveValue(LIST)
  await page.getByRole('button', { name: 'Review deck' }).click()
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await expect(page).toHaveURL(/\/play\/game\?players=4$/, { timeout: 90_000 })
  await expect(page.getByRole('group', { name: 'Your deck' }).getByRole('heading')).toHaveText(
    DECK_NAME,
  )

  const fresh = await browser.newContext({ baseURL })
  try {
    const reopened = await fresh.newPage()
    await stubCardArt(reopened)
    await login(reopened, email)
    await reopened.goto('/decks')
    await reopened.getByRole('button', { name: `${DECK_NAME} 100 cards`, exact: true }).click()
    const deck = reopened.getByRole('region', { name: DECK_NAME, exact: true })
    await expect(deck.getByRole('button', { name: /^Llanowar Elves/ })).toBeVisible()
    // Play accepts the press immediately. The fresh browser can still be starting the engine.
    const play = deck.getByRole('button', { name: 'Play', exact: true })
    await expect(play).toBeEnabled()
    await play.click()
    await expect(
      reopened.getByRole('group', { name: 'Your deck' }).getByRole('heading'),
    ).toHaveText(DECK_NAME, { timeout: 90_000 })
    await reopened.getByRole('button', { name: 'Start game', exact: true }).click()
    await expect(reopened).toHaveURL(/\/match\/commander$/)
    await reopened
      .getByRole('button', { name: 'Keep hand', exact: true })
      .click({ timeout: 120_000 })
    await reopened.getByRole('button', { name: /^Your zones/ }).click()
    await expect(
      reopened.locator(`[data-zone="command"][data-owner="self"] [data-card="${DECK_NAME}"]`),
    ).toBeVisible()
    expect(
      await reopened.evaluate(
        () => JSON.parse(sessionStorage.getItem('forge:gre:lastMatchConfig') ?? '{}').deckId,
      ),
    ).toBe(deckId)
  } finally {
    await fresh.close()
  }

  // The first browser still has this account deck selected in setup.
  await page.getByRole('button', { name: 'View deck: Your deck' }).click()
  await page.getByRole('button', { name: `${DECK_NAME}: deck actions` }).click()
  await page.getByText('Delete', { exact: true }).click()
  await expect(page.getByRole('button', { name: '← Play', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Start game', exact: true })).toBeVisible()
})

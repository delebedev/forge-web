import { ActionType } from '../../client/src/engine/generated/gre'
import { constructedDeckInfo } from '../../content/decks/constructed/inventory'
import { pageAnswer } from '../../tools/browser-driver/page-answer'
import { pinSeed } from '../support/engine-match'
import { clickVisibleCard } from '../support/gre-acceptance'
import { expect, test } from '../support/gre-test'

test('the Constructed picker offers challenge decks to either seat without changing the default', async ({
  page,
}) => {
  await page.goto('/play/game?format=constructed')
  const mine = page.getByRole('group', { name: 'Your deck', exact: true })
  const opponent = page.getByRole('group', { name: 'Opponent', exact: true })
  await expect(mine.getByRole('heading')).toHaveText('Green Stompy')
  const [first, second] = constructedDeckInfo
  const playerTile = page.getByRole('button', { name: `${first!.name} 60 cards`, exact: true })
  await playerTile.click()
  await expect(mine.getByRole('heading')).toHaveText(first!.name)
  await opponent.getByRole('button', { name: 'Choose: Opponent', exact: true }).click()
  const picker = page.getByRole('region', { name: 'Choose a deck: Opponent' })
  await expect(picker.getByRole('heading', { name: 'Challenge decks' })).toBeVisible()
  await picker.getByRole('button', { name: `${second!.name} 60 cards`, exact: true }).click()
  await expect(opponent.getByRole('heading')).toHaveText(second!.name)
  await expect(mine.getByRole('heading')).toHaveText(first!.name)
})

// Only a live browser can show that a guest's first game takes a move and returns to Play.
test('a guest starts with a starter deck, plays a land, and returns to Play', async ({ page }) => {
  test.setTimeout(180_000)
  await pinSeed(page, 42)
  await page.goto('/')
  await page.getByRole('link', { name: 'Play a game', exact: true }).click()
  const decks = page.getByRole('region', { name: 'Choose your deck' })
  await page.getByRole('button', { name: 'Constructed', exact: true }).click()
  await decks.getByRole('button', { name: 'Green Stompy 60 cards', exact: true }).click()
  await page.getByRole('button', { name: 'Start game', exact: true }).click()
  await expect(page).toHaveURL(/\/match\/constructed$/)
  await page.getByRole('button', { name: 'Keep hand', exact: true }).click({ timeout: 120_000 })
  const opponentId = await page.evaluate(() =>
    localStorage.getItem('forge:constructed:previousOpponent'),
  )
  expect(opponentId).toMatch(/^precon:/)
  expect(constructedDeckInfo.map(({ name }) => `precon:${name}`)).not.toContain(opponentId!)

  const land = page
    .locator(`[data-zone="hand"][data-owner="self"] [data-action-types~="${ActionType.Play}"]`)
    .first()
  await expect(land).toBeVisible({ timeout: 30_000 })
  const name = await land.getAttribute('data-card')
  const lands = page.getByRole('region', { name: 'Your lands', exact: true })
  await expect(lands.locator('[data-card]')).toHaveCount(0)
  await clickVisibleCard(land)
  await expect(lands.locator(`[data-card=${JSON.stringify(name)}]`)).toBeVisible()

  // The solo board's End Match leaves the game without a terminal result.
  expect(await pageAnswer(page, () => ({ answer: window.__greActWait('concede') }))).toMatchObject({
    ok: true,
  })
  const result = page.getByRole('dialog', { name: 'Defeat', exact: true })
  await result.getByRole('button', { name: 'Back to Play', exact: true }).click()
  await expect(page).toHaveURL(/\/play\/game$/)
  await expect(decks).toBeVisible()
  expect(await (await page.request.get('/api/auth/me')).json()).toMatchObject({ playerId: null })
})

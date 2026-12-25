import { expect, type Page } from '@playwright/test'

/** Chooses what a seat plays, in the tiles that open in the page. */
export async function chooseDeck(page: Page, owner: string, deck: string): Promise<void> {
  await page.getByRole('button', { name: new RegExp(`^(Choose|Change): ${owner}`) }).click()
  const tiles = page.getByRole('region', { name: `Choose a deck: ${owner}` })
  await tiles.getByRole('button', { name: new RegExp(`^${deck}`) }).click()
  await expect(tiles).toHaveCount(0)
}

/** The computer plays the same list as the player. */
export const mirrorDeck = (page: Page) =>
  chooseDeck(page, 'Opponent’s deck', 'The same deck as yours')

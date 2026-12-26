import { expect, type Page } from '@playwright/test'
import type { DeckView } from '../../server/contract/wire-schemas'

export function localStart(page: Page) {
  return page.getByRole('button', { name: 'Start game', exact: true })
}

/** Saves a Krenko list under the ready-made deck's name, like the copies older accounts keep. */
export async function saveKrenko(page: Page, playerId: string, mainDeck: DeckView['mainDeck']) {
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

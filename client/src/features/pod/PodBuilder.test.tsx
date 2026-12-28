import { expect, test } from 'bun:test'
import { webDraftCard } from '@shared/cards/catalog'
import { podTableDeck, restorePodDeck } from './pod-deck'

const pool = ['Shock', 'Shock', 'Island', 'Island', 'Island'].map(webDraftCard)
const tableDeck = {
  name: 'Draft deck',
  list: '[Deck]\n1 Shock\n39 Island\n[Sideboard]\n1 Shock\n2 Island',
}

test('uses the table list format and enforces a 40-card minimum in the main deck', () => {
  const islands = Array<string>(39).fill('Island')
  expect(podTableDeck(tableDeck.name, islands, ['Shock'])).toBeUndefined()
  expect(
    podTableDeck(tableDeck.name, ['Shock', ...islands], ['Shock', 'Island', 'Island']),
  ).toEqual(tableDeck)
})

test('reopens each section exactly, including both drafted and added basic land copies', () => {
  const saved = restorePodDeck(tableDeck, pool)
  expect(saved?.cards.map(({ name, quantity }) => [name, quantity])).toEqual([
    ['Shock', 1],
    ['Island', 39],
  ])
  expect(saved?.sideboard.map(({ name, quantity }) => [name, quantity])).toEqual([
    ['Shock', 1],
    ['Island', 2],
  ])
  expect(
    restorePodDeck({ ...tableDeck, list: '[Deck]\n40 Mountain' }, pool)?.cards[0],
  ).toMatchObject({
    name: 'Mountain',
    quantity: 40,
  })
})

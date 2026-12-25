import { expect, test } from 'bun:test'
import type { ParseDecklistResponse } from '@shared/api/contracts'
import { pastedDeckId } from '@shared/cards/pasted-deck-id'
import { pastedDeck } from './pasted-deck'

test('a pasted deck is identified by its cards; its name stays out of the id', () => {
  const list = {
    commandZone: [],
    mainboard: [{ quantity: 60, card: { name: 'Forest', colors: [], types: ['Land'] } }],
    sideboard: [],
    errors: [],
  } as unknown as ParseDecklistResponse
  const deck = pastedDeck('My secret brew', list)
  expect(deck.name).toBe('My secret brew')
  expect(deck.id).toBe(pastedDeckId(deck.content!))
  expect(deck.id).toMatch(/^pasted:[0-9a-f]{16}$/)
  expect(pastedDeck('Another name', list).id).toBe(deck.id)
})

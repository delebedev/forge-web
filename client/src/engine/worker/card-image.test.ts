import { expect, test } from 'bun:test'
import { cardImage } from './card-image'

test('a card gets the picture of its own kind: a token never shows the card of the same name', () => {
  const images = { '0:goblin': ['card'], '1:goblin': ['token'], '0:tomb': ['dungeon'] }
  expect(cardImage(images, { name: 'Goblin ' })).toBe('card')
  expect(cardImage(images, { name: 'Goblin Token', isToken: true })).toBe('token')
  expect(cardImage(images, { name: 'Tomb', types: 'Dungeon', isToken: true })).toBe('dungeon')
  expect(cardImage(images, { name: 'Unknown' })).toBeNull()
})

import { expect, test } from 'bun:test'
import { cardImage } from './card-image'

test('a token gets the picture of its script, never of a card or another token of that name', () => {
  const images = {
    '0:goblin': ['card'],
    '1:goblin': ['newest token'],
    'token:r_1_1_goblin': ['red goblin'],
  }
  expect(cardImage(images, { name: 'Goblin ' })).toBe('card')
  expect(cardImage(images, { name: 'Goblin', tokenScript: 'r_1_1_goblin' })).toBe('red goblin')
  expect(cardImage(images, { name: 'Goblin', tokenScript: 'unprinted' })).toBeNull()
  expect(cardImage(images, { name: 'Unknown' })).toBeNull()
})

import { expect, test } from 'bun:test'
import { cardImage, type CardImages } from './card-image'

test('a token gets the picture of its script, never of a card or another token of that name', () => {
  const images: CardImages = {
    '0:goblin': ['card', null],
    '1:goblin': ['newest token', null],
    'token:r_1_1_goblin': ['red goblin', null],
    'artist:token:r_1_1_goblin': ['Painter', null],
  }
  expect(cardImage(images, { name: 'Goblin ' }).imageUrl).toBe('card')
  expect(cardImage(images, { name: 'Goblin', tokenScript: 'r_1_1_goblin' })).toEqual({
    imageUrl: 'red goblin',
    artist: 'Painter',
  })
  expect(cardImage(images, { name: 'Goblin', tokenScript: 'unprinted' }).imageUrl).toBeNull()
  expect(cardImage(images, { name: 'Unknown' }).imageUrl).toBeNull()
})

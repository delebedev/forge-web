import { expect, test } from 'bun:test'
import { catalogArtwork, cardImage, type CardImages } from './card-artwork'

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

test('full prints and engine illustrations use different names for rebalanced cards', () => {
  const images: CardImages = {
    '0:a-card': ['original.jpg', null],
    'artist:0:a-card': ['Painter', null],
  }
  expect(catalogArtwork(images, 'A-Card')).toBeUndefined()
  expect(cardImage(images, { name: 'A-Card' })).toEqual({
    imageUrl: 'original.jpg',
    artist: 'Painter',
  })
})

test('an absent reverse image falls back to the front credit, an uncredited reverse does not', () => {
  const images: CardImages = {
    '0:single': ['front', null],
    'artist:0:single': ['Front', null],
    '0:double': ['front', 'back'],
    'artist:0:double': ['Front', null],
  }
  expect(catalogArtwork(images, 'Single', true)).toEqual({ imageUrl: 'front', artist: 'Front' })
  expect(catalogArtwork(images, 'Double', true)).toEqual({ imageUrl: 'back', artist: undefined })
})

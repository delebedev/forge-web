import { expect, test } from 'bun:test'
import { catalogArtwork, cardImage, printedFace, type CardImages } from './card-artwork'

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

test('worker artwork pairs each printing face with its own credit and leaves tokens alone', () => {
  const images: CardImages = {
    'p:ABC:01a': ['Day // Night', '8|01234567-1234-4321-bbbb-123456789abc|Sun|Moon'],
    '0:day': ['default', null],
    'token:t': ['token', null],
  }
  const card = { name: 'Day', setCode: 'ABC', collectorNumber: '01a' }
  expect(cardImage(images, card)).toEqual({
    imageUrl: 'https://cards.scryfall.io/normal/front/0/1/01234567-1234-4321-bbbb-123456789abc.jpg',
    artist: 'Sun',
  })
  expect(cardImage(images, { ...card, name: 'Night' })).toEqual({
    imageUrl: 'https://cards.scryfall.io/normal/back/0/1/01234567-1234-4321-bbbb-123456789abc.jpg',
    artist: 'Moon',
  })
  expect(cardImage(images, { ...card, tokenScript: 't' }).imageUrl).toBe('token')
  expect(cardImage(images, { ...card, collectorNumber: '1a' }).imageUrl).toBe('default')
})

test('a reversible print with identical titles uses its front on the board', () => {
  const row: CardImages = {
    'p:SLD:1453': ['Ajani Goldmane // Ajani Goldmane', '23|aa01|Fay Dalton|Scott Okumura'],
  }
  expect(
    cardImage(row, { name: 'Ajani Goldmane', setCode: 'SLD', collectorNumber: '1453' }),
  ).toEqual({
    imageUrl: 'https://cards.scryfall.io/normal/front/a/a/aa01.jpg',
    artist: 'Fay Dalton',
  })
})

test('a split printing belongs to the combined parent, even when its first half is another card', () => {
  const images: CardImages = { 'p:CMB1:88': ['split:Bind // Liberate', '76|aa01|Painter'] }
  expect(printedFace(images, 'Bind', 'CMB1', '88')).toBeUndefined()
  expect(printedFace(images, 'Bind // Liberate', 'CMB1', '88')?.slot).toBe(76)
  expect(
    cardImage(images, { name: 'Liberate', setCode: 'CMB1', collectorNumber: '88' }).artist,
  ).toBe('Painter')
})

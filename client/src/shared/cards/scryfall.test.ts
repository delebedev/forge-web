import { expect, test } from 'bun:test'

import { cardPicture, setCardPicturesHidden } from './card-picture'
import { artCropUrl, replayArtwork, scryfallUrl } from './scryfall'

test('routes card images through the local index and preserves face and crop choices', () => {
  const normal = scryfallUrl({ name: 'Fire // Ice', isTransformed: true })

  expect(normal).toBe('/api/public/cards/image?name=Fire%20%2F%2F%20Ice&version=normal&face=back')
  expect(artCropUrl(normal)).toBe(
    '/api/public/cards/image?name=Fire%20%2F%2F%20Ice&version=art_crop&face=back',
  )
})

test('routes legacy API image URLs through the local lookup', () => {
  expect(
    replayArtwork('Delver of Secrets', {
      artist: 'Previous artist',
      imageUrl:
        'https://api.scryfall.com/cards/named?exact=Delver%20of%20Secrets&format=image&face=back',
    }),
  ).toEqual({
    imageUrl: '/api/public/cards/image?name=Delver%20of%20Secrets&version=normal&face=back',
  })
})

test('preserves direct image URLs', () => {
  const url = 'https://cards.scryfall.io/normal/front/example.jpg'
  expect(replayArtwork('Lightning Bolt', { imageUrl: url, artist: 'Painter' })).toEqual({
    imageUrl: url,
    artist: 'Painter',
  })
})

test('hidden card art answers with a blank picture of the same size', () => {
  const url = 'https://cards.scryfall.io/normal/front/example.jpg'
  setCardPicturesHidden(true)
  try {
    expect(decodeURIComponent(cardPicture(url))).toMatch(/^data:.* width="488" height="680"/)
    expect(decodeURIComponent(artCropUrl(url))).toMatch(/^data:.* width="626" height="457"/)
    expect(artCropUrl('')).toBe('')
  } finally {
    setCardPicturesHidden(false)
  }
  expect(cardPicture(url)).toBe(url)
})

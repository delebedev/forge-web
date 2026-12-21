import { expect, test } from 'bun:test'
import { freeCastOffer } from './free-cast'

test('a free cast names the card, says it is free and declines as Don’t cast', () => {
  expect(freeCastOffer(['Rift Bolt'])).toEqual({
    single: true,
    title: 'Cast Rift Bolt without paying its mana cost?',
    detail: 'It costs no mana. Don’t cast it and this chance is gone.',
    accept: 'Cast',
    decline: 'Don’t cast',
  })
  const several = freeCastOffer(['Shock', 'Lightning Bolt'])
  expect(several.single).toBe(false)
  expect(several.title).toBe('Cast a card without paying its mana cost?')
  expect(several.decline).toBe('Don’t cast')
  expect(several.title).not.toContain('Resolve')
})

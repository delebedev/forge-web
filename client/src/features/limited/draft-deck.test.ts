import { expect, test } from 'bun:test'
import { webDraftCard } from '@shared/cards/catalog'
import { deckSelection, startingDeck } from './draft-deck'
import { leaningTheme } from './SetGuide'
import { matchingSets } from './SetPicker'
import { limitedSets } from './Limited.stories.fixtures'

const pool = ['Bear', 'Bear', 'Forest', 'Elf'].map(webDraftCard)

test('restore two physical copies and count unlimited basics separately', () => {
  const restored = deckSelection(pool, ['Bear', 'Bear', 'Forest', 'Forest'])
  expect(restored?.indices).toEqual(new Set([0, 1]))
  expect(restored?.lands.Forest).toBe(2)
  expect(deckSelection(pool, ['Elf', 'Elf'])).toBeNull()
})
test('a side pick sets aside one copy until the player saves their own deck', () => {
  expect(startingDeck(pool, true, undefined, ['Bear']).indices).toEqual(new Set([1, 2, 3]))
  expect(startingDeck(pool, true, ['Bear', 'Bear'], ['Bear']).indices).toEqual(new Set([0, 1]))
})
test('search by year or mechanic and show an archetype only once its colors appear', () => {
  expect(matchingSets(limitedSets, '2025').map((set) => set.code)).toEqual(['TDM'])
  const [fdn] = matchingSets(limitedSets, ' threshold ')
  expect(fdn?.code).toBe('FDN')
  const blue = { ...webDraftCard('A'), colors: ['U'] }
  const white = { ...webDraftCard('B'), colors: ['W'] }
  expect(leaningTheme(fdn!, [blue])).toBeUndefined()
  expect(leaningTheme(fdn!, [white, blue])?.pair).toBe('WU')
})

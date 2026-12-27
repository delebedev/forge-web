import { defaultDraftSet } from './draft-art'
import { expect, test } from 'bun:test'
import { webDraftCard } from '@shared/cards/catalog'
import { deckSelection, mainPickIndices, startingDeck } from './draft-deck'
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
  expect(mainPickIndices(pool, ['Bear'])).toEqual(new Set([1, 2, 3]))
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

test('draft defaults favor unfinished, then recent, then rotate illustrated guides daily', () => {
  const [sample] = limitedSets
  const sets = ['NOART', 'NOGUIDE', 'A', 'B'].map((code) => ({
    ...sample!,
    code,
    archetypes: code === 'NOGUIDE' ? null : [{ pair: 'WU', name: 'A', strategy: null }],
  }))
  const choose = (day: number, unfinished: string[] = [], recent: string[] = []) =>
    defaultDraftSet(sets, { unfinished, recent }, day, (code) => code !== 'NOART')
  expect(choose(0)).toBe('A')
  expect(choose(1)).toBe('B')
  expect(choose(2)).toBe('A')
  expect(choose(1, ['GONE', 'NOART'], ['A'])).toBe('NOART')
  expect(choose(1, ['A_GONE_B', 'A_B_NOART'])).toBe('A_B_NOART')
  expect(choose(1, [], ['GONE', 'NOGUIDE'])).toBe('NOGUIDE')
  expect(defaultDraftSet([], { unfinished: [], recent: [] }, 0)).toBe('')
})

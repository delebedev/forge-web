import { describe, expect, it } from 'bun:test'
import { testCardIndex } from './card-index-test-fixtures'
import {
  removeCardLines,
  replaceCardName,
  suggestedName,
  unresolvedCardNames,
} from './unresolved-card-names'

const index = testCardIndex([
  { grpId: 1, name: 'Lightning Bolt' },
  { grpId: 2, name: 'Lightning Axe' },
  { grpId: 3, name: 'Ocelot Pride' },
  { grpId: 4, name: "Atraxa, Praetors' Voice" },
  { grpId: 5, name: 'Atraxa, Grand Unifier' },
  { grpId: 6, name: 'Glimpse the Unthinkable' },
  { grpId: 7, name: 'Bonecrusher Giant', searchNames: ['Stomp'] },
  { grpId: 8, name: 'Sol Ring' },
  { grpId: 9, name: 'Sol Talisman' },
  { grpId: 10, name: 'Emeritus of Conflict', searchNames: ['Lightning Bolt'] },
])

describe('unresolved card names', () => {
  it('collects distinct names from not-found errors only', () => {
    expect(
      unresolvedCardNames([
        'Card not found: Lightnig Bolt',
        'Unrecognized line: ???',
        'Card not found: Lightnig Bolt',
        'Card not found: Totally Fake',
      ]),
    ).toEqual(['Lightnig Bolt', 'Totally Fake'])
  })

  it('suggests the closest card', () => {
    expect(suggestedName(index, 'Lightnig Bolt')).toBe('Lightning Bolt')
    expect(suggestedName(index, 'Ligthning Bolt')).toBe('Lightning Bolt')
    expect(suggestedName(index, 'Glimpse, the Unthinkable')).toBe('Glimpse the Unthinkable')
    expect(suggestedName(index, 'Lightning Bolt x4')).toBe('Lightning Bolt')
    expect(suggestedName(index, 'Bonecrusher')).toBe('Bonecrusher Giant')
    expect(suggestedName(index, 'A-Ocelot Pride')).toBe('Ocelot Pride')
    expect(suggestedName(index, 'A-Unknown Rebalance')).toBeNull()
    expect(suggestedName(index, 'Totally Fake')).toBeNull()
  })

  it('offers nothing when two cards are equally close or several contain the name', () => {
    expect(suggestedName(index, 'Atraxa')).toBeNull()
    expect(suggestedName(index, 'Sol')).toBeNull()
  })

  it('edits only lines that name the card, keeping quantity and decorations', () => {
    const text = [
      '4 Lightnig Bolt (M10) 146 *F*',
      '1x "Lightnig Bolt" [Burn]',
      '2,Lightnig Bolt',
      '4 Lightnig Bolts',
      '1 Lightnig Bolt',
      'SB: 2 Totally Fake',
    ].join('\n')

    expect(replaceCardName(text, 'Lightnig Bolt', 'Lightning Bolt').split('\n')).toEqual([
      '4 Lightning Bolt (M10) 146 *F*',
      '1x "Lightning Bolt" [Burn]',
      '2,Lightning Bolt',
      '4 Lightnig Bolts',
      '1 Lightning Bolt',
      'SB: 2 Totally Fake',
    ])
    expect(removeCardLines(text, ['Lightnig Bolt', 'Totally Fake'])).toBe('4 Lightnig Bolts')
  })

  it('edits only the line whose card name it is, never a longer name or a comment', () => {
    const text = [
      '1 Giant',
      '4 Bonecrusher Giant',
      '4 Lightning Bolt # better than Shock',
      'SB: 2x Shock',
      '[Commander] 1 "Giant"',
      '1 [C21] Giant',
      '2,"Shock",M21,1',
    ].join('\n')

    expect(removeCardLines(text, ['Giant']).split('\n')).toEqual([
      '4 Bonecrusher Giant',
      '4 Lightning Bolt # better than Shock',
      'SB: 2x Shock',
      '2,"Shock",M21,1',
    ])
    expect(removeCardLines(text, ['Shock']).split('\n')).toEqual([
      '1 Giant',
      '4 Bonecrusher Giant',
      '4 Lightning Bolt # better than Shock',
      '[Commander] 1 "Giant"',
      '1 [C21] Giant',
    ])
    expect(replaceCardName(text, 'Giant', 'Hill Giant').split('\n').slice(0, 2)).toEqual([
      '1 Hill Giant',
      '4 Bonecrusher Giant',
    ])
  })

  it('suggests a card whose name the index lists on more than one row', () => {
    const duplicated = testCardIndex([
      { grpId: 1, name: 'Lightning Bolt' },
      { grpId: 2, name: 'Lightning Bolt' },
      { grpId: 3, name: 'Fireball' },
      { grpId: 4, name: 'Fireball' },
    ])

    expect(suggestedName(duplicated, 'Lightnig Bolt')).toBe('Lightning Bolt')
    expect(suggestedName(duplicated, 'Firebal')).toBe('Fireball')
    expect(suggestedName(duplicated, 'Fire')).toBe('Fireball')
  })
})

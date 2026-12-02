import { describe, expect, it } from 'bun:test'
import { testCardIndex } from './card-index-test-fixtures'
import {
  decklistNames,
  describeUnresolvedName,
  removeCardLines,
  replaceCardName,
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

  it('suggests the closest card and classifies each name', () => {
    expect(describeUnresolvedName(index, 'Lightnig Bolt')).toEqual({
      name: 'Lightnig Bolt',
      suggestion: 'Lightning Bolt',
      kind: 'close_match',
    })
    expect(describeUnresolvedName(index, 'Ligthning Bolt').suggestion).toBe('Lightning Bolt')
    expect(describeUnresolvedName(index, 'Glimpse, the Unthinkable').suggestion).toBe(
      'Glimpse the Unthinkable',
    )
    expect(describeUnresolvedName(index, 'Lightning Bolt x4').suggestion).toBe('Lightning Bolt')
    expect(describeUnresolvedName(index, 'Bonecrusher')).toMatchObject({
      suggestion: 'Bonecrusher Giant',
    })
    expect(describeUnresolvedName(index, 'A-Ocelot Pride')).toEqual({
      name: 'A-Ocelot Pride',
      suggestion: 'Ocelot Pride',
      kind: 'alchemy_prefix',
    })
    expect(describeUnresolvedName(index, 'A-Unknown Rebalance')).toMatchObject({
      suggestion: null,
      kind: 'alchemy_prefix',
    })
    expect(describeUnresolvedName(index, 'Ζωή Χωρίς Τέλος')).toEqual({
      name: 'Ζωή Χωρίς Τέλος',
      suggestion: null,
      kind: 'non_ascii',
    })
    expect(describeUnresolvedName(index, 'Totally Fake')).toMatchObject({ kind: 'other' })
    expect(describeUnresolvedName(index, 'Totally Fake™ – “promo”')).toMatchObject({
      kind: 'other',
    })
    expect(describeUnresolvedName(index, 'Zauberstab des Bösen')).toMatchObject({
      kind: 'non_ascii',
    })
  })

  it('offers nothing when two cards are equally close or several contain the name', () => {
    expect(describeUnresolvedName(index, 'Atraxa').suggestion).toBeNull()
    expect(describeUnresolvedName(index, 'Sol').suggestion).toBeNull()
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

    expect(decklistNames(text, 'Totally Fake')).toBe(true)
    expect(decklistNames(text, 'Lightnig Bol')).toBe(false)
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

    expect(describeUnresolvedName(duplicated, 'Lightnig Bolt').suggestion).toBe('Lightning Bolt')
    expect(describeUnresolvedName(duplicated, 'Firebal').suggestion).toBe('Fireball')
    expect(describeUnresolvedName(duplicated, 'Fire').suggestion).toBe('Fireball')
  })
})

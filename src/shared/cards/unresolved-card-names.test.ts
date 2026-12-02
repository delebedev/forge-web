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
})

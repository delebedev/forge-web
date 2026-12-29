import { describe, expect, test } from 'bun:test'
import { testCardIndex } from '@shared/cards/card-index-test-fixtures'
import { commanderColors } from '@shared/cards/commander'
import { catalogCards, matchingCards } from './cards-to-add'

const found = (query: string) =>
  matchingCards(
    catalogCards(
      testCardIndex([
        { grpId: 1, name: 'Delver of Secrets', searchNames: ['Insectile Aberration'] },
        { grpId: 2, name: 'Forest' },
      ]),
    ),
    { query, colors: new Set(), commander: null, deck: new Set() },
  ).map(({ card }) => card.name)

describe('adding cards', () => {
  test('finds a card by the name of either face', () => {
    expect(found('insectile aber')).toEqual(['Delver of Secrets'])
    expect(found('delver')).toEqual(['Delver of Secrets'])
  })
})

describe('adding cards to a Commander deck', () => {
  const rows = [
    { name: 'Ajani, Nacatl Pariah', manaCost: '{1}{W}', identity: 'WR' },
    { name: 'Isamaru, Hound of Konda', manaCost: '{W}', identity: 'W' },
    { name: 'Kozilek, Butcher of Truth', manaCost: '{10}', identity: '' },
    { name: 'Daxiver, Izzet Electromancer', manaCost: '{1}{U}{R}', identity: 'UR' },
    { name: 'Archangel Avacyn', manaCost: '{3}{W}{W}', identity: 'WR' },
    { name: 'Westvale Abbey', manaCost: null, identity: 'B' },
    { name: 'Transguild Courier', manaCost: '{4}', identity: 'WUBRG' },
    { name: 'Sphinx of the Guildpact', manaCost: '{7}', identity: 'WUBRG' },
    { name: 'Lightning Bolt', manaCost: '{R}', identity: 'R' },
    { name: 'Opt', manaCost: '{U}', identity: 'U' },
    { name: 'Sol Ring', manaCost: '{1}', identity: '' },
  ]
  const cards = rows.map(({ name, manaCost }, row) => ({ grpId: row + 1, name, manaCost }))
  const mask = (identity: string) =>
    [...identity].reduce((sum, c) => sum + 2 ** 'WUBRG'.indexOf(c), 0)
  const current = testCardIndex(
    cards,
    [],
    {},
    {
      colorIdentity: rows.map(({ identity }) => mask(identity).toString(32)).join(''),
      // Daxiver lets the deck have Archangel Avacyn.
      offIdentity: { 3: [4] },
      openIdentity: [],
    },
  )
  const offered = (commander: string, index = current) =>
    matchingCards(catalogCards(index), {
      query: '',
      colors: new Set(),
      commander: commanderColors([{ name: commander }], index),
      deck: new Set(),
    }).map(({ card }) => card.name)

  test('a color indicator on the back face counts for the commander', () => {
    const names = offered('Ajani, Nacatl Pariah')
    expect(names).toContain('Lightning Bolt')
    expect(names).toContain('Isamaru, Hound of Konda')
    expect(names).toContain('Sol Ring')
    expect(names).not.toContain('Opt')
  })

  test('a white commander is not offered cards whose other colors the mana cost does not show', () => {
    expect(offered('Isamaru, Hound of Konda').sort()).toEqual([
      'Isamaru, Hound of Konda',
      'Kozilek, Butcher of Truth',
      'Sol Ring',
    ])
  })

  test('a colorless commander is offered colorless cards only', () => {
    expect(offered('Kozilek, Butcher of Truth').sort()).toEqual([
      'Kozilek, Butcher of Truth',
      'Sol Ring',
    ])
  })

  test('a card outside the colors is offered when the commander allows it', () => {
    expect(offered('Daxiver, Izzet Electromancer')).toContain('Archangel Avacyn')
    expect(offered('Daxiver, Izzet Electromancer')).not.toContain('Westvale Abbey')
  })

  test('an index without colors hides nothing', () => {
    expect(offered('Ajani, Nacatl Pariah', testCardIndex(cards))).toHaveLength(cards.length)
  })
})

import { describe, expect, test } from 'bun:test'
import { testCardIndex } from '@shared/cards/card-index-test-fixtures'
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

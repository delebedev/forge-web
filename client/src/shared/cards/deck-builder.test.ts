import { describe, it, expect } from 'bun:test'
import {
  manaValueKey,
  manaValuePiles,
  pileColumns,
  typePiles,
  curveCounts,
  maxCurveCount,
  emptyLandCounts,
  incrementLand,
  decrementLand,
  totalLandCount,
  type IndexedCard,
} from './deck-builder'

function card(overrides: Partial<IndexedCard> & { name: string }): IndexedCard {
  return {
    poolIndex: 0,
    grpId: null,
    manaCost: null,
    typeLine: null,
    rarity: null,
    colors: [],
    setCode: null,
    collectorNumber: null,
    ...overrides,
  }
}

describe('manaValueKey', () => {
  it('counts variable mana as zero in a saved card cost', () => {
    expect(manaValueKey(card({ name: 'Variable', manaCost: '{X}{Y}{Z}{2}{G}' }))).toBe('3')
  })
  it('buckets a 5-drop under its own cmc', () => {
    expect(manaValueKey(card({ name: 'Five', manaCost: '{5}' }))).toBe('5')
  })

  it('buckets exactly 6 cmc into the 6+ bucket', () => {
    expect(manaValueKey(card({ name: 'Six', manaCost: '{6}' }))).toBe('6+')
  })

  it('buckets above 6 cmc into the 6+ bucket', () => {
    expect(manaValueKey(card({ name: 'Ten', manaCost: '{7}{3}' }))).toBe('6+')
  })

  it('buckets lands into the land bucket regardless of mana cost', () => {
    expect(manaValueKey(card({ name: 'Island', typeLine: 'Basic Land — Island' }))).toBe('L')
  })
})

describe('typePiles', () => {
  it('puts a card of several types in one pile, with lands last', () => {
    const piles = typePiles([
      card({ name: 'Dryad Arbor', typeLine: 'Land Creature — Forest Dryad' }),
      card({ name: 'Ornithopter', typeLine: 'Artifact Creature — Thopter', manaCost: '{0}' }),
      card({ name: 'Sol Ring', typeLine: 'Artifact', manaCost: '{1}' }),
      card({ name: 'Unknown card' }),
    ])
    expect(piles.map(({ label, cards }) => [label, cards.map(({ name }) => name)])).toEqual([
      ['Creatures', ['Ornithopter']],
      ['Artifacts', ['Sol Ring']],
      ['Lands', ['Dryad Arbor']],
      ['Other', ['Unknown card']],
    ])
  })
})

describe('pileColumns', () => {
  const pile = (key: string, size: number) => ({
    key,
    label: key,
    cards: Array.from({ length: size }, (_, index) => card({ name: `${key}-${index}` })),
  })
  const shape = (columns: ReturnType<typeof pileColumns>) =>
    columns.map((column) => column.map(({ key, cards }) => `${key}:${cards.length}`))

  it('goes on in the next column when a pile is too tall, without losing a card', () => {
    const columns = pileColumns([pile('1', 8), pile('L', 40)], 7)
    expect(shape(columns)).toEqual([['1:8'], ['L:20'], ['L:20']])
    expect(columns[2]![0]!.cards[0]!.name).toBe('L-20')
  })

  it('puts short neighbours in one column once there are more columns than wanted', () => {
    const piles = [pile('1', 15), pile('2', 15), pile('5', 2), pile('6+', 1), pile('L', 20)]
    expect(shape(pileColumns(piles, 4))).toEqual([['1:15'], ['2:15'], ['5:2', '6+:1'], ['L:20']])
  })

  it('keeps both parts of a split pile side by side when the columns do not fit', () => {
    const sizes = { commander: 1, 1: 12, 2: 18, 3: 15, 4: 12, 5: 6, '6+': 4, L: 23 }
    const order = ['commander', '1', '2', '3', '4', '5', '6+', 'L'] as const
    const columns = pileColumns(
      order.map((key) => pile(key, sizes[key])),
      7,
    )
    expect(shape(columns).slice(-2)).toEqual([['L:12'], ['L:11']])
    expect(columns.flat().map(({ key }) => key)).toEqual([...order, 'L'])
  })
})

describe('curveCounts / maxCurveCount', () => {
  it('excludes the land bucket and counts the rest', () => {
    const groups = manaValuePiles([
      card({ name: 'One', manaCost: '{1}' }),
      card({ name: 'Two', manaCost: '{2}' }),
      card({ name: 'Two-B', manaCost: '{2}' }),
      card({ name: 'Island', typeLine: 'Basic Land — Island' }),
    ])
    expect(curveCounts(groups)).toEqual({ '1': 1, '2': 2 })
  })

  it('returns 1 as the floor when there are no non-land cards', () => {
    expect(maxCurveCount(curveCounts([]))).toBe(1)
  })

  it('returns the largest bucket count', () => {
    expect(maxCurveCount({ '1': 2, '2': 5, '3': 1 })).toBe(5)
  })
})

describe('basic land counts', () => {
  it('starts all lands at zero', () => {
    expect(emptyLandCounts()).toEqual({ Plains: 0, Island: 0, Swamp: 0, Mountain: 0, Forest: 0 })
  })

  it('increments only the target land, without mutating the input', () => {
    const start = emptyLandCounts()
    const next = incrementLand(start, 'Island')
    expect(next).toEqual({ Plains: 0, Island: 1, Swamp: 0, Mountain: 0, Forest: 0 })
    expect(start.Island).toBe(0)
  })

  it('decrements only the target land, without mutating the input', () => {
    const start = { ...emptyLandCounts(), Forest: 3 }
    const next = decrementLand(start, 'Forest')
    expect(next.Forest).toBe(2)
    expect(start.Forest).toBe(3)
  })

  it('floors at zero and returns the same reference instead of going negative', () => {
    const start = emptyLandCounts()
    const next = decrementLand(start, 'Swamp')
    expect(next).toBe(start)
    expect(next.Swamp).toBe(0)
  })

  it('sums all five basic lands', () => {
    const counts = { Plains: 4, Island: 3, Swamp: 0, Mountain: 6, Forest: 4 }
    expect(totalLandCount(counts)).toBe(17)
  })
})

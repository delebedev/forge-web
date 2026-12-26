import { describe, it, expect } from 'bun:test'
import { manaValueKey, emptyLandCounts, totalLandCount, type IndexedCard } from './deck-builder'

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

describe('basic land counts', () => {
  it('starts all lands at zero', () => {
    expect(emptyLandCounts()).toEqual({ Plains: 0, Island: 0, Swamp: 0, Mountain: 0, Forest: 0 })
  })

  it('sums all five basic lands', () => {
    const counts = { Plains: 4, Island: 3, Swamp: 0, Mountain: 6, Forest: 4 }
    expect(totalLandCount(counts)).toBe(17)
  })
})

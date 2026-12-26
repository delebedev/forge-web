import type { DraftCard } from '@shared/api/contracts'

// --- Types ---

export type IndexedCard = DraftCard & { poolIndex: number }
/** A card in a pile. Copies of one card may share a row with their count. */
export type PileCard = DraftCard & { quantity?: number }
// --- Constants ---

export const BASIC_LAND_NAMES = new Set(['Plains', 'Island', 'Swamp', 'Mountain', 'Forest'])
export const MANA_VALUES = ['0', '1', '2', '3', '4', '5', '6+'] as const
export type LandName = 'Plains' | 'Island' | 'Swamp' | 'Mountain' | 'Forest'
export const LAND_COLORS: LandName[] = ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest']

export const LAND_PIPS: Record<string, string> = {
  Plains: 'W',
  Island: 'U',
  Swamp: 'B',
  Mountain: 'R',
  Forest: 'G',
}

// --- Pure functions ---

export function cmcOf(card: DraftCard): number {
  if (!card.manaCost) {
    return 0
  }
  let total = 0
  const pips = card.manaCost.match(/\{([^}]+)\}/g) ?? []
  for (const pip of pips) {
    const inner = pip.slice(1, -1)
    const num = parseInt(inner, 10)
    total += /^[XYZ]$/.test(inner) ? 0 : isNaN(num) ? 1 : num
  }
  return total
}

export function manaValueKey(card: DraftCard): string {
  if (card.typeLine?.toLowerCase().includes('land')) {
    return 'L'
  }
  const c = cmcOf(card)
  return c >= 6 ? '6+' : String(c)
}

// --- Basic land counts ---

/** A basic land as a card of a deck. */
export function basicLand(name: LandName): DraftCard {
  return {
    name,
    manaCost: null,
    typeLine: `Basic Land — ${name}`,
    rarity: null,
    colors: [],
    setCode: null,
    collectorNumber: null,
  }
}

export type BasicLandCounts = Record<LandName, number>

export function emptyLandCounts(): BasicLandCounts {
  return { Plains: 0, Island: 0, Swamp: 0, Mountain: 0, Forest: 0 }
}

export function totalLandCount(counts: BasicLandCounts): number {
  return LAND_COLORS.reduce((sum, land) => sum + counts[land], 0)
}

/** Splits a number of basic lands by the mana symbols in the cards' costs, evenly without any. */
export function landSplit(cards: PileCard[], total: number): BasicLandCounts {
  const pips = emptyLandCounts()
  for (const card of cards) {
    for (const land of LAND_COLORS) {
      const own = card.manaCost?.split(`{${LAND_PIPS[land]}}`).length ?? 1
      pips[land] += (own - 1) * (card.quantity ?? 1)
    }
  }
  const wanted = totalLandCount(pips)
    ? pips
    : { Plains: 1, Island: 1, Swamp: 1, Mountain: 1, Forest: 1 }
  const sum = totalLandCount(wanted)
  const counts = emptyLandCounts()
  // Each land goes where the split falls shortest of what the costs ask for.
  for (let placed = 1; placed <= total; placed++) {
    const lag = (land: LandName) => (wanted[land] * placed) / sum - counts[land]
    counts[LAND_COLORS.reduce((best, land) => (lag(land) > lag(best) ? land : best))]++
  }
  return counts
}

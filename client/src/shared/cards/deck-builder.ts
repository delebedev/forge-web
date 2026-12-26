import type { DraftCard } from '@shared/api/contracts'

// --- Types ---

export type IndexedCard = DraftCard & { poolIndex: number }
/** A card in a pile. Copies of one card may share a row with their count. */
export type PileCard = DraftCard & { quantity?: number }
export type CardPile<T extends PileCard = PileCard> = {
  key: string
  label: string
  cards: T[]
  /** Which stretch of a pile that takes several columns, from 0. */
  part?: number
  /** Its cards stay where they are while the others can be taken out. */
  fixed?: boolean
}

// --- Constants ---

export const BASIC_LAND_NAMES = new Set(['Plains', 'Island', 'Swamp', 'Mountain', 'Forest'])
/** The key of the sideboard's pile. */
export const SIDEBOARD = 'sideboard'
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

const byName = (a: DraftCard, b: DraftCard) => a.name.localeCompare(b.name)

/** One pile for each mana value the cards have, then the lands. */
export function manaValuePiles<T extends DraftCard>(cards: T[]): CardPile<T>[] {
  return [...MANA_VALUES, 'L'].flatMap((key) => {
    const own = cards.filter((card) => manaValueKey(card) === key)
    return own.length ? [{ key, label: key === 'L' ? 'Lands' : key, cards: own.sort(byName) }] : []
  })
}

const CARD_TYPES = [
  ['Land', 'Lands'],
  ['Creature', 'Creatures'],
  ['Planeswalker', 'Planeswalkers'],
  ['Battle', 'Battles'],
  ['Artifact', 'Artifacts'],
  ['Enchantment', 'Enchantments'],
  ['Instant', 'Instants'],
  ['Sorcery', 'Sorceries'],
] as const

/** One pile for each card type, cheapest first. An artifact creature is a creature; lands come last. */
export function typePiles<T extends DraftCard>(cards: T[]): CardPile<T>[] {
  const typeOf = (card: T) => CARD_TYPES.find(([type]) => card.typeLine?.includes(type))?.[0]
  const [lands, ...spells] = CARD_TYPES
  return [...spells, lands, [undefined, 'Other'] as const].flatMap(([type, label]) => {
    const own = cards.filter((card) => typeOf(card) === type)
    return own.length
      ? [{ key: label, label, cards: own.sort((a, b) => cmcOf(a) - cmcOf(b) || byName(a, b)) }]
      : []
  })
}

export function pileCount(pile: CardPile): number {
  return pile.cards.reduce((sum, card) => sum + (card.quantity ?? 1), 0)
}

/** Cards in one column before a pile goes on in the next, and what a column holds at most. */
const PILE_ROWS = 21
/** A pile's heading and its uncovered card take the room of this many covered cards. */
const PILE_ENDS = 9
const COLUMN_ROWS = PILE_ROWS + PILE_ENDS

/**
 * Lays piles out so a whole deck fits one screen: a tall pile goes on in the next column, and
 * short neighbours share one while there are more columns than wanted. More stay where none fit.
 */
export function pileColumns<T extends DraftCard>(
  piles: CardPile<T>[],
  wanted: number,
): CardPile<T>[][] {
  const columns = piles.flatMap((pile) => {
    const parts = Math.max(1, Math.ceil(pile.cards.length / PILE_ROWS))
    const rows = Math.ceil(pile.cards.length / parts)
    return Array.from({ length: parts }, (_, part) => [
      { ...pile, part, cards: pile.cards.slice(part * rows, (part + 1) * rows) },
    ])
  })
  const height = (column: CardPile<T>[]) =>
    column.reduce((sum, pile) => sum + pile.cards.length + PILE_ENDS, 0)
  // Only neighbours share a column, so the piles stay in order and a split pile stays together.
  while (columns.length > wanted) {
    let best = { rows: COLUMN_ROWS + 1, left: 0 }
    for (let left = 0; left < columns.length - 1; left++) {
      const rows = height(columns[left]!) + height(columns[left + 1]!)
      if (rows < best.rows) {
        best = { rows, left }
      }
    }
    if (best.rows > COLUMN_ROWS) {
      break
    }
    columns[best.left]!.push(...columns.splice(best.left + 1, 1)[0]!)
  }
  return columns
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

export function incrementLand(counts: BasicLandCounts, land: LandName): BasicLandCounts {
  return { ...counts, [land]: counts[land] + 1 }
}

export function decrementLand(counts: BasicLandCounts, land: LandName): BasicLandCounts {
  if (counts[land] <= 0) {
    return counts
  }
  return { ...counts, [land]: counts[land] - 1 }
}

export function totalLandCount(counts: BasicLandCounts): number {
  return LAND_COLORS.reduce((sum, land) => sum + counts[land], 0)
}

// --- Mana curve (built from manaValuePiles(), without the lands) ---

export function curveCounts(piles: CardPile[]): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const pile of piles) {
    if (pile.key !== 'L') {
      counts[pile.key] = pileCount(pile)
    }
  }
  return counts
}

export function maxCurveCount(counts: Record<string, number>): number {
  return Math.max(1, ...Object.values(counts))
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

/** How a deck's cards are laid out: which pile holds a card and which column holds a pile. */
import type { DraftCard } from '@shared/api/contracts'
import { cmcOf, type PileCard } from '@shared/cards/deck-builder'

export const GAP = 12
/** The room beside the piles, and beside the last column when it holds the cards to add. */
const SIDES = 48
/** Six columns on a tablet and seven on a desktop, of small cards with names to read. */
const COLUMN_ROOM = 182

export const PREVIEW_WIDTH = 270

/** The columns that fit a window, and how wide each is. */
export function columnsFor(width: number): { columns: number; column: number } {
  const columns = Math.min(7, Math.max(width < 600 ? 2 : 4, Math.floor((width - 36) / COLUMN_ROOM)))
  return { columns, column: Math.floor((width - SIDES - GAP * (columns - 1)) / columns) }
}

export const CARD_KINDS = ['Creatures', 'Spells', 'Artifacts', 'Other', 'Lands'] as const
export type CardKind = (typeof CARD_KINDS)[number]

const KIND_TYPES: [RegExp, CardKind][] = [
  [/\bLand\b/, 'Lands'],
  [/\bCreature\b/, 'Creatures'],
  [/\b(Instant|Sorcery)\b/, 'Spells'],
  [/\bArtifact\b/, 'Artifacts'],
]

export function cardKind(card: Pick<DraftCard, 'typeLine'>): CardKind {
  return KIND_TYPES.find(([type]) => type.test(card.typeLine ?? ''))?.[1] ?? 'Other'
}

export type Pile<T extends PileCard = PileCard> = { key: string; cards: T[] }

export const cardCount = (cards: readonly { quantity: number }[]) =>
  cards.reduce((sum, card) => sum + card.quantity, 0)

/** One pile for each mana value, or for each kind of card. An empty pile keeps its place. */
export function deckPiles<T extends PileCard>(
  cards: T[],
  sort: 'mana' | 'type',
  columns: number,
): Pile<T>[] {
  const sorted = [...cards].sort((a, b) => cmcOf(a) - cmcOf(b) || a.name.localeCompare(b.name))
  const ofKind = (kind: CardKind) => sorted.filter((card) => cardKind(card) === kind)
  if (sort === 'type') {
    return CARD_KINDS.map((key) => ({ key, cards: ofKind(key) }))
  }
  // With the lands in a column of their own, every column holds one pile.
  const last = Math.min(6, Math.max(4, columns - 1))
  const spells = sorted.filter((card) => cardKind(card) !== 'Lands')
  const values = Array.from({ length: last }, (_, index) => {
    const value = index + 1
    const own = spells.filter((card) => {
      const cost = Math.max(1, cmcOf(card))
      return value === last ? cost >= value : cost === value
    })
    const free = value === 1 && own.some((card) => cmcOf(card) === 0)
    return { key: value === last ? `${value}+` : free ? '0–1' : `${value}`, cards: own }
  })
  return [...values, { key: 'Lands', cards: ofKind('Lands') }]
}

/** A covered card's height, and what a pile has besides them. */
const STRIP = 29
const PILE_ENDS = 260

/** Every pile starts a column of its own; the ones left over go under the shortest. */
export function pileColumns<T extends PileCard>(piles: Pile<T>[], columns: number): Pile<T>[][] {
  const placed: Pile<T>[][] = Array.from({ length: columns }, () => [])
  const heights = placed.map(() => 0)
  piles.forEach((pile, index) => {
    const column = index < columns ? index : heights.indexOf(Math.min(...heights))
    placed[column]!.push(pile)
    heights[column]! += pile.cards.length * STRIP + PILE_ENDS
  })
  return placed
}

import type { CardView, ColorSymbol } from '@engine/state/gre-view-types'

const COLORS: ColorSymbol[] = ['W', 'U', 'B', 'R', 'G']
const LAND_COLORS: Array<[RegExp, ColorSymbol]> = [
  [/\bPlains\b/i, 'W'],
  [/\bIsland\b/i, 'U'],
  [/\bSwamp\b/i, 'B'],
  [/\bMountain\b/i, 'R'],
  [/\bForest\b/i, 'G'],
]

/**
 * The colours a card is drawn in, in WUBRG order; empty is colourless. A match object's current
 * colours decide, and the printed mana cost stands in for a card without them. A land with no
 * colour of its own is drawn in the colours of its basic land types.
 */
export function cardColors(
  card: Pick<CardView, 'colors' | 'manaCost' | 'typeLine'>,
): ColorSymbol[] {
  const cost = card.manaCost.toUpperCase()
  const colors = card.colors ?? COLORS.filter((color) => cost.includes(color))
  if (colors.length > 0 || !/\bland\b/i.test(card.typeLine)) {
    return COLORS.filter((color) => colors.includes(color))
  }
  return LAND_COLORS.filter(([subtype]) => subtype.test(card.typeLine)).map(([, color]) => color)
}

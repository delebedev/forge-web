const CARD_TYPES = [
  'Artifact',
  'Battle',
  'Creature',
  'Dungeon',
  'Enchantment',
  'Instant',
  'Kindred',
  'Land',
  'Plane',
  'Planeswalker',
  'Sorcery',
]

/**
 * Every card type a type line names, in its own order: "Land Creature — Forest Dryad" reads
 * "LAND CREATURE", so a permanent with two types never reads as only one of them.
 */
export function cardTypesLabel(typeLine: string | undefined, fallback: string): string {
  const types = (typeLine ?? '')
    .split(/\s+[—-]\s+/)[0]!
    .split(/\s+/)
    .filter((word) => CARD_TYPES.some((type) => type.toLowerCase() === word.toLowerCase()))
  return types.length > 0 ? types.join(' ').toUpperCase() : fallback
}

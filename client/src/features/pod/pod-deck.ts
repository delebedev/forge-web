import type { TableDeck } from '@contract/table-wire'
import { DECK_SIZES } from '@features/decks/deck-changes'
import { readPodDeck } from '@contract/limited-deck'
import { libraryCard, type DeckContent } from '@features/decks/deck-value'
import type { DraftCard } from '@shared/api/contracts'
import { toWebDeckCards } from '@shared/cards/catalog'
import { basicLand, LAND_COLORS } from '@shared/cards/deck-builder'
import { formatDecklist } from '@shared/cards/parse-decklist'

export const POD_DECK_NAME = 'Draft deck'

export function podTableDeck(
  name: string,
  mainboard: string[],
  sideboard: string[],
): TableDeck | undefined {
  if (mainboard.length < DECK_SIZES.limited) {
    return
  }
  const rows = (names: string[]) =>
    toWebDeckCards(names).map(({ cardName, quantity }) => ({ card: { name: cardName }, quantity }))
  return {
    name,
    list: formatDecklist({
      mainboard: rows(mainboard),
      sideboard: rows(sideboard),
      commandZone: [],
    }),
  }
}

/** Reopen a list from this builder, retaining its exact main and sideboard counts. */
export function restorePodDeck(deck: TableDeck, pool: DraftCard[]): DeckContent | undefined {
  const byName = new Map(pool.map((card) => [card.name, card]))
  const build = readPodDeck(
    deck.list,
    pool.map((card) => card.name),
  )
  if (!build) {
    return
  }
  for (const land of LAND_COLORS) {
    if (!byName.has(land)) {
      byName.set(land, basicLand(land))
    }
  }
  const rows = (section: Map<string, number>) =>
    Array.from(section, ([name, quantity]) => libraryCard(byName.get(name)!, quantity))
  return {
    name: deck.name,
    format: 'Limited',
    cards: rows(build.main),
    sideboard: rows(build.side),
    commandZone: [],
  }
}

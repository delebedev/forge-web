import type { CourseBuild, CourseDeckRow } from '@shared/api/course-records'
import type { DraftCard } from '@shared/api/contracts'
import { basicLand, LAND_COLORS } from '@shared/cards/deck-builder'
import {
  hydratedCard,
  libraryCard,
  type DeckContent,
  type LibraryCard,
} from '@features/decks/deck-value'

export function limitedBuildRows(deck: DeckContent): CourseBuild {
  const rows = (cards: LibraryCard[]) =>
    cards.map(({ name, quantity, printing }) => ({
      cardName: name,
      quantity,
      ...(printing && { printing }),
    }))
  return { mainDeck: rows(deck.cards), sideboard: rows(deck.sideboard) }
}

export function restoreLimitedBuild(
  pool: DraftCard[],
  build: CourseBuild,
  name: string,
): DeckContent {
  const row = (entry: CourseDeckRow) => {
    const basic = LAND_COLORS.find((land) => land === entry.cardName)
    const card =
      pool.find((candidate) => candidate.name === entry.cardName) ??
      (basic ? basicLand(basic) : undefined)
    return card
      ? {
          ...libraryCard(card, entry.quantity),
          ...(entry.printing && { printing: entry.printing, ...entry.printing }),
        }
      : hydratedCard(entry)
  }
  return {
    name,
    format: 'Limited',
    cards: build.mainDeck.map(row),
    sideboard: build.sideboard.map(row),
    commandZone: [],
  }
}

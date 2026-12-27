import { cardMetadata, savedDeck } from '@features/decks/deck-value'
import type { CourseDeckRow } from '@shared/api/course-records'
import type { DeckDetail } from '@shared/api/contracts'
import type { CardIndex } from '@shared/cards/card-index'

/** A Limited pool's playable deck, with the rest of the pool in its sideboard. */
export function limitedDeckDetail(
  id: string,
  name: string,
  mainDeck: CourseDeckRow[],
  sideboard: CourseDeckRow[],
  index: CardIndex | null = null,
): DeckDetail {
  const deck = { id, name, format: 'Limited', mainDeck, sideboard, commandZone: [] }
  return savedDeck(deck, cardMetadata([deck], index))
}

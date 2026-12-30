import { deckDetailToGreDeck } from '@engine/runtime/gre-match'
import type { DeckDetail } from '@shared/api/contracts'

/** A deck as a table carries it. */
export function pack(deck: DeckDetail) {
  return {
    name: deck.name.trim().slice(0, 180) || 'Imported deck',
    list: deckDetailToGreDeck(deck) ?? '',
  }
}

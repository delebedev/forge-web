import { deckDetailToGreDeck } from '@engine/runtime/gre-match'
import type { DeckDetail } from '@shared/api/contracts'
import type { FriendDeck } from './friend-link'

/** A deck as a table carries it. */
export function pack(deck: DeckDetail): FriendDeck {
  return {
    name: deck.name.trim().slice(0, 180) || 'Imported deck',
    list: deckDetailToGreDeck(deck) ?? '',
  }
}

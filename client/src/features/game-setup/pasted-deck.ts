import type { DeckDetail, ParseDecklistResponse } from '@shared/api/contracts'
import { cmcOf } from '@shared/cards/deck-builder'
import { formatDecklist } from '@shared/cards/parse-decklist'
import { pastedDeckId } from '@shared/cards/pasted-deck-id'

/** A pasted decklist played without saving it, for players without an account. */
export function pastedDeck(name: string, deck: ParseDecklistResponse): DeckDetail {
  const rows = (entries: ParseDecklistResponse['mainboard']) =>
    entries.map(({ card, quantity }) => ({
      name: card.name,
      quantity,
      colors: card.colors,
      cmc: cmcOf(card),
    }))
  const count = (entries: ParseDecklistResponse['mainboard']) =>
    entries.reduce((sum, entry) => sum + entry.quantity, 0)
  const content = formatDecklist(deck)
  return {
    id: pastedDeckId(content),
    name,
    content,
    colors: [],
    cards: rows(deck.mainboard),
    commandZone: rows(deck.commandZone),
    stats: {
      totalCards: count(deck.mainboard) + count(deck.commandZone),
      creatures: 0,
      nonCreatures: 0,
      lands: 0,
      manaCurve: {},
      averageCmc: 0,
    },
    hasCommander: deck.commandZone.length > 0,
    userOwned: false,
  }
}

import type { DeckDetail, ParseDecklistResponse } from '@shared/api/contracts'
import { cmcOf } from '@shared/cards/deck-builder'
import { formatDecklist } from '@shared/cards/parse-decklist'
import { loadStarterDecks } from '../../../../content/decks/starter-decks'

const lists = import.meta.glob<string>('./**/*.txt', {
  base: '../../../../content/decks',
  query: '?raw',
  import: 'default',
  eager: true,
})

const starterDecks: DeckDetail[] = loadStarterDecks((file) => lists[`./${file}`]).map(
  ({ request, preview, text, totalCards }) => {
    const name = preview ? request.name.replace(/^Pauper /, '') : request.name
    const commander = request.commandZone[0]
    const colors = preview ? [preview.color] : []
    return {
      id: `precon:${name}`,
      name,
      content: text,
      colors,
      description: preview?.description,
      cards: preview ? [{ name: preview.cover, quantity: 1, colors, cmc: 1 }] : [],
      ...(commander && {
        commandZone: [{ name: commander.cardName, quantity: 1, colors: [], cmc: 0 }],
      }),
      stats: { totalCards, creatures: 0, nonCreatures: 0, lands: 0, manaCurve: {}, averageCmc: 0 },
      hasCommander: Boolean(commander),
      userOwned: false,
    }
  },
)

export const PRECONSTRUCTED_DECKS = starterDecks.filter((deck) => !deck.hasCommander)
export const COMMANDER_DECKS = starterDecks.filter((deck) => deck.hasCommander)

export function startersFor(format: 'commander' | 'constructed'): DeckDetail[] {
  return format === 'commander' ? COMMANDER_DECKS : PRECONSTRUCTED_DECKS
}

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
  return {
    id: `pasted:${name}`,
    name,
    content: formatDecklist(deck),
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

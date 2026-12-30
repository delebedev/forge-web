/** What a press does to a deck. Every change gives a new deck and leaves the old one as it was. */
import { LIMITED_MINIMUM } from '@contract/limited-deck'
import { LAND_COLORS, landSplit, basicLand } from '@shared/cards/deck-builder'
import { sideboardLeads } from '@shared/cards/parse-decklist'
import { changeCardQuantity } from './deck-editing'
import { cardCount } from './deck-piles'
import { companionSections, libraryCard, type DeckContent, type LibraryCard } from './deck-value'

export type DeckKind = 'commander' | 'constructed' | 'limited'

/** The stored format decides, so a Commander deck that still lacks its commander is one too. */
export function deckKind({
  format,
  commandZone,
}: Pick<DeckContent, 'format' | 'commandZone'>): DeckKind {
  return commandZone.length || format === 'Commander' || format === 'Brawl'
    ? 'commander'
    : format === 'Limited'
      ? 'limited'
      : 'constructed'
}

export const DECK_SIZES: Record<DeckKind, number> = {
  commander: 100,
  constructed: 60,
  limited: LIMITED_MINIMUM,
}

/** Rows without card details are names that no card has. They wait for the player and do not count. */
export const isUnknown = (card: LibraryCard) => !card.metadataAvailable
export const mainCount = (deck: DeckContent) =>
  cardCount([...deck.commandZone, ...deck.cards].filter((card) => !isUnknown(card)))

const isBasic = (card: LibraryCard) => /^Basic /.test(card.typeLine ?? '')

/** A Commander deck lets a card go. Any other keeps it in its sideboard, which a draft pool is. */
export function takeOut(deck: DeckContent, card: LibraryCard): DeckContent {
  const cards = changeCardQuantity(deck.cards, card, -1)
  return deckKind(deck) === 'commander' || isBasic(card)
    ? { ...deck, cards }
    : { ...deck, cards, sideboard: changeCardQuantity(deck.sideboard, { ...card, quantity: 1 }, 1) }
}

/** New copies share the edition already in the deck, even across sections. */
function inDeck(deck: DeckContent, card: LibraryCard): LibraryCard {
  const printed = [
    ...deck.cards,
    ...deck.sideboard,
    ...deck.commandZone,
    ...(deck.companions ?? []),
  ].find((row) => row.name === card.name && row.printing)
  return printed ?? card
}

export function chooseCompanion(deck: DeckContent, choices: LibraryCard[]): DeckContent {
  const companions = choices.map((card) => ({ ...inDeck(deck, card), quantity: 1 }))
  return { ...deck, ...companionSections(deck.sideboard, companions) }
}

/** Puts one copy into the deck, from the sideboard when it has one. */
export function putIn(deck: DeckContent, card: LibraryCard): DeckContent {
  return {
    ...deck,
    cards: changeCardQuantity(deck.cards, inDeck(deck, card), 1),
    sideboard: isBasic(card) ? deck.sideboard : changeCardQuantity(deck.sideboard, card, -1),
  }
}

/** Drops a row, such as a name that no card has, from the whole deck or its sideboard alone. */
export function drop(deck: DeckContent, name: string, sideboardOnly = false): DeckContent {
  const others = (cards: LibraryCard[]) => cards.filter((card) => card.name !== name)
  return {
    ...deck,
    cards: sideboardOnly ? deck.cards : others(deck.cards),
    sideboard: others(deck.sideboard),
  }
}

/**
 * Puts a card in the place of a name that no card has, in every section that lists it. A sideboard
 * it completes to only the commanders of a Commander deck leads it, as when the list spells it right.
 * One without that name does not: the name may be the commander.
 */
export function replaceUnknown(
  deck: DeckContent,
  name: string,
  card: LibraryCard,
  canLead: (name: string) => boolean,
): DeckContent {
  const place = (cards: LibraryCard[]) => {
    const unknown = cards.find((other) => other.name === name)
    const others = cards.filter((other) => other !== unknown)
    return unknown ? changeCardQuantity(others, inDeck(deck, card), unknown.quantity) : cards
  }
  const cards = place(deck.cards)
  const sideboard = place(deck.sideboard)
  return deckKind(deck) === 'commander' &&
    !deck.commandZone.length &&
    sideboard !== deck.sideboard &&
    sideboardLeads(cards, sideboard, canLead)
    ? { ...deck, cards, sideboard: [], commandZone: sideboard }
    : { ...deck, cards, sideboard }
}

/** Puts a card of the deck, or a new one, in the command zone. */
export function lead(deck: DeckContent, card: LibraryCard): DeckContent {
  return {
    ...deck,
    cards: changeCardQuantity(deck.cards, card, -1),
    commandZone: [...deck.commandZone, { ...inDeck(deck, card), quantity: 1 }],
  }
}

/** Returns a commander to the deck, with every copy a pasted list gave it. */
export function stepDown(deck: DeckContent, card: LibraryCard): DeckContent {
  const quantity = deck.commandZone.find((other) => other.name === card.name)?.quantity ?? 1
  return {
    ...deck,
    // A deck that had a commander goes on wanting one.
    format: 'Commander',
    commandZone: deck.commandZone.filter((other) => other.name !== card.name),
    cards: changeCardQuantity(deck.cards, card, quantity),
  }
}

/** Brings the deck to its size with basic lands, split the way its costs ask for. */
export function fillWithLands(deck: DeckContent, missing: number): DeckContent {
  const lands = landSplit([...deck.commandZone, ...deck.cards], missing)
  return LAND_COLORS.reduce(
    (filled, land) =>
      lands[land]
        ? {
            ...filled,
            cards: changeCardQuantity(
              filled.cards,
              inDeck(filled, libraryCard(basicLand(land), 1)),
              lands[land],
            ),
          }
        : filled,
    deck,
  )
}

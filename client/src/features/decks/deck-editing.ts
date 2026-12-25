import { decklistRejectionCause } from '@shared/cards/decklist-rejection'
import { formatDecklist } from '@shared/cards/parse-decklist'
import type { DeckContent, LibraryCard } from './deck-value'

export type EditableSections = { mainboard: LibraryCard[]; sideboard: LibraryCard[] }
export type EditableSection = keyof EditableSections

export function changeCardQuantity(
  cards: LibraryCard[],
  card: LibraryCard,
  delta: number,
): LibraryCard[] {
  const existing = cards.find((entry) => entry.name === card.name)
  const quantity = (existing?.quantity ?? 0) + delta
  if (quantity <= 0) {
    return cards.filter((entry) => entry.name !== card.name)
  }
  return existing
    ? cards.map((entry) => (entry.name === card.name ? { ...entry, quantity } : entry))
    : [...cards, { ...card, quantity }]
}

export function moveDeckCard(
  sections: EditableSections,
  from: EditableSection,
  name: string,
): EditableSections {
  const card = sections[from].find((entry) => entry.name === name)
  if (!card) {
    return sections
  }
  const to = from === 'mainboard' ? 'sideboard' : 'mainboard'
  return {
    ...sections,
    [from]: changeCardQuantity(sections[from], card, -1),
    [to]: changeCardQuantity(sections[to], card, 1),
  }
}

/** Saved formats whose legality differs from the decklist's inferred game type. */
const GAME_TYPES: Partial<Record<string, string>> = { Commander: 'commander', Brawl: 'brawl' }

/** What the engine checks a deck by. */
export function checkedDeck(deck: DeckContent): { text: string; gameType?: string } {
  const rows = (cards: LibraryCard[]) => cards.map((card) => ({ card, quantity: card.quantity }))
  return {
    text: formatDecklist({
      mainboard: rows(deck.cards),
      sideboard: rows(deck.sideboard),
      commandZone: rows(deck.commandZone),
    }),
    gameType: GAME_TYPES[deck.format],
  }
}

/** Why a deck may not be played, apart from its size, which its count already shows. */
export function legalityErrors(errors: string[]): string[] {
  return errors.filter((error) => !['deck_size', 'empty'].includes(decklistRejectionCause(error)))
}

/** The cards the errors name, each with its reason. */
export function cardProblems(errors: string[], names: string[]): Map<string, string> {
  const problems = new Map<string, string>()
  for (const error of errors) {
    let rest = error
    // The longest first, so that a card is not taken for one whose name it contains.
    for (const name of [...names].sort((a, b) => b.length - a.length)) {
      const written = [name, name.split(' // ')[0]!].find((text) => rest.includes(text))
      if (written) {
        problems.set(name, problems.get(name) ?? error)
        rest = rest.replaceAll(written, '')
      }
    }
  }
  return problems
}

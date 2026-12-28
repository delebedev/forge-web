import type { TableDeck } from '@contract/table-wire'
import { DECK_SIZES } from '@features/decks/deck-changes'
import { changeCardQuantity } from '@features/decks/deck-editing'
import { libraryCard, type DeckContent, type LibraryCard } from '@features/decks/deck-value'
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

function restoreRows(section: string, pool: Map<string, DraftCard>): LibraryCard[] | undefined {
  let rows: LibraryCard[] = []
  for (const line of section.split('\n')) {
    const match = /^([1-9]\d*) (.+)$/.exec(line)
    if (!match) {
      return
    }
    const quantity = Number(match[1])
    const name = match[2]!
    const land = LAND_COLORS.find((candidate) => candidate === name)
    const card = pool.get(name) ?? (land && basicLand(land))
    if (!card || !Number.isSafeInteger(quantity)) {
      return
    }
    rows = changeCardQuantity(rows, libraryCard(card, quantity), quantity)
  }
  return rows
}

/** Reopen a list from this builder, retaining its exact main and sideboard counts. */
export function restorePodDeck(deck: TableDeck, pool: DraftCard[]): DeckContent | undefined {
  const text = deck.list.trim().replaceAll('\r\n', '\n')
  if (!text.startsWith('[Deck]\n')) {
    return
  }
  const [main, side, extra] = text.slice('[Deck]\n'.length).split('\n[Sideboard]\n')
  const byName = new Map(pool.map((card) => [card.name, card]))
  const cards = restoreRows(main!, byName)
  const sideboard = side === undefined ? [] : restoreRows(side, byName)
  if (extra !== undefined || !cards || !sideboard) {
    return
  }
  return { name: deck.name, format: 'Limited', cards, sideboard, commandZone: [] }
}

/** Every card a deck can take, with what the search and the headings need to know about it. */
import { indexDraftCard } from '@shared/cards/catalog'
import type { CardIndex } from '@shared/cards/card-index'
import { cardSearchKey } from '@shared/cards/card-search'
import type { CommanderColors } from '@shared/cards/commander'
import { cardKind, type CardKind } from './deck-piles'
import { libraryCard, type LibraryCard } from './deck-value'

export interface CardToAdd {
  card: LibraryCard
  kind: CardKind
  /** Its colors in a Commander deck, when the index knows them. */
  identity?: readonly string[]
  key: string
  canLead: boolean
}

/** Cards that belong to other games than those played here. */
const ELSEWHERE = /\b(Plane|Phenomenon|Scheme|Vanguard|Conspiracy|Dungeon|Token|Emblem)\b/

export function cardToAdd(card: LibraryCard, canLead = false): CardToAdd {
  return {
    card,
    kind: cardKind(card),
    key: cardSearchKey(card.name),
    canLead,
  }
}

const known = new WeakMap<CardIndex, CardToAdd[]>()

/** The whole catalog in alphabetical order. */
export function catalogCards(index: CardIndex): CardToAdd[] {
  let cards = known.get(index)
  if (!cards) {
    const { compare } = new Intl.Collator('en')
    cards = index.cards
      .map((card, row) => ({ card, names: index.searchNames[row]! }))
      .filter(({ card }) => !ELSEWHERE.test(card.types ?? ''))
      .map(({ card, names }) => ({
        ...cardToAdd(libraryCard(indexDraftCard(card), 1), card.canBeCommander),
        identity: card.colorIdentity,
        // A face's name finds the card too; a search term has no spaces to match across them.
        key: names.join(' '),
      }))
      .sort((a, b) => compare(a.card.name, b.card.name))
    known.set(index, cards)
  }
  return cards
}

const within = (colors: readonly string[], allowed: ReadonlySet<string>) =>
  colors.every((color) => allowed.has(color))

export interface CardFilter {
  query: string
  /** Any of these colors, `C` for none. */
  colors: ReadonlySet<string>
  /** What the commanders allow, which binds every card of the deck. Null does not narrow. */
  commander: CommanderColors | null
  /** The deck's colors, which only the headings of an untouched search keep to. */
  deck: ReadonlySet<string>
}

export function matchingCards(
  cards: CardToAdd[],
  { query, colors, commander, deck }: CardFilter,
): CardToAdd[] {
  const needle = cardSearchKey(query)
  const untouched = !needle && !colors.size
  return cards.filter(({ card, identity, key }) => {
    if (
      commander &&
      identity &&
      !within(identity, commander.identity) &&
      !commander.also.has(card.name)
    ) {
      return false
    }
    if (untouched) {
      // An Arena rebalanced card is found by its name only.
      return !card.name.startsWith('A-') && (commander || !deck.size || within(card.colors, deck))
    }
    return (
      key.includes(needle) &&
      (!colors.size ||
        (card.colors.length ? card.colors.some((color) => colors.has(color)) : colors.has('C')))
    )
  })
}

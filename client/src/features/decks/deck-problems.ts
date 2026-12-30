/** What stands between a deck and a game, apart from its size. */
import { useEffect, useMemo, useState } from 'react'
import { canPair } from '@shared/cards/commander'
import type { CardIndex } from '@shared/cards/card-index'
import { decklistRejectionCause } from '@shared/cards/decklist-rejection'
import { validateDecklist, type DecklistChecker } from '@shared/cards/parse-decklist'
import { cardProblems, changeCardQuantity, checkedDeck, legalityErrors } from './deck-editing'
import { deckKind, isUnknown } from './deck-changes'
import type { DeckContent, LibraryCard } from './deck-value'

/** A pause in the player's changes, so the engine checks a deck and not every step towards it. */
const CHECK_AFTER_MS = 600
/** More cards than this outside the commander's colors point at the commander instead. */
const WRONG_COLOR_ROWS = 3

const isColorError = (error: string) => decklistRejectionCause(error) === 'color_identity'

/**
 * Why the engine would refuse the deck. It keeps the last answer while a new one is on its way, but
 * not what that answer says of colors once other commanders lead the deck.
 */
export function useLegality(deck: DeckContent, wanted: boolean, checker?: DecklistChecker) {
  const [answer, setAnswer] = useState<{
    text: string
    gameType?: string
    leaders: string
    errors: string[]
    /** The errors that do not depend on who leads the deck. */
    otherErrors: string[]
    unavailable: boolean
    unsupported: string | undefined
    engineFailed: boolean
  }>()
  const [attempt, setAttempt] = useState(0)
  const found = (cards: LibraryCard[]) => cards.filter((card) => !isUnknown(card))
  const known = { ...deck, cards: found(deck.cards), sideboard: found(deck.sideboard) }
  const { text, gameType } = checkedDeck(known)
  const leaders = known.commandZone.map((card) => card.name).join('\n')
  const asks = wanted && known.cards.length + known.commandZone.length > 0
  useEffect(() => {
    if (!asks) {
      return
    }
    let active = true
    const wait = setTimeout(() => {
      void validateDecklist(text, gameType, checker).then((result) => {
        if (active) {
          const unavailable = !result.ok && !!result.unavailable
          const errors = result.ok || unavailable ? [] : legalityErrors(result.errors)
          setAnswer({
            text,
            gameType,
            leaders,
            errors,
            otherErrors: errors.filter((error) => !isColorError(error)),
            unavailable,
            unsupported:
              !result.ok && result.unavailable === 'browser_unsupported'
                ? result.errors[0]
                : undefined,
            engineFailed: !result.ok && result.unavailable === 'checker_failed',
          })
        }
      })
    }, CHECK_AFTER_MS)
    return () => {
      active = false
      clearTimeout(wait)
    }
  }, [text, gameType, leaders, asks, checker, attempt])
  const pending = asks && (answer?.text !== text || answer?.gameType !== gameType)
  return {
    errors: (asks && (answer?.leaders === leaders ? answer.errors : answer?.otherErrors)) || [],
    pending,
    /** The engine could not be asked last time, so nothing says that the deck may start a game. */
    unavailable: asks && !!answer?.unavailable,
    /** What to tell a player whose browser cannot run the engine; asking again cannot help. */
    unsupported: asks ? answer?.unsupported : undefined,
    /** This browser's own engine failed, not the one of a table's host. */
    engineFailed: asks && !!answer?.engineFailed,
    retry: () => {
      setAnswer(undefined)
      setAttempt((now) => now + 1)
    },
  }
}

export interface DeckProblems {
  /** Cards of the deck to choose the commander from, or null when it has one or needs none. */
  commanders: LibraryCard[] | null
  /** Cards of the deck that can lead it beside its commander. */
  partners: LibraryCard[]
  unknown: LibraryCard[]
  /** Cards to outline, each with its reason. */
  cards: ReadonlyMap<string, string>
  /** How many cards the commander's colors leave out, when listing each says less. */
  wrongColors: number
  /** What the engine says about the deck as a whole. */
  other: string[]
  /** How many things to settle before the deck can start a game. */
  count: number
}

export const shortName = (name: string) => name.split(' // ')[0]!.split(',')[0]!

export function deckProblems(
  deck: DeckContent,
  errors: string[],
  index: CardIndex | null,
): DeckProblems {
  const commander = deckKind(deck) === 'commander'
  const { commandZone } = deck
  // Without the card index nothing is known about any card.
  const unknown = index
    ? [...deck.cards, ...deck.sideboard]
        .filter(isUnknown)
        .reduce<LibraryCard[]>((rows, card) => changeCardQuantity(rows, card, card.quantity), [])
    : []
  const canLead = (card: LibraryCard) => Boolean(index?.card(card.name)?.canBeCommander)
  const commanders = commander && !commandZone.length ? deck.cards.filter(canLead) : null
  const [first] = commandZone
  const partners =
    first && commandZone.length === 1
      ? deck.cards.filter((card) => canLead(card) && canPair(first, card))
      : []

  const written = [
    ...commandZone,
    ...deck.cards,
    ...deck.sideboard,
    ...(deck.companions ?? []),
  ].map((card) => card.name)
  const ruled = errors.filter(
    (error) => !['commander_missing', 'card_not_found'].includes(decklistRejectionCause(error)),
  )
  // Colors are the engine's to judge: a color indicator shows in nothing the page knows of a card.
  const offColor = ruled.filter(isColorError)
  const rest = ruled.filter((error) => !offColor.includes(error))
  const cards = cardProblems(rest, written)
  const outside = cardProblems(offColor, written)
  const named = [...cards.values(), ...outside.values()]
  const other = ruled.filter((error) => !named.includes(error))
  const leaders = commandZone.map((card) => shortName(card.name)).join(' and ')
  for (const name of outside.keys()) {
    cards.set(name, `Not in ${leaders}’s colors`)
  }
  for (const choice of deck.companions ?? []) {
    if (index && !index.card(choice.name)) {
      cards.set(choice.name, 'Companion unavailable. Choose another or remove it.')
    }
  }
  const wrongColors = outside.size > WRONG_COLOR_ROWS ? outside.size : 0
  return {
    commanders,
    partners,
    unknown,
    cards,
    wrongColors,
    other,
    count:
      (commanders ? 1 : 0) +
      unknown.length +
      other.length +
      (wrongColors ? cards.size - wrongColors + 1 : cards.size),
  }
}

export function useDeckProblems(
  deck: DeckContent,
  index: CardIndex | null,
  checked: boolean,
  checker?: DecklistChecker,
) {
  const { errors, ...check } = useLegality(deck, checked, checker)
  const problems = useMemo(() => deckProblems(deck, errors, index), [deck, errors, index])
  return { ...problems, ...check }
}

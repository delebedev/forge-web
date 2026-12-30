/** The bundled decks as complete library values. They need no account and cannot be changed. */

import { useEffect, useMemo, useState } from 'react'
import { COMMANDER_DECKS, PRECONSTRUCTED_DECKS } from '@features/game-setup/preconstructed'
import { loadCardIndex, type CardIndex } from '@shared/cards/card-index'
import { parseStarterDeck } from '../../../../content/decks/starter-decks'
import { cardMetadata, savedDeck, type SavedDeck } from './deck-value'

const BUNDLED = [...PRECONSTRUCTED_DECKS, ...COMMANDER_DECKS]

export function isReadyMadeDeck(id: string | undefined): boolean {
  return BUNDLED.some((deck) => deck.id === id)
}

function readyMadeDecks(index: CardIndex | null): SavedDeck[] {
  return BUNDLED.map(({ id, name, content, description, cards: [cover] }) => {
    const list = { id, playerId: '', ...parseStarterDeck(name, content ?? '').request }
    const deck = savedDeck(list, cardMetadata([list], index))
    return {
      ...deck,
      description: description ?? deck.description,
      ...(cover && { coverName: cover.name }),
      userOwned: false,
    }
  })
}

/**
 * Every ready-made deck, once the card index has loaded or failed to. After a
 * failure the decks lack card details; opening another deck asks for them again.
 */
export function useReadyMadeDecks(openDeckId: string | undefined): {
  decks: SavedDeck[]
  loading: boolean
} {
  const [index, setIndex] = useState<CardIndex | null>()
  const loaded = Boolean(index)
  useEffect(() => {
    if (loaded) {
      return
    }
    let active = true
    void loadCardIndex()
      .catch(() => null)
      .then((result) => active && setIndex(result))
    return () => {
      active = false
    }
  }, [openDeckId, loaded])
  const decks = useMemo(() => (index === undefined ? [] : readyMadeDecks(index)), [index])
  return { decks, loading: index === undefined }
}

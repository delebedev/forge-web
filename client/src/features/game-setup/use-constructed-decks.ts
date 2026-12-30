import { useEffect, useState } from 'react'
import type { DeckDetail } from '@shared/api/contracts'

type Load = { status: 'loading' | 'failed' } | { status: 'ready'; decks: DeckDetail[] }
const loading: Load = { status: 'loading' }
let state: Load = loading
let request: Promise<Load> | undefined

export function isChallengeDeck(deck: DeckDetail | null, starters: readonly DeckDetail[]): boolean {
  return !!(
    deck &&
    !deck.hasCommander &&
    !deck.userOwned &&
    deck.id.startsWith('precon:') &&
    !starters.some(({ id }) => id === deck.id)
  )
}

/** A remembered built-in pick follows the installed list, not a snapshot from an older version. */
export function installedChallengeDeck(
  deck: DeckDetail | null,
  starters: readonly DeckDetail[],
  catalogue: Load,
): DeckDetail | null {
  return catalogue.status === 'ready' && isChallengeDeck(deck, starters)
    ? (catalogue.decks.find(({ id }) => id === deck?.id) ?? null)
    : deck
}

/** Leave the lists out of the initial application bundle and Commander setup. */
export function useConstructedDecks(enabled: boolean): Load {
  const [result, setResult] = useState<Load>(state)
  useEffect(() => {
    if (!enabled) {
      return
    }
    let active = true
    request ??= import('./constructed-decks').then(
      ({ constructedDecks }) => (state = { status: 'ready', decks: constructedDecks }),
      () => (state = { status: 'failed' }),
    )
    void request.then((loaded) => active && setResult(loaded))
    return () => {
      active = false
    }
  }, [enabled])
  return enabled ? result : loading
}

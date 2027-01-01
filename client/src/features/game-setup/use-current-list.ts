import { useEffect, useRef } from 'react'
import { useDecksSnapshot } from '@features/decks/decks-hooks'
import { decksStore } from '@features/decks/decks-store'
import type { DeckDetail } from '@shared/api/contracts'

/** A pick remembered from an earlier visit may predate edits made in Decks, or a move to the account. */
export function useCurrentList(deck: DeckDetail | null, show: (deck: DeckDetail) => void) {
  const library = useDecksSnapshot()
  const refreshed = useRef<string | null>(null)
  const latest = useRef(deck)
  useEffect(() => {
    latest.current = deck
  }, [deck])
  useEffect(() => {
    const moved = deck && decksStore.current(deck)
    if (moved && moved !== deck) {
      show(moved)
      return
    }
    const saved = deck && library.decks.find(({ id }) => id === deck.id)
    const key = saved && JSON.stringify([saved.id, saved.name, saved.content])
    // The library loads one deck at a time.
    if (
      !key ||
      (saved.name === deck.name && saved.content === deck.content) ||
      refreshed.current === key ||
      decksStore.snapshot().loadingDetail
    ) {
      return
    }
    refreshed.current = key
    void decksStore.fetchDeckDetail(saved.id).then((current) => {
      // The player may have chosen another deck since.
      if (current && current.id === latest.current?.id) {
        show(current)
      }
    })
  }, [library.decks, library.loadingDetail, deck, show])
}

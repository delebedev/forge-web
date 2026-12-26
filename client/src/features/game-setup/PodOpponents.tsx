import { useState } from 'react'
import { DeckPickerModal } from '@features/decks/DeckPickerModal'
import { decksStore } from '@features/decks/decks-store'
import type { DeckDetail } from '@shared/api/contracts'
import { SeatLine } from './SeatLine'
import { COMMANDER_DECKS } from './preconstructed'
import { isUnavailableDeck } from './recent-decks'
import { deckSizeError } from './deck-size'
import styles from './GameSetup.module.css'

/** An opponent's place at the table, for its deck in the page. */
export function podSeat(deck: DeckDetail, seat: number) {
  return { seat: `opponent-${seat + 1}`, owner: `Opponent ${seat + 1}’s deck`, deck }
}

export function PodOpponents({
  decks,
  hasSavedDecks,
  onChoose,
}: {
  decks: DeckDetail[]
  hasSavedDecks: boolean
  onChoose: (seat: number, deck: DeckDetail) => void
}) {
  const [browsing, setBrowsing] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  function choose(seat: number, id: string) {
    setError(null)
    if (id === 'library') {
      decksStore.clearSelection()
      setBrowsing(seat)
      return
    }
    const deck = COMMANDER_DECKS.find((choice) => choice.id === id)
    if (deck) {
      onChoose(seat, deck)
    }
  }
  return (
    <fieldset className={styles.lineup}>
      <legend>Opposing commanders</legend>
      {decks.map((deck, seat) => (
        <div key={seat} className={styles.seat}>
          <label className={styles.opponent}>
            Opponent {seat + 1}
            <select value={deck.id} onChange={(event) => choose(seat, event.target.value)}>
              {COMMANDER_DECKS.map((choice) => (
                <option key={choice.id} value={choice.id}>
                  {choice.commandZone?.[0]?.name}
                </option>
              ))}
              {deck.userOwned && (
                <optgroup label="Saved deck">
                  <option value={deck.id}>{deck.commandZone?.[0]?.name}</option>
                </optgroup>
              )}
              {hasSavedDecks && <option value="library">Browse saved decks…</option>}
            </select>
          </label>
          {deck.userOwned && <p className={styles.savedName}>Saved · {deck.name}</p>}
          <SeatLine {...podSeat(deck, seat)} compare />
        </div>
      ))}
      {error && (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      )}
      {browsing !== null && (
        <DeckPickerModal
          open
          requireCommander
          onClose={() => setBrowsing(null)}
          onSelect={(deck) => {
            setBrowsing(null)
            if (!deck.hasCommander || isUnavailableDeck(deck)) {
              setError(deckSizeError(deck) ?? 'Choose a playable Commander deck.')
              return
            }
            onChoose(browsing, deck)
          }}
        />
      )}
    </fieldset>
  )
}

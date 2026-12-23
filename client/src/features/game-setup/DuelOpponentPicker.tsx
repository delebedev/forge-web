import { deckDetailToGreDeck } from '@engine/runtime/gre-match'
import type { AiMode, DeckDetail } from '@shared/api/contracts'
import styles from './GameSetup.module.css'

export function DuelOpponentPicker({
  mode,
  onModeChange,
  selected,
  readyMade,
  hasSavedDecks,
  onChoose,
  onBrowse,
}: {
  mode: AiMode
  onModeChange: (mode: AiMode) => void
  selected: DeckDetail | null
  readyMade: readonly DeckDetail[]
  hasSavedDecks: boolean
  onChoose: (deck: DeckDetail) => void
  onBrowse: () => void
}) {
  function choose(id: string) {
    if (id === 'library') {
      onBrowse()
      return
    }
    const deck = readyMade.find((item) => item.id === id)
    if (deck) {
      onChoose(deck)
    }
  }

  return (
    <>
      <label className={styles.opponent}>
        AI opponent
        <select value={mode} onChange={(e) => onModeChange(e.target.value as AiMode)}>
          <option value="random">A random ready-made deck</option>
          <option value="mirror">Play against the same deck</option>
          <option value="pick">Choose an opponent deck</option>
        </select>
      </label>
      {mode === 'pick' && (
        <>
          <label className={styles.opponent}>
            Opponent deck
            <select value={selected?.id ?? ''} onChange={(e) => choose(e.target.value)}>
              <option value="" disabled>
                Choose a deck
              </option>
              <optgroup label="Ready-made decks">
                {readyMade.map((deck) => (
                  <option key={deck.id} value={deck.id}>
                    {deck.name}
                  </option>
                ))}
              </optgroup>
              {selected && !readyMade.some((deck) => deck.id === selected.id) && (
                <option value={selected.id}>{selected.name}</option>
              )}
              {hasSavedDecks && <option value="library">Browse saved decks…</option>}
            </select>
          </label>
          {selected && (
            <details className={styles.deckList} aria-label="Opponent deck list">
              <summary>View opponent deck list</summary>
              <pre>{deckDetailToGreDeck(selected)}</pre>
            </details>
          )}
        </>
      )}
    </>
  )
}

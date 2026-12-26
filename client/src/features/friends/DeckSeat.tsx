import { lazy, Suspense, useState } from 'react'
import { deckDetailToGreDeck } from '@engine/runtime/gre-match'
import { COMMANDER_DECKS, PRECONSTRUCTED_DECKS } from '@features/game-setup/preconstructed'
import { pastedDeck } from '@features/game-setup/pasted-deck'
import { deckFitsGameType } from '@features/game-setup/setup-game-start'
import { deckDetailSizeProblem } from '@features/game-setup/deck-size'
import { ViewDeck } from '@features/decks/ViewDeck'
import type { DeckDetail } from '@shared/api/contracts'
import { DeckImportDialog } from '@shared/cards/DeckImportDialog'
import type { DecklistChecker } from '@shared/cards/parse-decklist'
import { artCropUrl, scryfallUrl } from '@shared/cards/scryfall'
import { Button } from '@shared/ui/Button'
import type { Format, FriendDeck } from './friend-link'
import styles from './Friends.module.css'

const DeckPickerModal = lazy(() =>
  import('@features/decks/DeckPickerModal').then(({ DeckPickerModal }) => ({
    default: DeckPickerModal,
  })),
)

/** A deck as a table carries it. */
export function pack(deck: DeckDetail): FriendDeck {
  return {
    name: deck.name.trim().slice(0, 180) || 'Imported deck',
    list: deckDetailToGreDeck(deck) ?? '',
  }
}

export function startersFor(format: Format): DeckDetail[] {
  return format === 'commander' ? COMMANDER_DECKS : PRECONSTRUCTED_DECKS
}

/** The ways to choose a deck: a starter, a saved deck or a pasted list. */
export function DeckPicker({
  label,
  place,
  format,
  picked,
  checkDeck,
  canUseSavedDecks,
  offer,
  connected = true,
  onSelect,
}: {
  label: string
  /** Tells the buttons apart where a page has several pickers, such as "seat 3". */
  place?: string
  format: Format
  picked: Pick<DeckDetail, 'id' | 'name'> | null
  checkDeck: DecklistChecker
  canUseSavedDecks: boolean
  offer?: string | null
  /** The dialogs stay open while a connection drops, when a choice would get lost. */
  connected?: boolean
  onSelect: (deck: DeckDetail | null) => void
}) {
  const commander = format === 'commander'
  const decks = startersFor(format)
  const [dialog, setDialog] = useState<'paste' | 'saved' | null>(null)
  const [error, setError] = useState('')
  function choose(deck: DeckDetail | null) {
    setDialog(null)
    if (!connected) {
      setError('The connection dropped, so your deck did not change. Choose it again.')
      return
    }
    if (deck) {
      const problem = deckDetailSizeProblem(deck)
      if (!deckFitsGameType(deck, format) || !pack(deck).list || pack(deck).list.length > 100_000) {
        setError(
          problem ??
            (Boolean(deck.hasCommander) !== commander
              ? commander
                ? 'Choose a deck with a commander.'
                : 'Choose a deck without a commander.'
              : 'This list is empty or too long. Choose another deck.'),
        )
        return
      }
    }
    setError('')
    onSelect(deck)
  }
  const custom = picked && !decks.some((deck) => deck.id === picked.id)
  return (
    <>
      <div className={styles.pick}>
        <select
          aria-label={label}
          value={picked?.id ?? (offer ? 'loan' : '')}
          onChange={(event) => {
            choose(decks.find((deck) => deck.id === event.currentTarget.value) ?? null)
          }}
        >
          {!picked && !offer && (
            <option value="" disabled>
              Choose a deck
            </option>
          )}
          {offer && <option value="loan">Borrow {offer}</option>}
          {custom && <option value={picked.id}>{picked.name || 'Imported deck'}</option>}
          <optgroup label="Starter decks">
            {decks.map((deck) => (
              <option key={deck.id} value={deck.id}>
                {deck.name}
              </option>
            ))}
          </optgroup>
        </select>
        <div className={styles.actions}>
          {canUseSavedDecks && (
            <Button
              variant="secondary"
              size="compact"
              aria-label={place && `Saved decks for ${place}`}
              onClick={() => setDialog('saved')}
            >
              Saved decks
            </Button>
          )}
          <Button
            variant="secondary"
            size="compact"
            aria-label={place && `Paste deck list for ${place}`}
            onClick={() => setDialog('paste')}
          >
            Paste deck list
          </Button>
        </div>
        {error && <p role="alert">{error}</p>}
      </div>
      {canUseSavedDecks && dialog === 'saved' && (
        <Suspense fallback={null}>
          <DeckPickerModal
            open
            requireCommander={commander}
            onClose={() => setDialog(null)}
            onSelect={choose}
          />
        </Suspense>
      )}
      {dialog === 'paste' && (
        <DeckImportDialog
          source="setup"
          checker={checkDeck}
          format={commander ? 'Commander' : 'Timeless'}
          destination="play"
          onClose={() => setDialog(null)}
          onImport={({ name, deck }) => choose(pastedDeck(name, deck))}
        />
      )}
    </>
  )
}

export function DeckSeat({
  seat,
  title,
  format,
  picked,
  checkDeck,
  canUseSavedDecks,
  offer,
  onSelect,
}: {
  /** Names this seat for its deck in the page. */
  seat: string
  title: string
  format: Format
  picked: DeckDetail | null
  checkDeck: DecklistChecker
  canUseSavedDecks: boolean
  offer?: string | null
  onSelect: (deck: DeckDetail | null) => void
}) {
  const cover = picked?.commandZone?.[0] ?? picked?.cards[0]
  return (
    <section className={styles.seat} aria-label={title}>
      <div className={styles.cover}>
        {cover && <img src={artCropUrl(scryfallUrl(cover))} alt="" />}
        <div>
          <span className={styles.kicker}>{title}</span>
          <h2>{picked?.name || offer || 'Imported deck'}</h2>
          <p>
            {picked ? picked.description || cover?.name : 'Your friend is lending you this deck'}
          </p>
          {picked && <ViewDeck seat={seat} owner={title} />}
        </div>
      </div>
      <DeckPicker
        label={title}
        format={format}
        picked={picked}
        checkDeck={checkDeck}
        canUseSavedDecks={canUseSavedDecks}
        offer={offer}
        onSelect={onSelect}
      />
    </section>
  )
}

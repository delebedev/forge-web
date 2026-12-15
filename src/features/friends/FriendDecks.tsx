import { lazy, Suspense, useState } from 'react'
import { deckDetailToGreDeck } from '@engine/runtime/gre-match'
import {
  COMMANDER_DECKS,
  PRECONSTRUCTED_DECKS,
  pastedDeck,
} from '@features/game-setup/preconstructed'
import { deckFitsGameType } from '@features/game-setup/setup-game-start'
import { deckDetailSizeProblem } from '@features/game-setup/deck-size'
import type { DeckDetail } from '@shared/api/contracts'
import { DeckImportDialog } from '@shared/cards/DeckImportDialog'
import { artCropUrl, scryfallUrl } from '@shared/cards/scryfall'
import { Button } from '@shared/ui/Button'
import type { Format, FriendDeck } from './friend-link'
import type { FriendRoom, RoomState } from './friend-room'
import styles from './Friends.module.css'

const DeckPickerModal = lazy(() =>
  import('@features/decks/DeckPickerModal').then(({ DeckPickerModal }) => ({
    default: DeckPickerModal,
  })),
)

type DeckSetupActions = Pick<FriendRoom, 'host' | 'join' | 'checkDeck'>
type DeckSetupState = Pick<RoomState, 'host' | 'format' | 'invite' | 'loan' | 'error'>

function pack(deck: DeckDetail): FriendDeck {
  return {
    name: deck.name.trim().slice(0, 180) || 'Imported deck',
    list: deckDetailToGreDeck(deck) ?? '',
  }
}

function DeckSeat({
  title,
  format,
  picked,
  checkDeck,
  showCoverArt,
  canUseSavedDecks,
  offer,
  onSelect,
}: {
  title: string
  format: Format
  picked: DeckDetail | null
  checkDeck: DeckSetupActions['checkDeck']
  showCoverArt: boolean
  canUseSavedDecks: boolean
  offer?: string | null
  onSelect: (deck: DeckDetail | null) => void
}) {
  const commander = format === 'commander'
  const decks = commander ? COMMANDER_DECKS : PRECONSTRUCTED_DECKS
  const [dialog, setDialog] = useState<'paste' | 'saved' | null>(null)
  const [error, setError] = useState('')
  const cover = picked?.commandZone?.[0] ?? picked?.cards[0]
  function choose(deck: DeckDetail | null) {
    setDialog(null)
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
    <section className={styles.seat} aria-label={title}>
      <div className={styles.cover}>
        {showCoverArt && cover && <img src={artCropUrl(scryfallUrl(cover))} alt="" />}
        <div>
          <span className={styles.kicker}>{title}</span>
          <h2>{picked?.name || offer || 'Imported deck'}</h2>
          <p>
            {picked ? picked.description || cover?.name : 'Your friend is lending you this deck'}
          </p>
        </div>
      </div>
      <div className={styles.pick}>
        <select
          aria-label={title}
          value={picked?.id ?? 'loan'}
          onChange={(event) => {
            choose(decks.find((deck) => deck.id === event.currentTarget.value) ?? null)
          }}
        >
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
            <Button variant="secondary" size="compact" onClick={() => setDialog('saved')}>
              Saved decks
            </Button>
          )}
          <Button variant="secondary" size="compact" onClick={() => setDialog('paste')}>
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
    </section>
  )
}

function Seats({
  room,
  state,
  format,
  showCoverArt,
  canUseSavedDecks,
}: {
  room: DeckSetupActions
  state: DeckSetupState
  format: Format
  showCoverArt: boolean
  canUseSavedDecks: boolean
}) {
  const { host, loan, invite } = state
  const defaults = format === 'commander' ? COMMANDER_DECKS : PRECONSTRUCTED_DECKS
  const [mine, setMine] = useState<DeckDetail | null>(!host && loan ? null : defaults[host ? 0 : 1])
  const [offer, setOffer] = useState(false)
  const [second, setSecond] = useState(defaults[1])
  return (
    <>
      <div className={styles.seats}>
        <DeckSeat
          title="Your deck"
          format={format}
          picked={mine}
          checkDeck={room.checkDeck}
          showCoverArt={showCoverArt}
          canUseSavedDecks={canUseSavedDecks}
          offer={host ? null : loan}
          onSelect={setMine}
        />
        {host && offer ? (
          <DeckSeat
            title="Deck to lend"
            format={format}
            picked={second}
            checkDeck={room.checkDeck}
            showCoverArt={showCoverArt}
            canUseSavedDecks={canUseSavedDecks}
            onSelect={(deck) => deck && setSecond(deck)}
          />
        ) : (
          <section className={styles.other}>
            <div className={styles.backs} aria-hidden="true">
              <i />
              <i />
            </div>
            <h2>{host ? 'Your friend’s deck' : 'Your friend is ready'}</h2>
            <p>
              {host
                ? 'They can bring their own deck, pick a starter or borrow one of yours.'
                : 'Joining starts the game. If you paste a deck list, we’ll send it to your friend’s browser to check it.'}
            </p>
            {host && (
              <Button variant="secondary" size="compact" onClick={() => setOffer(true)}>
                Lend a deck
              </Button>
            )}
          </section>
        )}
      </div>
      {host && offer && (
        <div className={styles.loan}>
          <span>Your friend can still choose their own deck.</span>
          <Button size="compact" variant="secondary" onClick={() => setOffer(false)}>
            Remove deck
          </Button>
        </div>
      )}
      <footer className={styles.footer}>
        <p>
          {host
            ? 'Invite someone you trust. Your browser runs the game and has access to both hands and decks.'
            : 'Only join someone you trust. Your friend’s browser runs the game and has access to both hands and decks.'}
        </p>
        {host ? (
          <Button
            disabled={!mine}
            onClick={() =>
              mine && void room.host(format, pack(mine), offer ? pack(second) : undefined)
            }
          >
            {invite ? 'Ready' : 'Create invite link'}
          </Button>
        ) : (
          <Button onClick={() => room.join(mine && pack(mine))}>Join game</Button>
        )}
      </footer>
    </>
  )
}

export function FriendDecks({
  room,
  state,
  showCoverArt = true,
  canUseSavedDecks = false,
}: {
  room: DeckSetupActions
  state: DeckSetupState
  showCoverArt?: boolean
  canUseSavedDecks?: boolean
}) {
  const [format, setFormat] = useState(state.format)
  return (
    <>
      <div className={styles.headline}>
        <h1>{state.host && !state.invite ? 'Play with a friend' : 'Choose your deck'}</h1>
        {state.host ? (
          <div className={styles.formats} role="group" aria-label="Format">
            {(['commander', 'constructed'] as const).map((value) => (
              <button
                key={value}
                type="button"
                aria-pressed={value === format}
                onClick={() => setFormat(value)}
              >
                {value}
              </button>
            ))}
          </div>
        ) : (
          <strong className={styles.format}>{format}</strong>
        )}
      </div>
      {state.error && <p role="alert">{state.error}</p>}
      <Seats
        key={format}
        room={room}
        state={state}
        format={format}
        showCoverArt={showCoverArt}
        canUseSavedDecks={canUseSavedDecks}
      />
    </>
  )
}

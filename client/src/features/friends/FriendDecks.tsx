import { useState } from 'react'
import type { DeckDetail } from '@shared/api/contracts'
import { Button } from '@shared/ui/Button'
import { SeatsLayout } from '@features/decks/DeckSurface'
import { useOpenDeck } from '@features/decks/open-seat'
import { Segmented } from '@shared/ui/Segmented'
import { DeckSeat, pack, startersFor } from './DeckSeat'
import type { Format } from './friend-link'
import type { FriendRoom, RoomState } from './friend-room'
import styles from './Friends.module.css'

type DeckSetupActions = Pick<FriendRoom, 'host' | 'join' | 'checkDeck'>
type DeckSetupState = Pick<RoomState, 'host' | 'format' | 'invite' | 'loan' | 'error'>

function Seats({
  room,
  state,
  format,
  canUseSavedDecks,
}: {
  room: DeckSetupActions
  state: DeckSetupState
  format: Format
  canUseSavedDecks: boolean
}) {
  const { host, loan, invite } = state
  const defaults = startersFor(format)
  const [mine, setMine] = useState<DeckDetail | null>(!host && loan ? null : defaults[host ? 0 : 1])
  const [offer, setOffer] = useState(false)
  const [second, setSecond] = useState(defaults[1])
  const open = useOpenDeck([
    { seat: 'mine', owner: 'Your deck', deck: mine },
    { seat: 'loan', owner: 'Deck to lend', deck: host && offer ? second : null },
  ])
  return (
    <SeatsLayout open={open} back="Both decks">
      <div className={styles.seats}>
        <DeckSeat
          seat="mine"
          title="Your deck"
          format={format}
          picked={mine}
          checkDeck={room.checkDeck}
          canUseSavedDecks={canUseSavedDecks}
          offer={host ? null : loan}
          onSelect={setMine}
        />
        {host && offer ? (
          <DeckSeat
            seat="loan"
            title="Deck to lend"
            format={format}
            picked={second}
            checkDeck={room.checkDeck}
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
    </SeatsLayout>
  )
}

export function FriendDecks({
  room,
  state,
  canUseSavedDecks = false,
}: {
  room: DeckSetupActions
  state: DeckSetupState
  canUseSavedDecks?: boolean
}) {
  const [format, setFormat] = useState(state.format)
  return (
    <>
      <div className={styles.headline}>
        <h1>{state.host && !state.invite ? 'Play with a friend' : 'Choose your deck'}</h1>
        {state.host ? (
          <Segmented
            label="Format"
            value={format}
            options={{ commander: 'Commander', constructed: 'Constructed' }}
            onChange={setFormat}
          />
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
        canUseSavedDecks={canUseSavedDecks}
      />
    </>
  )
}

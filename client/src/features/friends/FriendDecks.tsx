import { useState } from 'react'
import type { DeckDetail } from '@shared/api/contracts'
import { Button } from '@shared/ui/Button'
import { DeckSeat } from '@features/decks/DeckSeat'
import { SeatsLayout, SeatsPanel } from '@features/decks/DeckSurface'
import { DeckTiles } from '@features/decks/DeckTiles'
import { useDecksSnapshot } from '@features/decks/decks-hooks'
import { closeSeat, useOpenDeck, type SeatDeck } from '@features/decks/open-seat'
import { startersFor } from '@features/game-setup/preconstructed'
import { Segmented } from '@shared/ui/Segmented'
import type { Format } from './friend-link'
import type { FriendRoom, RoomState } from './friend-room'
import { pack } from './pack'
import styles from './Friends.module.css'

type DeckSetupActions = Pick<FriendRoom, 'host' | 'join' | 'checkDeck'>
type DeckSetupState = Pick<RoomState, 'host' | 'format' | 'invite' | 'loan' | 'error'>

function Seats({
  room,
  state,
  format,
}: {
  room: DeckSetupActions
  state: DeckSetupState
  format: Format
}) {
  const { host, loan, invite } = state
  const { loadingDetail } = useDecksSnapshot()
  const [checkingMine, setCheckingMine] = useState(false)
  const [checkingSecond, setCheckingSecond] = useState(false)
  const choosingDeck = loadingDetail || checkingMine || checkingSecond
  const defaults = startersFor(format)
  const [mine, setMine] = useState<DeckDetail | null>(!host && loan ? null : defaults[host ? 0 : 1])
  const [offer, setOffer] = useState(false)
  const [second, setSecond] = useState(defaults[1])
  const own: SeatDeck = { seat: 'mine', owner: 'Your deck', deck: mine, change: 'page' }
  const lent: SeatDeck = { seat: 'loan', owner: 'Deck to lend', deck: second, change: 'tiles' }
  const lending = host && offer
  const open = useOpenDeck(lending ? [own, lent] : [own])
  return (
    <SeatsLayout
      open={open}
      back="Your decks"
      tiles={
        <DeckTiles
          format={format}
          chosen={second}
          checkDeck={room.checkDeck}
          onChecking={setCheckingSecond}
          onChoose={(deck) => {
            setSecond(deck)
            closeSeat()
          }}
        />
      }
      main={
        <section aria-label="Choose your deck">
          <DeckTiles
            format={format}
            chosen={mine}
            others={
              !host && loan
                ? [{ label: `Borrow ${loan}`, chosen: !mine, onChoose: () => setMine(null) }]
                : []
            }
            checkDeck={room.checkDeck}
            onChecking={setCheckingMine}
            onChoose={(deck) => setMine(deck)}
          />
        </section>
      }
    >
      <SeatsPanel label="Your game">
        <DeckSeat {...own} empty={loan ?? 'Choose your deck'} />
        {lending && <DeckSeat {...lent} empty="Choose a deck" />}
        {host && (
          <>
            <p>
              {offer
                ? 'Your friend can still choose their own deck.'
                : 'Your friend can bring their own deck, pick a starter or borrow one of yours.'}
            </p>
            <Button variant="secondary" size="compact" onClick={() => setOffer(!offer)}>
              {offer ? 'Remove deck' : 'Lend a deck'}
            </Button>
          </>
        )}
        <p>
          {host
            ? 'Invite someone you trust. Your browser runs the game and has access to both hands and decks.'
            : 'Joining starts the game. Only join someone you trust. Your friend’s browser runs the game, checks the lists you paste and has access to both hands and decks.'}
        </p>
        {host ? (
          <Button
            disabled={!mine || choosingDeck}
            onClick={() => {
              closeSeat()
              void room.host(format, pack(mine!), offer ? pack(second) : undefined)
            }}
          >
            {invite ? 'Ready' : 'Create invite link'}
          </Button>
        ) : (
          <Button
            disabled={choosingDeck}
            onClick={() => {
              closeSeat()
              room.join(mine && pack(mine))
            }}
          >
            Join game
          </Button>
        )}
      </SeatsPanel>
    </SeatsLayout>
  )
}

export function FriendDecks({ room, state }: { room: DeckSetupActions; state: DeckSetupState }) {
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
      <Seats key={format} room={room} state={state} format={format} />
    </>
  )
}

import { useState } from 'react'
import { HOST_GRACE_MS, startProblem, type LastGame, type TableState } from '@contract/table-wire'
import { Button } from '@shared/ui/Button'
import { TextField } from '@shared/ui/Field'
import { SeatsLayout } from '@features/decks/DeckSurface'
import { DeckTiles } from '@features/decks/DeckTiles'
import { useDecksSnapshot } from '@features/decks/decks-hooks'
import { closeSeat, useOpenDeck } from '@features/decks/open-seat'
import { chooseDeck, seatDeck, TableSeat } from './TableSeat'
import { awayPlayers, hostName, isHost, seatAt, seatsShown } from './TableFrame'
import type { AskFor } from './TableDialog'
import type { TableSession } from './session'
import { TableLimitedDeckTiles } from './TableLimitedDeckTiles'
import styles from './Table.module.css'

function playerIn(table: TableState, number: number): string {
  return number === table.you ? 'you' : (seatAt(table, number)?.name ?? `seat ${number}`)
}

/** What the start still waits for, and for whom. */
export function waitingFor(table: TableState): string {
  const host = table.seats.find((seat) => seat.host)
  if (host && !host.connected) {
    return `Waiting for ${hostName(table)} to reconnect. The table closes after ${HOST_GRACE_MS / 1000} seconds.`
  }
  if (table.stage !== 'lobby') {
    return 'Waiting for the running game to end.'
  }
  const problem = startProblem(table.seats)
  if (!problem) {
    return host?.seat === table.you
      ? 'Everyone is ready. You can start the game.'
      : `Everyone is ready. Waiting for ${hostName(table)} to start the game.`
  }
  if (problem.why === 'few') {
    return `Waiting for a second player. ${
      host?.seat === table.you
        ? table.format === 'draft'
          ? 'Open a seat for your opponent.'
          : 'Open a seat or add a computer.'
        : `${hostName(table)} can open a seat.`
    }`
  }
  if (problem.why === 'open') {
    return `Waiting for someone to take seat ${problem.seat}.`
  }
  const who = playerIn(table, problem.seat)
  return problem.why === 'away'
    ? `Waiting for ${who} to reconnect.`
    : problem.why === 'deck'
      ? seatAt(table, problem.seat)?.kind === 'computer'
        ? `Waiting for ${hostName(table)} to choose a deck for ${who}.`
        : `Waiting for ${who} to choose a deck.`
      : `Waiting for ${who} to be ready.`
}

/** How the last game ended. */
export function lastGame(last: LastGame): string {
  switch (last.how) {
    case 'won':
      return `${last.name} won the last game.`
    case 'draw':
      return 'The last game was a draw.'
    case 'computers':
      return 'The computers won the last game.'
    case 'stopped':
      return 'The host stopped the last game, so nobody won.'
    case 'host-reloaded':
      return 'The last game ended when the host’s page reloaded. Nobody won.'
    case 'failed':
      return last.refused
        ? `The last game could not start with ${last.refused.name}’s deck, ${last.refused.deck}.`
        : 'The game could not start. Try again, or choose other decks.'
  }
}

function Invite() {
  const [copied, setCopied] = useState(false)
  const [manual, setManual] = useState(false)
  // The table's page is its own invite: the code is in the fragment.
  const link = `${location.origin}/play/table${location.hash}`
  async function copy() {
    try {
      await navigator.clipboard.writeText(link)
      setCopied(true)
    } catch {
      setManual(true)
    }
  }
  return (
    <div className={styles.invite}>
      {manual && (
        <TextField
          aria-label="Invite link"
          readOnly
          autoFocus
          value={link}
          onFocus={(event) => event.currentTarget.select()}
        />
      )}
      <Button variant="secondary" onClick={() => void copy()}>
        {copied ? 'Link copied' : 'Copy invite link'}
      </Button>
    </div>
  )
}

export function Lobby({
  table,
  connected,
  session,
  onAsk,
  onPrepare,
}: {
  table: TableState
  connected: boolean
  session: TableSession
  onAsk: (what: AskFor) => void
  onPrepare: (mode: 'draft' | 'sealed') => void
}) {
  const host = isHost(table)
  const { loadingDetail } = useDecksSnapshot()
  const [checking, setChecking] = useState(false)
  const choosingDeck = loadingDetail || checking
  const running = table.stage !== 'lobby'
  const title = host ? 'Your table' : `${hostName(table)}’s table`
  const seats = seatsShown(table)
  const open = useOpenDeck(seats.map((seat) => seatDeck(seat, table, session)))
  const choosing =
    open?.view === 'choice' && seats.find((seat) => `seat-${seat.seat}` === open.seat)
  return (
    <SeatsLayout
      open={open}
      back={title}
      tiles={
        choosing && (
          <DeckTiles
            format={table.format}
            chosen={open.deck}
            controls={
              table.format === 'draft' && (
                <div className={styles.prepare}>
                  <div className={styles.actions}>
                    <Button disabled={!connected || checking} onClick={() => onPrepare('draft')}>
                      Booster Draft
                    </Button>
                    <Button
                      variant="secondary"
                      disabled={!connected || checking}
                      onClick={() => onPrepare('sealed')}
                    >
                      Sealed
                    </Button>
                  </div>
                  <p>You each draft separately against seven bots.</p>
                </div>
              )
            }
            importTile={table.format === 'draft'}
            savedTiles={
              table.format === 'draft'
                ? (choose) => <TableLimitedDeckTiles chosen={open.deck} onChoose={choose} />
                : undefined
            }
            checkDeck={session.checkDeck}
            onChecking={setChecking}
            onChoose={(deck) => {
              if (connected) {
                chooseDeck(choosing, table, session, deck)
                closeSeat()
              }
              return connected
                ? undefined
                : 'The connection dropped, so the deck did not change. Choose it again.'
            }}
          />
        )
      }
    >
      {!open && (
        <div className={styles.headline}>
          <h1>{title}</h1>
          <Invite />
        </div>
      )}
      {!connected && (
        <p className={styles.problem} role="alert">
          You lost the connection to the table. Getting it back…
        </p>
      )}
      {table.last && !running && <p className={styles.last}>{lastGame(table.last)}</p>}
      <fieldset className={styles.seats} disabled={!connected || choosingDeck} aria-label="Seats">
        {seats.map((seat) => (
          <TableSeat
            key={seat.seat}
            seat={seat}
            table={table}
            session={session}
            onAsk={onAsk}
            viewing={open !== null}
          />
        ))}
      </fieldset>
      <footer className={styles.footer}>
        <div>
          <p className={styles.waiting} role="status">
            {waitingFor(table)}
          </p>
          {!open && (
            <p>
              {host
                ? 'The game runs in your browser, which can see every hand and deck. Closing this tab ends the table.'
                : `The game runs in ${hostName(table)}’s browser, which can see every hand and deck.`}
            </p>
          )}
        </div>
        {host && (
          <div className={styles.actions}>
            {running &&
              awayPlayers(table).map(({ seat, name }) => (
                <Button
                  key={seat}
                  variant="danger"
                  disabled={!connected}
                  aria-label={`Remove ${name} from seat ${seat}`}
                  onClick={() => onAsk({ act: 'remove', seat, name: name ?? 'this player' })}
                >
                  Remove {name}
                </Button>
              ))}
            {running ? (
              <Button disabled={!connected} onClick={() => onAsk({ act: 'stop' })}>
                Stop game
              </Button>
            ) : (
              <Button
                disabled={!connected || choosingDeck || startProblem(table.seats) !== null}
                onClick={session.start}
              >
                Start game
              </Button>
            )}
          </div>
        )}
      </footer>
    </SeatsLayout>
  )
}

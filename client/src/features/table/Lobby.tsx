import { useState } from 'react'
import { startProblem, type LastGame, type TableState } from '@contract/table-wire'
import { Button } from '@shared/ui/Button'
import { TextField } from '@shared/ui/Field'
import { TableSeat } from './TableSeat'
import { awayPlayers, hostName, isHost, seatAt, seatsShown } from './TableFrame'
import type { AskFor } from './TableDialog'
import type { TableSession } from './session'
import styles from './Table.module.css'

function playerIn(table: TableState, number: number): string {
  const seat = seatAt(table, number)
  return number === table.you
    ? 'you'
    : seat?.kind === 'person' && seat.name
      ? seat.name
      : `the computer in seat ${number}`
}

/** What the start still waits for, and for whom. */
export function waitingFor(table: TableState): string {
  const host = table.seats.find((seat) => seat.host)
  if (host && !host.connected) {
    return `Waiting for ${hostName(table)} to reconnect. The table closes after a minute.`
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
        ? 'Open a seat or add a computer.'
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
      ? who.startsWith('the computer')
        ? `Waiting for ${hostName(table)} to choose a deck for ${who}.`
        : `Waiting for ${who} to choose a deck.`
      : `Waiting for ${who} to be ready.`
}

/** Who can replace a refused deck, if anyone sits there now. */
function nextDeck(table: TableState, number: number): string {
  const seat = seatAt(table, number)
  if (seat?.kind === 'person') {
    return number === table.you
      ? ' Choose another deck.'
      : ` ${seat.name} has to choose another deck.`
  }
  if (seat?.kind === 'computer') {
    return isHost(table)
      ? ' Choose another deck for the computer.'
      : ` ${hostName(table)} has to choose another deck for the computer.`
  }
  return ''
}

/** How the last game ended. */
export function lastGame(last: LastGame, table: TableState): string {
  switch (last.how) {
    case 'won':
      return `${last.name} won the last game.`
    case 'draw':
      return 'The last game was a draw.'
    case 'stopped':
      return 'The host stopped the last game, so nobody won.'
    case 'host-reloaded':
      return 'The last game ended when the host’s page reloaded. Nobody won.'
    case 'failed': {
      if (last.seat === null) {
        return 'The game could not start. Try again, or choose other decks.'
      }
      // The seat may have changed hands since, so the deck is the seat's and only the next step is a person's.
      return `The game could not start with the deck in seat ${last.seat}.${nextDeck(table, last.seat)}`
    }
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
  canUseSavedDecks,
  onAsk,
}: {
  table: TableState
  connected: boolean
  session: TableSession
  canUseSavedDecks: boolean
  onAsk: (what: AskFor) => void
}) {
  const host = isHost(table)
  const running = table.stage !== 'lobby'
  return (
    <>
      <div className={styles.headline}>
        <h1>{host ? 'Your table' : `${hostName(table)}’s table`}</h1>
        <Invite />
      </div>
      {!connected && (
        <p className={styles.problem} role="alert">
          You lost the connection to the table. Getting it back…
        </p>
      )}
      {table.last && !running && <p className={styles.last}>{lastGame(table.last, table)}</p>}
      <fieldset className={styles.seats} disabled={!connected} aria-label="Seats">
        {seatsShown(table).map((seat) => (
          <TableSeat
            key={`${seat.seat} ${seat.kind} ${seat.name}`}
            seat={seat}
            table={table}
            session={session}
            canUseSavedDecks={canUseSavedDecks}
            onAsk={onAsk}
          />
        ))}
      </fieldset>
      <footer className={styles.footer}>
        <div>
          <p className={styles.waiting} role="status">
            {waitingFor(table)}
          </p>
          <p>
            {host
              ? 'The game runs in your browser, which can see every hand and deck. Closing this tab ends the table.'
              : `The game runs in ${hostName(table)}’s browser, which can see every hand and deck.`}
          </p>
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
                disabled={!connected || startProblem(table.seats) !== null}
                onClick={session.start}
              >
                Start game
              </Button>
            )}
          </div>
        )}
      </footer>
    </>
  )
}

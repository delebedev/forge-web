import { HostingNote } from '@shared/ui/HostingNote'
import { useId, useState } from 'react'
import {
  HOST_GRACE_MS,
  playingSeats,
  startProblem,
  type LastGame,
  deckFormatFor,
  type TableState,
} from '@contract/table-wire'
import { Button } from '@shared/ui/Button'
import { InviteLink } from '@shared/ui/InviteLink'
import { SeatsLayout } from '@features/decks/DeckSurface'
import { DeckTiles } from '@features/decks/DeckTiles'
import { useDecksSnapshot } from '@features/decks/decks-hooks'
import { closeSeat, useOpenDeck } from '@features/decks/open-seat'
import { chooseDeck, seatDeck, TableSeat } from './TableSeat'
import { awayPlayers, hostName, isHost, seatAt, seatsShown, FORMAT_NAMES } from './TableFrame'
import { InviteNearby } from './ReconnectNearby'
import { WaitingForHost } from './TableEnd'
import type { AskFor } from './TableDialog'
import type { NearbyStatus, TableSession } from './session'
import { TableLimitedDeckTiles } from './TableLimitedDeckTiles'
import styles from './Table.module.css'

function playerIn(table: TableState, number: number): string {
  return number === table.you ? 'you' : (seatAt(table, number)?.name ?? `seat ${number}`)
}

function minutes(ms: number): string {
  const count = Math.round(ms / 60_000)
  return count === 1 ? '1 minute' : `${count} minutes`
}

/** What the start still waits for, and for whom. */
export function waitingFor(table: TableState, forwardingUnavailable = false): string {
  const host = table.seats.find((seat) => seat.host)
  if (host && !host.connected) {
    return `Waiting for ${hostName(table)} to reconnect. The table closes after ${minutes(table.hostGraceMs ?? HOST_GRACE_MS)}.`
  }
  if (table.stage !== 'lobby') {
    return 'Waiting for the running game to end.'
  }
  const problem = startProblem(table.seats, table.groupStart !== undefined)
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
          : table.seats.some(({ kind }) => kind === 'open')
            ? forwardingUnavailable
              ? 'You can still add a computer.'
              : 'Share the invite or add a computer.'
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
export function lastGame(last: LastGame, role: 'host' | 'guest' | 'pod' = 'guest'): string {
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
      if (last.begun) {
        return 'The last game broke and could not go on, so nobody won. Everyone kept their seat and deck.'
      }
      return last.refused
        ? `The last game could not start with ${last.refused.name}’s deck, ${last.refused.deck}.`
        : role === 'pod'
          ? 'The game could not start. Return to the draft pod.'
          : role === 'host'
            ? 'The game could not start. You can try again when everyone is ready.'
            : 'The game could not start. Select I’m ready to try again.'
  }
}

export function Lobby({
  table,
  connected,
  hostUnavailable,
  forwardingUnavailable,
  nearby,
  session,
  onAsk,
  onPrepare,
}: {
  table: TableState
  connected: boolean
  hostUnavailable?: boolean
  forwardingUnavailable?: boolean
  nearby?: NearbyStatus
  session: TableSession
  onAsk: (what: AskFor) => void
  onPrepare: (mode: 'draft' | 'sealed') => void
}) {
  const host = isHost(table)
  const { loadingDetail } = useDecksSnapshot()
  const [inviting, setInviting] = useState(false)
  const [checking, setChecking] = useState(false)
  const choosingDeck = loadingDetail || checking
  const running = table.stage !== 'lobby'
  const title = host ? 'Your table' : `${hostName(table)}’s table`
  const seats = seatsShown(table)
  const canLeaveEmpty = table.groupStart !== undefined
  const hasOpenSeat = canLeaveEmpty && seats.some(({ kind }) => kind === 'open')
  const players = playingSeats(seats).length
  const invite =
    host && !running && connected && seats.some((s) => s.kind === 'open') && session.inviteNearby
  if (inviting && !invite) {
    setInviting(false)
  }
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
            format={deckFormatFor(table.format)}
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
          <div>
            <span className={styles.kicker}>Private table · {FORMAT_NAMES[table.format]}</span>
            <h1>{title}</h1>
            {table.format === 'commander-archenemy' && (
              <p>
                Three heroes share turns and 60 life. The Archenemy starts with 60 life and plays a
                scheme each turn.
              </p>
            )}
          </div>
          <div className={styles.actions}>
            {invite && (
              <Button variant="secondary" onClick={() => setInviting(true)}>
                Invite nearby
              </Button>
            )}
            {!forwardingUnavailable && !session.joinedNearby && (
              <div className={styles.invite}>
                <InviteLink kind="table" link={`${location.origin}/play/table${location.hash}`} />
              </div>
            )}
          </div>
          {inviting && invite && (
            <InviteNearby host start={invite} onClose={() => setInviting(false)} />
          )}
        </div>
      )}
      {forwardingUnavailable && (
        <p className={styles.problem} role="alert">
          The server is unavailable. Your table is still open, but invite links won’t work.
        </p>
      )}
      {hostUnavailable ? (
        <div className={styles.problem}>
          <WaitingForHost />
        </div>
      ) : (
        !connected && (
          <p className={styles.problem} role="alert">
            You lost the connection to the table. Getting it back…
            {session.joinedNearby && !running && (
              <>
                {' '}
                If you’re offline, ask the host to remove your seat and invite you again.{' '}
                <a href="/play/friends">Back to private tables</a>
              </>
            )}
          </p>
        )
      )}
      {table.last && !running && (
        <p className={styles.last}>{lastGame(table.last, host ? 'host' : 'guest')}</p>
      )}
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
            {table.startChanged && 'The table changed. '}
            {waitingFor(table, forwardingUnavailable)}
          </p>
          {!open && <HostingNote hostName={host ? undefined : hostName(table)} />}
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
                disabled={
                  !connected || choosingDeck || startProblem(table.seats, canLeaveEmpty) !== null
                }
                onClick={() => session.start(table.groupStart)}
              >
                {hasOpenSeat && players >= 2 ? `Start with ${players} players` : 'Start game'}
              </Button>
            )}
          </div>
        )}
      </footer>
      {!open && !running && connected && !forwardingUnavailable && nearby && session.tryNearby && (
        <Nearby nearby={nearby} host={host} connect={session.tryNearby} />
      )}
    </SeatsLayout>
  )
}

function Nearby({
  nearby: { state, count },
  host,
  connect,
}: {
  nearby: NearbyStatus
  host: boolean
  connect: () => void
}) {
  const detail = useId()
  const action =
    state === 'available'
      ? host
        ? 'Allow Forge Nearby'
        : 'Connect directly'
      : state === 'fallback'
        ? 'Try again'
        : undefined
  return (
    <section className={styles.nearby} aria-label="Forge Nearby">
      <div>
        <h2>Forge Nearby</h2>
        <p role="status" id={detail}>
          {nearbyMessage(state, host, count)}
        </p>
      </div>
      {action && (
        <Button variant="secondary" aria-describedby={detail} onClick={connect}>
          {action}
        </Button>
      )}
    </section>
  )
}

function nearbyMessage(state: NearbyStatus['state'], host: boolean, count: number): string {
  const connected = `${count} ${count === 1 ? 'player' : 'players'} connected directly.`
  switch (state) {
    case 'available':
      if (host && count > 0) {
        return `${connected} Other players who try to connect directly may see your network address.`
      }
      return host
        ? 'Best on the same Wi-Fi. Players who try to connect directly may see your network address.'
        : 'On the same Wi-Fi? Trying a direct connection may show the host your network address. You can keep playing through the server.'
    case 'waiting':
      return 'Players can now connect directly.'
    case 'connecting':
      return 'Trying a direct connection…'
    case 'direct':
      return host
        ? `${connected} Others can play through the server.`
        : 'Connected directly to the host.'
    case 'fallback':
      return 'Playing through the server.'
  }
}

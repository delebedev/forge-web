import { OptionRow } from '@features/match/board/OptionRow'
import { LoadingStatus } from '@shared/ui/LoadingStatus'
import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react'
import { useBoardSnapshot } from '@engine/runtime/hooks'
import { STILL_DOWNLOADING } from '@engine/worker/browser-runtime'
import { GrePlay } from '@features/match/GrePlay'
import { LoadingNote } from '@features/match/LoadingNote'
import { TablePeopleContext } from '@features/match/people'
import { Button } from '@shared/ui/Button'
import { AppShell } from '@shell/AppShell'
import { closeSeat } from '@features/decks/open-seat'
import { TableLimitedPreparation } from '@features/limited/TableLimitedPreparation'
import { activeTableBuild, clearTableBuilds } from '@features/limited/private-limited-build'
import { chooseDeck } from './TableSeat'
import { ReconnectNearby } from './ReconnectNearby'
import { Lobby } from './Lobby'
import { askHolds, askNow, TableDialog, type Ask, type AskFor } from './TableDialog'
import { ending, TableEnd, WaitingForHost } from './TableEnd'
import { awayPlayers, hostName, isHost, seatAt, TableFrame, TableMessage } from './TableFrame'
import type { TableSession, TableView } from './session'
import styles from './Table.module.css'

/** Draws every state of a table. The session says what is so; this page only asks and tells. */
export function TablePage({
  session,
  returnToPod,
  away,
  preparationKey,
}: {
  session: TableSession
  away?: ReactNode
  preparationKey?: string
  returnToPod?: () => void
}) {
  const view = useSyncExternalStore(session.subscribe, session.snapshot, session.snapshot)
  const [ask, setAsk] = useState<Ask>()
  const { table, link, screen } = view
  const onAsk = (what: AskFor) => table && setAsk(askNow(table, what))
  if (ask && (away || !table || link === 'over' || !askHolds(ask, table))) {
    setAsk(undefined)
  }
  return (
    <>
      {screen === 'game' ? (
        <Game view={view} session={session} onAsk={onAsk} returnToPod={returnToPod} />
      ) : (
        <Gathering
          away={away}
          view={view}
          session={session}
          onAsk={onAsk}
          preparationKey={preparationKey}
        />
      )}
      {ask && table && (
        <TableDialog
          ask={ask}
          table={table}
          session={session}
          connected={link === 'open' && !(ask.act === 'concede' && view.rejoining)}
          onClose={() => setAsk(undefined)}
        />
      )}
    </>
  )
}

type ScreenProps = {
  view: TableView
  session: TableSession
  onAsk: (what: AskFor) => void
}

function leaveLabel(view: TableView): string {
  return isHost(view.table) ? 'Close table' : 'Leave table'
}

function Gathering({
  view,
  session,
  onAsk,
  away,
  preparationKey,
}: ScreenProps & {
  away?: ReactNode
  preparationKey?: string
}) {
  const { link, table, screen } = view
  const [preparing, setPreparing] = useState(() =>
    preparationKey ? activeTableBuild(preparationKey) : undefined,
  )
  useEffect(() => {
    if (preparationKey && link === 'over' && (view.end === 'left' || view.end === 'hostLeft')) {
      void clearTableBuilds(preparationKey)
    }
  }, [link, preparationKey, view.end])
  if (preparing && (link === 'over' || (table && table.stage !== 'lobby'))) {
    setPreparing(undefined)
  }
  if (link === 'over') {
    return (
      <TableFrame format={table?.format}>
        <TableEnd end={view.end ?? 'lost'} host={isHost(table)} />
      </TableFrame>
    )
  }
  const leave = (discard?: string) => (
    <button type="button" onClick={() => onAsk({ act: 'leave', discard })}>
      {leaveLabel(view)}
    </button>
  )
  if (!table && link === 'retrying' && session.savedSeat && session.pairNearby) {
    return <ReturningGuest saved={session.savedSeat} pair={session.pairNearby} />
  }
  if (view.hostUnavailable && (!table || screen === 'dealing')) {
    return (
      <TableFrame format={table?.format} action={table && leave()}>
        <TableMessage title="Host unavailable">
          <WaitingForHost />
        </TableMessage>
      </TableFrame>
    )
  }
  if (!table) {
    return (
      <TableFrame>
        <LoadingStatus
          title="Connecting to the table"
          detail={link === 'retrying' ? 'The table does not answer yet. Trying again.' : undefined}
        />
      </TableFrame>
    )
  }
  const mine = seatAt(table, table.you)
  if (preparing && mine && table.stage === 'lobby') {
    function finish() {
      setPreparing(undefined)
      closeSeat()
    }
    return (
      <TableLimitedPreparation
        mode={preparing}
        seatKey={preparationKey}
        away={away}
        frame={(content, discard) => (
          <AppShell tableAction={<span className={styles.tableAction}>{leave(discard)}</span>}>
            {content}
          </AppShell>
        )}
        onBack={finish}
        onChoose={(deck) => {
          if (link !== 'open') {
            return 'Reconnecting to the table. Try again in a moment.'
          }
          chooseDeck(mine, table, session, deck)
          finish()
          return undefined
        }}
      />
    )
  }
  if (away) {
    return away
  }
  return (
    <TableFrame format={table.format} browsing={screen === 'lobby'} action={leave()}>
      {screen === 'dealing' ? (
        <Dealing view={view} onAsk={onAsk} />
      ) : (
        <Lobby
          onPrepare={(mode) => {
            if (mine?.ready && !mine.host) {
              session.setReady(false)
            }
            setPreparing(mode)
          }}
          table={table}
          connected={link === 'open'}
          hostUnavailable={view.hostUnavailable}
          forwardingUnavailable={view.forwardingUnavailable}
          nearby={view.nearby}
          session={session}
          onAsk={onAsk}
        />
      )}
    </TableFrame>
  )
}

function ReturningGuest({
  saved,
  pair,
}: {
  saved: NonNullable<TableSession['savedSeat']>
  pair: NonNullable<TableSession['pairNearby']>
}) {
  const [pairing, setPairing] = useState(false)
  return (
    <TableFrame format={saved.format}>
      <TableMessage title={`Reconnecting to ${saved.host}’s table`}>
        <p>
          Forge is trying to reach the host. If you’re together, scan each other’s screens to return
          to seat {saved.seat}.
        </p>
        <div className={styles.actions}>
          <Button onClick={() => setPairing(true)}>Forge Nearby</Button>
          <a href="/play/friends">Back to private tables</a>
        </div>
      </TableMessage>
      {pairing && <ReconnectNearby table={saved} pair={pair} onClose={() => setPairing(false)} />}
    </TableFrame>
  )
}

function Dealing({
  view: { table, link, recovery, downloadWaiting },
  onAsk,
}: Pick<ScreenProps, 'view' | 'onAsk'>) {
  if (recovery === 'failed') {
    return (
      <TableMessage title="Couldn’t restore the game">
        <p>
          Forge kept your save. Try again, or stop the game to return everyone to the table without
          a winner.
        </p>
        <div className={styles.actions}>
          <Button onClick={() => location.reload()}>Try again</Button>
          <Button variant="secondary" onClick={() => onAsk({ act: 'stop' })}>
            Stop game
          </Button>
        </div>
      </TableMessage>
    )
  }
  if (recovery === 'restoring') {
    return (
      <LoadingStatus
        note={
          <LoadingNote
            key="resume"
            when="resume"
            format={table?.format}
            suppressed={link !== 'open'}
          />
        }
        title="Restoring your game"
        detail={
          downloadWaiting ? STILL_DOWNLOADING : 'Keep this tab open while your friends reconnect.'
        }
      />
    )
  }
  return (
    <LoadingStatus
      note={
        <LoadingNote
          when="friends"
          format={table?.format}
          suppressed={link !== 'open' || !!downloadWaiting}
        />
      }
      title="Dealing opening hands"
      detail={
        link !== 'open'
          ? 'You lost the connection to the table. Getting it back…'
          : isHost(table)
            ? downloadWaiting
              ? STILL_DOWNLOADING
              : undefined
            : `Waiting for ${hostName(table)}’s browser to get the game ready.`
      }
      slowDetail={
        link !== 'open' || downloadWaiting
          ? undefined
          : isHost(table)
            ? 'The first game may take a minute. Keep this tab open.'
            : `Waiting for ${hostName(table)}’s browser. This may take a minute. Keep this tab open.`
      }
    />
  )
}

function Game({ view, session, onAsk, returnToPod }: ScreenProps & { returnToPod?: () => void }) {
  const { table, link, gameKey, people, rejoining = false } = view
  const { viewer } = useBoardSnapshot()
  const [pairing, setPairing] = useState(false)
  const pair = session.pairNearby
  useEffect(() => {
    // Load the camera and encoder while the connection still works.
    if (pair) {
      void Promise.all([import('jsqr'), import('qrcode')]).catch(() => {})
    }
  }, [pair])
  useEffect(() => {
    document.body.classList.add('match-route')
    return () => document.body.classList.remove('match-route')
  }, [])
  const over = link === 'over' ? ending(view.end ?? 'lost', isHost(table)) : undefined
  const running = !over && !!table && table.stage !== 'lobby'
  const host = isHost(table)
  const canPair =
    pair &&
    !over &&
    table?.stage === 'playing' &&
    (host ? awayPlayers(table).length > 0 : link === 'retrying')
  const inviteBack = running && host && view.forwardingUnavailable && !view.nearby?.count
  if (pairing && !canPair) {
    setPairing(false)
  }
  const returnLabel = returnToPod
    ? 'Back to draft pod'
    : over
      ? 'Close the board'
      : 'Back to the table'
  const goBack = returnToPod ?? session.backToTable
  const back = (
    <Button size="compact" data-primary="" onClick={goBack}>
      {returnLabel}
    </Button>
  )
  const control = (label: string, act: () => void) => (
    <OptionRow key={label} data-close-options onClick={act}>
      {label}
    </OptionRow>
  )
  return (
    <TablePeopleContext value={people}>
      <div className={'public-theme ' + styles.game}>
        <GrePlay
          key={gameKey}
          showHeader={false}
          showDeckConfig={false}
          browserPhase="active"
          privateTable={{
            closed: !!over,
            held: rejoining,
            controls: (
              <>
                {running &&
                  !viewer?.eliminated &&
                  control('Concede', () => onAsk({ act: 'concede' }))}
                {canPair && host && control('Forge Nearby', () => setPairing(true))}
                {running &&
                  host &&
                  awayPlayers(table).map(({ seat, name }) =>
                    control(`Remove ${name} from seat ${seat}`, () =>
                      onAsk({ act: 'remove', seat, name: name ?? 'this player' }),
                    ),
                  )}
                {running && host && control('Stop game', () => onAsk({ act: 'stop' }))}
                {!running && control(returnLabel, goBack)}
                {!over && control(leaveLabel(view), () => onAsk({ act: 'leave' }))}
              </>
            ),
          }}
          outcomeExtra={
            <div className={styles.after}>
              {over && <p>{over.title}.</p>}
              {back}
            </div>
          }
        />
        {(over || link === 'retrying' || rejoining || inviteBack) && (
          <div className={styles.notice} role="alert">
            {over ? (
              <>
                <p>
                  <strong>{over.title}.</strong> {over.text}
                </p>
                {back}
              </>
            ) : inviteBack ? (
              <p>
                The server is unavailable.{' '}
                {canPair ? 'Reconnect a player on the same Wi-Fi.' : 'Your game is still open.'}
              </p>
            ) : view.hostUnavailable ? (
              <WaitingForHost />
            ) : link === 'retrying' ? (
              <p>You lost the connection to the table. Getting it back…</p>
            ) : (
              <p>Waiting for {hostName(table!)}’s browser to reconnect you to the game…</p>
            )}
            {canPair && (link === 'retrying' || inviteBack) && (
              <Button size="compact" onClick={() => setPairing(true)}>
                Forge Nearby
              </Button>
            )}
          </div>
        )}
        {canPair && pairing && (
          <ReconnectNearby
            key={table.game}
            table={table}
            pair={pair}
            onClose={() => setPairing(false)}
          />
        )}
      </div>
    </TablePeopleContext>
  )
}

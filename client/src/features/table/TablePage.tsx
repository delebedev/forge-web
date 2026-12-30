import { LoadingStatus } from '@shared/ui/LoadingStatus'
import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react'
import { useBoardSnapshot } from '@engine/runtime/hooks'
import { GrePlay } from '@features/match/GrePlay'
import { TablePeopleContext } from '@features/match/people'
import { Button } from '@shared/ui/Button'
import { AppShell } from '@shell/AppShell'
import { closeSeat } from '@features/decks/open-seat'
import { TableLimitedPreparation } from '@features/limited/TableLimitedPreparation'
import { tableBuild } from '@features/limited/private-limited-build'
import { chooseDeck } from './TableSeat'
import { Lobby } from './Lobby'
import { askHolds, askNow, TableDialog, type Ask, type AskFor } from './TableDialog'
import { ending, TableEnd } from './TableEnd'
import { awayPlayers, hostName, isHost, seatAt, TableFrame } from './TableFrame'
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
  const [preparing, setPreparing] = useState<'draft' | 'sealed' | undefined>(() => {
    const saved = preparationKey ? tableBuild(preparationKey).value() : undefined
    return saved?.parked ? undefined : saved?.mode
  })
  useEffect(() => {
    if (preparationKey && link === 'over' && (view.end === 'left' || view.end === 'hostLeft')) {
      void tableBuild(preparationKey).clear()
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
  const leave = (discard?: string) => (
    <button type="button" onClick={() => onAsk({ act: 'leave', discard })}>
      {leaveLabel(view)}
    </button>
  )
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
        <Dealing view={view} />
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
          session={session}
          onAsk={onAsk}
        />
      )}
    </TableFrame>
  )
}

function Dealing({ view: { table, link } }: { view: TableView }) {
  return (
    <LoadingStatus
      title="Dealing opening hands"
      detail={
        link !== 'open'
          ? 'You lost the connection to the table. Getting it back…'
          : isHost(table)
            ? undefined
            : `Waiting for ${hostName(table)}’s browser to get the game ready.`
      }
      slowDetail={
        link !== 'open'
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
  useEffect(() => {
    document.body.classList.add('match-route')
    return () => document.body.classList.remove('match-route')
  }, [])
  const over = link === 'over' ? ending(view.end ?? 'lost', isHost(table)) : undefined
  const running = !over && !!table && table.stage !== 'lobby'
  const host = isHost(table)
  const returnLabel = returnToPod
    ? 'Back to draft pod'
    : over
      ? 'Close the board'
      : 'Back to the table'
  const goBack = returnToPod ?? session.backToTable
  const back = (
    <Button size="compact" onClick={goBack}>
      {returnLabel}
    </Button>
  )
  const control = (label: string, act: () => void) => (
    <button key={label} className={styles.control} data-close-options type="button" onClick={act}>
      {label}
    </button>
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
        {(over || link === 'retrying' || rejoining) && (
          <div className={styles.notice} role="alert">
            {over ? (
              <>
                <p>
                  <strong>{over.title}.</strong> {over.text}
                </p>
                {back}
              </>
            ) : link === 'retrying' ? (
              <p>You lost the connection to the table. Getting it back…</p>
            ) : (
              <p>Waiting for {hostName(table!)}’s browser to reconnect you to the game…</p>
            )}
          </div>
        )}
      </div>
    </TablePeopleContext>
  )
}

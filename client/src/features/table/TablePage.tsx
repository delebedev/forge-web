import { useEffect, useState, useSyncExternalStore } from 'react'
import { useBoardSnapshot } from '@engine/runtime/hooks'
import { GrePlay } from '@features/match/GrePlay'
import { TablePeopleContext } from '@features/match/people'
import { Button } from '@shared/ui/Button'
import { Lobby } from './Lobby'
import { askHolds, askNow, TableDialog, type Ask, type AskFor } from './TableDialog'
import { ending, TableEnd } from './TableEnd'
import { awayPlayers, hostName, isHost, TableFrame, TableMessage } from './TableFrame'
import type { TableSession, TableView } from './session'
import styles from './Table.module.css'

/** Draws every state of a table. The session says what is so; this page only asks and tells. */
export function TablePage({
  session,
  canUseSavedDecks,
}: {
  session: TableSession
  canUseSavedDecks: boolean
}) {
  const view = useSyncExternalStore(session.subscribe, session.snapshot, session.snapshot)
  const [ask, setAsk] = useState<Ask>()
  const { table, link, screen } = view
  const onAsk = (what: AskFor) => table && setAsk(askNow(table, what))
  if (ask && (!table || link === 'over' || !askHolds(ask, table))) {
    setAsk(undefined)
  }
  return (
    <>
      {screen === 'game' ? (
        <Game view={view} session={session} onAsk={onAsk} />
      ) : (
        <Gathering
          view={view}
          session={session}
          canUseSavedDecks={canUseSavedDecks}
          onAsk={onAsk}
        />
      )}
      {ask && table && (
        <TableDialog
          ask={ask}
          table={table}
          session={session}
          connected={link === 'open'}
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
  canUseSavedDecks,
  onAsk,
}: ScreenProps & { canUseSavedDecks: boolean }) {
  const { link, table, screen } = view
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
        <TableMessage waiting title="Connecting to the table…">
          {link === 'retrying' && <p>The table does not answer yet. Trying again.</p>}
        </TableMessage>
      </TableFrame>
    )
  }
  return (
    <TableFrame
      format={table.format}
      action={
        <button type="button" onClick={() => onAsk({ act: 'leave' })}>
          {leaveLabel(view)}
        </button>
      }
    >
      {screen === 'dealing' ? (
        <Dealing view={view} />
      ) : (
        <Lobby
          table={table}
          connected={link === 'open'}
          session={session}
          canUseSavedDecks={canUseSavedDecks}
          onAsk={onAsk}
        />
      )}
    </TableFrame>
  )
}

function Dealing({ view: { table, link } }: { view: TableView }) {
  return (
    <TableMessage waiting title="Dealing opening hands…">
      <p>
        {link !== 'open'
          ? 'You lost the connection to the table. Getting it back…'
          : isHost(table)
            ? 'Your browser is getting the game ready. The first game may take a minute, so keep this tab open.'
            : `Waiting for ${hostName(table)}’s browser to get the game ready. The first game may take a minute.`}
      </p>
    </TableMessage>
  )
}

function Game({ view, session, onAsk }: ScreenProps) {
  const { table, link, gameKey, people } = view
  const { viewer } = useBoardSnapshot()
  useEffect(() => {
    document.body.classList.add('match-route')
    return () => document.body.classList.remove('match-route')
  }, [])
  const over = link === 'over' ? ending(view.end ?? 'lost', isHost(table)) : undefined
  const running = !over && !!table && table.stage !== 'lobby'
  const host = isHost(table)
  const back = (
    <Button size="compact" onClick={session.backToTable}>
      {over ? 'Close the board' : 'Back to the table'}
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
          tableControls={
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
              {!running &&
                control(over ? 'Close the board' : 'Back to the table', session.backToTable)}
              {!over && control(leaveLabel(view), () => onAsk({ act: 'leave' }))}
            </>
          }
          outcomeExtra={
            <div className={styles.after}>
              {over && <p>{over.title}.</p>}
              {back}
            </div>
          }
        />
        {(over || link === 'retrying') && (
          <div className={styles.notice} role="alert">
            {over ? (
              <>
                <p>
                  <strong>{over.title}.</strong> {over.text}
                </p>
                {back}
              </>
            ) : (
              <p>You lost the connection to the table. Getting it back…</p>
            )}
          </div>
        )}
      </div>
    </TablePeopleContext>
  )
}

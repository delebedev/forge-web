import { useEffect, useState, useSyncExternalStore } from 'react'
import { startProblem } from '@contract/table-wire'
import { lastGame } from '@features/table/Lobby'
import { TableFrame, TableMessage, isHost } from '@features/table/TableFrame'
import { TablePage } from '@features/table/TablePage'
import { TableRoom } from '@features/table/table-room'
import { useTableConnection } from '@features/table/use-table-connection'
import { LoadingStatus } from '@shared/ui/LoadingStatus'
import { Button } from '@shared/ui/Button'

/** One pair has already agreed to play and has seats and decks reserved by the relay. */
export function PodDuel({
  code,
  page,
  onReturn,
  connected,
}: {
  code: string
  page: string
  onReturn: () => void
  connected: boolean
}) {
  const [table] = useState(() => TableRoom.forPod(code, page))
  const view = useSyncExternalStore(table.subscribe, table.snapshot, table.snapshot)
  const { table: state, link, screen } = view
  useTableConnection(table)

  useEffect(() => {
    if (
      link === 'open' &&
      state?.stage === 'lobby' &&
      state.game === 0 &&
      isHost(state) &&
      !startProblem(state.seats)
    ) {
      table.start()
    }
  }, [state, link, table])

  if (screen === 'game' || (screen === 'dealing' && link !== 'over')) {
    const canReturn = connected && (state?.stage === 'lobby' || link === 'over')
    return <TablePage session={table} returnToPod={canReturn ? onReturn : undefined} />
  }
  const result = state?.last
  const waiting = !result && link !== 'over'
  return (
    <TableFrame format="draft">
      {waiting ? (
        <LoadingStatus
          title="Joining your opponent"
          action={{ label: 'Back to draft pod', onClick: onReturn, disabled: !connected }}
        />
      ) : (
        <TableMessage title={result ? lastGame(result, 'pod') : 'This game has ended'}>
          <Button onClick={onReturn} disabled={!connected}>
            Back to draft pod
          </Button>
        </TableMessage>
      )}
    </TableFrame>
  )
}

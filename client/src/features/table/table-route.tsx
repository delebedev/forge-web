/** `/play/friends` opens a table and `/play/table#<code>` sits down at one. */
import { useEffect, useState, type ReactNode } from 'react'
import { TableCodeSchema } from '@contract/table-wire'
import { FriendStatusSchema } from '@contract/wire-schemas'
import { readJson } from '@shared/api/decoding'
import { isDesktop, NeedsDesktop } from './NeedsDesktop'
import { OpenTable } from './OpenTable'
import { TablePage } from './TablePage'
import { createTable, TableRoom } from './table-room'

interface Props {
  /** The invite's code; undefined on the page that opens a table. */
  code?: string
  /** Lets one browser hold several people, for trying a table alone. */
  as: number
  canUseSavedDecks: boolean
  unavailable: ReactNode
}

export default function TableRoute({ code, as, canUseSavedDecks, unavailable }: Props) {
  const enabled = useTablesEnabled()
  if (enabled === undefined) {
    return null
  }
  if (!enabled || (code !== undefined && !TableCodeSchema.shape.code.safeParse(code).success)) {
    return unavailable
  }
  // Before anything connects: a phone must not take a seat it cannot play from.
  if (!isDesktop()) {
    return <NeedsDesktop />
  }
  return code === undefined ? (
    <OpenTable
      create={createTable}
      onCreated={(created) => location.assign(`/play/table#${created}`)}
      canUseSavedDecks={canUseSavedDecks}
    />
  ) : (
    <Seated code={code} as={as} canUseSavedDecks={canUseSavedDecks} />
  )
}

function useTablesEnabled(): boolean | undefined {
  const [enabled, setEnabled] = useState<boolean>()
  useEffect(() => {
    const abort = new AbortController()
    void fetch('/api/friends/status', { signal: abort.signal, cache: 'no-store' })
      .then(
        async (response) => response.ok && (await readJson(response, FriendStatusSchema)).enabled,
      )
      .then(setEnabled)
      .catch(() => {
        if (!abort.signal.aborted) {
          setEnabled(false)
        }
      })
    return () => abort.abort()
  }, [])
  return enabled
}

function Seated({
  code,
  as,
  canUseSavedDecks,
}: { code: string } & Omit<Props, 'code' | 'unavailable'>) {
  const [room] = useState(() => new TableRoom(code, as))
  useEffect(() => {
    // The browser kept this page after it gave its connection up; start afresh.
    const restored = (event: PageTransitionEvent) => {
      if (event.persisted) {
        location.reload()
      }
    }
    const warn = (event: BeforeUnloadEvent) => {
      if (room.runsGame) {
        event.preventDefault()
      }
    }
    room.open()
    window.addEventListener('pageshow', restored)
    window.addEventListener('beforeunload', warn)
    window.addEventListener('pagehide', room.dispose)
    return () => {
      window.removeEventListener('pageshow', restored)
      window.removeEventListener('beforeunload', warn)
      window.removeEventListener('pagehide', room.dispose)
      room.dispose()
    }
  }, [room])
  return <TablePage session={room} canUseSavedDecks={canUseSavedDecks} />
}

/** `/play/friends` opens a table and `/play/table#<code>` sits down at one. */
import { useEffect, useState, type ReactNode } from 'react'
import { TableCodeSchema } from '@contract/table-wire'
import { FriendStatusSchema } from '@contract/wire-schemas'
import { AppShell } from '@shell/AppShell'
import { readJson } from '@shared/api/decoding'
import { createPod } from '@features/pod/pod-room'
import { PodPage } from '@features/pod/PodPage'
import { isDesktop, NeedsDesktop } from './NeedsDesktop'
import { OpenTable } from './OpenTable'
import { TablePage } from './TablePage'
import { createTable, TableRoom } from './table-room'
import { useTableConnection } from './use-table-connection'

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
  if (code && new URLSearchParams(location.search).has('pod')) {
    return <PodPage code={code} />
  }
  return code === undefined ? (
    <AppShell>
      <OpenTable
        create={createTable}
        pod={{
          create: createPod,
          onCreated: (created) => location.assign(`/play/table?pod#${created}`),
        }}
        onCreated={(created) => location.assign(`/play/table#${created}`)}
        canUseSavedDecks={canUseSavedDecks}
      />
    </AppShell>
  ) : (
    <Seated code={code} as={as} />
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

function Seated({ code, as }: { code: string; as: number }) {
  const [room] = useState(() => new TableRoom(code, as))
  useTableConnection(room)
  return <TablePage session={room} />
}

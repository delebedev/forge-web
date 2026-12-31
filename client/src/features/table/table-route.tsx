/** `/play/friends` opens a table and `/play/table#<code>` sits down at one. */
import { tableInvite } from '@shared/table-invite'
import { useEffect, useState, useSyncExternalStore, useLayoutEffect, type ReactNode } from 'react'
import { validInviteCode } from './paste-invite'
import { ownedHostCode, savedGuest, hasSavedTable } from './owned-save'
import { discardOwnedTable } from './owned-link'
import { friendAccess } from '@features/friends/friend-access'
import { authStore } from '@shared/auth/auth'
import { useRouter } from '@shared/router'
import { AppShell } from '@shell/AppShell'
import { createPod } from '@features/pod/pod-room'
import { PodPage } from '@features/pod/PodPage'
import { OpenTable } from './OpenTable'
import { TablePage } from './TablePage'
import { createTable, TableRoom } from './table-room'
import { useTableConnection } from './use-table-connection'

interface Props {
  /** The invite's code; undefined on the page that opens a table. */
  code?: string
  /** Lets one browser hold several people, for trying a table alone. */
  as: number
  children?: ReactNode
  canUseSavedDecks?: boolean
  unavailable: ReactNode
}

export default function TableRoute({
  code,
  as,
  canUseSavedDecks = false,
  unavailable,
  children,
}: Props) {
  const enabled = useTablesEnabled(code, as)
  if (enabled === undefined) {
    return null
  }
  const pod = !tableInvite && new URLSearchParams(location.search).has('pod')
  const returning = enabled === 'return' && !pod
  if ((enabled !== true && !returning) || (code !== undefined && !validInviteCode(code, pod))) {
    return unavailable
  }
  if (code && pod) {
    return <PodPage code={code} />
  }
  return code === undefined ? (
    <AppShell>
      <OpenTable
        create={createTable}
        savedHostCode={ownedHostCode()}
        savedSeat={savedGuest()}
        returnOnly={returning}
        discard={discardOwnedTable}
        pod={{
          create: createPod,
          onCreated: (created) => location.assign(`/play/table?pod#${created}`),
        }}
        onCreated={(created) => location.assign(`/play/table#${created}`)}
        canUseSavedDecks={canUseSavedDecks}
      />
    </AppShell>
  ) : (
    <Seated code={code} as={as}>
      {children}
    </Seated>
  )
}

function useTablesEnabled(code: string | undefined, as: number) {
  const [enabled, setEnabled] = useState<boolean | 'return'>()
  useEffect(() => {
    const abort = new AbortController()
    void friendAccess('status', abort.signal).then((result) => {
      if (!abort.signal.aborted) {
        // A completed game clears the shortcut. The live lobby must survive deck navigation.
        setEnabled(result === 'unreachable' ? (hasSavedTable(code, as) ? 'return' : false) : result)
      }
    })
    return () => abort.abort()
  }, [code, as])
  return enabled
}

function Seated({ code, as, children }: { code: string; as: number; children?: ReactNode }) {
  const [room] = useState(() => new TableRoom(code, as))
  useTableConnection(room)
  // Sign in opens in a separate tab so this one can keep its connection.
  useEffect(() => {
    const refresh = () => {
      if (
        document.visibilityState === 'visible' &&
        (!authStore.isAuthenticated || authStore.guest)
      ) {
        void authStore.refresh()
      }
    }
    document.addEventListener('visibilitychange', refresh)
    return () => document.removeEventListener('visibilitychange', refresh)
  }, [])
  const { navigate } = useRouter()
  const { screen, link } = useSyncExternalStore(room.subscribe, room.snapshot)
  // Ready stays ready. A deal or the end of the table brings the player back,
  // including when the relay reconnects while the player is editing a deck.
  const returnNow = !!children && (screen !== 'lobby' || link === 'over')
  useLayoutEffect(() => {
    if (returnNow && tableInvite) {
      navigate(tableInvite.path, true)
    }
  }, [returnNow, navigate])
  return <TablePage session={room} preparationKey={`${code}:${as}`} away={!returnNow && children} />
}

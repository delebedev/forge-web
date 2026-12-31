/** `/play/friends` opens a table and `/play/table#<code>` sits down at one. */
import { tableInvite } from '@shared/table-invite'
import { useEffect, useState, useSyncExternalStore, useLayoutEffect, type ReactNode } from 'react'
import { validInviteCode } from './paste-invite'
import { ownedHostCode, savedGuest, hasSavedTable, guestTicket, hasGuestTicket } from './owned-save'
import { nearbyOfflineStatus } from '@shared/pwa/nearby-offline'
import { InviteNearby } from './ReconnectNearby'
import { scanNearbyInvite } from './nearby-invite'
import { discardOwnedTable, cameraPairingSupported } from './owned-link'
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
  const [joined, setJoined] = useState<{ room: TableRoom; code: string }>()
  if (enabled === undefined) {
    return null
  }
  const pod = !tableInvite && new URLSearchParams(location.search).has('pod')
  const offline = enabled === 'prepared'
  const nearby = cameraPairingSupported()
  const returning = enabled === 'return' && !pod
  if (joined) {
    return (
      <Seated code={joined.code} as={1} initial={joined.room}>
        {children}
      </Seated>
    )
  }
  const scanning = code === 'nearby' && (enabled === true || offline)
  if ((scanning || enabled === 'reinvite') && tableInvite && !pod && nearby) {
    const invite = tableInvite
    return (
      <InviteNearby
        host={false}
        onClose={() => location.replace('/play/friends')}
        start={(show) =>
          scanNearbyInvite(show, async (address) => {
            const ticket = await guestTicket(address, 1, true)
            return (channel) => {
              const room = new TableRoom(address)
              if (!room.joinNearby(channel, ticket)) {
                return false
              }
              // Keep the live channel in this private document while the guest browses decks.
              const path = '/play/table#' + address
              history.replaceState(null, '', path)
              Object.assign(invite, { code: address, as: 1, path })
              setJoined({ room, code: address })
              return true
            }
          })
        }
      />
    )
  }
  if (
    (enabled !== true && !returning && !(offline && !pod && code === undefined)) ||
    (code !== undefined && !validInviteCode(code, pod))
  ) {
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
        nearby={nearby}
        offline={offline}
        discard={discardOwnedTable}
        pod={
          offline
            ? undefined
            : {
                create: createPod,
                onCreated: (created) => location.assign(`/play/table?pod#${created}`),
              }
        }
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

type TableAccess = boolean | 'return' | 'prepared' | 'reinvite'

function useTablesEnabled(code: string | undefined, as: number) {
  const [enabled, setEnabled] = useState<TableAccess>()
  useEffect(() => {
    const abort = new AbortController()
    void friendAccess('status', abort.signal).then(async (result) => {
      // Decide once. Clearing a saved shortcut at game end must not close the live room.
      let access: TableAccess = false
      if (result !== 'unreachable') {
        access = result
      } else if (
        (code === undefined || code === 'nearby') &&
        (await nearbyOfflineStatus()) === 'ready'
      ) {
        access = 'prepared'
      } else if (hasSavedTable(code, as)) {
        access = 'return'
      } else if (code && as === 1 && hasGuestTicket(code, as)) {
        access = 'reinvite'
      }
      if (!abort.signal.aborted) {
        setEnabled(access)
      }
    })
    return () => abort.abort()
  }, [code, as])
  return enabled
}

function Seated({
  code,
  as,
  children,
  initial,
}: {
  code: string
  as: number
  children?: ReactNode
  initial?: TableRoom
}) {
  const [room] = useState(() => initial ?? new TableRoom(code, as))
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

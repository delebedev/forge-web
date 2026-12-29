import { useEffect, useState, useSyncExternalStore } from 'react'
import { LoadingStatus } from '@shared/ui/LoadingStatus'
import { Button } from '@shared/ui/Button'
import { Modal } from '@shared/ui/Modal'
import { TableEnd } from '@features/table/TableEnd'
import { TableFrame, TableMessage } from '@features/table/TableFrame'
import styles from '@features/table/Table.module.css'
import { PodRoom } from './pod-room'
import { PodLobby } from './PodLobby'
import { PodDraft } from './PodDraft'
import { PodBuilder } from './PodBuilder'
import { PodOpponents } from './PodOpponents'
import { PodDuel } from './PodDuel'

export function PodPage({ code }: { code: string }) {
  const [room] = useState(() => new PodRoom(code))
  const { state, end, connected, busy, error } = useSyncExternalStore(
    room.subscribe,
    room.snapshot,
    room.snapshot,
  )
  const [leaving, setLeaving] = useState(false)
  // Keep the builder mounted until the relay echoes the changed list, even across a disconnect.
  const [editing, setEditing] = useState<string>()
  if (editing && state?.deck?.list !== editing) {
    setEditing(undefined)
  }
  useEffect(() => {
    const restored = (event: PageTransitionEvent) => {
      if (event.persisted) {
        location.reload()
      }
    }
    room.open()
    window.addEventListener('pagehide', room.dispose)
    window.addEventListener('pageshow', restored)
    return () => {
      window.removeEventListener('pagehide', room.dispose)
      window.removeEventListener('pageshow', restored)
      room.dispose()
    }
  }, [room])

  const host = state?.you === state?.host
  // A started table has its own host. Closing the pod must not unmount another pair's game.
  const [returned, setReturned] = useState(false)
  const detached =
    state?.duel && (end === 'hostLeft' || end === 'gone' || end === 'lost') && !returned
  if (!state || (end && !detached)) {
    return (
      <TableFrame format="draft">
        {end === 'protocol' ? (
          <TableMessage title="This draft needs a different version of Forge Web">
            <p>Reload Forge Web and start a new draft with your friends.</p>
            <Button onClick={() => location.assign('/play/friends')}>Play with a friend</Button>
          </TableMessage>
        ) : end === 'started' ? (
          <TableMessage title="This draft has started">
            Only the original players can return. Open the invite in the browser you joined with.
          </TableMessage>
        ) : end ? (
          <TableEnd end={end} host={!!state && host} />
        ) : (
          <LoadingStatus title="Joining the draft pod" />
        )}
      </TableFrame>
    )
  }
  const { recovery, ...mine } = state
  const { duel, view, deck } = mine
  const props = { state: mine, connected, send: room.send, onLeave: () => setLeaving(true) }
  function screen() {
    if (duel) {
      return (
        <PodDuel
          key={duel.code}
          code={duel.code}
          page={room.page}
          connected={connected || !!detached}
          onReturn={() =>
            detached ? setReturned(true) : room.send({ type: 'return', code: duel.code })
          }
        />
      )
    }
    if (!view) {
      return <PodLobby {...props} invite={location.href} busy={busy} start={room.start} />
    }
    if (!view.complete) {
      return <PodDraft {...props} />
    }
    if (!deck || editing) {
      return (
        <PodBuilder
          {...props}
          onCancel={editing ? () => setEditing(undefined) : undefined}
          onSubmit={(next) => {
            if (next.list === deck?.list) {
              setEditing(undefined)
            } else {
              room.send({ type: 'deck', deck: next })
            }
          }}
        />
      )
    }
    return (
      <PodOpponents
        {...props}
        onEdit={() => {
          room.send({ type: 'challenge', seat: null })
          setEditing(deck.list)
        }}
      />
    )
  }

  const drafting = view && !view.complete
  const dismiss = () => setLeaving(false)
  return (
    <div className={'public-theme ' + styles.page}>
      {screen()}
      {error && (
        <div role="alert" className={styles.notice}>
          <p>{error}</p>
          {!!recovery?.pending.length && (
            <Button onClick={room.retry} disabled={!connected}>
              Try again
            </Button>
          )}
          <Button variant="secondary" onClick={props.onLeave}>
            Close pod
          </Button>
        </div>
      )}
      {leaving && (
        <Modal
          open
          title={host ? 'Close this pod?' : 'Leave this pod?'}
          onClose={dismiss}
          maxWidth="460px"
        >
          <div className={styles.dialog}>
            <p>
              {host
                ? 'Everyone will lose their seat and draft pool. The invite will stop working.'
                : drafting
                  ? 'Everyone will wait for you. Use this invite in the same browser to return.'
                  : 'You will leave this draft pod.'}
            </p>
            <div className={styles.actions}>
              <Button variant="secondary" onClick={dismiss}>
                Stay
              </Button>
              <Button
                disabled={!connected}
                onClick={() => {
                  if (host || !view) {
                    room.send({ type: host ? 'close' : 'leave' })
                  } else {
                    location.assign('/play/friends')
                  }
                }}
              >
                {host ? 'Close pod' : 'Leave pod'}
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  )
}

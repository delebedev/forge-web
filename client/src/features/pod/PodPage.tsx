import { useEffect, useState, useSyncExternalStore } from 'react'
import { LoadingStatus } from '@shared/ui/LoadingStatus'
import { Button } from '@shared/ui/Button'
import { ConfirmDialog } from '@shared/ui/ConfirmDialog'
import { TableEnd } from '@features/table/TableEnd'
import { podBuild } from '@features/limited/private-limited-build'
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
  const [keeper] = useState(() => podBuild(code))
  const { state, end, connected, busy, downloadWaiting, error } = useSyncExternalStore(
    room.subscribe,
    room.snapshot,
    room.snapshot,
  )
  const [leaving, setLeaving] = useState(false)
  // Keep the builder mounted until the relay echoes the changed list, even across a disconnect.
  const [editing, setEditing] = useState(() => keeper.value() !== undefined)
  const [sent, setSent] = useState<{ list: string; edit?: string }>()
  const submitted = state?.deck?.list
  useEffect(() => {
    if (sent && submitted === sent.list) {
      if (keeper.id() === sent.edit) {
        void keeper.clear(sent.edit)
        setEditing(false)
      } else {
        // This confirms only the snapshot the player submitted, not edits since then.
        setEditing(true)
      }
      setSent(undefined)
    }
  }, [keeper, sent, submitted])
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
      const invite = `${location.origin}/play/table?pod#${code}`
      return (
        <PodLobby
          {...props}
          invite={invite}
          busy={busy}
          downloadWaiting={downloadWaiting}
          start={room.start}
        />
      )
    }
    if (!view.complete) {
      return <PodDraft {...props} downloadWaiting={downloadWaiting} />
    }
    if (!deck || editing) {
      return (
        <PodBuilder
          {...props}
          keeper={keeper}
          onCancel={
            deck && editing
              ? () => {
                  void keeper.clear()
                  setEditing(false)
                }
              : undefined
          }
          onSubmit={(next) => {
            if (next.list === deck?.list) {
              void keeper.clear()
              setEditing(false)
            } else {
              setSent({ list: next.list, edit: keeper.id() })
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
          setEditing(true)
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
        <ConfirmDialog
          title={host ? 'Close this pod?' : 'Leave this pod?'}
          text={
            host
              ? 'Everyone will lose their seat and draft pool. The invite will stop working.'
              : drafting
                ? 'Everyone will wait for you. Use this invite in the same browser to return.'
                : 'You will leave this draft pod.'
          }
          cancel="Stay"
          confirm={host ? 'Close pod' : 'Leave pod'}
          onClose={dismiss}
          disabled={!connected}
          onConfirm={() => {
            if (host || !view) {
              room.send({ type: host ? 'close' : 'leave' })
            } else {
              location.assign('/play/friends')
            }
          }}
        />
      )}
    </div>
  )
}

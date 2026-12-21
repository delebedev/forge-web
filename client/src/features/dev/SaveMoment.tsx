import { useRef, useState } from 'react'
import { greStore } from '@engine/runtime/gre-store'
import type { BoardSnapshot } from '@engine/runtime/snapshot'
import { freezeMoment, saveMoment, type Moment } from './moments'
import styles from './BoardReview.module.css'

function focusOnMount(link: HTMLAnchorElement | null) {
  link?.focus()
}

export default function SaveMoment({ board, puzzle }: { board: BoardSnapshot; puzzle?: string }) {
  const restoreFocus = useRef(false)
  const [moment, setMoment] = useState<Moment | null>(null)
  const [path, setPath] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  async function copyLink() {
    try {
      await navigator.clipboard.writeText(location.origin + path)
      setMessage('Link copied')
    } catch {
      setMessage('Hold the replay link to copy it.')
    }
  }
  const waiting = !moment && board.presentation?.lagging === true
  function freeze() {
    if (waiting) {
      return
    }
    const snapshot = freezeMoment(
      greStore.browserReplaySnapshot(),
      board,
      [innerWidth, innerHeight],
      __GIT_SHA__,
      puzzle,
    )
    setMessage(snapshot ? '' : 'Replay unavailable for this position.')
    restoreFocus.current = !!snapshot
    setMoment(snapshot)
  }
  async function save(note: string) {
    if (!moment || busy) {
      return
    }
    setBusy(true)
    setMessage('')
    try {
      setPath(await saveMoment(moment, note))
    } catch {
      setMessage('Could not save. Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className={styles.action}>
      {path ? (
        <>
          <a href={path} ref={focusOnMount}>
            Open saved replay
          </a>
          <button type="button" onClick={() => void copyLink()}>
            Copy link
          </button>
          <button type="button" data-close-options>
            Done
          </button>
        </>
      ) : moment ? (
        <form
          onSubmit={(event) => {
            event.preventDefault()
            void save(String(new FormData(event.currentTarget).get('note') ?? ''))
          }}
        >
          <strong>{moment.label}</strong>
          <input
            autoFocus
            name="note"
            maxLength={240}
            placeholder="Note (optional)"
            aria-label="Note (optional)"
          />
          <small>
            Anyone with the preview link to this replay can see your hand and earlier play. The
            preview computer keeps the last 12.
          </small>
          <button type="submit" disabled={busy}>
            {busy ? 'Saving…' : 'Save replay'}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setMoment(null)
              setMessage('')
            }}
          >
            Cancel
          </button>
        </form>
      ) : (
        <button
          type="button"
          onClick={freeze}
          aria-disabled={waiting}
          ref={(button) => {
            if (button && restoreFocus.current) {
              button.focus()
              restoreFocus.current = false
            }
          }}
        >
          Save moment
        </button>
      )}
      <small role="status" hidden={!waiting && !message}>
        {waiting ? 'Waiting for the board to settle…' : message}
      </small>
    </div>
  )
}

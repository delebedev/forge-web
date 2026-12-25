import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react'
import { FriendRoomSchema, FriendStatusSchema } from '@contract/wire-schemas'
import { greStore } from '@engine/runtime/gre-store'
import { GrePlay } from '@features/match/GrePlay'
import { readJson } from '@shared/api/decoding'
import { Button } from '@shared/ui/Button'
import { Modal } from '@shared/ui/Modal'
import { FriendDecks } from './FriendDecks'
import { FriendRoom, type RoomState, type CloseReason } from './friend-room'
import styles from './Friends.module.css'

type TableProps = { room: FriendRoom; state: RoomState }

export default function Friends({
  invite,
  canUseSavedDecks,
  unavailable,
}: {
  invite?: string
  canUseSavedDecks: boolean
  unavailable: ReactNode
}) {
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
  if (enabled === undefined) {
    return null
  }
  if (
    !enabled ||
    (invite !== undefined && !FriendRoomSchema.shape.code.safeParse(invite).success)
  ) {
    return unavailable
  }
  return <Table invite={invite} canUseSavedDecks={canUseSavedDecks} />
}

function Invite({ state }: { state: RoomState }) {
  const [copied, setCopied] = useState(false)
  const [manual, setManual] = useState(false)
  async function copy() {
    try {
      await navigator.clipboard.writeText(state.invite!)
      setCopied(true)
    } catch {
      setManual(true)
    }
  }
  return (
    <div className={styles.wait}>
      <span className={styles.kicker}>{state.format} · 1v1</span>
      <h1>Your invite is ready</h1>
      <p>
        Send this link to one friend. Ask them to open it in the browser they’ll play in. No account
        needed. The link expires at{' '}
        {new Date(state.expiresAt!).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.
      </p>
      {state.loan && (
        <p>
          They can borrow <strong>{state.loan}</strong>.
        </p>
      )}
      <Button onClick={() => void copy()}>{copied ? 'Link copied' : 'Copy invite link'}</Button>
      {manual && (
        <input
          aria-label="Invite link"
          readOnly
          value={state.invite}
          onFocus={(event) => event.target.select()}
        />
      )}
      <p role="status">
        Keep this tab open. Closing or refreshing it ends the game for both of you.
      </p>
    </div>
  )
}

function NextGame({ state, room }: TableProps) {
  const { mine, theirs, connected } = state
  return (
    <div className={styles.next}>
      <p role="status">
        {!connected
          ? 'Your friend can rejoin with the same link.'
          : theirs && mine !== theirs
            ? theirs === 'swap'
              ? 'Your friend wants to swap decks.'
              : 'Your friend wants a rematch.'
            : mine
              ? mine === 'swap'
                ? 'You offered to swap decks.'
                : 'You asked for a rematch.'
              : 'Play again?'}
      </p>
      <div className={styles.actions}>
        <Button
          size="compact"
          disabled={!connected}
          variant={theirs === 'swap' ? 'secondary' : 'primary'}
          aria-pressed={mine === 'rematch'}
          onClick={() => room.vote('rematch')}
        >
          {theirs === 'rematch' ? 'Accept rematch' : 'Rematch'}
        </Button>
        <Button
          size="compact"
          variant={theirs === 'swap' ? 'primary' : 'secondary'}
          disabled={!connected}
          aria-pressed={mine === 'swap'}
          onClick={() => room.vote('swap')}
        >
          {theirs === 'swap' ? 'Accept swap' : 'Swap decks'}
        </Button>
        <Button
          size="compact"
          variant="secondary"
          disabled={!connected}
          onClick={() => room.change()}
        >
          Choose new decks
        </Button>
        <Button size="compact" variant="secondary" onClick={() => room.leave()}>
          Leave table
        </Button>
      </div>
    </div>
  )
}

function Game({ room, state }: TableProps) {
  const [confirm, setConfirm] = useState<'leave' | 'concede'>()
  useEffect(() => {
    document.body.classList.add('match-route')
    return () => document.body.classList.remove('match-route')
  }, [])
  return (
    <div className={'public-theme ' + styles.game}>
      <GrePlay
        key={state.round}
        showHeader={false}
        showDeckConfig={false}
        browserPhase="active"
        tableControls={
          state.phase === 'playing' && (
            <>
              <button
                className={styles.control}
                data-close-options
                type="button"
                onClick={() => setConfirm('concede')}
              >
                Concede
              </button>
              <button
                data-close-options
                className={styles.control}
                type="button"
                onClick={() => setConfirm('leave')}
              >
                Leave table
              </button>
            </>
          )
        }
        outcomeExtra={<NextGame state={state} room={room} />}
      />
      {state.phase === 'playing' && confirm && (
        <Modal
          open
          title={confirm === 'leave' ? 'Leave the table?' : 'Concede this game?'}
          onClose={() => setConfirm(undefined)}
          maxWidth="430px"
          zIndex={500}
        >
          <p>
            {confirm === 'leave'
              ? 'This ends the game for both of you. To play again, you’ll need a new invite.'
              : 'Your friend wins. You can still play another game together.'}
          </p>
          <div className={styles.actions}>
            <Button variant="secondary" onClick={() => setConfirm(undefined)}>
              Cancel
            </Button>
            <Button
              onClick={() => {
                setConfirm(undefined)
                if (confirm === 'leave') {
                  room.leave()
                } else {
                  void greStore.concede()
                }
              }}
            >
              {confirm === 'leave' ? 'Close table' : 'Concede game'}
            </Button>
          </div>
        </Modal>
      )}
    </div>
  )
}

function Closed({ reason, host }: { reason: CloseReason; host: boolean }) {
  const [heading, detail] = (
    {
      'host-left': [
        'Your friend left the game',
        'Their browser was running the game, so the table closed.',
      ],
      'guest-left': ['Your friend left the game', 'You’ll need a new link to play again.'],
      expired: ['This table has closed', 'The invite expired or the game was idle for too long.'],
      unavailable: [
        'We couldn’t open this invite',
        'The link may have expired or someone else may have joined. To rejoin, use the browser you started in.',
      ],
      ownInvite: [
        'This is your invite',
        'Send the link to your friend and keep your original tab open.',
      ],
      lost: [
        'Connection lost',
        host
          ? 'The table closed when your browser lost its connection.'
          : 'Reopen the invite in this browser within 10 minutes.',
      ],
      protocol: ['The game was interrupted', 'We couldn’t reconnect the two players.'],
      failed: ['The game stopped', 'You’ll need a new link to play again.'],
      left: ['You left the table', ''],
      claimed: ['Victory', 'Your friend didn’t reconnect within 10 minutes.'],
      away: ['Your friend didn’t return', 'The table closed after 10 minutes.'],
    } satisfies Record<CloseReason, [string, string]>
  )[reason]
  return (
    <>
      <h1>{heading}</h1>
      {detail && <p>{detail}</p>}
      {!host && (reason === 'lost' || reason === 'unavailable') && (
        <Button onClick={() => location.reload()}>
          {reason === 'lost' ? 'Rejoin game' : 'Try again'}
        </Button>
      )}
      <a href="/play/friends">Play with a friend</a>
    </>
  )
}

function Table({ invite, canUseSavedDecks }: { invite?: string; canUseSavedDecks: boolean }) {
  const [room] = useState(() => new FriendRoom(invite === undefined))
  const state = useSyncExternalStore(room.subscribe, room.snapshot)
  useEffect(() => {
    function restored(event: PageTransitionEvent) {
      if (event.persisted) {
        location.reload()
      }
    }
    room.open(invite)
    window.addEventListener('pageshow', restored)
    window.addEventListener('pagehide', room.dispose)
    return () => {
      window.removeEventListener('pageshow', restored)
      window.removeEventListener('pagehide', room.dispose)
      room.dispose()
    }
  }, [room, invite])

  const { phase, away, claimable, host, connected, reason, finalTitle } = state
  if (!away && (phase === 'playing' || (phase === 'finished' && !finalTitle))) {
    return <Game room={room} state={state} />
  }
  return (
    <main className={'public-theme ' + styles.page}>
      <header className={styles.bar}>
        <span>
          <img src="/icon-512.svg" alt="" width="32" height="32" />
          Forge Web
        </span>
        <span>Private game · 1v1</span>
        {phase === 'closed' || (host && !state.invite) ? (
          <a href="/play/game">Play solo</a>
        ) : (
          <button type="button" onClick={() => room.leave()}>
            Leave table
          </button>
        )}
      </header>
      <div className={styles.panel}>
        {away ? (
          <div className={styles.wait}>
            <h1>{claimable ? 'Your friend didn’t return' : 'Waiting for your friend'}</h1>
            {claimable ? (
              <Button onClick={() => room.claim()}>Claim victory</Button>
            ) : (
              <p>Your friend disconnected. They have 10 minutes to rejoin using the same link.</p>
            )}
          </div>
        ) : phase === 'choose' ? (
          <FriendDecks room={room} state={state} canUseSavedDecks={canUseSavedDecks} />
        ) : phase === 'waiting' && host && !connected ? (
          <Invite state={state} />
        ) : phase === 'closed' ? (
          <div className={styles.wait}>
            <Closed reason={reason!} host={host} />
          </div>
        ) : phase === 'finished' ? (
          <div className={styles.wait}>
            <h1>{finalTitle}</h1>
            <NextGame room={room} state={state} />
          </div>
        ) : (
          <div className={styles.wait} role="status">
            <span className={styles.kicker}>
              {phase === 'loading' ? state.format : 'Private game'}
            </span>
            <h1>
              {phase === 'waiting'
                ? 'Your friend is choosing a deck'
                : phase === 'loading'
                  ? 'Dealing opening hands…'
                  : 'Connecting…'}
            </h1>
            {phase === 'loading' && <p>The first game may take a minute to load.</p>}
          </div>
        )}
      </div>
    </main>
  )
}

import { useEffect, useRef, useState, type FormEvent } from 'react'
import {
  TableNameSchema,
  type TableFormat,
  type TableSeat as Seat,
  type TableState,
} from '@contract/table-wire'
import { ViewDeck } from '@features/decks/ViewDeck'
import { DeckPicker, pack, startersFor } from '@features/friends/DeckSeat'
import type { DeckDetail } from '@shared/api/contracts'
import { Button } from '@shared/ui/Button'
import { TextField } from '@shared/ui/Field'
import { cx } from '@shared/react/cx'
import { isHost } from './TableFrame'
import type { AskFor } from './TableDialog'
import type { TableSession } from './session'
import styles from './Table.module.css'

type SeatProps = {
  seat: Seat
  table: TableState
  session: TableSession
  connected: boolean
  canUseSavedDecks: boolean
  onAsk: (what: AskFor) => void
  /** Beside an open deck a seat keeps to its deck and whether it is ready. */
  viewing: boolean
}

/** The table knows a deck by name only; a starter's name also finds its place in the list. */
function pickedDeck(name: string | null, format: TableFormat) {
  if (name === null) {
    return null
  }
  return startersFor(format).find((deck) => deck.name === name) ?? { id: 'chosen', name }
}

/** Someone's own list may carry a starter's name; the table must still tell the two apart. */
function packForTable(deck: DeckDetail, format: TableFormat) {
  const packed = pack(deck)
  const alike = startersFor(format).some(({ id, name }) => name === packed.name && id !== deck.id)
  return alike ? { ...packed, name: `${packed.name} (custom)` } : packed
}

/** The lists this page chose. The table itself carries only their names. */
const chosen = new WeakMap<TableSession, Map<string, DeckDetail>>()

/**
 * A seat's deck where this player may look at it: their own or a computer's, if this page has its
 * list. Another person's deck stays closed, a starter too.
 */
export function seatDeck(seat: Seat, table: TableState, session: TableSession) {
  const mine = seat.seat === table.you
  const starter = startersFor(table.format).find((deck) => deck.name === seat.deck)
  const picked = chosen.get(session)?.get(`${seat.seat} ${seat.deck}`)
  return {
    seat: `seat-${seat.seat}`,
    owner: mine ? 'Your deck' : `${seat.name ?? `Seat ${seat.seat}`}’s deck`,
    deck: mine || seat.kind === 'computer' ? (starter ?? picked) : null,
  }
}

function SeatDeck({
  seat,
  table,
  session,
  connected,
  canUseSavedDecks,
  onPick,
}: Omit<SeatProps, 'onAsk' | 'viewing'> & { onPick: (deck: ReturnType<typeof pack>) => void }) {
  return (
    <DeckPicker
      label={`Deck for seat ${seat.seat}`}
      place={`seat ${seat.seat}`}
      format={table.format}
      picked={pickedDeck(seat.deck, table.format)}
      checkDeck={session.checkDeck}
      canUseSavedDecks={canUseSavedDecks}
      connected={connected}
      onSelect={(deck) => {
        if (!deck) {
          return
        }
        const packed = packForTable(deck, table.format)
        const lists = chosen.get(session) ?? new Map<string, DeckDetail>()
        chosen.set(
          session,
          lists.set(`${seat.seat} ${packed.name}`, { ...deck, name: packed.name }),
        )
        onPick(packed)
      }}
    />
  )
}

function OwnName({ seat, session }: { seat: Seat; session: TableSession }) {
  const [draft, setDraft] = useState<string | null>(null)
  const [edited, setEdited] = useState(false)
  function close() {
    setDraft(null)
    setEdited(true)
  }
  if (draft === null) {
    return (
      <Button
        variant="secondary"
        size="compact"
        autoFocus={edited}
        aria-label={`Change name in seat ${seat.seat}`}
        onClick={() => setDraft(seat.name ?? '')}
      >
        Change name
      </Button>
    )
  }
  const name = TableNameSchema.safeParse(draft)
  function save(event: FormEvent) {
    event.preventDefault()
    if (name.success) {
      session.rename(name.data)
      close()
    }
  }
  return (
    <form className={styles.rename} onSubmit={save}>
      <TextField
        autoFocus
        aria-label={`Your name in seat ${seat.seat}`}
        value={draft}
        maxLength={TableNameSchema.maxLength ?? undefined}
        onChange={(event) => setDraft(event.currentTarget.value)}
      />
      <Button
        type="submit"
        size="compact"
        disabled={!name.success}
        aria-label={`Save name in seat ${seat.seat}`}
      >
        Save
      </Button>
      <Button
        variant="secondary"
        size="compact"
        aria-label={`Cancel name change in seat ${seat.seat}`}
        onClick={close}
      >
        Cancel
      </Button>
    </form>
  )
}

function seatTitle({ kind, name }: Seat): string {
  return name ?? (kind === 'open' ? 'Open seat' : 'Closed seat')
}

function SeatStatus({ seat, lobby }: { seat: Seat; lobby: boolean }) {
  if (seat.kind === 'open') {
    return <p>{lobby ? 'Waiting for someone to join.' : 'Someone can join after this game.'}</p>
  }
  if (seat.kind === 'closed') {
    return <p>Nobody plays here.</p>
  }
  const person = seat.kind === 'person'
  return (
    <p className={styles.status}>
      <span>{seat.deck ?? 'No deck yet'}</span>
      <span data-on={seat.ready || undefined}>{seat.ready ? 'Ready' : 'Not ready'}</span>
      {seat.left ? (
        <span>Left the game</span>
      ) : (
        person && (
          <span data-on={seat.connected || undefined} data-off={!seat.connected || undefined}>
            {seat.connected ? 'Connected' : 'Not connected'}
          </span>
        )
      )}
    </p>
  )
}

/** A starter nobody at the table plays yet, so a computer can take its seat with one click. */
function computerDeck(table: TableState) {
  const starters = startersFor(table.format)
  const free = starters.find((deck) => !table.seats.some((seat) => seat.deck === deck.name))
  return pack((free ?? starters[0])!)
}

function HostControls({
  seat,
  table,
  session,
  onAsk,
}: Omit<SeatProps, 'canUseSavedDecks' | 'connected' | 'viewing'>) {
  const place = `seat ${seat.seat}`
  if (seat.kind === 'person') {
    return (
      <Button
        variant="danger"
        size="compact"
        aria-label={`Remove ${seat.name} from ${place}`}
        onClick={() => onAsk({ act: 'remove', seat: seat.seat, name: seat.name ?? 'this player' })}
      >
        Remove
      </Button>
    )
  }
  return (
    <>
      {seat.kind !== 'computer' && (
        <Button
          variant="secondary"
          size="compact"
          aria-label={`Add computer to ${place}`}
          onClick={() => session.seatComputer(seat.seat, computerDeck(table))}
        >
          Add computer
        </Button>
      )}
      {seat.kind !== 'open' && (
        <Button
          variant="secondary"
          size="compact"
          aria-label={seat.kind === 'computer' ? `Remove computer from ${place}` : `Open ${place}`}
          onClick={() => session.setSeat(seat.seat, 'open')}
        >
          {seat.kind === 'computer' ? 'Remove computer' : 'Open seat'}
        </Button>
      )}
      {seat.kind === 'open' && (
        <Button
          variant="secondary"
          size="compact"
          aria-label={`Close ${place}`}
          onClick={() => session.setSeat(seat.seat, 'closed')}
        >
          Close seat
        </Button>
      )}
    </>
  )
}

export function TableSeat({
  seat,
  table,
  session,
  connected,
  canUseSavedDecks,
  onAsk,
  viewing,
}: SeatProps) {
  const heading = useRef<HTMLHeadingElement>(null)
  const focused = useRef(false)
  // A seat that changes hands swaps its controls. Focus that was on one of them stays in the seat.
  useEffect(() => {
    if (focused.current && document.activeElement === document.body) {
      heading.current?.focus()
    }
  }, [seat.kind])
  const mine = seat.seat === table.you
  const host = isHost(table)
  const lobby = table.stage === 'lobby'
  const view = seatDeck(seat, table, session)
  const deckProps = { seat, table, session, connected, canUseSavedDecks }
  return (
    <section
      className={cx(styles.seat, (seat.kind === 'open' || seat.kind === 'closed') && styles.empty)}
      aria-label={`Seat ${seat.seat}`}
      onFocus={() => (focused.current = true)}
      onBlur={() => (focused.current = false)}
    >
      <div className={styles.who}>
        <span className={styles.kicker}>
          Seat {seat.seat}
          {mine && ' · You'}
          {seat.host && ' · Host'}
          {seat.kind === 'computer' && ' · Computer'}
        </span>
        <h2 ref={heading} tabIndex={-1}>
          {seatTitle(seat)}
        </h2>
        <SeatStatus seat={seat} lobby={lobby} />
        {view.deck && <ViewDeck seat={view.seat} owner={view.owner} />}
      </div>
      {/* Hidden, not removed, beside an open deck: it holds what was picked. */}
      <div hidden={viewing}>
        {lobby && mine && <SeatDeck {...deckProps} onPick={session.pickDeck} />}
        {lobby && host && seat.kind === 'computer' && (
          <SeatDeck {...deckProps} onPick={(deck) => session.seatComputer(seat.seat, deck)} />
        )}
      </div>
      {lobby && (viewing ? mine && !seat.host : mine || host) && (
        <div className={styles.controls}>
          {mine ? (
            <>
              {!seat.host && (
                <Button
                  size="compact"
                  variant={seat.ready ? 'secondary' : 'primary'}
                  disabled={seat.deck === null}
                  aria-label={`${seat.ready ? 'I’m not ready' : 'I’m ready'}, seat ${seat.seat}`}
                  onClick={() => session.setReady(!seat.ready)}
                >
                  {seat.ready ? 'I’m not ready' : 'I’m ready'}
                </Button>
              )}
              {!viewing && <OwnName seat={seat} session={session} />}
            </>
          ) : (
            <HostControls seat={seat} table={table} session={session} onAsk={onAsk} />
          )}
        </div>
      )}
    </section>
  )
}

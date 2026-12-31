import { DeckWait, OwnDeck, OtherDeckScreen } from './SavedDeckScreen'
import { decksStore } from './decks-store'
import type { DeckSession } from './deck-session'
import { useDecksSnapshot } from './decks-hooks'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { deckDetailToGreDeck } from '@engine/runtime/gre-match'
import type { DeckDetail } from '@shared/api/contracts'
import type { CardIndex } from '@shared/cards/card-index'
import { cx } from '@shared/react/cx'
import { Button } from '@shared/ui/Button'
import { deckSections } from '../../../../content/decks/starter-decks'
import { cardMetadata, savedDeck, type SavedDeck } from './deck-value'
import { closeSeat, type OpenSeat } from './open-seat'
import { useCardIndex } from './use-card-index'
import styles from './DeckSurface.module.css'

/** The deck with every card's details. Null when its list cannot be read. */
function deckCards(deck: DeckDetail, index: CardIndex): SavedDeck | null {
  try {
    const { id, name } = deck
    const view = {
      id,
      name,
      format: deck.format || (deck.hasCommander ? 'Commander' : 'Timeless'),
      ...deckSections(deckDetailToGreDeck(deck) ?? ''),
    }
    return savedDeck(view, cardMetadata([view], index))
  } catch {
    return null
  }
}

/**
 * A page's seats, with an open deck or the decks to choose from beside them. They take the place of
 * the page's own `main` part, which keeps its state underneath.
 */
export function SeatsLayout({
  open,
  back,
  main,
  onPlay,
  tiles,
  actions,
  children,
}: {
  open: OpenSeat | null
  /** Where Back leads. */
  back: string
  main?: ReactNode
  onPlay?: (deck: SavedDeck) => void
  /** The decks to choose from for the open seat. */
  tiles?: ReactNode
  /** What else the open deck offers. */
  actions?: ReactNode
  children: ReactNode
}) {
  return (
    <div
      className={cx((open || main !== undefined) && styles.split)}
      data-setup={onPlay ? '' : undefined}
      data-viewing={open ? '' : undefined}
    >
      {main && <div hidden={open !== null}>{main}</div>}
      {open?.view === 'choice' ? (
        <section
          key={open.seat}
          className={styles.surface}
          aria-label={`Choose a deck: ${open.owner}`}
        >
          {!onPlay && <SurfaceHeader back={back} title="Choose a deck" about={open.owner} />}
          {tiles}
        </section>
      ) : (
        open?.deck && (
          <SeatScreen onPlay={onPlay} key={open.seat} open={open} back={back} actions={actions} />
        )
      )}
      <div className={styles.seats}>{children}</div>
    </div>
  )
}

/** The seats of the next game in their panel. They stay in view while a long page scrolls. */
export function SeatsPanel({ label, children }: { label: string; children: ReactNode }) {
  return (
    <aside className={styles.panel} aria-label={label}>
      {children}
    </aside>
  )
}

/** Names what is open and leads back to the page. */
export function SurfaceHeader({
  back,
  phoneBack,
  onBack,
  title,
  about,
  children,
}: {
  /** Where Back leads. A deck being built has its own ways out. */
  back?: string
  phoneBack?: boolean
  /** For a deck the page shows beside its list, which only a phone needs to leave. */
  onBack?: () => void
  /** A name, or the heading itself. */
  title: ReactNode
  about: ReactNode
  children?: ReactNode
}) {
  const heading = useRef<HTMLHeadingElement>(null)
  const inPlace = back !== undefined && !onBack
  useEffect(() => {
    if (inPlace) {
      heading.current?.focus()
    }
  }, [inPlace])
  useEffect(() => {
    // Another deck for the same seat takes the focus only when the control that chose it is gone.
    if (inPlace && document.activeElement === document.body) {
      heading.current?.focus()
    }
  }, [title, inPlace])
  useEffect(() => {
    if (!inPlace) {
      return
    }
    function escape(event: KeyboardEvent) {
      // An open popover or dialog takes Escape first. The resume notice is neither.
      if (
        event.key === 'Escape' &&
        !event.defaultPrevented &&
        !document.querySelector('[role=dialog][data-open], dialog[open]')
      ) {
        closeSeat()
      }
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [inPlace])
  return (
    <header className={styles.header}>
      {back !== undefined && (
        <button
          type="button"
          className={styles.back}
          data-phone={inPlace && !phoneBack ? undefined : ''}
          onClick={onBack ?? closeSeat}
        >
          <span aria-hidden="true">←</span> {back}
        </button>
      )}
      <div className={styles.title}>
        {typeof title === 'string' ? (
          <h2 ref={heading} tabIndex={-1}>
            {title}
          </h2>
        ) : (
          title
        )}
        {about && <p>{about}</p>}
      </div>
      {children}
    </header>
  )
}

function SeatScreen({
  onPlay,
  open,
  back,
  actions,
}: {
  onPlay?: (deck: SavedDeck) => void
  open: OpenSeat
  back: string
  actions?: ReactNode
}) {
  const { index, failed, retry } = useCardIndex()
  const [editing, setEditing] = useState<DeckSession | null>(null)
  const library = useDecksSnapshot()
  const detail = open.deck!
  const cards = useMemo(() => index && deckCards(detail, index), [detail, index])
  const id = decksStore.currentId(detail.id)
  const mine = onPlay && open.seat === 'mine' && library.decks.some((d) => d.id === id)
  if (editing || mine) {
    return (
      <OwnDeck
        made={editing}
        id={editing?.snapshot().id ?? detail.id}
        back={back}
        onBack={closeSeat}
        onPlay={(deck) => {
          onPlay?.(deck)
          closeSeat()
        }}
        actions={actions}
        onDelete={(session) => {
          // The library drops the deck before remove resolves. Keep its editor until it closes.
          setEditing(session)
          return decksStore.remove(session)
        }}
        onDuplicate={(deck) => setEditing(decksStore.create(deck))}
      />
    )
  }
  if (failed || (index && !cards)) {
    return (
      <DeckWait
        back={back}
        onBack={closeSeat}
        error={
          <>
            Could not load cards. <Button onClick={retry}>Try again</Button>
          </>
        }
      />
    )
  }
  return (
    <OtherDeckScreen
      deck={cards}
      back={back}
      about={open.owner}
      onBack={closeSeat}
      onCopy={(deck) => setEditing(decksStore.create(deck))}
      extra={actions}
    />
  )
}

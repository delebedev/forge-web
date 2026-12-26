import { OwnDeck, OtherDeckScreen } from './SavedDeckScreen'
import { decksStore } from './decks-store'
import type { DeckSession } from './deck-session'
import { useDecksSnapshot } from './decks-hooks'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { deckDetailToGreDeck } from '@engine/runtime/gre-match'
import { deckDetailSizeProblem } from '@features/game-setup/deck-size'
import type { DeckDetail } from '@shared/api/contracts'
import { CardPiles } from '@shared/cards/CardPiles'
import { loadCardIndex, loadedCardIndex, type CardIndex } from '@shared/cards/card-index'
import { manaValuePiles, SIDEBOARD, typePiles, type PileCard } from '@shared/cards/deck-builder'
import { ManaCurve } from '@shared/cards/ManaCurve'
import { cx } from '@shared/react/cx'
import { Button } from '@shared/ui/Button'
import { Segmented } from '@shared/ui/Segmented'
import { deckSections } from '../../../../content/decks/starter-decks'
import { DeckBracket } from './DeckBracket'
import { DeckColors } from './DeckColors'
import { cardMetadata, savedDeck, type SavedDeck } from './deck-value'
import { closeSeat, type OpenSeat } from './open-seat'
import styles from './DeckSurface.module.css'

/** The columns that fit beside the seats on a desktop. */
const COLUMNS = 7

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

function useCardIndex() {
  const [index, setIndex] = useState(loadedCardIndex)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (index || failed) {
      return
    }
    let active = true
    loadCardIndex().then(
      (loaded) => active && setIndex(loaded),
      () => active && setFailed(true),
    )
    return () => {
      active = false
    }
  }, [index, failed])
  return { index, failed, retry: () => setFailed(false) }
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
  /** Shown above the open deck's cards. */
  note?: ReactNode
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

/** The library's list, a search or a pool beside the deck it leads to. Each part scrolls alone. */
export function DeckLayout({
  side,
  open = false,
  busy = false,
  children,
}: {
  side: ReactNode
  /** Whether a deck is there to see. On a phone it takes the place of the side. */
  open?: boolean
  /** Holds every control still. */
  busy?: boolean
  children: ReactNode
}) {
  return (
    <fieldset className={styles.beside} data-open={open ? '' : undefined} disabled={busy}>
      <div className={styles.side}>{side}</div>
      <div className={styles.deck}>{children}</div>
    </fieldset>
  )
}

/** The parts of a deck. */
export interface DeckCards<T extends PileCard = PileCard> {
  commandZone: T[]
  cards: T[]
  sideboard: T[]
}

/** A deck's cards in piles under its name, to look at or to build. */
export function DeckSurface<T extends PileCard & { poolIndex?: number }>({
  label,
  title,
  about,
  back,
  onBack,
  cards,
  unread,
  problems,
  onCardClick,
  onCardMove,
  note,
  children,
}: {
  label: string
  title: ReactNode
  about: ReactNode
  back?: string
  onBack?: () => void
  cards: DeckCards<T> | null
  /** What to say while there are no cards to show. */
  unread?: ReactNode
  /** Cards the deck may not have, by name, each with the reason. */
  problems?: ReadonlyMap<string, string>
  /** Commanders stay where they are. */
  onCardClick?: (card: T, pile: string) => void
  onCardMove?: (card: T, pile: string) => void
  /** Shown between the header and the cards. */
  note?: ReactNode
  /** The header's controls. */
  children?: ReactNode
}) {
  const [byType, setByType] = useState(false)
  const manaValues = cards ? manaValuePiles([...cards.commandZone, ...cards.cards]) : []
  const piles = cards && [
    ...(cards.commandZone.length
      ? [{ key: 'commander', label: 'Commander', cards: cards.commandZone, fixed: true }]
      : []),
    ...(byType ? typePiles(cards.cards) : manaValuePiles(cards.cards)),
    ...(cards.sideboard.length || onCardMove
      ? [{ key: SIDEBOARD, label: 'Sideboard', cards: cards.sideboard }]
      : []),
  ]
  return (
    <section className={styles.surface} aria-label={label}>
      <SurfaceHeader back={back} onBack={onBack} title={title} about={about}>
        <ManaCurve piles={manaValues} />
        <Segmented
          label="Sort cards by"
          value={byType ? 'type' : 'mana'}
          options={{ mana: 'Mana value', type: 'Type' }}
          onChange={(value) => setByType(value === 'type')}
        />
        {children}
      </SurfaceHeader>
      {note}
      {piles ? (
        <div className={styles.piles}>
          <CardPiles
            piles={piles}
            columns={COLUMNS}
            problems={problems}
            onCardClick={onCardClick}
            onCardMove={onCardMove}
          />
        </div>
      ) : (
        unread
      )}
    </section>
  )
}

/** A finished deck, shown in the page. */
export function OpenDeck({
  deck,
  owner,
  about = owner,
  title = deck.name,
  back,
  onBack,
  bracket,
  note,
  children,
}: {
  deck: DeckDetail
  owner: string
  /** What to say about the deck besides its size. */
  about?: string
  title?: ReactNode
  back: string
  onBack?: () => void
  bracket?: boolean
  note?: ReactNode
  children?: ReactNode
}) {
  const { index, failed, retry } = useCardIndex()
  const cards = useMemo(() => index && deckCards(deck, index), [deck, index])
  return (
    <DeckSurface
      key={owner}
      label={`${owner}: ${deck.name}`}
      title={title}
      back={back}
      onBack={onBack}
      cards={cards}
      about={
        <>
          {cards && <DeckColors colors={cards.colors} />}
          {about}
          {cards && ` · ${deckDetailSizeProblem(cards) ?? `${cards.stats.totalCards} cards`}`}
          {bracket && <DeckBracket deck={deck} />}
        </>
      }
      unread={
        index ? (
          <p role="alert">This deck’s list can’t be read.</p>
        ) : failed ? (
          <p role="alert">
            The cards did not load.{' '}
            <Button variant="secondary" size="compact" onClick={retry}>
              Try again
            </Button>
          </p>
        ) : (
          <p role="status">Loading cards…</p>
        )
      }
      note={note}
    >
      {children}
    </DeckSurface>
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
  const [copy, setCopy] = useState<DeckSession | null>(null)
  const library = useDecksSnapshot()
  const detail = open.deck!
  const cards = useMemo(() => index && deckCards(detail, index), [detail, index])
  const mine = onPlay && open.seat === 'mine' && library.decks.some((d) => d.id === detail.id)
  if (copy || mine)
    return (
      <OwnDeck
        made={copy}
        id={copy?.snapshot().id ?? detail.id}
        back={back}
        onBack={closeSeat}
        onPlay={(deck) => {
          onPlay?.(deck)
          closeSeat()
        }}
        actions={actions}
        onDelete={(session) =>
          void decksStore.remove(session).then((ok) => {
            if (ok) closeSeat()
          })
        }
        onDuplicate={(deck) => setCopy(decksStore.create(deck))}
      />
    )
  if (failed || (index && !cards))
    return (
      <p role="alert">
        Could not load cards. <Button onClick={retry}>Try again</Button>
        <Button onClick={closeSeat}>Back</Button>
      </p>
    )
  return (
    <OtherDeckScreen
      deck={cards}
      back={back}
      about={open.owner}
      onBack={closeSeat}
      onCopy={(deck) => setCopy(decksStore.create(deck))}
      extra={actions}
    />
  )
}

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { deckDetailToGreDeck } from '@engine/runtime/gre-match'
import { deckDetailSizeProblem } from '@features/game-setup/deck-size'
import type { DeckDetail } from '@shared/api/contracts'
import { CardPiles } from '@shared/cards/CardPiles'
import { loadCardIndex, loadedCardIndex, type CardIndex } from '@shared/cards/card-index'
import { manaValuePiles, typePiles } from '@shared/cards/deck-builder'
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
    const view = { id, name, format: '', ...deckSections(deckDetailToGreDeck(deck) ?? '') }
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
  bracket,
  tiles,
  actions,
  children,
}: {
  open: OpenSeat | null
  /** Where Back leads. */
  back: string
  main?: ReactNode
  /** Shows a Commander deck's bracket, which starts the engine of a solo game. */
  bracket?: boolean
  /** The decks to choose from for the open seat. */
  tiles?: ReactNode
  /** What else the open deck offers. */
  actions?: ReactNode
  children: ReactNode
}) {
  return (
    <div
      className={cx((open || main !== undefined) && styles.split)}
      data-viewing={open ? '' : undefined}
    >
      {main && <div hidden={open !== null}>{main}</div>}
      {open?.choosing ? (
        <section
          key={open.seat}
          className={styles.surface}
          aria-label={`Choose a deck: ${open.owner}`}
        >
          <SurfaceHeader back={back} title="Choose a deck" about={open.owner} />
          {tiles}
        </section>
      ) : (
        open?.deck && (
          <DeckSurface deck={open.deck} owner={open.owner} back={back} bracket={bracket}>
            {actions}
          </DeckSurface>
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
function SurfaceHeader({
  back,
  onBack,
  title,
  about,
  children,
}: {
  back: string
  /** For a deck the page shows beside its list, which only a phone needs to leave. */
  onBack?: () => void
  /** A name, or the heading itself. */
  title: ReactNode
  about: ReactNode
  children?: ReactNode
}) {
  const heading = useRef<HTMLHeadingElement>(null)
  const inPlace = !onBack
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
      <button
        type="button"
        className={styles.back}
        data-phone={inPlace ? undefined : ''}
        onClick={onBack ?? closeSeat}
      >
        <span aria-hidden="true">←</span> {back}
      </button>
      <div className={styles.title}>
        {typeof title === 'string' ? (
          <h2 ref={heading} tabIndex={-1}>
            {title}
          </h2>
        ) : (
          title
        )}
        <p>{about}</p>
      </div>
      {children}
    </header>
  )
}

/** A deck's cards in piles, shown in the page. */
export function DeckSurface({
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
  /** Shown between the header and the cards. */
  note?: ReactNode
  /** The header's controls. */
  children?: ReactNode
}) {
  const [byType, setByType] = useState(false)
  const { index, failed, retry } = useCardIndex()
  const cards = useMemo(() => index && deckCards(deck, index), [deck, index])
  const manaValues = cards ? manaValuePiles([...cards.commandZone, ...cards.cards]) : []
  const piles = cards && [
    ...(cards.commandZone.length
      ? [{ key: 'commander', label: 'Commander', cards: cards.commandZone }]
      : []),
    ...(byType ? typePiles(cards.cards) : manaValuePiles(cards.cards)),
    ...(cards.sideboard.length
      ? [{ key: 'sideboard', label: 'Sideboard', cards: cards.sideboard }]
      : []),
  ]
  return (
    <section className={styles.surface} aria-label={`${owner}: ${deck.name}`}>
      <SurfaceHeader
        key={owner}
        back={back}
        onBack={onBack}
        title={title}
        about={
          <>
            {cards && <DeckColors colors={cards.colors} />}
            {about}
            {cards && ` · ${deckDetailSizeProblem(cards) ?? `${cards.stats.totalCards} cards`}`}
            {bracket && <DeckBracket deck={deck} />}
          </>
        }
      >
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
          <CardPiles piles={piles} columns={COLUMNS} />
        </div>
      ) : index ? (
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
      )}
    </section>
  )
}

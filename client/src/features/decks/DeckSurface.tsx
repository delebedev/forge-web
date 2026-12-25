import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { deckDetailToGreDeck } from '@engine/runtime/gre-match'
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
import { cardMetadata, savedDeck, type SavedDeck } from './deck-value'
import { closeSeat, type SeatDeck } from './open-seat'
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
 * A page's seats, with an open deck beside them. The deck takes the place of the page's own `main`
 * part, which keeps its state underneath.
 */
export function SeatsLayout({
  open,
  back,
  main,
  bracket,
  actions,
  children,
}: {
  open: (SeatDeck & { deck: DeckDetail }) | null
  /** Where Back leads. */
  back: string
  main?: ReactNode
  /** Shows a Commander deck's bracket, which starts the engine of a solo game. */
  bracket?: boolean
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
      {open && (
        <DeckSurface deck={open.deck} owner={open.owner} back={back} bracket={bracket}>
          {actions}
        </DeckSurface>
      )}
      <div className={styles.seats}>{children}</div>
    </div>
  )
}

/** A deck's cards in piles, shown in the page. */
function DeckSurface({
  deck,
  owner,
  back,
  bracket,
  children,
}: {
  deck: DeckDetail
  owner: string
  back: string
  bracket?: boolean
  children?: ReactNode
}) {
  const heading = useRef<HTMLHeadingElement>(null)
  const [byType, setByType] = useState(false)
  const { index, failed, retry } = useCardIndex()
  const cards = useMemo(() => index && deckCards(deck, index), [deck, index])
  useEffect(() => {
    heading.current?.focus()
  }, [owner])
  useEffect(() => {
    // Another deck for the same seat takes the focus only when the control that chose it is gone.
    if (document.activeElement === document.body) {
      heading.current?.focus()
    }
  }, [deck.id])
  useEffect(() => {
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
  }, [])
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
      <header className={styles.header}>
        <button type="button" className={styles.back} onClick={closeSeat}>
          <span aria-hidden="true">←</span> {back}
        </button>
        <div className={styles.title}>
          <h2 ref={heading} tabIndex={-1}>
            {deck.name}
          </h2>
          <p>
            {owner}
            {cards && ` · ${cards.stats.totalCards} cards`}
            {bracket && <DeckBracket deck={deck} />}
          </p>
        </div>
        {children}
        <ManaCurve piles={manaValues} />
        <Segmented
          label="Sort cards by"
          value={byType ? 'type' : 'mana'}
          options={{ mana: 'Mana value', type: 'Type' }}
          onChange={(value) => setByType(value === 'type')}
        />
      </header>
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

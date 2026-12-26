import { useState, type CSSProperties, type ReactElement } from 'react'
import { flushSync } from 'react-dom'
import { Card } from './Card'
import { CardHoverPreview } from './CardHoverPreview'
import { catalogCardView } from './catalog-card-view'
import { pileColumns, pileCount, SIDEBOARD, type CardPile, type PileCard } from './deck-builder'
import styles from './CardPiles.module.css'

/** A deck list names each card once; a pool can hold several of one name, told apart by place. */
type Shown = PileCard & { poolIndex?: number }

/** Keeps the name and cost clear of the number of copies. */
const countRoom = (quantity: number) =>
  ({ '--covered-title-width': `${13 + 7 * String(quantity).length}px` }) as CSSProperties

/** Takes a card out of its pile. A keyboard player goes on from the card that takes its place. */
function takeOut(take: () => void) {
  const row = document.activeElement?.matches(':focus-visible')
    ? document.activeElement.closest('li')
    : null
  const rows = [...(row?.closest(`.${styles.column}`)?.parentElement?.querySelectorAll('li') ?? [])]
  const at = rows.indexOf(row!)
  const next =
    row?.nextElementSibling ?? row?.previousElementSibling ?? rows[at + 1] ?? rows[at - 1]
  flushSync(take)
  if (row && !row.isConnected) {
    next?.querySelector('button')?.focus()
  }
}

/** The larger card beside the row under the pointer or with the focus. */
function useLarger() {
  const [larger, setLarger] = useState<{ card: Shown; at: DOMRect; within?: DOMRect } | null>(null)
  return {
    show: (card: Shown, row: Element) =>
      setLarger({
        card,
        at: row.getBoundingClientRect(),
        within: row.closest(`.${styles.column}`)?.parentElement?.getBoundingClientRect(),
      }),
    hide: () => setLarger(null),
    preview: larger && (
      <CardHoverPreview card={larger.card} beside={larger.at} within={larger.within} />
    ),
  }
}

/** One card and its copies. A covered one shows its title only, so it loads no picture. */
function CardRow({
  card,
  index,
  covered = false,
  problem,
  larger: { show, hide },
  onClick,
  clickLabel,
  onMove,
  moveLabel,
  onDrag,
}: {
  card: Shown
  index: number
  covered?: boolean
  /** Why the deck may not have this card. */
  problem?: string
  larger: ReturnType<typeof useLarger>
  onClick?: () => void
  clickLabel?: string
  /** By right click, with its own button for the keyboard, and by dragging with `onDrag`. */
  onMove?: () => void
  moveLabel?: string
  onDrag?: (dragging: boolean) => void
}) {
  const view = catalogCardView(card, index)
  const quantity = card.quantity ?? 1
  const act = (action: () => void) => () => {
    hide()
    takeOut(action)
  }
  return (
    <li
      className={styles.card}
      style={quantity > 1 ? countRoom(quantity) : undefined}
      data-problem={problem && ''}
      tabIndex={onClick ? undefined : 0}
      draggable={onDrag && true}
      onDragStart={(event) => {
        event.dataTransfer.effectAllowed = 'move'
        event.dataTransfer.setData('text/plain', card.name)
        hide()
        onDrag?.(true)
      }}
      onDragEnd={() => onDrag?.(false)}
      onContextMenu={
        onMove &&
        ((event) => {
          event.preventDefault()
          act(onMove)()
        })
      }
      onMouseEnter={(event) => show(card, event.currentTarget)}
      onMouseLeave={hide}
      onFocus={(event) => show(card, event.currentTarget)}
      onBlur={hide}
    >
      <Card
        card={
          covered
            ? { ...view, name: view.name.split(' // ')[0]!, imageUrl: '', rulesText: '' }
            : view
        }
        variant="preview"
        actionChrome={false}
        onClick={onClick && act(onClick)}
        ariaLabel={clickLabel}
      />
      {problem && (
        <span className={styles.problem} role="img" aria-label={problem} title={problem}>
          !
        </span>
      )}
      {quantity > 1 && <span className={styles.quantity}>×{quantity}</span>}
      {onMove && (
        <button
          type="button"
          className={styles.move}
          aria-label={moveLabel}
          title={moveLabel}
          onClick={act(onMove)}
        >
          ⇄
        </button>
      )}
    </li>
  )
}

/**
 * Overlapping piles of cards, each card larger under the pointer or on focus. The last card of a
 * pile is whole; the others show their title only.
 */
export function CardPiles<T extends Shown>({
  piles,
  columns = Infinity,
  problems,
  onCardClick,
  onCardMove,
}: {
  piles: CardPile<T>[]
  /** Fits the piles into about this many columns. Each has its own by default. */
  columns?: number
  /** Cards the deck may not have, by name, each with the reason. */
  problems?: ReadonlyMap<string, string>
  onCardClick?: (card: T, pile: string) => void
  /** Moves a card out of the sideboard's pile, or from another pile into it. */
  onCardMove?: (card: T, pile: string) => void
}): ReactElement {
  const larger = useLarger()
  const [dragged, setDragged] = useState<{ card: T; pile: string } | null>(null)
  return (
    <>
      {pileColumns(piles, columns).map((column) => (
        <div key={column[0]!.key + column[0]!.part} className={styles.column}>
          {column.map((pile) => {
            const side = pile.key === SIDEBOARD
            const takes = dragged && (dragged.pile === SIDEBOARD) !== side
            return (
              <section
                key={pile.key}
                aria-label={pile.part ? `${pile.label}, continued` : pile.label}
                data-takes={takes ? '' : undefined}
                onDragOver={(event) => takes && event.preventDefault()}
                onDrop={(event) => {
                  if (takes) {
                    event.preventDefault()
                    setDragged(null)
                    onCardMove?.(dragged.card, dragged.pile)
                  }
                }}
              >
                <div className={styles.label} data-continued={pile.part || undefined}>
                  <span>{pile.label}</span>
                  <span className={styles.count}>
                    {pileCount(piles.find(({ key }) => key === pile.key)!)}
                  </span>
                </div>
                <ul className={styles.cards}>
                  {pile.cards.map((card, index) => (
                    <CardRow
                      key={card.poolIndex ?? card.name}
                      card={card}
                      index={index}
                      covered={index < pile.cards.length - 1}
                      problem={problems?.get(card.name)}
                      larger={larger}
                      {...(!pile.fixed && {
                        onClick: onCardClick && (() => onCardClick(card, pile.key)),
                        ...(onCardMove && {
                          clickLabel: `Remove one ${card.name}`,
                          onMove: () => onCardMove(card, pile.key),
                          moveLabel: `Move one ${card.name} to ${side ? 'main deck' : 'sideboard'}`,
                          onDrag: (dragging: boolean) =>
                            setDragged(dragging ? { card, pile: pile.key } : null),
                        }),
                      })}
                    />
                  ))}
                </ul>
                {!pile.cards.length && (
                  <p className={styles.empty}>Right-click a card or drag it here</p>
                )}
              </section>
            )
          })}
        </div>
      ))}
      {larger.preview}
    </>
  )
}

/** Whole cards side by side, to add to a deck or its sideboard. */
export function CardGrid<T extends Shown>({
  cards,
  onCardClick,
  onCardMove,
}: {
  cards: T[]
  onCardClick: (card: T) => void
  onCardMove: (card: T) => void
}) {
  const larger = useLarger()
  return (
    <>
      <ul className={styles.grid}>
        {cards.map((card, index) => (
          <CardRow
            key={card.name}
            card={card}
            index={index}
            larger={larger}
            onClick={() => onCardClick(card)}
            clickLabel={`Add ${card.name}`}
            onMove={() => onCardMove(card)}
            moveLabel={`Add ${card.name} to sideboard`}
          />
        ))}
      </ul>
      {larger.preview}
    </>
  )
}

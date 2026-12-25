import { useState, type CSSProperties } from 'react'
import { flushSync } from 'react-dom'
import { Card } from './Card'
import { CardHoverPreview } from './CardHoverPreview'
import { catalogCardView } from './catalog-card-view'
import { pileColumns, pileCount, type CardPile } from './deck-builder'
import styles from './CardPiles.module.css'

/** A deck list names each card once; a pool can hold several of one name, told apart by place. */
type Shown = CardPile['cards'][number] & { poolIndex?: number }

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

/**
 * Overlapping piles of cards, each card larger under the pointer or on focus. The last card of a
 * pile is whole; the others show their title only, so they load no picture.
 */
export function CardPiles<T extends Shown>({
  piles,
  columns = Infinity,
  onCardClick,
}: {
  piles: CardPile<T>[]
  /** Fits the piles into about this many columns. Each has its own by default. */
  columns?: number
  onCardClick?: (card: T) => void
}) {
  const [shown, setShown] = useState<{ card: Shown; at: DOMRect; within: DOMRect } | null>(null)
  const hide = () => setShown(null)
  return (
    <>
      {pileColumns(piles, columns).map((column) => (
        <div key={column[0]!.key + column[0]!.part} className={styles.column}>
          {column.map((pile) => (
            <section
              key={pile.key}
              aria-label={pile.part ? `${pile.label}, continued` : pile.label}
            >
              <div className={styles.label} data-continued={pile.part || undefined}>
                <span>{pile.label}</span>
                <span className={styles.count}>
                  {pileCount(piles.find(({ key }) => key === pile.key)!)}
                </span>
              </div>
              <ul className={styles.cards}>
                {pile.cards.map((card, index) => {
                  const covered = index < pile.cards.length - 1
                  const view = catalogCardView(card, index)
                  const quantity = card.quantity ?? 1
                  const show = ({ currentTarget: row }: { currentTarget: Element }) =>
                    setShown({
                      card,
                      at: row.getBoundingClientRect(),
                      within: row
                        .closest(`.${styles.column}`)!
                        .parentElement!.getBoundingClientRect(),
                    })
                  return (
                    <li
                      key={card.poolIndex ?? card.name}
                      className={styles.card}
                      style={quantity > 1 ? countRoom(quantity) : undefined}
                      tabIndex={onCardClick ? undefined : 0}
                      onMouseEnter={show}
                      onMouseLeave={hide}
                      onFocus={show}
                      onBlur={hide}
                    >
                      <Card
                        card={
                          covered
                            ? {
                                ...view,
                                name: view.name.split(' // ')[0]!,
                                imageUrl: '',
                                rulesText: '',
                              }
                            : view
                        }
                        variant="preview"
                        actionChrome={false}
                        onClick={
                          onCardClick &&
                          (() => {
                            hide()
                            takeOut(() => onCardClick(card))
                          })
                        }
                      />
                      {quantity > 1 && <span className={styles.quantity}>×{quantity}</span>}
                    </li>
                  )
                })}
              </ul>
            </section>
          ))}
        </div>
      ))}
      {shown && <CardHoverPreview card={shown.card} beside={shown.at} within={shown.within} />}
    </>
  )
}

import { useRef, useState, type CSSProperties, useLayoutEffect } from 'react'
import { Card } from '@shared/cards/Card'
import { CardHoverPreview } from '@shared/cards/CardHoverPreview'
import { catalogCardView } from '@shared/cards/catalog-card-view'
import type { PileCard } from '@shared/cards/deck-builder'
import { PREVIEW_WIDTH } from './deck-piles'
import styles from './CardRow.module.css'

const HOLD_MS = 350

type Shown = { card: PileCard; row: Element }

/** Shows one card at a size to read: the one pointed at or held, else the one pressed. */
export function useCardPreview() {
  const [pointed, setPointed] = useState<Shown | null>(null)
  const [pinned, setPinned] = useState<Shown | null>(null)
  const hold = useRef<ReturnType<typeof setTimeout>>(undefined)
  const held = useRef(false)
  // A row that went away with a change has nothing to stand beside.
  const shown = [pointed, pinned].find((value) => value?.row.isConnected)
  const hide = () => setPointed(null)
  return {
    pinned: pinned?.card.name ?? null,
    pin: (card: PileCard, row: Element) =>
      setPinned((now) => (now?.card.name === card.name ? null : { card, row })),
    unpin: () => setPinned(null),
    hide,
    /** Handlers for a card's row. A held card only shows itself, so its press does nothing. */
    row: (card: PileCard, press: (row: HTMLElement) => void) => ({
      onPointerEnter: (event: React.PointerEvent) => {
        if (event.pointerType === 'mouse') {
          setPointed({ card, row: event.currentTarget })
        }
      },
      onPointerLeave: hide,
      onPointerDown: (event: React.PointerEvent) => {
        held.current = false
        if (event.pointerType !== 'mouse') {
          const row = event.currentTarget
          hold.current = setTimeout(() => {
            held.current = true
            setPointed({ card, row })
          }, HOLD_MS)
        }
      },
      onPointerUp: () => clearTimeout(hold.current),
      onPointerCancel: () => clearTimeout(hold.current),
      onContextMenu: (event: React.MouseEvent) => event.preventDefault(),
      onFocus: (event: React.FocusEvent) => {
        if (event.target.matches(':focus-visible')) {
          setPointed({ card, row: event.currentTarget })
        }
      },
      onBlur: hide,
      onClick: (event: React.MouseEvent<HTMLElement>) => {
        event.stopPropagation()
        if (held.current) {
          held.current = false
          hide()
        } else {
          press(event.currentTarget)
        }
      },
    }),
    preview: shown && (
      <CardHoverPreview
        card={shown.card}
        beside={shown.row.getBoundingClientRect()}
        width={PREVIEW_WIDTH}
      />
    ),
  }
}
export type CardPreview = ReturnType<typeof useCardPreview>

/** Keeps the name and cost clear of the number of copies. */
const countRoom = (quantity: number) =>
  ({ '--covered-title-width': `${15 + 7 * String(quantity).length}px` }) as CSSProperties

/** One card and its copies. Only its title unless `whole`, so a covered card loads no picture. */
export function CardRow({
  card,
  whole = false,
  problem,
  flash = false,
  label,
  preview,
  onPress,
  onDrop,
}: {
  card: PileCard
  whole?: boolean
  /** Why the deck may not have this card. */
  problem?: string
  /** It has just come here. */
  flash?: boolean
  /** What a press does, such as "Add Shock". */
  label: string
  preview: CardPreview
  onPress: (row: HTMLElement) => void
  /** Removes the card for good. */
  onDrop?: () => void
}) {
  const view = catalogCardView(card)
  const quantity = card.quantity ?? 1
  const item = useRef<HTMLLIElement>(null)
  useLayoutEffect(() => {
    const row = item.current!
    return () => {
      // The last copy taken out by keyboard hands the focus to the card beside it.
      if (row.contains(document.activeElement)) {
        const next = (row.nextElementSibling ?? row.previousElementSibling)?.querySelector('button')
        // After the commit, when React listens again and the card's preview can follow.
        queueMicrotask(() => next?.focus())
      }
    }
  }, [])
  return (
    <li ref={item} className={styles.item}>
      <button
        type="button"
        className={styles.row}
        style={quantity > 1 ? countRoom(quantity) : undefined}
        data-whole={whole ? '' : undefined}
        data-problem={problem ? '' : undefined}
        data-flash={flash ? '' : undefined}
        data-pinned={preview.pinned === card.name ? '' : undefined}
        aria-label={[label, quantity > 1 && `${quantity} copies`, problem]
          .filter(Boolean)
          .join(', ')}
        {...preview.row(card, onPress)}
      >
        <Card
          card={
            whole
              ? view
              : { ...view, name: view.name.split(' // ')[0]!, imageUrl: '', rulesText: '' }
          }
          variant="preview"
          actionChrome={false}
        />
        {quantity > 1 && <span className={styles.quantity}>×{quantity}</span>}
      </button>
      {onDrop && (
        <button
          type="button"
          className={styles.drop}
          aria-label={`Remove ${card.name}`}
          onClick={onDrop}
        >
          ✕
        </button>
      )}
    </li>
  )
}

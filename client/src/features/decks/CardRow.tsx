import { useId, useRef, useState, type CSSProperties, useLayoutEffect } from 'react'
import { Card } from '@shared/cards/Card'
import { CardHoverPreview } from '@shared/cards/CardHoverPreview'
import { catalogCardView } from '@shared/cards/catalog-card-view'
import type { PileCard } from '@shared/cards/deck-builder'
import { useCatalogReading, type ReadingAnchor } from '@shared/cards/useCatalogReading'
import { PREVIEW_WIDTH } from './deck-piles'
import { isUnknown } from './deck-changes'
import type { LibraryCard } from './deck-value'
import styles from './CardRow.module.css'

const HOLD_MS = 350

/** Shows one card at a size to read: the one pointed at or held, else the one pressed. */
export function useCardPreview() {
  const reading = useCatalogReading()
  const [pinned, setPinned] = useState<ReadingAnchor | null>(null)
  const hold = useRef<ReturnType<typeof setTimeout>>(undefined)
  const held = useRef(false)
  // A row that went away with a change has nothing to stand beside.
  const shown = [reading.pointed, pinned].find((value) => value?.row.isConnected)
  return {
    pinned: pinned?.card.name ?? null,
    pin: (card: LibraryCard, row: HTMLElement) => {
      if (!isUnknown(card)) {
        setPinned((now) => (now?.card.name === card.name ? null : { card, row }))
      }
    },
    unpin: () => setPinned(null),
    hide: reading.hide,
    /** Handlers for a card's row. A held card only shows itself, so its press does nothing. */
    row: (card: PileCard, press: (row: HTMLElement) => void) => ({
      ...reading.sourceEvents(card),
      onPointerDown: (event: React.PointerEvent) => {
        held.current = false
        if (event.pointerType !== 'mouse') {
          const row = event.currentTarget as HTMLElement
          hold.current = setTimeout(() => {
            held.current = true
            reading.show(card, row)
          }, HOLD_MS)
        }
      },
      onPointerUp: () => clearTimeout(hold.current),
      onPointerCancel: () => clearTimeout(hold.current),
      onContextMenu: (event: React.MouseEvent) => event.preventDefault(),
      onClick: (event: React.MouseEvent<HTMLElement>) => {
        event.stopPropagation()
        if (held.current) {
          held.current = false
          reading.hide()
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
        interaction={reading.previewEvents(shown.row, () => setPinned(null))}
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
  card: LibraryCard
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
  // Without catalog metadata, even a reopened row can be arbitrary pasted text.
  const view = isUnknown(card) ? null : catalogCardView(card)
  const quantity = card.quantity ?? 1
  const item = useRef<HTMLLIElement>(null)
  const labelId = useId()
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
  const name = [label, quantity > 1 && `${quantity} copies`, problem].filter(Boolean).join(', ')
  function press(event: React.MouseEvent<HTMLButtonElement>) {
    event.stopPropagation()
    onPress(event.currentTarget)
  }
  return (
    <li ref={item} className={view ? styles.item : `${styles.item} rr-block`}>
      <button
        type="button"
        className={styles.row}
        style={quantity > 1 ? countRoom(quantity) : undefined}
        data-whole={view && whole ? '' : undefined}
        data-problem={problem ? '' : undefined}
        data-flash={flash ? '' : undefined}
        data-pinned={preview.pinned === card.name ? '' : undefined}
        aria-label={view ? name : undefined}
        aria-labelledby={view ? undefined : labelId}
        {...(view ? preview.row(card, onPress) : { onClick: press })}
      >
        {view ? (
          <Card
            card={
              whole
                ? view
                : { ...view, name: view.name.split(' // ')[0]!, artwork: undefined, rulesText: '' }
            }
            variant="preview"
            actionChrome={false}
          />
        ) : (
          <>
            <span hidden id={labelId}>
              {name}
            </span>
            <span className={styles.unavailable}>{card.name}</span>
          </>
        )}
        {quantity > 1 && <span className={styles.quantity}>×{quantity}</span>}
      </button>
      {onDrop && (
        <button
          type="button"
          className={styles.drop}
          aria-label={view ? `Remove ${card.name}` : undefined}
          aria-labelledby={view ? undefined : `${labelId}-remove`}
          onClick={onDrop}
        >
          {!view && (
            <span hidden id={`${labelId}-remove`}>
              Remove {card.name}
            </span>
          )}
          ✕
        </button>
      )}
    </li>
  )
}

import type { CSSProperties } from 'react'
import { Card } from './Card'
import { catalogCardView, type CatalogCard } from './catalog-card-view'
import styles from './CardHoverPreview.module.css'

type Position = 'fixed-right' | 'fixed-left' | 'follow-mouse'

const HALF_HEIGHT = 'var(--card-face-width-inspection) * 88 / 126'
const GAP = 16
/** The width a preview needs next to the word, with a gap on both sides. */
const SIDE_ROOM = 260

/** The preview is centred on `top`; keep all of it in the window. */
function withinWindow(top: string): string {
  return `clamp(calc(${HALF_HEIGHT} + ${GAP}px), ${top}, calc(100dvh - ${HALF_HEIGHT} - ${GAP}px))`
}

/** To the right of the word or card, to its left, or below or above it where the window is too narrow. */
function besideStyle(word: DOMRect, right = window.innerWidth): CSSProperties {
  if (Math.min(right, window.innerWidth) - word.right >= SIDE_ROOM) {
    return { top: withinWindow(`${(word.top + word.bottom) / 2}px`), left: word.right + GAP }
  }
  if (word.left >= SIDE_ROOM) {
    return {
      top: withinWindow(`${(word.top + word.bottom) / 2}px`),
      right: window.innerWidth - word.left + GAP,
    }
  }
  const top =
    word.top < window.innerHeight / 2
      ? `calc(${word.bottom + GAP}px + ${HALF_HEIGHT})`
      : `calc(${word.top - GAP}px - ${HALF_HEIGHT})`
  return { top: withinWindow(top), left: '50%', translate: '-50% 0' }
}

export function CardHoverPreview({
  card = null,
  x = 0,
  y = 0,
  position = 'follow-mouse',
  beside,
  within,
}: {
  card?: CatalogCard | null
  x?: number
  y?: number
  position?: Position
  /** Places the preview next to this part of the window, at every width. Replaces the other placements. */
  beside?: DOMRect
  /** With `beside`, goes to the left rather than past the right edge of this part. */
  within?: DOMRect
}) {
  if (!card) {
    return null
  }

  const positionStyle: CSSProperties = beside
    ? besideStyle(beside, within?.right)
    : {
        top: withinWindow(`${y}px`),
        ...(position === 'fixed-right'
          ? { right: 290 }
          : position === 'fixed-left'
            ? { left: 360 }
            : { left: x, translate: 'calc(-100% - 16px) 0' }),
      }

  return (
    <aside
      className={`${styles.hoverPreview} ${beside ? styles.beside : ''}`.trim()}
      style={positionStyle}
      aria-label={`${card.name} inspection`}
    >
      <Card card={catalogCardView(card)} variant="preview" actionChrome={false} />
    </aside>
  )
}

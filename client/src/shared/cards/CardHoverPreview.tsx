import type { CSSProperties } from 'react'
import { Card } from './Card'
import { catalogCardView, type CatalogCard } from './catalog-card-view'
import styles from './CardHoverPreview.module.css'

const HALF_HEIGHT = 'var(--card-face-width-inspection) * 88 / 126'
const GAP = 16
const WIDTH = 220
/** What a preview needs next to the word, with a gap on both sides. */
const sideRoom = (width: number) => width + 40

/** The preview is centred on `top`; keep all of it in the window. */
function withinWindow(top: string): string {
  return `clamp(calc(${HALF_HEIGHT} + ${GAP}px), ${top}, calc(100dvh - ${HALF_HEIGHT} - ${GAP}px))`
}

/** To the right of the word or card, to its left, or below or above it where the window is too narrow. */
function besideStyle(word: DOMRect, width: number, right = window.innerWidth): CSSProperties {
  const room = sideRoom(width)
  if (Math.min(right, window.innerWidth) - word.right >= room) {
    return { top: withinWindow(`${(word.top + word.bottom) / 2}px`), left: word.right + GAP }
  }
  if (word.left >= room) {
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
  y = 0,
  beside,
  within,
  width = WIDTH,
}: {
  card?: CatalogCard | null
  /** The height to centre the preview on, beside a panel at the right. */
  y?: number
  /** Places the preview next to this part of the window, at every width. Replaces `y`. */
  beside?: DOMRect
  /** With `beside`, goes to the left rather than past the right edge of this part. */
  within?: DOMRect
  /** How wide the card is, in pixels. */
  width?: number
}) {
  if (!card) {
    return null
  }

  const positionStyle: CSSProperties = beside
    ? besideStyle(beside, width, within?.right)
    : { top: withinWindow(`${y}px`), right: 290 }

  return (
    <aside
      className={`${styles.hoverPreview} ${beside ? styles.beside : ''}`.trim()}
      style={{ ...positionStyle, '--card-face-width-inspection': `${width}px` } as CSSProperties}
      aria-label={`${card.name} inspection`}
    >
      <Card card={catalogCardView(card)} variant="preview" actionChrome={false} />
    </aside>
  )
}

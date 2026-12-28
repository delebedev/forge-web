import type { CSSProperties } from 'react'
import { CatalogCardReading } from './CardReading'
import { catalogCardView, type CatalogCard } from './catalog-card-view'
import type { useCatalogReading } from './useCatalogReading'
import styles from './CardHoverPreview.module.css'

const GAP = 16
const WIDTH = 220
const HELP_WIDTH = 210
/** What a preview needs next to the word, with a gap on both sides. */
const sideRoom = (width: number) => width + 40

/** The preview is centred on `top`; keep all of it in the window. */
function withinWindow(top: string): string {
  return `clamp(${GAP}px, ${top}, calc(100dvh - var(--reading-max-height) - ${GAP}px))`
}

/** To the right of the word or card, to its left, or below or above it where the window is too narrow. */
function besideStyle(word: DOMRect, width: number, right = window.innerWidth): CSSProperties {
  const room = sideRoom(width)
  const top = withinWindow(`${Math.max(GAP, word.top - 90)}px`)
  if (Math.min(right, window.innerWidth) - word.right >= room) {
    return { top, left: word.right + GAP }
  }
  if (word.left >= room) {
    return {
      top,
      right: window.innerWidth - word.left + GAP,
    }
  }
  const below = window.innerHeight - word.bottom
  const above = word.top
  return {
    ...({
      '--reading-max-height': `${Math.max(0, Math.max(above, below) - 2 * GAP)}px`,
    } as CSSProperties),
    ...(below >= above
      ? { top: word.bottom + GAP }
      : { bottom: window.innerHeight - word.top + GAP }),
    left: '50%',
    translate: '-50% 0',
  }
}

export function CardHoverPreview({
  card = null,
  y = 0,
  beside,
  within,
  width = WIDTH,
  interaction,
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
  interaction?: ReturnType<ReturnType<typeof useCatalogReading>['previewEvents']>
}) {
  if (!card) {
    return null
  }

  const view = catalogCardView(card)
  const wide = window.innerWidth >= 920
  const hasHelp = Boolean(
    view.mechanicHelp?.length || view.linkedFaces?.some((face) => face.mechanicHelp?.length),
  )
  const shellWidth = wide && hasHelp ? width + HELP_WIDTH : width
  const positionStyle: CSSProperties = beside
    ? besideStyle(beside, shellWidth, within?.right)
    : { top: withinWindow(`${y - 80}px`), right: 290 }
  const { regionRef, ...events } = interaction ?? {}
  const style = {
    ...positionStyle,
    '--reading-face': `${width}px`,
    width: `min(${shellWidth}px, calc(100vw - 32px))`,
  } as CSSProperties

  return (
    <div
      className={`${styles.hoverPreview} ${beside ? styles.beside : ''}`.trim()}
      style={style}
      data-interactive={interaction ? '' : undefined}
      {...events}
    >
      <CatalogCardReading key={card.name} card={view} regionRef={regionRef} />
    </div>
  )
}

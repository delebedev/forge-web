/**
 * Search/color-filtered pool cards grouped by CMC.
 */

import type { CardPile, IndexedCard } from '@shared/cards/deck-builder'
import { CardPiles } from '@shared/cards/CardPiles'
import styles from './LimitedPoolStrip.module.css'

export function LimitedPoolStrip({
  poolLabel,
  piles,
  isEmpty,
  sideboardIsEmpty,
  onCardClick,
}: {
  poolLabel: string
  piles: CardPile<IndexedCard>[]
  /** True when the search/color filter matched nothing. */
  isEmpty: boolean
  /** True when the whole sideboard is empty (distinct empty-hint copy from a no-match filter). */
  sideboardIsEmpty: boolean
  onCardClick: (poolIndex: number) => void
}) {
  return (
    <div className={styles.poolStrip} role="region" aria-label={poolLabel}>
      <div className={styles.columnsPoolColumns}>
        <CardPiles piles={piles} onCardClick={(card) => onCardClick(card.poolIndex)} />
        {isEmpty && (
          <div className={styles.emptyHint}>
            {sideboardIsEmpty ? 'All cards in mainboard' : 'No matches'}
          </div>
        )}
      </div>
    </div>
  )
}

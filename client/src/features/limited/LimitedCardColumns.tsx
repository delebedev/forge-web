import type { CmcBucket, IndexedCard } from '@shared/cards/deck-builder'
import { Card } from '@shared/cards/Card'
import { catalogCardView } from '@shared/cards/catalog-card-view'
import styles from './LimitedCardColumns.module.css'

/** Shared CMC columns used by both halves of the limited deck builder. */
export function LimitedCardColumns({
  groups,
  onCardClick,
  onCardHover,
  onCardLeave,
}: {
  groups: CmcBucket[]
  onCardClick: (card: IndexedCard) => void
  onCardHover: (card: IndexedCard, x: number, y: number) => void
  onCardLeave: () => void
}) {
  return groups.map((group) => (
    <div key={group.key} className={styles.cmcCol}>
      <div className={styles.colLabel}>
        <span className={styles.colLabelText}>{group.label}</span>
        <span className={styles.colLabelCount}>{group.cards.length}</span>
      </div>
      <div className={styles.cardStack}>
        {group.cards.map((card) => (
          <div
            key={card.poolIndex}
            className={styles.cardThumb}
            onMouseEnter={(event) => onCardHover(card, event.clientX, event.clientY)}
            onMouseLeave={onCardLeave}
            onFocus={(event) => {
              const rect = event.currentTarget.getBoundingClientRect()
              onCardHover(card, rect.left, rect.top)
            }}
            onBlur={onCardLeave}
          >
            <Card
              card={catalogCardView(card, card.poolIndex)}
              variant="preview"
              actionChrome={false}
              onClick={() => {
                onCardLeave()
                onCardClick(card)
              }}
            />
          </div>
        ))}
      </div>
    </div>
  ))
}

import { curveCounts, MANA_VALUES, maxCurveCount, type CardPile } from './deck-builder'
import styles from './ManaCurve.module.css'

/** How many cards a deck has at each mana value, lands left out. */
export function ManaCurve({ piles }: { piles: CardPile[] }) {
  const counts = curveCounts(piles)
  const max = maxCurveCount(counts)
  const label = MANA_VALUES.map((value) => `${counts[value] ?? 0} at ${value}`).join(', ')
  return (
    <div className={styles.curve} role="img" aria-label={`Mana curve: ${label}`}>
      {MANA_VALUES.map((value) => {
        const count = counts[value] ?? 0
        return (
          <div key={value} className={styles.value}>
            <div
              className={styles.bar}
              style={{ height: count > 0 ? Math.max(3, (count / max) * 28) : 0 }}
            />
            <div className={styles.label}>{value}</div>
          </div>
        )
      })}
    </div>
  )
}

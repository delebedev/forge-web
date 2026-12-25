import { LAND_COLORS, LAND_PIPS, type BasicLandCounts, type LandName } from './deck-builder'
import styles from './BasicLands.module.css'

/** Adds basic lands to a deck and takes them out. */
export function BasicLands({
  counts,
  onAdd,
  onRemove,
}: {
  counts: BasicLandCounts
  onAdd: (land: LandName) => void
  onRemove: (land: LandName) => void
}) {
  return (
    <div className={styles.lands} role="group" aria-label="Basic lands">
      {LAND_COLORS.map((land) => (
        <div key={land} className={styles.land}>
          <button
            type="button"
            aria-label={`Remove ${land}`}
            disabled={counts[land] === 0}
            onClick={() => onRemove(land)}
          >
            −
          </button>
          <span title={land}>
            <i className={`ms ms-cost ms-${LAND_PIPS[land]!.toLowerCase()}`} aria-hidden="true" />
            {counts[land]}
          </span>
          <button type="button" aria-label={`Add ${land}`} onClick={() => onAdd(land)}>
            +
          </button>
        </div>
      ))}
    </div>
  )
}

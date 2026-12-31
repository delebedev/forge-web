import { Popover } from '@base-ui/react/popover'
import { reachedLimit } from '@engine/state/gre-outcome'
import type { SeatMarker } from '@engine/state/seat-state'
import { renderRulesText } from '@shared/cards/ComposedCardBody'
import { artCropUrl } from '@shared/cards/scryfall'
import styles from './SeatMarkers.module.css'

/** Upright, chips sit three to a row; a chip that shows a word takes two of them. */
const PHONE_COLUMNS = 3

/**
 * Everything the stream says about a player as opposed to a card: designations, seat-owned counts,
 * counters on the player and commander damage to them. One chip each; hovering or tapping a chip
 * explains it.
 */
export function SeatMarkers({
  owner,
  markers,
  hideCardArt,
}: {
  owner: string
  markers: readonly SeatMarker[]
  hideCardArt: boolean
}) {
  if (markers.length === 0) {
    return null
  }
  const ordered = [...markers].sort((a, b) => Number(isPoison(b)) - Number(isPoison(a)))
  const wideCount = markers.filter((marker) => wide(marker, hideCardArt)).length
  const rows = Math.max(wideCount, Math.ceil((markers.length + wideCount) / PHONE_COLUMNS))
  return (
    <div
      className={styles.seatMarkers}
      role="group"
      aria-label={`${owner} counters and designations`}
      data-rows={rows}
    >
      {ordered.map((marker) => (
        <Popover.Root key={marker.key}>
          <Popover.Trigger
            openOnHover
            delay={150}
            className={styles.seatMarker}
            data-marker={marker.kind}
            data-poison={isPoison(marker) ? '' : undefined}
            data-limit-reached={reachedLimit(marker) || undefined}
            data-monarch={marker.icon === 'crown' ? '' : undefined}
            data-wide={wide(marker, hideCardArt) ? '' : undefined}
            aria-label={
              marker.kind === 'designation'
                ? `${owner} designation: ${markerText(marker)}`
                : markerText(marker)
            }
            aria-description={marker.description}
          >
            <span className={styles.markerIcon} aria-hidden="true">
              {art(marker, hideCardArt) ? (
                <img src={artCropUrl(marker.imageUrl!)} alt="" />
              ) : marker.icon === 'crown' ? (
                <Crown />
              ) : marker.icon ? (
                <i className={marker.icon} />
              ) : (
                marker.label[0]
              )}
            </span>
            {(!art(marker, hideCardArt) || !hasNumber(marker)) && (
              <span className={styles.markerLabel} aria-hidden="true">
                {marker.shortLabel ? (
                  <>
                    <span className={styles.longLabel}>{marker.label}</span>
                    <span className={styles.shortLabel}>{marker.shortLabel}</span>
                  </>
                ) : (
                  marker.label
                )}{' '}
              </span>
            )}
            {hasNumber(marker) && (
              <strong aria-hidden="true">
                {marker.unknown ? '?' : marker.value}
                {marker.threshold != null && <small>/{marker.threshold}</small>}
              </strong>
            )}
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Positioner
              className={styles.markerPositioner}
              side="top"
              sideOffset={8}
              collisionPadding={8}
            >
              <Popover.Popup className={styles.markerPopup}>
                <strong>{markerText(marker)}</strong>
                <span>{renderRulesText(marker.description)}</span>
              </Popover.Popup>
            </Popover.Positioner>
          </Popover.Portal>
        </Popover.Root>
      ))}
    </div>
  )
}

function Crown() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M3 7.5 7.5 11 12 4l4.5 7L21 7.5 19 17H5zM5 18.5h14V21H5z" />
    </svg>
  )
}

/** Whether the chip draws its card's art, which then stands in for the card's name. */
function art(marker: SeatMarker, hideCardArt: boolean): boolean {
  return marker.imageUrl != null && !hideCardArt
}

/**
 * A chip that shows a word as well as its mark takes two columns on a phone: a designation, or a
 * card's total with its art hidden, where the card's short name stands in for the art.
 */
function wide(marker: SeatMarker, hideCardArt: boolean): boolean {
  return !hasNumber(marker) || (marker.imageUrl != null && hideCardArt)
}

function isPoison(marker: SeatMarker): boolean {
  return marker.kind === 'counter' && marker.name === 'Poison'
}

function hasNumber(marker: SeatMarker): boolean {
  return marker.value != null || marker.unknown === true
}

/** "Poison 3", "Ascend 8 of 10", "City's blessing", "Commander damage from Kenrith 7 of 21". */
export function markerText(marker: SeatMarker): string {
  if (marker.unknown) {
    return `${marker.name} unknown`
  }
  if (marker.value == null) {
    return marker.name
  }
  return marker.threshold == null
    ? `${marker.name} ${marker.value}`
    : `${marker.name} ${marker.value} of ${marker.threshold}`
}

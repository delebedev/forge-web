/** Mirrors Leyline `ZoneIds.PHASED_OUT`: an object-status zone id, not a `ZoneType`. */
export const PHASED_OUT_ZONE_ID = 12

export const DESIGNATION_TYPE_COMMANDER = 1
export const DESIGNATION_TYPE_MONARCH = 2
export const DESIGNATION_TYPE_COMPANION = 7
export const DESIGNATION_TYPE_PREPARED = 24

/** Partial duel frames can precede the player table. */
export function playerSeatIds(registered: Iterable<number>): ReadonlySet<number> {
  const seats = new Set(registered)
  return seats.size ? seats : new Set([1, 2])
}

/** Each seat retains its label through player elimination. */
export function playerLabel(seat: number, viewer: number, seats: number): string {
  if (seat === viewer) {
    return 'You'
  }
  return seats > 2 ? `Seat ${seat}` : 'Opponent'
}

/** Mirrors Leyline `ZoneIds.PHASED_OUT`: an object-status zone id, not a `ZoneType`. */
export const PHASED_OUT_ZONE_ID = 12

export const DESIGNATION_TYPE_COMMANDER = 1

/** Seat ids are 1 and 2; larger ids in an annotation are object instances. */
export const MAX_SEAT_ID = 2

export function isSeatId(id: number): boolean {
  return id > 0 && id <= MAX_SEAT_ID
}

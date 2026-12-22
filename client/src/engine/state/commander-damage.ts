import { annotationDetailInt, annotationHasType } from './gre-records'
import { AnnotationType, type AnnotationInfo } from '../generated/gre'
import type { GreTables } from './gre-tables'
import { DESIGNATION_TYPE_COMMANDER } from './gre-constants'

/** `DamageDealt` `type` for combat damage. */
const COMBAT_DAMAGE = 1

/**
 * Combat damage one commander has dealt one player over the game (CR 903.10a). A commander is
 * named by its owner and card, not its instance ID, so the total follows it through zone changes.
 */
export type CommanderDamage = {
  commanderSeatId: number
  grpId: number
  recipientSeatId: number
  damage: number
}

/**
 * Adds one frame's combat damage from commanders to the running totals; null totals, not known
 * because the stream joined the game after its start, stay null. `commanderRows` are the
 * persistent rows before and after the frame, so a commander that dies from the same combat is
 * still known by the instance that dealt the damage.
 */
export function foldCommanderDamage(
  totals: readonly CommanderDamage[] | null,
  frame: readonly AnnotationInfo[],
  commanderRows: Iterable<AnnotationInfo>,
  tables: readonly GreTables[],
): readonly CommanderDamage[] | null {
  if (!totals) {
    return null
  }
  const hits = frame.filter(
    (row) =>
      annotationHasType(row, AnnotationType.DamageDealt) &&
      annotationDetailInt(row, 'type') === COMBAT_DAMAGE &&
      annotationDetailInt(row, 'damage') > 0,
  )
  if (hits.length === 0) {
    return totals
  }
  const seats = new Set(tables.flatMap((table) => [...table.players.keys()]))
  const isSeatId = (id: number) => (seats.size ? seats.has(id) : id === 1 || id === 2)
  const commanders = new Map<number, number>()
  const owners = new Map<number, number>()
  for (const row of commanderRows) {
    if (
      !annotationHasType(row, AnnotationType.Designation) ||
      annotationDetailInt(row, 'DesignationType') !== DESIGNATION_TYPE_COMMANDER
    ) {
      continue
    }
    const grpId = annotationDetailInt(row, 'grpid')
    for (const id of row.affectedIds ?? []) {
      if (id > 0 && !isSeatId(id)) {
        commanders.set(id, grpId)
      } else if (isSeatId(id) && grpId > 0) {
        owners.set(grpId, id)
      }
    }
  }
  let next = [...totals]
  for (const hit of hits) {
    const source = hit.affectorId ?? 0
    const recipientSeatId = hit.affectedIds?.[0] ?? 0
    const grpId = commanders.get(source)
    if (!grpId || !isSeatId(recipientSeatId)) {
      continue
    }
    // The object's owner first: when both players' commander is the same card, the seat rows
    // name one grpId twice, and only the object tells the two commanders apart.
    const commanderSeatId =
      tables.map((table) => table.objects.get(source)?.ownerSeatId).find((seat) => seat) ??
      owners.get(grpId) ??
      0
    const damage = annotationDetailInt(hit, 'damage')
    const index = next.findIndex(
      (total) =>
        total.commanderSeatId === commanderSeatId &&
        total.grpId === grpId &&
        total.recipientSeatId === recipientSeatId,
    )
    next =
      index < 0
        ? [...next, { commanderSeatId, grpId, recipientSeatId, damage }]
        : next.map((total, at) =>
            at === index ? { ...total, damage: total.damage + damage } : total,
          )
  }
  return next
}

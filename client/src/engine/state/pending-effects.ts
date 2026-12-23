import {
  AnnotationType,
  GameObjectType,
  Visibility,
  ZoneType,
  type AnnotationInfo,
} from '../generated/gre'
import { effectView } from './emblem-projection'
import { annotationDetailInt, annotationHasType } from './gre-records'
import type { GreTables } from './gre-tables'
import type { CardMeta, CardView } from './gre-view-types'

export type PendingEffect = { source: CardView; label: string; count: number }

// The browser catalog can omit the text of these built-in ability definitions.
const WARP_DELAYED_TRIGGER = 372
const END_STEP_SACRIFICE = 192424

// A holder lives independently of its creator. A live ability can inherit the
// same annotation when it fires, but then belongs exclusively to the stack.
export function pendingEffects(
  tables: GreTables,
  rows: AnnotationInfo[],
  fields: CardView[][],
  metadata: Map<number, CardMeta>,
): PendingEffect[] {
  const effects: PendingEffect[] = []
  for (const holder of tables.objects.values()) {
    if (
      holder.type !== GameObjectType.TriggerHolder ||
      holder.visibility !== Visibility.Public ||
      tables.zones.get(holder.zoneId ?? 0)?.type !== ZoneType.Limbo ||
      (!holder.objectSourceGrpId && !holder.uniqueAbilities?.length)
    ) {
      continue
    }
    const parent = tables.objects.get(holder.parentId ?? 0)
    // Some holders name the keyword instead of the originating card.
    const creator =
      parent?.visibility === Visibility.Public && !parent.isFacedown
        ? metadata.get(parent.grpId ?? 0)
        : undefined
    const source = metadata.get(holder.objectSourceGrpId ?? 0) ?? creator
    const warp = holder.uniqueAbilities?.some((a) => a.grpId === WARP_DELAYED_TRIGGER)
    const view = effectView(holder, source, 'Pending ability', 'Delayed trigger')
    if (warp) {
      view.rulesText ||=
        'At the beginning of the next end step, exile this permanent. You may cast it from exile on a later turn.'
    } else if (!view.rulesText) {
      view.rulesText =
        source?.abilities?.[holder.objectSourceGrpId ?? 0]?.text ||
        (source?.rulesText ? 'Source card\n' + source.rulesText : '')
    }
    effects.push({ source: view, label: warp ? 'Warp' : 'Pending', count: 1 })
  }

  // Self-scoped temporary permanents have no holder. Compress matching
  // tokens on the rail only. Their actual game objects stay independent.
  const groups = new Map<string, PendingEffect>()
  const seen = new Set<number>()
  let permanents: Map<number, CardView> | undefined
  for (const row of rows) {
    if (!annotationHasType(row, AnnotationType.TemporaryPermanent)) {
      continue
    }
    const id = row.affectedIds?.[0]
    if (!id || row.affectorId !== id || seen.has(id)) {
      continue
    }
    permanents ??= new Map(fields.flat().map((c) => [c.instanceId, c]))
    const source = permanents.get(id)
    if (!source) {
      continue
    }
    seen.add(id)
    const ability = annotationDetailInt(row, 'AbilityGrpId')
    const key =
      source.objectType === GameObjectType.Token
        ? [source.controllerSeatId, source.grpId, source.name, ability].join('/')
        : String(id)
    const group = groups.get(key)
    if (group) {
      group.count++
    } else {
      groups.set(key, {
        source,
        label: ability === END_STEP_SACRIFICE ? 'Sacrifice at end step' : 'Temporary',
        count: 1,
      })
    }
  }
  return effects.concat([...groups.values()])
}

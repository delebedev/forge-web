import { AnnotationType, GameObjectType, ZoneType } from '../generated/gre'
import type { GameState } from './gre-accumulator'
import { annotationDetailInt, annotationHasType } from './gre-records'
import { objectZoneType } from './gre-tables'
import type { CardMeta, CardView, ExileLink } from './gre-view-types'
import { objectVisibleToViewer } from './gre-zone-queries'
import { viewerAnnotations } from './game-events'

/** The persistent rows on this board own both ends of each link. Rebuild
 * from them on replacement or retirement. Never infer an action from a link. */
export function ongoingRelationships(
  shown: GameState,
  current: GameState,
  meta: Map<number, CardMeta>,
) {
  const { tables, viewerSeatId } = shown
  const causes = new Map<number, Map<number, string>>()
  const exile = new Map<number, ExileLink[]>()
  function visible(id: number) {
    const obj = tables.objects.get(id)
    const live = current.tables.objects.get(id)
    if (
      !obj ||
      !live ||
      obj.isFacedown ||
      live.isFacedown ||
      obj.grpId !== live.grpId ||
      !objectVisibleToViewer(obj, viewerSeatId) ||
      !objectVisibleToViewer(live, current.viewerSeatId) ||
      !objectZoneType(id, tables) ||
      !objectZoneType(id, current.tables)
    ) {
      return undefined
    }
    return obj
  }
  function named(id: number) {
    const obj = visible(id)
    return obj?.grpId ? meta.get(obj.grpId)?.name || undefined : undefined
  }
  const active = viewerAnnotations(shown, [...shown.persistentAnnotations.values()])
  for (const row of active) {
    const source = row.affectorId ?? 0
    const ids = row.affectedIds ?? []
    if (annotationHasType(row, AnnotationType.TriggeringObject)) {
      if (tables.objects.get(source)?.type !== GameObjectType.Ability) {
        continue
      }
      const related = causes.get(source) ?? new Map<number, string>()
      for (const id of ids) {
        const next = ids.length === 1 ? annotationDetailInt(row, 'NEW_OBJECT_ID') : 0
        const object = next || id
        const name = named(object)
        if (name) {
          related.set(object, name)
        }
      }
      if (related.size) {
        causes.set(source, related)
      }
      continue
    }
    const held = annotationHasType(row, AnnotationType.DisplayCardUnderCard)
    const permission =
      annotationHasType(row, AnnotationType.Qualification) &&
      annotationDetailInt(row, 'QualificationType') === 47
    if ((!held && !permission) || annotationDetailInt(row, 'Disable')) {
      continue
    }
    for (const id of ids) {
      if (!visible(id) || objectZoneType(id, tables) !== ZoneType.Exile) {
        continue
      }
      const links = exile.get(id) ?? []
      if (held && source !== id) {
        const name = named(source)
        const temporary = annotationDetailInt(row, 'TemporaryZoneTransfer') === 1
        // A delayed return can be owned by a non-card trigger holder.
        if (
          name ||
          (temporary && tables.objects.get(source)?.type === GameObjectType.TriggerHolder)
        ) {
          links.push({ kind: 'linked', name, temporary })
        }
      }
      if (permission) {
        const parent = annotationDetailInt(row, 'parent_grpid')
        const grantor = parent
          ? [...tables.objects.values()].find(
              (obj) => obj.grpId === parent && visible(obj.instanceId),
            )
          : undefined
        links.push({
          kind: 'permission',
          name: grantor && parent !== visible(id)?.grpId ? named(grantor.instanceId) : undefined,
        })
      }
      if (links.length) {
        exile.set(id, links)
      }
    }
  }
  return (card: CardView): CardView => {
    const trigger = causes.get(card.instanceId)
    const links = exile.get(card.instanceId)
    if (trigger) {
      return { ...card, triggeredBy: [...trigger.values()] }
    }
    if (links) {
      return { ...card, exileLinks: links }
    }
    return card
  }
}

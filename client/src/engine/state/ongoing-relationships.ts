import { type AnnotationInfo, AnnotationType, GameObjectType, ZoneType } from '../generated/gre'
import type { GameState } from './gre-accumulator'
import { annotationDetail, annotationDetailInt, annotationHasType } from './gre-records'
import { objectName, objectZoneType, presentationGrpId, presentationObject } from './gre-tables'
import type { CardMeta, CardView, ExileLink } from './gre-view-types'
import { objectVisibleToViewer, preparedCopies } from './gre-zone-queries'

/** The persistent rows on this board own both ends of each link. Rebuild
 * from them on replacement or retirement. Never infer an action from a link. */
export function ongoingRelationships(
  shown: GameState,
  current: GameState,
  meta: Map<number, CardMeta>,
  active: AnnotationInfo[],
  currentRows: AnnotationInfo[],
  inspection: GameState,
) {
  const { tables, viewerSeatId } = shown
  const causes = new Map<number, Map<number, string>>()
  const damage = new Map<number, number>()
  const exile = new Map<number, ExileLink[]>()
  const heldBy = new Map<number, Set<number>>()
  const attachments = new Map<number, CardView['attachedTo']>()
  function permanent(id: number, state: GameState) {
    return state.tables.objects.has(id) && objectZoneType(id, state.tables) === ZoneType.Battlefield
  }
  function visible(id: number, authority = current) {
    const obj = tables.objects.get(id)
    const live = authority.tables.objects.get(id)
    if (
      !obj ||
      !live ||
      obj.isFacedown ||
      live.isFacedown ||
      obj.grpId !== live.grpId ||
      !objectVisibleToViewer(obj, viewerSeatId) ||
      !objectVisibleToViewer(live, authority.viewerSeatId) ||
      !objectZoneType(id, tables) ||
      !objectZoneType(id, authority.tables)
    ) {
      return undefined
    }
    return obj
  }
  function named(id: number, authority = current) {
    const obj = visible(id, authority)
    const grpId = presentationGrpId(obj, tables)
    return grpId && grpId === presentationGrpId(authority.tables.objects.get(id), authority.tables)
      ? objectName(presentationObject(obj, tables), meta) || undefined
      : undefined
  }
  function triggeringEndpoint(id: number, explicit: number, departed: boolean) {
    if (explicit) {
      return explicit
    }
    const zone = objectZoneType(id, tables)
    if (!departed || (zone && zone !== ZoneType.Limbo)) {
      return id
    }
    // A dies row may retain the old battlefield ID. Only follow the direct
    // graveyard arrival. Later moves can conceal or invalidate that source.
    const successor = shown.idChain.forward.get(id)
    return successor &&
      objectZoneType(successor, tables) === ZoneType.Graveyard &&
      objectZoneType(successor, inspection.tables) === ZoneType.Graveyard
      ? successor
      : 0
  }
  for (const row of active) {
    const source = row.affectorId ?? 0
    const ids = row.affectedIds ?? []
    if (annotationHasType(row, AnnotationType.Attachment)) {
      const target = ids[0]
      if (!target || ids.length !== 1) {
        continue
      }
      // As for spell targets, resolve seat IDs before looking up card instances.
      if (tables.players.has(target)) {
        if (
          shown === current ||
          (currentRows.includes(row) &&
            permanent(source, current) &&
            current.tables.players.has(target))
        ) {
          attachments.set(source, { kind: 'player', seatId: target })
        }
      } else if (source !== target && permanent(target, shown)) {
        // The host and its attachments move together when the displayed frame changes.
        attachments.set(source, { kind: 'permanent', instanceId: target })
      }
      continue
    }
    if (annotationHasType(row, AnnotationType.PredictedDirectDamage)) {
      const value = annotationDetail(row, 'value')?.valueInt32?.[0]
      if (
        value != null &&
        ids.length === 1 &&
        ids[0] === source &&
        objectZoneType(source, tables) === ZoneType.Stack
      ) {
        damage.set(source, value)
      }
      continue
    }
    if (annotationHasType(row, AnnotationType.TriggeringObject)) {
      if (tables.objects.get(source)?.type !== GameObjectType.Ability) {
        continue
      }
      const related = causes.get(source) ?? new Map<number, string>()
      const departed = shown.departedCauseRows.has(row.id ?? 0)
      for (const id of ids) {
        const next = ids.length === 1 ? annotationDetailInt(row, 'NEW_OBJECT_ID') : 0
        const object = triggeringEndpoint(id, next, departed)
        const cause = visible(object, inspection)
        if (!cause || (departed && objectZoneType(object, inspection.tables) === ZoneType.Limbo)) {
          continue
        }
        const parent =
          cause.type === GameObjectType.Ability && cause.parentId
            ? named(cause.parentId, inspection)
            : undefined
        const name =
          cause.type === GameObjectType.Ability
            ? parent
              ? parent + ' ability'
              : 'Ability'
            : named(object, inspection)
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
      // Only a temporary exile. The engine also links cards exiled for good.
      // That a face-down card is held is public. The exile view conceals its face.
      if (
        held &&
        annotationDetailInt(row, 'TemporaryZoneTransfer') === 1 &&
        source !== id &&
        objectZoneType(id, tables) === ZoneType.Exile &&
        (visible(id) || tables.objects.get(id)?.isFacedown)
      ) {
        heldBy.set(source, (heldBy.get(source) ?? new Set()).add(id))
      }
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
      // A held animation must not keep an expired grant alive. The fold
      // preserves an unchanged row by identity until replacement or retirement.
      if (
        permission &&
        (shown === current ||
          (currentRows.includes(row) && objectZoneType(id, current.tables) === ZoneType.Exile))
      ) {
        // A definition cannot identify a particular copy. A missing or
        // concealed grantor leaves the permission visible without a name.
        const parent = annotationDetail(row, 'SourceParent')
          ? annotationDetailInt(row, 'SourceParent')
          : source
        const definition = annotationDetailInt(row, 'parent_grpid')
        const grantor = visible(parent)
        const name =
          parent !== id &&
          grantor?.type === GameObjectType.Card &&
          (!definition || grantor.grpId === definition)
            ? named(parent)
            : undefined
        links.push({ kind: 'permission', name })
      }
      if (links.length) {
        exile.set(id, links)
      }
    }
  }
  for (const [source, copy] of preparedCopies(active)) {
    if (objectZoneType(copy, tables) === ZoneType.Exile) {
      exile.set(copy, [...(exile.get(copy) ?? []), { kind: 'prepared', name: named(source) }])
    }
  }
  function withRelationships(card: CardView): CardView {
    const trigger = causes.get(card.instanceId)
    const links = exile.get(card.instanceId)
    const predictedDamage = damage.get(card.instanceId)
    if (trigger || predictedDamage != null) {
      return {
        ...card,
        ...(trigger && {
          triggeredBy: Array.from(trigger, ([instanceId, name]) => ({ instanceId, name })),
        }),
        ...(predictedDamage != null && { predictedDamage }),
      }
    }
    if (links) {
      return { ...card, exileLinks: links }
    }
    return card
  }
  function withPermanentLinks(exiled: CardView[]) {
    return (card: CardView): CardView => {
      const attachedTo = attachments.get(card.instanceId)
      if (attachedTo) {
        card = { ...card, attachedTo }
      }
      const ids = heldBy.get(card.instanceId)
      const cards = exiled
        .filter((c) => ids?.has(c.instanceId))
        .sort((a, b) => a.instanceId - b.instanceId)
      return cards.length ? { ...card, exiledCards: cards } : card
    }
  }
  const isHeld = (card: CardView) => [...heldBy.values()].some((ids) => ids.has(card.instanceId))
  return { withRelationships, withPermanentLinks, isHeld }
}

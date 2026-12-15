import { enumName } from '@engine/wire/gre-proto'
import { GRANTED_KEYWORDS, lostKeywords, reconcileEffectiveKeywords } from './effective-keywords'
import { annotationDetail, annotationDetailInts, annotationHasType } from './gre-records'
import { AnnotationType, type AnnotationInfo } from '../generated/gre'
import type { GameObject } from './gre-tables'
import {
  abilityCard,
  type CardCounter,
  type CardMeta,
  type CardView,
  type MechanicHelp,
} from './gre-view-types'

/** Current persistent rows describe totals and relationships, never event deltas. */
export function permanentState(
  annotations: Iterable<AnnotationInfo>,
  cardMeta: ReadonlyMap<number, CardMeta>,
  objects?: ReadonlyMap<number, GameObject>,
): (card: CardView) => CardView {
  const persistent = [...annotations]
  const keywordNames = new Map<number, string>(GRANTED_KEYWORDS)
  const keywordHelp = new Map<string, MechanicHelp>()
  for (const meta of cardMeta.values()) {
    for (const [id, ability] of Object.entries(meta.abilities ?? {})) {
      if (!ability.keyword) {
        continue
      }
      keywordNames.set(Number(id), ability.keyword)
      keywordHelp.set(ability.keyword, {
        keyword: ability.keyword,
        title: ability.keyword,
        description: ability.text,
      })
    }
  }
  const attachments = new Map<number, number>()
  const counters = counterTotals(persistent)
  const keywords = new Map<number, Set<string>>()
  const classLevels = new Map<number, number>()
  const loyaltyUses = new Map<number, number>()
  const abilityUses = new Map<number, { grpId: number; usesRemaining: number }[]>()
  const bearerSeats = new Map<number, number>()
  const solved = new Set<number>()
  const unlockedRoomDoors = new Map<number, Set<number>>()
  for (const annotation of persistent) {
    const affected = (annotation.affectedIds ?? []).filter((id) => id > 0)
    if (annotationHasType(annotation, AnnotationType.Attachment)) {
      const source = annotation.affectorId ?? 0
      if (source > 0 && affected[0] && source !== affected[0]) {
        attachments.set(source, affected[0])
      }
    }
    if (annotationHasType(annotation, AnnotationType.Designation)) {
      const designationType = annotationDetail(annotation, 'DesignationType')?.valueInt32?.[0] ?? 0
      const doorIndex = designationType - 19
      if (
        designationType === 14 &&
        annotation.affectorId &&
        annotation.affectedIds?.length === 1 &&
        affected[0]
      ) {
        bearerSeats.set(affected[0], annotation.affectorId)
      }
      if (designationType === 15) {
        affected.forEach((id) => solved.add(id))
      }
      if (doorIndex === 0 || doorIndex === 1) {
        for (const id of affected) {
          const doors = unlockedRoomDoors.get(id) ?? new Set<number>()
          doors.add(doorIndex)
          unlockedRoomDoors.set(id, doors)
        }
      }
    }
    const source = annotation.affectorId
    if (source && affected.length === 1 && affected[0] === source) {
      if (annotationHasType(annotation, AnnotationType.LoyaltyActivationsRemaining)) {
        const count = annotationDetail(annotation, 'ActivationsRemaining')?.valueInt32?.[0]
        if (count != null && count > 0) {
          loyaltyUses.set(source, count)
        }
      }
      if (annotationHasType(annotation, AnnotationType.AbilityExhausted)) {
        const grpId = annotationDetail(annotation, 'AbilityGrpId')?.valueInt32?.[0]
        const usesRemaining = annotationDetail(annotation, 'UsesRemaining')?.valueInt32?.[0]
        if (grpId && usesRemaining != null && usesRemaining >= 0) {
          const rows = abilityUses.get(source) ?? []
          rows.push({ grpId, usesRemaining })
          abilityUses.set(source, rows)
        }
      }
    }
    if (annotationHasType(annotation, AnnotationType.ClassLevel)) {
      const value = annotationDetail(annotation, 'Level')?.valueInt32?.[0] ?? 0
      if (value > 0) {
        affected.forEach((id) => classLevels.set(id, value))
      }
    }
    if (annotationHasType(annotation, AnnotationType.AddAbility)) {
      const granted = annotationDetailInts(annotation, 'grpid')
        .map((id) => keywordNames.get(id))
        .filter((name) => name != null)
      for (const id of affected) {
        const names = keywords.get(id) ?? new Set<string>()
        granted.forEach((name) => names.add(name))
        keywords.set(id, names)
      }
    }
  }
  const decorate = (card: CardView): CardView =>
    reconcileEffectiveKeywords(
      {
        ...card,
        attachedTo: attachments.get(card.instanceId),
        counters: counters.get(card.instanceId) ?? [],
        keywords: [
          ...new Set([...(card.keywords ?? []), ...(keywords.get(card.instanceId) ?? [])]),
        ],
        grantedKeywords: [...(keywords.get(card.instanceId) ?? [])],
        mechanicHelp: [
          ...(card.mechanicHelp ?? []),
          ...[...(keywords.get(card.instanceId) ?? [])]
            .filter((name) => !card.mechanicHelp?.some((item) => item.keyword === name))
            .flatMap((name) => keywordHelp.get(name) ?? []),
        ],
        classLevel: classLevels.get(card.instanceId),
        loyaltyActivationsRemaining: loyaltyUses.get(card.instanceId),
        limitedAbilities: abilityUses.get(card.instanceId)?.flatMap(({ grpId, usesRemaining }) => {
          const owner = abilityCard(grpId, cardMeta.get(card.grpId), cardMeta)
          const text = owner?.abilities?.[grpId]?.text.trim()
          return text ? [{ text, usesRemaining }] : []
        }),
        ringBearer:
          card.controllerSeatId > 0 && bearerSeats.get(card.instanceId) === card.controllerSeatId,
        solved: solved.has(card.instanceId),
        roomDoors: card.roomDoors?.map((door, index) => ({
          ...door,
          unlocked: unlockedRoomDoors.get(card.instanceId)?.has(index) === true,
        })),
      },
      lostKeywords(
        objects?.get(card.instanceId),
        cardMeta.get(card.grpId),
        keywordNames,
        keywords.get(card.instanceId),
      ),
    )
  // The hidden face shares the permanent's identity, so it carries the same current state.
  return (card) => {
    const decorated = decorate(card)
    return card.hiddenFace ? { ...decorated, hiddenFace: decorate(card.hiddenFace) } : decorated
  }
}

export function counterTotals(annotations: Iterable<AnnotationInfo>): Map<number, CardCounter[]> {
  const counters = new Map<number, Map<number, CardCounter>>()
  for (const annotation of annotations) {
    if (!annotationHasType(annotation, AnnotationType.Counter)) {
      continue
    }
    const type = annotationDetail(annotation, 'counter_type')?.valueInt32?.[0] ?? 0
    const count = annotationDetail(annotation, 'count')?.valueInt32?.[0] ?? 0
    if (type <= 0) {
      continue
    }
    for (const id of (annotation.affectedIds ?? []).filter((id) => id > 0)) {
      const rows = counters.get(id) ?? new Map<number, CardCounter>()
      if (count > 0) {
        rows.set(type, { type, name: counterName(type), count })
      } else {
        rows.delete(type)
      }
      counters.set(id, rows)
    }
  }
  return new Map(
    [...counters].map(([id, rows]) => [id, [...rows.values()].sort((a, b) => a.type - b.type)]),
  )
}

function counterName(type: number): string {
  const name = enumName('CounterType', type)?.replace(/_[a-f0-9]+$/, '')
  if (!name) {
    return `Counter ${type}`
  }
  if (/^[PM]\d[PM]\d$/.test(name)) {
    return name
      .replace(/P/g, '+')
      .replace(/M/g, '-')
      .replace(/^([+-]\d)/, '$1/')
  }
  return name.replace(/([a-z])([A-Z])/g, '$1 $2')
}

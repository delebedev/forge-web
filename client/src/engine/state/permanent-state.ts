import { enumName } from '@engine/wire/gre-proto'
import { lostKeywords, reconcileEffectiveKeywords } from './effective-keywords'
import { staticChoiceLabel } from './gre-candidates'
import {
  annotationDetail,
  annotationDetailInt,
  annotationDetailInts,
  annotationHasType,
} from './gre-records'
import { AnnotationType, type AnnotationInfo } from '../generated/gre'
import { GRANTED_KEYWORDS } from '../generated/granted-keywords'
import type { GameObject } from './gre-tables'
import { preparedCopies } from './gre-zone-queries'
import {
  abilityCard,
  type CardCounter,
  type CardMeta,
  type EffectSource,
  type CardView,
  type ChosenValue,
  type MechanicHelp,
} from './gre-view-types'

/** Current persistent rows describe totals and relationships, never event deltas. */
export function permanentState(
  annotations: Iterable<AnnotationInfo>,
  cardMeta: ReadonlyMap<number, CardMeta>,
  objects?: ReadonlyMap<number, GameObject>,
  publicSource: (id: number) => EffectSource | undefined = () => undefined,
  restrictions?: ReadonlyMap<number, NonNullable<CardView['activationRestrictions']>>,
): (card: CardView) => CardView {
  const persistent = [...annotations]
  const keywordNames = new Map<number, string>(GRANTED_KEYWORDS)
  // Keyed by ability grpId: a parameterised keyword (Protection, Ward) words each grant differently.
  const keywordHelp = new Map<number, MechanicHelp>()
  for (const meta of cardMeta.values()) {
    for (const [id, ability] of Object.entries(meta.abilities ?? {})) {
      if (!ability.keyword) {
        continue
      }
      keywordNames.set(Number(id), ability.keyword)
      const wardCost =
        ability.manaCost && ability.keyword === `Ward ${ability.manaCost}`
          ? ability.manaCost
          : undefined
      keywordHelp.set(Number(id), {
        // Keep the full engine keyword for effective-ability reconciliation.
        keyword: ability.keyword,
        title: wardCost ? 'Ward' : ability.keyword,
        ...(wardCost && { cost: wardCost }),
        description: ability.text,
        granted: true,
      })
    }
  }
  const attachments = new Map<number, number>()
  const counters = counterTotals(persistent)
  const combatRestrictions = new Map<number, Set<string>>()
  const lostAll = new Map<number, EffectSource | null>()
  const statSources = new Map<number, Map<number, EffectSource>>()
  const modified = new Map<number, CardView['modifiedStats']>()
  const grantedAbilities = new Map<number, Set<number>>()
  const classLevels = new Map<number, number>()
  const loyaltyUses = new Map<number, number>()
  const abilityUses = new Map<number, { grpId: number; usesRemaining: number }[]>()
  const bearerSeats = new Map<number, number>()
  const solved = new Set<number>()
  const unlockedRoomDoors = new Map<number, Set<number>>()
  const chosenValues = new Map<number, ChosenValue[]>()
  const prepared = preparedCopies(persistent)
  for (const annotation of persistent) {
    const chosen = chosenValue(annotation, cardMeta)
    if (chosen && annotation.affectorId) {
      chosenValues.set(annotation.affectorId, [
        ...(chosenValues.get(annotation.affectorId) ?? []),
        chosen,
      ])
    }
    const affected = (annotation.affectedIds ?? []).filter((id) => id > 0)
    // Object lists qualify a particular matchup, not the whole creature.
    if (
      annotationHasType(annotation, AnnotationType.Qualification) &&
      annotationDetailInt(annotation, 'QualificationSubtype') === 0
    ) {
      const kind = annotationDetailInt(annotation, 'QualificationType')
      const label =
        kind === 30 && !annotationDetail(annotation, 'CantAttackObjects')
          ? "Can't attack"
          : kind === 31 && !annotationDetail(annotation, 'CantBlockObjects')
            ? "Can't block"
            : kind === 32 && !annotationDetail(annotation, 'CantBeBlockedByObjects')
              ? "Can't be blocked"
              : undefined
      if (label) {
        for (const id of affected) {
          const labels = combatRestrictions.get(id) ?? new Set<string>()
          labels.add(label)
          combatRestrictions.set(id, labels)
        }
      }
    }
    // The printed pair is not a baseline for tokens, copies or a set-base effect.
    // Rebuild from standing modifiers so expiration clears either half independently.
    const power = annotationHasType(annotation, AnnotationType.ModifiedPower)
    const toughness = annotationHasType(annotation, AnnotationType.ModifiedToughness)
    const cause = annotation.affectorId ? publicSource(annotation.affectorId) : undefined
    if (annotationHasType(annotation, AnnotationType.RemoveAbility)) {
      for (const id of affected) {
        if (annotationDetail(annotation, String(id))?.valueString?.includes('all')) {
          lostAll.set(id, cause ?? null)
        }
      }
    }
    if (power || toughness) {
      for (const id of affected) {
        if (
          cause &&
          annotation.affectorId &&
          id !== annotation.affectorId &&
          annotationHasType(annotation, AnnotationType.LayeredEffect)
        ) {
          const sources = statSources.get(id) ?? new Map()
          sources.set(annotation.affectorId, cause)
          statSources.set(id, sources)
        }
        const prior = modified.get(id)
        const p = power || prior === 'power' || prior === 'both'
        const t = toughness || prior === 'toughness' || prior === 'both'
        modified.set(id, p && t ? 'both' : p ? 'power' : 'toughness')
      }
    }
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
      const grantedIds = annotationDetailInts(annotation, 'grpid').filter((id) =>
        keywordNames.has(id),
      )
      for (const id of affected) {
        const ids = grantedAbilities.get(id) ?? new Set<number>()
        grantedIds.forEach((grpId) => ids.add(grpId))
        grantedAbilities.set(id, ids)
      }
    }
  }
  const spellName = (id: number | undefined) => {
    const spell = id ? objects?.get(id) : undefined
    return spell?.grpId ? cardMeta.get(spell.grpId)?.name || undefined : undefined
  }
  const decorate = (card: CardView): CardView => {
    const granted = [...(grantedAbilities.get(card.instanceId) ?? [])]
    const grantedNames = new Set(granted.map((grpId) => keywordNames.get(grpId)!))
    const removed = lostAll.has(card.instanceId) && !card.faceDown && !card.hiddenFace
    const limits = combatRestrictions.get(card.instanceId)
    const blocked = restrictions?.get(card.instanceId)
    return reconcileEffectiveKeywords(
      {
        ...card,
        ...(removed && { abilityLoss: lostAll.get(card.instanceId) }),
        combatRestrictions: limits ? [...limits] : undefined,
        activationRestrictions: blocked,
        statSources: [...(statSources.get(card.instanceId)?.values() ?? [])],
        attachedTo: attachments.get(card.instanceId),
        counters: counters.get(card.instanceId) ?? [],
        modifiedStats: card.powerToughness ? modified.get(card.instanceId) : undefined,
        keywords: [...new Set([...(removed ? [] : (card.keywords ?? [])), ...grantedNames])],
        grantedKeywords: [...grantedNames],
        mechanicHelp: [
          ...(removed ? [] : (card.mechanicHelp ?? [])),
          ...granted.flatMap((grpId) => keywordHelp.get(grpId) ?? []),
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
        prepared: prepared.has(card.instanceId)
          ? { spell: spellName(prepared.get(card.instanceId)) }
          : undefined,
        chosenValues: chosenValues.get(card.instanceId),
        roomDoors: card.roomDoors?.map((door, index) => ({
          ...door,
          unlocked: unlockedRoomDoors.get(card.instanceId)?.has(index) === true,
        })),
      },
      lostKeywords(
        objects?.get(card.instanceId),
        cardMeta.get(card.grpId),
        keywordNames,
        grantedNames,
      ),
    )
  }
  // The hidden face shares the permanent's identity, so it carries the same current state.
  return (card) => {
    const decorated = decorate(card)
    return card.hiddenFace ? { ...decorated, hiddenFace: decorate(card.hiddenFace) } : decorated
  }
}

/** LinkInfo stores a title id. The Web card catalogue uses the card id as its title id. */
export function* chosenCardIds(rows: Iterable<AnnotationInfo>) {
  for (const row of rows) {
    if (choiceKind(row) === 'CardName' && row.affectedIds?.length === 1) {
      yield row.affectedIds[0]!
    }
  }
}

function choiceKind(annotation: AnnotationInfo) {
  if (
    !annotationHasType(annotation, AnnotationType.LinkInfo) ||
    annotationDetailInt(annotation, 'LinkType') !== 3
  ) {
    return null
  }
  return annotationDetail(annotation, 'ChooseLinkType')?.valueString?.[0]
}

function chosenValue(
  annotation: AnnotationInfo,
  cards: ReadonlyMap<number, CardMeta>,
): ChosenValue | null {
  const kind = choiceKind(annotation)
  if (!kind) {
    return null
  }
  const ids = annotation.affectedIds ?? []
  if (kind === 'CardName' && ids.length === 1) {
    const label = cards.get(ids[0]!)?.name
    return label ? { kind: 'card', label } : null
  }
  if (kind === 'Type' && ids.length === 2) {
    return { kind: 'type', label: staticChoiceLabel(ids[1]!, 5, new Map()) }
  }
  if (kind === 'Color' && ids.length === 1) {
    return { kind: 'color', label: staticChoiceLabel(ids[0]!, 1, new Map()) }
  }
  return null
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

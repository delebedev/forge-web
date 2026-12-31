import { counterTotals } from './counter-state'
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
  type CardMeta,
  type EffectSource,
  type CardView,
  type ChosenValue,
  type MechanicHelp,
  type PermanentEffect,
} from './gre-view-types'

/** Current persistent rows describe totals and relationships, never event deltas. */
export function permanentState(
  annotations: Iterable<AnnotationInfo>,
  cardMeta: ReadonlyMap<number, CardMeta>,
  objects?: ReadonlyMap<number, GameObject>,
  publicSource: (id: number) => EffectSource | undefined = () => undefined,
  restrictions?: ReadonlyMap<number, NonNullable<CardView['activationRestrictions']>>,
  grantSource: (id: number) => { name?: string; meta?: CardMeta } = () => ({}),
  layeredSource: (row: AnnotationInfo, abilityGrpId: number) => EffectSource | undefined = (row) =>
    publicSource(row.affectorId ?? 0),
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
  const counters = counterTotals(persistent)
  const combatRestrictions = new Map<number, Set<string>>()
  const lostAll = new Map<number, EffectSource | null>()
  type SourcedEffect = Omit<PermanentEffect, 'targeted'> & { abilityGrpId: number }
  const permanentEffects = new Map<number, Map<string, SourcedEffect>>()
  const retainedTargets = new Set<string>()
  const modified = new Map<number, CardView['modifiedStats']>()
  const grantedAbilities = new Map<number, Set<number>>()
  const grantedRules = new Map<number, NonNullable<CardView['grantedRules']>>()
  const classLevels = new Map<number, number>()
  const loyaltyUses = new Map<number, number>()
  const abilityUses = new Map<number, { grpId: number; usesRemaining: number }[]>()
  const bearerSeats = new Map<number, number>()
  const solved = new Set<number>()
  const unlockedRoomDoors = new Map<number, Set<number>>()
  const chosenValues = new Map<number, ChosenValue[]>()
  const temporaryAbilities = new Map<number, number>()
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
    if (annotationHasType(annotation, AnnotationType.TargetSpec) && annotation.affectorId) {
      const ability = annotationDetailInt(annotation, 'abilityGrpId')
      if (ability) {
        for (const id of affected) {
          retainedTargets.add(`${annotation.affectorId}/${ability}/${id}`)
        }
      }
    }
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
    if (annotationHasType(annotation, AnnotationType.LayeredEffect)) {
      const changes: PermanentEffect['changes'] = []
      if (annotationHasType(annotation, AnnotationType.ModifiedType)) {
        changes.push('types')
      }
      if (power || toughness) {
        changes.push('stats')
      }
      if (annotationHasType(annotation, AnnotationType.ControllerChanged)) {
        changes.push('control')
      }
      const abilityGrpId = annotationDetailInt(annotation, 'sourceAbilityGRPID')
      const source = changes.length ? layeredSource(annotation, abilityGrpId) : undefined
      if (source) {
        const key = `${source.instanceId}/${abilityGrpId}`
        for (const id of affected) {
          // An unresolved boost can name its target as the affector. The
          // target needs independent evidence that it has the ability.
          if (
            id === annotation.affectorId &&
            (!abilityGrpId ||
              (!grantSource(id).meta?.abilities?.[abilityGrpId] &&
                !objects
                  ?.get(id)
                  ?.uniqueAbilities?.some((ability) => ability.grpId === abilityGrpId)))
          ) {
            continue
          }
          const effects = permanentEffects.get(id) ?? new Map<string, SourcedEffect>()
          const previous = effects.get(key)
          const combined = new Set([...(previous?.changes ?? []), ...changes])
          effects.set(key, { source, changes: [...combined], abilityGrpId })
          permanentEffects.set(id, effects)
        }
      }
    }
    if (annotationHasType(annotation, AnnotationType.RemoveAbility)) {
      const cause = annotation.affectorId ? publicSource(annotation.affectorId) : undefined
      for (const id of affected) {
        if (annotationDetail(annotation, String(id))?.valueString?.includes('all')) {
          lostAll.set(id, cause ?? null)
        }
      }
    }
    if (power || toughness) {
      for (const id of affected) {
        const prior = modified.get(id)
        const p = power || prior === 'power' || prior === 'both'
        const t = toughness || prior === 'toughness' || prior === 'both'
        modified.set(id, p && t ? 'both' : p ? 'power' : 'toughness')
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
      if (
        annotationHasType(annotation, AnnotationType.TemporaryPermanent) &&
        annotation.affectedIds?.length === 1 &&
        !temporaryAbilities.has(source)
      ) {
        temporaryAbilities.set(source, annotationDetailInt(annotation, 'AbilityGrpId'))
      }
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
      const rowIds = annotationDetailInts(annotation, 'grpid')
      const grantedIds = rowIds.filter((id) => keywordNames.has(id))
      const slots = annotationDetailInts(annotation, 'UniqueAbilityId')
      const source = grantSource(annotationDetailInt(annotation, 'originalAbilityObjectZcid'))
      const rules = rowIds.flatMap((grpId) => {
        const text = keywordNames.has(grpId)
          ? undefined
          : abilityCard(grpId, source.meta, cardMeta)?.abilities?.[grpId]?.text.trim()
        return text ? [{ grpId, text, from: source.name }] : []
      })
      for (const id of affected) {
        const ids = grantedAbilities.get(id) ?? new Set<number>()
        grantedIds.forEach((grpId) => ids.add(grpId))
        grantedAbilities.set(id, ids)
        // The row can outlast the ability; the permanent's own slot is what it still has.
        const kept = rules.filter(({ grpId }) =>
          objects
            ?.get(id)
            ?.uniqueAbilities?.some((slot) => slot.grpId === grpId && slots.includes(slot.id ?? 0)),
        )
        if (kept.length) {
          grantedRules.set(id, [
            ...(grantedRules.get(id) ?? []),
            ...kept.map(({ text, from }) => ({ text, from })),
          ])
        }
      }
    }
  }
  const spellName = (id: number | undefined) => {
    const spell = id ? objects?.get(id) : undefined
    return spell?.grpId ? cardMeta.get(spell.grpId)?.name || undefined : undefined
  }
  const decorate = (card: CardView): CardView => {
    const object = objects?.get(card.instanceId)
    const meta = cardMeta.get(card.grpId)
    // Unlike keyword marks, a combat route needs a matching current ability row.
    const activeTrample =
      card.attacking &&
      !card.faceDown &&
      meta &&
      object?.uniqueAbilities?.some(
        ({ grpId }) => keywordNames.get(grpId ?? 0)?.toLowerCase() === 'trample',
      )
    const granted = [...(grantedAbilities.get(card.instanceId) ?? [])]
    const grantedNames = new Set(granted.map((grpId) => keywordNames.get(grpId)!))
    const removed = lostAll.has(card.instanceId) && !card.faceDown && !card.hiddenFace
    const limits = combatRestrictions.get(card.instanceId)
    const blocked = restrictions?.get(card.instanceId)
    const owner = object?.ownerSeatId
    const removal = temporaryAbilities.get(card.instanceId)
    const removalText =
      removal && !card.faceDown && !card.hiddenFace
        ? abilityCard(removal, cardMeta.get(card.grpId), cardMeta)?.abilities?.[removal]?.text
        : undefined
    const effects = permanentEffects.get(card.instanceId)
    return reconcileEffectiveKeywords(
      {
        ...card,
        ...(activeTrample && { activeTrample: true as const }),
        ...(removed && { abilityLoss: lostAll.get(card.instanceId) }),
        combatRestrictions: limits ? [...limits] : undefined,
        activationRestrictions: blocked,
        ...(owner && card.controllerSeatId && owner !== card.controllerSeatId
          ? { ownerSeatId: owner }
          : {}),
        ...(removal != null && {
          temporaryRemoval: { abilityGrpId: removal || undefined, text: removalText },
        }),
        ...(effects && {
          permanentEffects: [...effects.values()].map(({ abilityGrpId, ...effect }) => ({
            ...effect,
            ...(retainedTargets.has(
              `${effect.source.instanceId}/${abilityGrpId}/${card.instanceId}`,
            ) && {
              targeted: true as const,
            }),
          })),
        }),
        counters: [...(counters.get(card.instanceId) ?? []), ...(card.counters ?? [])],
        modifiedStats: card.powerToughness ? modified.get(card.instanceId) : undefined,
        keywords: [...new Set([...(removed ? [] : (card.keywords ?? [])), ...grantedNames])],
        grantedKeywords: [...grantedNames],
        mechanicHelp: [
          ...(removed ? [] : (card.mechanicHelp ?? [])),
          ...granted.flatMap((grpId) => keywordHelp.get(grpId) ?? []),
        ],
        grantedRules: grantedRules.get(card.instanceId),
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
      lostKeywords(object, meta, keywordNames, grantedNames),
    )
  }
  // The hidden face shares the permanent's identity, so it carries the same current state.
  return (card) => {
    const decorated = decorate(card)
    return card.hiddenFace ? { ...decorated, hiddenFace: decorate(card.hiddenFace) } : decorated
  }
}

/** A companion designation stores its card id even after the move. LinkInfo stores a title id. The Web card catalogue uses the card id as its title id. */
export function* chosenCardIds(rows: Iterable<AnnotationInfo>) {
  for (const row of rows) {
    if (
      annotationHasType(row, AnnotationType.Designation) &&
      annotationDetailInt(row, 'DesignationType') === 7
    ) {
      yield annotationDetailInt(row, 'grpid')
    }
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

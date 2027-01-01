import type { ActionType } from '../generated/gre'

export type LegalAction = {
  actionType: ActionType
  instanceId: number
  grpId: number
  facetId: number
  abilityGrpId: number
  uniqueAbilityId: number
  sourceId: number
  alternativeGrpId: number
  alternativeSourceZcid: number
  zoneType: number
  hasAlternativeCost: boolean
  /** Only on alternative casts. 'unknown' means the offer has no recognized keyword yet. */
  alternativeKeyword?: string
  /** The keyword an alternative cost belongs to, as printed: "Flashback". */
  keyword?: string
  /** Without a keyword, the other card that allows this cast. Unset when that is unknown. */
  grantedBy?: string
  /** The words of an activated ability, or of the ability that allows a cast without a keyword. */
  abilityText?: string
  /** The keyword named by the offered activated ability's metadata, when supplied. */
  activationKeyword?: string
  /** The supplied rules for an activated keyword whose label uses the current price. */
  activationDescription?: string
  /** The label was composed from a keyword title and the current mana fee. */
  costInText?: boolean
  /** Printed loyalty cost on this ability definition. */
  loyaltyCost?: string
  label: string
  cardName: string
  shouldStop: boolean
  manaCost?: string
  manaColor?: number
  /** The one color a mana ability without a color choice makes. Not part of the action's identity. */
  onlyManaColor?: number
  /** The effect of a mana ability whose source cost is supplied separately. */
  manaEffectText?: string
  /** Permanents the engine's proposed automatic payment taps (`autoTapSolution`), in its order. */
  payWith?: number[]
}

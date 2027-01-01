export type AbilityMeta = {
  baseId?: number | null
  text: string
  loyaltyCost?: string
  roomName?: string
  keywordTitle?: string
  modeTitle?: string
  fabricateAmount?: number
  modalChildGrpIds?: number[]
  /** Printed mana ability costs. The mana fee comes from the current offer. */
  tapsSource?: boolean
  otherActivationCost?: string
  manaCost?: string | null
  keyword?: string | null
}

export type LoyaltyAbility = { grpId: number; cost: string; text: string }

// Leyline's BasicLandAbilities assigns these stable IDs to the mana abilities
// from basic land types, including types a permanent gains during play.
const INTRINSIC_LAND_MANA_IDS = new Set([1001, 1002, 1003, 1004, 1005])

export function manaAbilityTapsSource(grpId: number, ability?: AbilityMeta): boolean {
  return INTRINSIC_LAND_MANA_IDS.has(grpId) || ability?.tapsSource === true
}

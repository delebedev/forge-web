export type AbilityMeta = {
  baseId?: number | null
  text: string
  loyaltyCost?: string
  roomName?: string
  keywordTitle?: string
  modeTitle?: string
  modalChildGrpIds?: number[]
  /** Printed mana ability costs. The mana fee comes from the current offer. */
  tapsSource?: boolean
  otherActivationCost?: string
  manaCost?: string | null
  keyword?: string | null
}

export type LoyaltyAbility = { grpId: number; cost: string; text: string }

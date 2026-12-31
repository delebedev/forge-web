import type { GroupingContext } from '@engine/generated/gre'
import type {
  AttackCandidate,
  BlockCandidate,
  CastingOptionCandidate,
  DamageAssignerCandidate,
  DistributionCandidate,
  GatherCounterCandidate,
  GroupCandidate,
  GroupSpecCandidate,
  OrderCandidate,
  PayCostCandidate,
  ReplacementCandidate,
  RequiredAttack,
  RequiredBlock,
  SearchCandidate,
  SearchGroupView,
  SelectNCandidate,
  TargetCandidate,
} from './gre-view-types'

export type PromptPresentation = {
  instruction?: string
  interactionKey: number
  message: string
  source?: { instanceId: number; name: string }
  /** Exact stack ability when the named card owns several effects. */
  sourceAbilityId?: number
  canSubmit?: boolean
  waiting?: boolean
}

export type MulliganPromptView = PromptPresentation & {
  kind: 'mulligan'
  /** What taking a mulligan costs, in one plain line. */
  result: string
  /** Mulligans already taken this game, when any. */
  mulligans?: number
  bottomOnKeep?: number
  freeRedraw?: boolean
}

export type GameOverPromptView = PromptPresentation & { kind: 'gameOver'; result?: string }

export type UnsupportedPromptView = PromptPresentation & { kind: 'unsupported' }

export type DamagePromptView = PromptPresentation & {
  kind: 'assignDamage'
  damageAssigners: DamageAssignerCandidate[]
  /** Asks first whether the attacker assigns its damage as though it weren't blocked. */
  asksIgnoreBlockers: boolean
}

export type AttackersPromptView = PromptPresentation & {
  kind: 'attackers'
  attackers: AttackCandidate[]
  attackCost?: string
  /** Creatures that must attack. */
  required?: RequiredAttack[]
}

export type BlockersPromptView = PromptPresentation & {
  kind: 'blockers'
  blockers: BlockCandidate[]
  awaitingEdit?: boolean
  /** Creatures that must block, and attackers that still must be blocked. */
  required?: RequiredBlock[]
  /** What the game's warnings say is wrong with the declaration. */
  refusal?: string
}

export type PaymentPromptView = PromptPresentation & {
  kind: 'payCosts'
  payCostCandidates?: PayCostCandidate[]
  gatherCounterCandidates?: GatherCounterCandidate[]
  amountToGather?: number
  canCancel?: boolean
  attackCost?: { remaining: string }
  /** An optional payment: what paying costs, and the label of the control that declines it. */
  optional?: { cost: string; declineLabel: string }
}

export type TargetPromptView = PromptPresentation & {
  kind: 'targets'
  targetingAbilityGrpIds?: number[]
  /** The rules text of the ability asking for targets, when the card catalog has it. */
  abilityText?: string
  /** The specific effect the current target group or groups identify. */
  activeEffect?: string
  /** What that ability divides among its targets, read from its text. */
  distributes?: string
  targetGroups?: Array<{ index: number; min: number; max: number; selected: number }>
  candidates: TargetCandidate[]
  canCancel?: boolean
}

export type SelectionPromptView = PromptPresentation & {
  kind: 'selectN'
  selectNCandidates: SelectNCandidate[]
  payingCost?: boolean
  submitLabel?: string
  weightUnit?: string
  minSelect?: number
  /** The submit label when an allowed empty answer declines, for example skipping an optional search. */
  declineLabel?: string
  maxSelect?: number
  canCancel?: boolean
  /** Label of an action that answers by letting the game decide, sent through `automatic`. */
  automaticAction?: string
}

export type CastingPromptView = PromptPresentation & {
  kind: 'castingOptions'
  modeSourceId?: number
  isVote?: boolean
  canCancel?: boolean
  castingOptions: CastingOptionCandidate[]
}

export type CardNamePromptView = PromptPresentation & {
  kind: 'cardNameInput'
  value: string
  validationError: string
}

export type NumericPromptView = PromptPresentation & {
  kind: 'numericInput'
  numericValue: number
  numericMin: number
  numericMax: number
  numericStep?: number
  /** The number is an amount the effect asks for, not an X. */
  numericAmount?: boolean
  /** What the number counts, read from the text of the ability asking for it. */
  unit?: string
  decrementEnabled: boolean
  incrementEnabled: boolean
}

export type SearchPromptView = PromptPresentation & {
  kind: 'search'
  minSelect?: number
  maxSelect?: number
  canFail?: boolean
  searchCandidates: SearchCandidate[]
  searchGroups: SearchGroupView[]
}

export type GroupPromptView = PromptPresentation & {
  kind: 'group'
  context?: GroupingContext
  groupCandidates: GroupCandidate[]
  groupSpecs: GroupSpecCandidate[]
  /** The groups are piles with no destination zone, such as Fact or Fiction's. */
  piles?: true
  /** After a London mulligan: the index of the library-bottom group; the other group is the hand kept. */
  mulliganBottom?: number
}

export type OrderPromptView = PromptPresentation & {
  kind: 'order'
  orderCandidates: OrderCandidate[]
  orderContextLabel: string
}

export type DistributionPromptView = PromptPresentation & {
  kind: 'distribution'
  /** What is divided: from the source ability's text, else from the request's prompt. */
  unit?: string
  distributionCandidates: DistributionCandidate[]
  minSelect: number
  maxSelect: number
}

export type ReplacementPromptView = PromptPresentation & {
  kind: 'replacement'
  replacementCandidates: ReplacementCandidate[]
}

export type OptionalActionPromptView = PromptPresentation & {
  kind: 'optionalAction'
  result: string
  /** The permanent named by an untap decision. */
  untapTargetId?: number
  paymentCost?: string
  /** Replaces Accept and Decline when the effect names both outcomes. */
  choiceLabels?: { accept: string; decline: string }
}

/** One opening-hand action: the hand card and its ability, selected until the player deselects it. */
export type OpeningHandActionCandidate = {
  index: number
  instanceId: number
  grpId: number
  abilityGrpId: number
  name: string
  /** The ability's text; empty until the card's metadata arrives. */
  abilityText: string
  selected: boolean
}

export type OpeningHandPromptView = PromptPresentation & {
  kind: 'openingHand'
  openingHandActions: OpeningHandActionCandidate[]
}

export type PromptView =
  | DamagePromptView
  | MulliganPromptView
  | GameOverPromptView
  | UnsupportedPromptView
  | AttackersPromptView
  | BlockersPromptView
  | PaymentPromptView
  | TargetPromptView
  | SelectionPromptView
  | CastingPromptView
  | NumericPromptView
  | CardNamePromptView
  | SearchPromptView
  | GroupPromptView
  | OrderPromptView
  | DistributionPromptView
  | ReplacementPromptView
  | OptionalActionPromptView
  | OpeningHandPromptView

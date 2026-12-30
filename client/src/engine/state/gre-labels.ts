import { PROMPT_IDS } from '@engine/generated/prompt-catalog'
import type { LegalActionIdentity } from './gre-view-types'
import {
  ActionType,
  ManaColor,
  SubZoneType,
  ZoneType,
  type ManaRequirement,
} from '../generated/gre'

import { CastingTimeOptionType, GREMessageType, ResultReason } from '../generated/gre'

export type ViewerResult = 'win' | 'loss' | 'draw' | 'unknown'

export function outcomeTitle(result: ViewerResult, winningTeamId: number): string {
  switch (result) {
    case 'win':
      return 'Victory'
    case 'loss':
      return 'Defeat'
    case 'draw':
      return 'Draw'
    default:
      return winningTeamId > 0 ? `Team ${winningTeamId} wins` : 'Game over'
  }
}

export function outcomeDetail(result: ViewerResult, winningTeamId: number, reason: number): string {
  const reasonText = resultReasonLabel(reason)
  switch (result) {
    case 'win':
      return `You won by ${reasonText}`
    case 'loss':
      return `You lost by ${reasonText}`
    case 'draw':
      return `Draw by ${reasonText}`
    default:
      return winningTeamId > 0
        ? `Team ${winningTeamId} won by ${reasonText}`
        : `Game ended by ${reasonText}`
  }
}

export function greMessageTypeLabel(type: number): string {
  switch (type) {
    case GREMessageType.GameStateMessage:
      return 'GameStateMessage'
    case GREMessageType.ActionsAvailableReq:
      return 'ActionsAvailableReq'
    case GREMessageType.ConnectResp:
      return 'ConnectResp'
    case GREMessageType.GroupReq:
      return 'GroupReq'
    case GREMessageType.MulliganReq:
      return 'MulliganReq'
    case GREMessageType.OrderReq:
      return 'OrderReq'
    case GREMessageType.SelectNreq:
      return 'SelectNReq'
    case GREMessageType.DeclareAttackersReq:
      return 'DeclareAttackersReq'
    case GREMessageType.SubmitAttackersResp:
      return 'SubmitAttackersResp'
    case GREMessageType.DeclareBlockersReq:
      return 'DeclareBlockersReq'
    case GREMessageType.SubmitBlockersResp:
      return 'SubmitBlockersResp'
    case GREMessageType.AssignDamageReq:
      return 'AssignDamageReq'
    case GREMessageType.AssignDamageConfirmation:
      return 'AssignDamageConfirmation'
    case GREMessageType.SelectTargetsReq:
      return 'SelectTargetsReq'
    case GREMessageType.SubmitTargetsResp:
      return 'SubmitTargetsResp'
    case GREMessageType.PayCostsReq:
      return 'PayCostsReq'
    case GREMessageType.IntermissionReq:
      return 'IntermissionReq'
    case GREMessageType.DieRollResultsResp:
      return 'ChooseStartingPlayerReq'
    case GREMessageType.NumericInputReq:
      return 'NumericInputReq'
    case GREMessageType.StringInputReq:
      return 'StringInputReq'
    case GREMessageType.SearchReq:
      return 'SearchReq'
    case GREMessageType.OptionalActionMessage:
      return 'OptionalActionMessage'
    case GREMessageType.CastingTimeOptionsReq:
      return 'CastingTimeOptionsReq'
    case GREMessageType.QueuedGameStateMessage:
      return 'QueuedGameStateMessage'
    default:
      return `GRE type ${type}`
  }
}

export function castingOptionLabel(optionType: number): string {
  switch (optionType) {
    case CastingTimeOptionType.Done:
      return 'Cast without an additional cost'
    case CastingTimeOptionType.Kicker:
      return 'Pay kicker'
    case CastingTimeOptionType.Multikicker:
      return 'Pay multikicker'
    case CastingTimeOptionType.AdditionalCost:
      return 'Pay the additional cost'
    case CastingTimeOptionType.OptionalCost:
      return 'Pay the optional cost'
    case CastingTimeOptionType.Modal:
      return 'Choose a mode'
    case CastingTimeOptionType.ChooseOrCost:
      return 'Choose a cost'
    case CastingTimeOptionType.Bargain:
      return 'Bargain'
    case CastingTimeOptionType.OptionalCostPaid:
      return 'Use the paid optional cost'
    default:
      return 'Choose this casting option'
  }
}

export function costChoiceLabel(promptId: number): string {
  switch (promptId) {
    case PROMPT_IDS.CHOOSE_OR_COST_PAY_DISCARD:
      return 'Discard a card'
    case PROMPT_IDS.CHOOSE_OR_COST_PAY_SACRIFICE_ARTIFACT:
      return 'Sacrifice an artifact'
    case PROMPT_IDS.CHOOSE_OR_COST_PAY_SACRIFICE:
      return 'Sacrifice cost'
    case PROMPT_IDS.CHOOSE_OR_COST_PAY_THREE_LIFE:
      return 'Pay 3 life'
    case PROMPT_IDS.CHOOSE_OR_COST_PAY_MANA:
      return 'Mana cost'
    case PROMPT_IDS.EXILE_FIVE_OTHER_CARDS:
      return 'Exile graveyard cost'
    case PROMPT_IDS.CHOOSE_OR_COST_PAY_BLIGHT:
      return 'Blight cost'
    default:
      return 'Choose this cost option'
  }
}

export function manaColorLabel(color: number): string {
  return (
    [
      'Mana',
      'White',
      'Blue',
      'Black',
      'Red',
      'Green',
      'Phyrexian',
      'Generic',
      'X',
      'Y',
      'Two generic',
      'Any color',
      'Colorless',
      'Snow',
    ][color] ?? 'Mana'
  )
}

function resultReasonLabel(reason: number): string {
  switch (reason) {
    case ResultReason.Game:
      return 'game action'
    case ResultReason.Concede:
      return 'concession'
    case ResultReason.Timeout:
      return 'timeout'
    case ResultReason.Loop:
      return 'loop'
    case ResultReason.Force:
      return 'force result'
    default:
      return 'unknown result'
  }
}

export function phaseLabel(value: string | number): string {
  switch (String(value)) {
    case '1':
      return 'Beginning'
    case '2':
      return 'Main1'
    case '3':
      return 'Combat'
    case '4':
      return 'Main2'
    case '5':
      return 'Ending'
    default:
      return String(value || '-')
  }
}

export function stepLabel(value: string | number): string {
  switch (String(value)) {
    case '1':
      return 'Untap'
    case '2':
      return 'Upkeep'
    case '3':
      return 'Draw'
    case '4':
      return 'BeginCombat'
    case '5':
      return 'DeclareAttack'
    case '6':
      return 'DeclareBlock'
    case '7':
      return 'CombatDamage'
    case '8':
      return 'EndCombat'
    case '9':
      return 'End'
    case '10':
      return 'Cleanup'
    case '11':
      return 'FirstStrikeDamage'
    default:
      return String(value || '-')
  }
}

export function zoneTypeLabel(zoneType: number): string {
  switch (zoneType) {
    case ZoneType.Library:
      return 'Library'
    case ZoneType.Hand:
      return 'Hand'
    case ZoneType.Battlefield:
      return 'Battlefield'
    case ZoneType.Stack:
      return 'Stack'
    case ZoneType.Graveyard:
      return 'Graveyard'
    case ZoneType.Exile:
      return 'Exile'
    case ZoneType.Command:
      return 'Command zone'
    case ZoneType.Sideboard:
      return 'Sideboard'
    default:
      return 'Destination'
  }
}

export function subZoneTypeLabel(subZoneType: number): string {
  switch (subZoneType) {
    case SubZoneType.Top:
      return 'Top'
    case SubZoneType.Bottom:
      return 'Bottom'
    default:
      return ''
  }
}

export function manaRequirementsText(value: readonly ManaRequirement[] | undefined): string {
  return [...(value ?? [])]
    .sort((left, right) => Number(isGenericRequirement(right)) - Number(isGenericRequirement(left)))
    .map(manaRequirementText)
    .join('')
}

function isGenericRequirement(value: ManaRequirement): boolean {
  return value.color?.length === 1 && value.color[0] === ManaColor.Generic
}

export function manaRequirementText(value: ManaRequirement): string {
  const colors = value.color ?? []
  const count = value.count ?? 0
  if (colors.length === 1 && colors[0] === ManaColor.Generic) {
    return `{${count}}`
  }
  const token = colors
    .map(
      (color) =>
        ['?', 'W', 'U', 'B', 'R', 'G', 'P', '?', 'X', 'Y', '2', '?', 'C', 'S'][color] ?? '?',
    )
    .join('/')
  if (!token || token.includes('?')) {
    return ''
  }
  return `{${token}}`.repeat(Math.max(1, count))
}

/** The designation alone never grants the move. Only the engine's Special 202 does. */
export function companionOffer(action: LegalActionIdentity) {
  return action.actionType === ActionType.Special && action.abilityGrpId === 202
}

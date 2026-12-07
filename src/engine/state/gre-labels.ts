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
    case 1024:
      return 'Discard a card'
    case 1523:
      return 'Sacrifice an artifact'
    case 1029:
      return 'Sacrifice cost'
    case 4275:
      return 'Pay 3 life'
    case 4160:
      return 'Mana cost'
    case 5500:
      return 'Exile graveyard cost'
    case 15008:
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

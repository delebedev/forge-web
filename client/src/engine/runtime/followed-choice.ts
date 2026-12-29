import {
  ActionType,
  ClientMessageType,
  ManaColor,
  type ClientToGREMessage,
} from '@engine/generated/gre'
import { isRecord } from '@engine/state/gre-records'

export function followedChoice(raw: unknown, input: ClientToGREMessage) {
  if (!isRecord(raw)) {
    return false
  }
  const ids = raw['responseIds']
  const cast = input.performActionResp?.actions?.[0]
  const choice = input.castingTimeOptionsResp?.castingTimeOptionResp
  const sameIds = (actual: number[] | undefined, expected: unknown) =>
    Array.isArray(expected) &&
    actual?.length === expected.length &&
    [...actual].sort().join() === [...expected].sort().join()
  switch (raw['intent']) {
    case 'cast':
      return (
        cast?.actionType === ActionType.Cast &&
        isRecord(raw['card']) &&
        cast.instanceId === raw['card']['instanceId'] &&
        (cast.alternativeGrpId ?? 0) === (raw['alternativeGrpId'] ?? 0) &&
        (cast.abilityGrpId ?? 0) === (raw['abilityGrpId'] ?? 0)
      )
    case 'target': {
      const target = input.selectTargetsResp?.target
      const groups = raw['targetGroups']
      const group = isRecord(groups) && groups[String(target?.targetIdx ?? 0)]
      return (
        input.type === ClientMessageType.SelectTargetsResp &&
        Array.isArray(group) &&
        Array.isArray(ids) &&
        ids.length === 1 &&
        group.includes(ids[0]) &&
        target?.targets?.length === 1 &&
        target.targets[0]?.targetInstanceId === ids[0]
      )
    }
    case 'submit_targets':
      return input.type === ClientMessageType.SubmitTargetsReq
    case 'modal':
      return (
        choice?.ctoId === raw['ctoId'] &&
        sameIds(choice?.chooseModalResp?.grpIds, raw['modalGrpIds'])
      )
    case 'alternate_cost':
      return choice?.ctoId === raw['ctoId'] && sameIds(choice?.selectNResp?.ids, ids)
    case 'optional_cost':
      return !!choice && choice.ctoId === raw['ctoId']
    case 'numeric':
      return (
        !!input.numericInputResp &&
        (input.numericInputResp.numericInputValue ?? 0) === raw['numericValue']
      )
    case 'pass':
      return cast?.actionType === ActionType.Pass
    case 'perform':
      return (
        cast?.actionType === ActionType.MakePayment &&
        Array.isArray(ids) &&
        ids[0] === cast.instanceId &&
        (cast.abilityGrpId ?? 0) === (raw['abilityGrpId'] ?? 0)
      )
    case 'select_n':
      return sameIds(input.selectNResp?.ids, ids)
    case 'pay_cost':
      return (
        (cast?.actionType === ActionType.MakePayment &&
          Array.isArray(ids) &&
          ids.includes(cast.instanceId)) ||
        sameIds(input.effectCostResp?.costSelection?.ids, ids)
      )
    case 'auto_tap':
      return !!input.performAutoTapActionsResp || cast?.actionType === ActionType.Pass
    case 'mana_type': {
      const colors = raw['manaTypes']
      const sent = input.castingTimeOptionsResp?.castingTimeOptionResps
      return (
        Array.isArray(colors) &&
        sent?.length === colors.length &&
        colors.every((c) =>
          sent.some(
            (s) =>
              s.ctoId === c.ctoId &&
              s.selectManaTypeResp?.manaColor ===
                ManaColor[c.color.split('_')[0] as keyof typeof ManaColor],
          ),
        )
      )
    }
    default:
      return false
  }
}

export type Line = {
  scope: string
  kind: string
  key: string
  turn: number
  notice?: string | null
  interaction?: number
  advance?: boolean
  source?: string
  sourceId?: number
}

/** A single required target is confirmed on its echo without another player choice. */
export function afterReply(
  line: Line | undefined,
  input: ClientToGREMessage,
  matched: boolean,
): Line | undefined {
  if (!line) {
    return
  }
  if (
    line.kind === 'targets' &&
    line.advance &&
    input.type === ClientMessageType.SubmitTargetsReq
  ) {
    return line
  }
  return matched ? { ...line, advance: true } : undefined
}

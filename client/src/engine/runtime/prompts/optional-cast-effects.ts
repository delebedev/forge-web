import {
  CastingTimeOptionType as Option,
  GameObjectType,
  ParameterType,
  type CastingTimeOptionReq,
} from '@engine/generated/gre'
import type { GreTables } from '@engine/state/gre-tables'
import type { CardMeta, CastOptionEffect } from '@engine/state/gre-view-types'
import { objectVisibleToViewer } from '@engine/state/gre-zone-queries'

const PARAMETER = 'CastEffectV1'
const INTS = /^([1-9]\d*):(0|[1-9]\d*):(0|[1-9]\d*)$/
const MAX_WIRE_INT = 2147483647

function readRow(row: CastingTimeOptionReq): CastOptionEffect | undefined {
  const params = row.prompt?.parameters?.filter(
    (parameter) => parameter.parameterName === PARAMETER,
  )
  if (params?.length !== 1 || params[0]?.type !== ParameterType.NonLocalizedString) {
    return
  }
  const match = INTS.exec(params[0].stringValue ?? '')
  if (!match) {
    return
  }
  const [sourceId, damage, scry] = match.slice(1).map(Number) as [number, number, number]
  if ([sourceId, damage, scry].some((number) => number > MAX_WIRE_INT)) {
    return
  }
  return { sourceId, damage, scry }
}

/** Presentation only. Both rows must be in this one request, for this visible source. */
export function optionalCastEffects(
  rows: readonly CastingTimeOptionReq[],
  tables: GreTables,
  cardMeta: ReadonlyMap<number, CardMeta>,
  viewerSeatId: number,
): ReadonlyMap<CastingTimeOptionReq, CastOptionEffect> | undefined {
  if (
    rows.length !== 2 ||
    rows.some(
      (row) => row.modalReq || row.numericInputReq || row.selectManaTypeReq || row.selectNReq,
    )
  ) {
    return
  }
  const done = rows.find((row) => row.castingTimeOptionType === Option.Done)
  const paid = rows.find((row) => row !== done)
  if (
    !done ||
    !paid ||
    !done.isRequired ||
    (done.ctoId ?? 0) !== 0 ||
    done.affectedId ||
    done.affectorId ||
    !paid.ctoId ||
    paid.ctoId <= 0 ||
    paid.isRequired ||
    paid.playerIdToPrompt !== viewerSeatId ||
    done.playerIdToPrompt !== viewerSeatId ||
    (paid.castingTimeOptionType !== Option.Kicker &&
      paid.castingTimeOptionType !== Option.AdditionalCost)
  ) {
    return
  }
  const source = paid.affectedId ?? 0
  const object = tables.objects.get(source)
  if (
    !object ||
    object.isFacedown ||
    !objectVisibleToViewer(object, viewerSeatId) ||
    (object.type !== GameObjectType.Card && object.type !== GameObjectType.RevealedCard) ||
    !object.grpId ||
    paid.affectorId !== source ||
    !cardMeta.get(object.grpId)?.rulesText?.trim()
  ) {
    return
  }
  const withEffect = readRow(paid)
  const withoutEffect = readRow(done)
  if (
    !withEffect ||
    !withoutEffect ||
    withEffect.sourceId !== source ||
    withoutEffect.sourceId !== source ||
    withEffect.damage === withoutEffect.damage ||
    withoutEffect.scry !== 0 ||
    (paid.castingTimeOptionType === Option.Kicker ? withEffect.scry !== 0 : withEffect.scry <= 0)
  ) {
    return
  }
  return new Map([
    [paid, withEffect],
    [done, withoutEffect],
  ])
}

import { selectionCountInstruction, selectionCountRequirement } from '@engine/state/gre-prompt-view'
import type { SelectionPromptView } from '@engine/state/gre-state'
import {
  asArray,
  asNumber,
  GAME_OBJECT_TYPE_ABILITY,
  GAME_OBJECT_TYPE_EMBLEM,
  isRecord,
  selectNCandidateView,
  zoneTypeLabel,
  type CardMeta,
  type GreTables,
  type ProtoObject,
} from '@engine/state/gre-state'
import { selectNListType } from '@engine/state/gre-view'
import type { PromptFamily } from './family'

const ID_TYPE_INSTANCE_ID = 1
const ID_TYPE_PROMPT_PARAMETER_INDEX = 2
const ID_TYPE_ZONE_INSTANCE_ID = 3
const SELECT_ZONES_TO_SEARCH_PROMPT = 111
const SELECTION_CONTEXT_TRIGGERED_ABILITY = 4
const OPTION_CONTEXT_STACKING = 3
const ORDER_ARBITRARY_ONCE = 2
const PARAMETER_TYPE_NONLOCALIZED_STRING = 1
const ALLOW_CANCEL_ABORT = 2
const UNBOUNDED_MIN_WEIGHT = -2_147_483_648
const UNBOUNDED_MAX_WEIGHT = 2_147_483_647

function openStaticChoiceIds(staticList: number): number[] {
  if (staticList === 6) {
    return [1, 2, 3, 4, 5]
  }
  if (staticList === 14) {
    return [0, 1]
  }
  return []
}

export function selectionPrompt(message: ProtoObject): PromptFamily | null {
  const payment = isRecord(message['payCostsReq']) ? message['payCostsReq'] : null
  const cost = payment && isRecord(payment['effectCostReq']) ? payment['effectCostReq'] : null
  const req = cost ? cost['costSelection'] : message['selectNReq']
  if (!isRecord(req)) {
    return null
  }
  const isCost = cost != null
  const canCancel = isCost && asNumber(message['allowCancel']) === ALLOW_CANCEL_ABORT
  // Ordering simultaneous triggers: one pick at a time, each going onto the stack next.
  const triggerOrder =
    !cost &&
    asNumber(req['context']) === SELECTION_CONTEXT_TRIGGERED_ABILITY &&
    asNumber(req['optionContext']) === OPTION_CONTEXT_STACKING &&
    asNumber(req['idType']) === ID_TYPE_INSTANCE_ID
  const limits = triggerOrder ? { ...req, minSel: 1, maxSel: 1 } : req
  const minSel = Math.max(0, asNumber(limits['minSel']))
  const maxSel = asNumber(limits['maxSel']) || minSel
  const listType = selectNListType(req['listType'])
  const staticList = asNumber(req['staticList'])
  const named = listType === 2 && asNumber(req['idType']) === ID_TYPE_PROMPT_PARAMETER_INDEX
  const zones = listType === 2 && asNumber(req['idType']) === ID_TYPE_ZONE_INSTANCE_ID
  const outerPrompt = isRecord(message['prompt']) ? asNumber(message['prompt']['promptId']) : 0
  const parameters = isRecord(req['prompt']) ? asArray(req['prompt']['parameters']) : []
  const rawIds = asArray(req['ids'])
  const weights = asArray(req['weights'])
  const weighted = rawIds.length > 0 && weights.length === rawIds.length
  const entries = rawIds
    .map((id, index) => ({
      id: asNumber(id),
      weight: weighted ? asNumber(weights[index]) : undefined,
    }))
    .filter(({ id }) => (listType === 1 || listType === 3 ? id >= 0 : id > 0))
  const domain =
    entries.length || listType !== 1
      ? entries
      : openStaticChoiceIds(staticList).map((id) => ({ id, weight: undefined }))
  const offered = new Set(domain.map(({ id }) => id))
  const bounds = selectionBounds(limits, weighted)
  const selected = new Set<number>()
  const facts = () =>
    selectionFacts(
      selected.size,
      domain.reduce((sum, entry) => sum + (selected.has(entry.id) ? (entry.weight ?? 1) : 0), 0),
      bounds,
    )
  const valid = () => {
    const { countValid, weightValid } = facts()
    return ![...selected].some((id) => !offered.has(id)) && countValid && weightValid
  }
  return {
    kind: 'selectN',
    project(context, interactionKey) {
      const { tables, cardMeta, viewerSeatId } = context

      const view: SelectionPromptView = {
        kind: 'selectN',
        interactionKey,
        message: triggerOrder
          ? 'Order your triggered abilities'
          : zones
            ? outerPrompt === SELECT_ZONES_TO_SEARCH_PROMPT
              ? 'Choose zones to search'
              : 'Choose zones'
            : `${isCost ? 'PayCostsReq' : 'SelectNReq'} (${selected.size}/${maxSel || minSel} selected)`,
        minSelect: minSel,
        maxSelect: maxSel,
        canSubmit: valid(),
        canCancel,
        ...(triggerOrder && { automaticAction: 'Let the game order them' }),
        selectNCandidates: domain.map(({ id, weight }) => {
          const parameter = parameters[id - 1]
          const label =
            isRecord(parameter) &&
            parameter['type'] === PARAMETER_TYPE_NONLOCALIZED_STRING &&
            typeof parameter['stringValue'] === 'string'
              ? parameter['stringValue']
              : `Option ${id}`
          const candidate = triggerOrder
            ? {
                interactionKey,
                instanceId: id,
                grpId: 0,
                name: pendingAbilityLabel(id, tables, cardMeta),
                zoneType: 0,
                selected: selected.has(id),
                staticChoice: true,
              }
            : zones || named
              ? {
                  interactionKey,
                  instanceId: id,
                  grpId: 0,
                  name: zones ? zoneLabel(id, tables, viewerSeatId) : label,
                  zoneType: 0,
                  selected: selected.has(id),
                  staticChoice: true,
                }
              : selectNCandidateView(
                  id,
                  selected,
                  tables,
                  cardMeta,
                  listType,
                  staticList,
                  interactionKey,
                  asNumber(req['idType']),
                )!
          return weight == null ? candidate : { ...candidate, weight }
        }),
      }
      return {
        ...view,
        instruction: triggerOrder
          ? 'Choose the ability to put on the stack next. It resolves after the abilities still to be ordered.'
          : selectionInstruction(view, bounds),
      }
    },
    bind(view, scope) {
      if (view.kind !== 'selectN') {
        return null
      }
      return {
        kind: 'selectN',
        view,
        controls: scope && {
          toggle: (candidate) =>
            scope.edit(() => {
              if (
                candidate.interactionKey !== view.interactionKey ||
                !offered.has(candidate.instanceId)
              ) {
                return false
              }
              if (selected.has(candidate.instanceId)) {
                selected.delete(candidate.instanceId)
              } else {
                if (maxSel <= 1) {
                  selected.clear()
                }
                selected.add(candidate.instanceId)
              }
              return true
            }),
          submit: () =>
            scope.submit(() => {
              if (!valid()) {
                return null
              }
              const ids = [...selected]
              return isCost
                ? {
                    type: 'EffectCostResp_097b',
                    payload: {
                      effectCostResp: {
                        effectCostType: asNumber(cost['effectCostType']),
                        costSelection: { ids },
                      },
                    },
                  }
                : { type: 'SelectNresp', payload: { selectNResp: { ids } } }
            }),
          cancel: () => scope.cancel(() => canCancel),
          ...(triggerOrder && {
            automatic: () =>
              scope.submit(() => ({
                type: 'SelectNresp',
                payload: { selectNResp: { ids: [0], useArbitrary: ORDER_ARBITRARY_ONCE } },
              })),
          }),
        },
      }
    },
  }
}

/** A triggered ability waiting to be ordered, named by its source card and the ability's text. */
function pendingAbilityLabel(
  instanceId: number,
  tables: GreTables,
  cardMeta: Map<number, CardMeta>,
): string {
  const ability = tables.objects.get(instanceId)
  const source =
    ability?.type === GAME_OBJECT_TYPE_ABILITY
      ? tables.objects.get(ability.parentId ?? 0)
      : undefined
  // An emblem's own grpId has no card metadata; its creator's grpId names it.
  const sourceGrpId =
    source?.type === GAME_OBJECT_TYPE_EMBLEM
      ? source.objectSourceGrpId
      : source?.grpId || ability?.objectSourceGrpId
  const sourceMeta = cardMeta.get(sourceGrpId ?? 0)
  const name = sourceMeta?.name ?? 'Triggered ability'
  const text = sourceMeta?.abilities?.[ability?.grpId ?? 0]?.text
  return text ? `${name} — ${text}` : name
}

/** A zone offered by ID, named by its type, with its owner when it is not the viewer's. */
function zoneLabel(zoneId: number, tables: GreTables, viewerSeatId: number): string {
  const zone = tables.zones.get(zoneId)
  const name = zone ? zoneTypeLabel(zone.type) : 'Zone'
  return zone && zone.ownerSeatId > 0 && zone.ownerSeatId !== viewerSeatId
    ? `Opponent's ${name.toLowerCase()}`
    : name
}

function selectionBounds(req: ProtoObject, weighted: boolean) {
  const minSel = Math.max(0, asNumber(req['minSel']))
  const maxSel = asNumber(req['maxSel']) || minSel
  const minWeight = asNumber(req['minWeight'])
  const maxWeight = asNumber(req['maxWeight'])
  const explicitWeight =
    weighted &&
    ((req['minWeight'] != null && minWeight !== UNBOUNDED_MIN_WEIGHT) ||
      (req['maxWeight'] != null && maxWeight !== UNBOUNDED_MAX_WEIGHT))
  // Legacy weighted costs use selection bounds as total thresholds.
  return {
    countMin: weighted && !explicitWeight ? 0 : minSel,
    countMax: weighted && !explicitWeight ? null : maxSel > 0 ? maxSel : null,
    weightMin: !weighted
      ? null
      : explicitWeight
        ? req['minWeight'] != null && minWeight !== UNBOUNDED_MIN_WEIGHT
          ? minWeight
          : null
        : minSel,
    weightMax: !weighted
      ? null
      : explicitWeight
        ? req['maxWeight'] != null && maxWeight !== UNBOUNDED_MAX_WEIGHT
          ? maxWeight
          : null
        : maxSel > 0
          ? maxSel
          : null,
  }
}
type SelectionBounds = ReturnType<typeof selectionBounds>

function selectionFacts(count: number, total: number, bounds: SelectionBounds) {
  return {
    count,
    total,
    countValid: count >= bounds.countMin && (bounds.countMax == null || count <= bounds.countMax),
    weightValid:
      (bounds.weightMin == null || total >= bounds.weightMin) &&
      (bounds.weightMax == null || total <= bounds.weightMax),
  }
}

export function selectionInstruction(
  prompt: SelectionPromptView,
  constraints?: SelectionBounds,
): string {
  const candidates = prompt.selectNCandidates
  const selected = candidates.filter((candidate) => candidate.selected)
  const weighted = candidates.some((candidate) => candidate.weight != null)
  const bounds =
    constraints ?? selectionBounds({ minSel: prompt.minSelect, maxSel: prompt.maxSelect }, weighted)
  const { count, total, countValid, weightValid } = selectionFacts(
    selected.length,
    selected.reduce((sum, candidate) => sum + (candidate.weight ?? 1), 0),
    bounds,
  )
  if (!weighted) {
    return selectionCountInstruction(count, bounds.countMin, bounds.countMax ?? 0)
  }
  const progress = `${count} selected, ${total} total.`
  if (countValid && weightValid) {
    return `${progress} Ready to submit.`
  }
  const guidance: string[] = []
  if (!countValid) {
    guidance.push(selectionCountRequirement(bounds.countMin, bounds.countMax ?? 0))
  }
  if (!weightValid) {
    const min = bounds.weightMin
    const max = bounds.weightMax
    guidance.push(
      max == null || max === UNBOUNDED_MAX_WEIGHT
        ? `Reach at least ${min} total.`
        : min == null
          ? `Reach at most ${max} total.`
          : min === max
            ? `Reach exactly ${min} total.`
            : `Reach ${min}–${max} total.`,
    )
  }
  return `${progress} ${guidance.join(' ')}`
}

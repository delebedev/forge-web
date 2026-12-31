import { PROMPT_IDS } from '@engine/generated/prompt-catalog'
import { selectionCountInstruction, selectionCountRequirement } from '@engine/state/gre-prompt-view'
import type { SelectionPromptView } from '@engine/state/gre-prompt-types'
import { selectNCandidateView } from '@engine/state/gre-candidates'
import { zoneTypeLabel } from '@engine/state/gre-labels'
import {
  AllowCancel,
  EffectCostType,
  IdType,
  OptionContext,
  SelectionContext,
  OrderingType,
  ParameterType,
  SelectionListType,
  StaticList,
  ZoneType,
  type GREToClientMessage,
  type PromptParameter,
  type SelectNReq,
} from '@engine/generated/gre'
import {
  abilitySourceGrpId,
  abilitySourceName,
  objectZoneType,
  promptCardId,
  requestSource,
  type GreTables,
} from '@engine/state/gre-tables'
import type { CardMeta } from '@engine/state/gre-view-types'
import type { PromptFamily } from './family'
import { countedInstruction, selectionWording } from './selection-copy'

/**
 * Learn's prompts: 147 offers a Lesson or a discard, 148 a Lesson alone, 149 a discard alone. The wording
 * comes from the zones of the offered cards.
 */
const LEARN_PROMPTS = new Set<number>([
  PROMPT_IDS.LEARN_LESSON_OR_DISCARD,
  PROMPT_IDS.LEARN_LESSON_ONLY,
  PROMPT_IDS.LEARN_DISCARD_ONLY,
])
const UNBOUNDED_MIN_WEIGHT = -2_147_483_648
const UNBOUNDED_MAX_WEIGHT = 2_147_483_647

function openStaticChoiceIds(staticList: number): number[] {
  if (staticList === StaticList.Colors) {
    return [1, 2, 3, 4, 5]
  }
  if (staticList === StaticList.Parities) {
    return [0, 1]
  }
  return []
}

export function selectionPrompt(
  message: GREToClientMessage,
  fixedLibraryPickDestinations = false,
): PromptFamily | null {
  const cost = message.payCostsReq?.effectCostReq
  const req = cost ? cost.costSelection : message.selectNReq
  if (!req) {
    return null
  }
  const isCost = cost != null
  const effectCostType = cost?.effectCostType ?? EffectCostType.None
  const canCancel = isCost && message.allowCancel === AllowCancel.Abort
  // Ordering simultaneous triggers: one pick at a time, each going onto the stack next.
  const triggerOrder =
    !cost &&
    req.context === SelectionContext.TriggeredAbility &&
    req.optionContext === OptionContext.Stacking &&
    req.idType === IdType.InstanceId
  // `Continue` on a single pick means that the player may pick nothing, although `minSel` stays 1.
  const mayDecline = !isCost && message.allowCancel === AllowCancel.Continue && req.minSel === 1
  const limits: SelectNReq = triggerOrder
    ? { ...req, minSel: 1, maxSel: 1 }
    : mayDecline
      ? { ...req, minSel: 0 }
      : req
  const minSel = Math.max(0, limits.minSel ?? 0)
  const maxSel = limits.maxSel || minSel
  const listType = req.listType ?? SelectionListType.None
  const staticList = req.staticList ?? StaticList.None
  const named = listType === SelectionListType.Dynamic && req.idType === IdType.PromptParameterIndex
  const zones = listType === SelectionListType.Dynamic && req.idType === IdType.ZoneInstanceId
  const outerPrompt = message.prompt?.promptId ?? 0
  const learn = LEARN_PROMPTS.has(outerPrompt)
  const parameters: PromptParameter[] = req.prompt?.parameters ?? []
  const rawIds = req.ids ?? []
  const weights = req.weights ?? []
  const weighted = rawIds.length > 0 && weights.length === rawIds.length
  const entries = rawIds
    .map((id, index) => ({
      id,
      weight: weighted ? (weights[index] ?? 0) : undefined,
    }))
    .filter(({ id }) =>
      listType === SelectionListType.Static || listType === SelectionListType.StaticSubset
        ? id >= 0
        : id > 0,
    )
  const domain =
    entries.length || listType !== SelectionListType.Static
      ? entries
      : openStaticChoiceIds(staticList).map((id) => ({ id, weight: undefined }))
  const offered = new Set(domain.map(({ id }) => id))
  const bounds = selectionBounds(limits, weighted)
  const wording = selectionWording(
    outerPrompt,
    isCost,
    limits,
    minSel,
    maxSel,
    bounds.weightMin,
    fixedLibraryPickDestinations,
  )
  const sourceId =
    outerPrompt === PROMPT_IDS.SELECT_N_LEGEND_RULE
      ? undefined
      : req.sourceId || (isCost ? promptCardId(message.prompt) : undefined)
  // Static enum IDs are values even when the same number identifies a visible object.
  const candidateListType =
    listType === SelectionListType.Static && staticList !== StaticList.None
      ? SelectionListType.StaticSubset
      : listType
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
      // A Lesson comes from the sideboard; a card in hand is discarded.
      const inHand = (id: number) => objectZoneType(id, tables) === ZoneType.Hand
      const learning = learn ? learnWording(domain.map(({ id }) => inHand(id))) : undefined

      const view: SelectionPromptView = {
        kind: 'selectN',
        ...(isCost && { payingCost: true }),
        ...(wording.outcome && { submitLabel: wording.outcome }),
        ...(wording.manaValue && { weightUnit: 'mana value' }),
        ...requestSource(sourceId, tables, cardMeta, viewerSeatId),
        interactionKey,
        message: triggerOrder
          ? 'Order your triggered abilities'
          : zones
            ? outerPrompt === PROMPT_IDS.SELECT_ZONES_TO_SEARCH
              ? 'Choose zones to search'
              : 'Choose zones'
            : learning
              ? learning.message
              : wording.message,
        minSelect: minSel,
        maxSelect: maxSel,
        canSubmit: valid(),
        canCancel,
        ...(triggerOrder && { automaticAction: 'Let the game order them' }),
        ...(zones &&
          outerPrompt === PROMPT_IDS.SELECT_ZONES_TO_SEARCH && { declineLabel: "Don't search" }),
        ...(learning && { declineLabel: learning.declineLabel }),
        selectNCandidates: domain.map(({ id, weight }) => {
          const parameter = parameters[id - 1]
          const label =
            parameter?.type === ParameterType.NonLocalizedString &&
            parameter.stringValue !== undefined
              ? parameter.stringValue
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
                  candidateListType,
                  staticList,
                  interactionKey,
                  req.idType ?? 0,
                )!
          const outcome = learn ? (inHand(id) ? 'Discard to draw' : 'Take Lesson') : undefined
          return {
            ...candidate,
            ...(weight != null && { weight }),
            ...(outcome && { outcome }),
          }
        }),
      }
      return {
        ...view,
        instruction: triggerOrder
          ? 'Choose the ability to put on the stack next. It resolves after the abilities still to be ordered.'
          : (learning?.instruction ??
            (wording.unit
              ? countedInstruction(selected.size, minSel, maxSel, wording.unit, wording.detail)
              : selectionInstruction(view, bounds, wording.manaValue))),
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
                        effectCostType,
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
                payload: {
                  selectNResp: { ids: [0], useArbitrary: OrderingType.OrderArbitraryOnce },
                },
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
  const sourceMeta = cardMeta.get(abilitySourceGrpId(ability, tables) ?? 0)
  const name = abilitySourceName(ability, tables, cardMeta) ?? 'Triggered ability'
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

function selectionBounds(
  req: Pick<SelectNReq, 'minSel' | 'maxSel' | 'minWeight' | 'maxWeight'>,
  weighted: boolean,
) {
  const minSel = Math.max(0, req.minSel ?? 0)
  const maxSel = req.maxSel || minSel
  const minWeight = req.minWeight ?? 0
  const maxWeight = req.maxWeight ?? 0
  const explicitWeight =
    weighted &&
    ((req.minWeight != null && minWeight !== UNBOUNDED_MIN_WEIGHT) ||
      (req.maxWeight != null && maxWeight !== UNBOUNDED_MAX_WEIGHT))
  // Legacy weighted costs use selection bounds as total thresholds.
  return {
    countMin: weighted && !explicitWeight ? 0 : minSel,
    countMax: weighted && !explicitWeight ? null : maxSel > 0 ? maxSel : null,
    weightMin: !weighted
      ? null
      : explicitWeight
        ? req.minWeight != null && minWeight !== UNBOUNDED_MIN_WEIGHT
          ? minWeight
          : null
        : minSel,
    weightMax: !weighted
      ? null
      : explicitWeight
        ? req.maxWeight != null && maxWeight !== UNBOUNDED_MAX_WEIGHT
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

/** What learning offers, from whether each offered card is in hand. */
function learnWording(inHand: boolean[]): {
  message: string
  declineLabel: string
  instruction?: string
} {
  if (inHand.every(Boolean)) {
    // Picked from the hand itself, where only the instruction is shown.
    return {
      message: 'Discard a card to draw a card?',
      declineLabel: "Don't discard",
      instruction: 'You may discard a card. If you do, draw a card.',
    }
  }
  return inHand.some(Boolean)
    ? { message: 'Take a Lesson, or discard a card to draw a card?', declineLabel: 'Do neither' }
    : { message: 'Take a Lesson?', declineLabel: "Don't take a Lesson" }
}

export function selectionInstruction(
  prompt: SelectionPromptView,
  constraints?: SelectionBounds,
  manaValue = false,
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
  if (manaValue && weighted) {
    const progress =
      !weightValid && bounds.weightMin != null && total < bounds.weightMin
        ? `${total} of ${bounds.weightMin} mana value selected.`
        : `${total} mana value selected.`
    const action =
      countValid && weightValid
        ? 'Exile the selected cards.'
        : 'Choose cards to exile from your graveyard.'
    const countRequirement = !countValid
      ? ` ${selectionCountRequirement(bounds.countMin, bounds.countMax ?? 0)}`
      : ''
    return `${progress} ${action}${countRequirement}`
  }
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

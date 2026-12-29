import { playerLabel } from './gre-constants'
import { abilityLead } from './ability-text'
import { castingOptionLabel, costChoiceLabel, zoneTypeLabel } from './gre-labels'
import { manaRequirementText } from './gre-labels'
import {
  objectGrpId,
  objectLabel,
  objectName,
  objectZoneType,
  presentationGrpId,
  presentationObject,
  type GreTables,
} from './gre-tables'
import {
  abilityCard,
  type AbilityMeta,
  type CardMeta,
  type CastingOptionCandidate,
  type CastingOptionSelectCandidate,
  type PlayerView,
  type ModalOptionCandidate,
  type TargetCandidate,
} from './gre-view-types'
import {
  CastingTimeOptionType,
  GameObjectType,
  ParameterType,
  SelectAction,
  ZoneType,
  type CastingTimeOptionReq,
  type ManaColor,
  type GREToClientMessage,
  type ModalOption,
  type ModalReq,
  type Target,
  type Prompt,
} from '../generated/gre'

export type OptionalActionPresentation = {
  title: string
  detail: string
  paymentCost?: string
  choiceLabels?: OptionalActionChoiceLabels
}

export type OptionalActionChoiceLabels = { accept: string; decline: string }

const CARD_MECHANIC_ZONE_TRANSFER = 22
const CARD_MECHANIC_EXPLORE = 46
const CARD_MECHANIC_MUTATE = 49
const CARD_MECHANIC_PUT_TOP_OR_BOTTOM = 52
const OPTIONAL_SHUFFLE_PROMPT = 7221
const COMMANDER_TO_COMMAND_ZONE_PROMPT = 144

export function optionalActionPresentation(
  message: GREToClientMessage,
  tables: GreTables,
  cardMeta: Map<number, CardMeta>,
): OptionalActionPresentation {
  const request = message.optionalActionMessage ?? {}
  const source = tables.objects.get(request.sourceId ?? 0)
  const card = source?.parentId ? tables.objects.get(source.parentId) : source
  const meta = cardMeta.get(presentationGrpId(card, tables))
  const sourceName = objectName(presentationObject(card, tables), cardMeta) ?? ''
  // A granted ability is described by the card that grants it, not by the card it is on.
  const abilityGrpId = source?.grpId ?? 0
  const ability =
    source?.type === GameObjectType.Ability
      ? abilityCard(abilityGrpId, meta, cardMeta)?.abilities?.[abilityGrpId]
      : undefined
  const abilityText = ability?.text
  const recipientName = (request.recipientIds ?? [])
    .filter((id) => id > 0)
    .map((id) => objectLabel(id, tables, cardMeta, 'Card'))[0]
  const subject = optionalActionSubject(recipientName || sourceName)
  const actionTypes: number[] = request.optionalActionTypes ?? []

  if (message.prompt?.promptId === COMMANDER_TO_COMMAND_ZONE_PROMPT) {
    return commanderReturnPresentation(request.recipientIds?.[0] ?? 0, recipientName, tables)
  }

  if (message.prompt?.promptId === OPTIONAL_SHUFFLE_PROMPT) {
    return {
      title: 'Shuffle the library?',
      detail: 'Accept to shuffle. Decline to keep the chosen order.',
    }
  }

  const paymentCost = nonLocalizedCostText(message.prompt)
  if (paymentCost) {
    return {
      title: `Pay ${paymentCost}?`,
      detail: 'Choose whether to pay this mana cost.',
      paymentCost,
    }
  }

  const cost = costPromptPresentation(message.prompt, tables, cardMeta)
  if (cost) {
    return {
      ...cost,
      detail:
        abilityText ||
        (sourceName
          ? `Choose whether to do this for ${sourceName}.`
          : 'Choose whether to do this.'),
    }
  }

  const fabricate = fabricatePresentation(ability?.keyword, sourceName)
  if (fabricate) {
    return fabricate
  }

  return {
    title: sourceName ? `Optional action for ${sourceName}` : 'Optional action',
    detail:
      abilityText ||
      optionalActionTypeText(actionTypes, subject) ||
      (sourceName
        ? `Choose whether to use ${sourceName}'s optional effect.`
        : 'Choose whether to continue this optional effect.'),
  }
}

type CostPrompt = { kind: 'life' | 'energy' | 'draw' | 'mill'; amount: number }

/**
 * The cost questions an optional action can ask. Where the text names no amount, the prompt's
 * second parameter carries it.
 */
const COST_PROMPTS: Record<number, CostPrompt> = {
  3003: { kind: 'life', amount: 1 },
  2233: { kind: 'life', amount: 2 },
  2248: { kind: 'life', amount: 3 },
  8167: { kind: 'life', amount: 0 },
  1151: { kind: 'energy', amount: 1 },
  1150: { kind: 'energy', amount: 2 },
  1001: { kind: 'draw', amount: 1 },
  2447: { kind: 'draw', amount: 2 },
  6356: { kind: 'draw', amount: 0 },
  8891: { kind: 'mill', amount: 1 },
  6030: { kind: 'mill', amount: 2 },
  6031: { kind: 'mill', amount: 3 },
  9114: { kind: 'mill', amount: 4 },
  14697: { kind: 'mill', amount: 0 },
}
const OPTIONAL_DISCARD_HAND_PROMPT = 8606
const OPTIONAL_SACRIFICE_PROMPT = 12211

/**
 * An optional action asked by what accepting it costs, such as Gix's "Pay 1 life?". Null for a
 * prompt that is not a cost question, or one whose amount is missing.
 */
function costPromptPresentation(
  prompt: Prompt | undefined,
  tables: GreTables,
  cardMeta: Map<number, CardMeta>,
): Omit<OptionalActionPresentation, 'detail'> | null {
  const promptId = prompt?.promptId ?? 0
  const second = prompt?.parameters?.[1]?.numberValue ?? 0
  if (promptId === OPTIONAL_DISCARD_HAND_PROMPT) {
    return {
      title: 'Discard your hand?',
      choiceLabels: { accept: 'Discard hand', decline: 'Keep hand' },
    }
  }
  if (promptId === OPTIONAL_SACRIFICE_PROMPT) {
    const name = second > 0 ? objectLabel(second, tables, cardMeta, '') : ''
    return name
      ? {
          title: `Sacrifice ${name}?`,
          choiceLabels: { accept: 'Sacrifice', decline: 'Don’t sacrifice' },
        }
      : null
  }
  const cost = COST_PROMPTS[promptId]
  const amount = cost?.amount || second
  if (!cost || amount < 1) {
    return null
  }
  const cards = amount === 1 ? 'a card' : `${amount} cards`
  switch (cost.kind) {
    case 'life':
      return {
        title: `Pay ${amount} life?`,
        choiceLabels: { accept: `Pay ${amount} life`, decline: 'Don’t pay' },
      }
    case 'energy':
      return {
        title: `Pay ${amount} energy?`,
        choiceLabels: { accept: `Pay ${amount} energy`, decline: 'Don’t pay' },
      }
    case 'draw':
      return {
        title: `Draw ${cards}?`,
        choiceLabels: { accept: 'Draw', decline: 'Don’t draw' },
      }
    case 'mill':
      return {
        title: `Mill ${cards}?`,
        choiceLabels: { accept: 'Mill', decline: 'Don’t mill' },
      }
  }
}

/**
 * Fabricate's optional action accepts the +1/+1 counters; declining creates the Servos.
 */
function fabricatePresentation(
  keyword: string | null | undefined,
  sourceName: string,
): OptionalActionPresentation | null {
  const amount = Number(/^Fabricate (\d+)$/.exec(keyword ?? '')?.[1] ?? 0)
  if (amount < 1) {
    return null
  }
  const subject = sourceName || 'this creature'
  const counters = amount === 1 ? 'a +1/+1 counter' : `${amount} +1/+1 counters`
  const servos = amount === 1 ? 'a 1/1 Servo' : `${amount} 1/1 Servos`
  return {
    title: sourceName ? `Fabricate ${amount} for ${sourceName}` : `Fabricate ${amount}`,
    detail: `Put ${counters} on ${subject}, or create ${servos}.`,
    choiceLabels: {
      accept: amount === 1 ? '+1/+1 counter' : `${amount} +1/+1 counters`,
      decline: amount === 1 ? 'Servo' : `${amount} Servos`,
    },
  }
}

/**
 * The command-zone choice names the commander it would move; declining leaves the commander in
 * the zone that shows it while the request is open.
 */
function commanderReturnPresentation(
  recipientId: number,
  recipientName: string | undefined,
  tables: GreTables,
): OptionalActionPresentation {
  const commander = recipientName && recipientName !== 'Card' ? recipientName : 'your commander'
  const zoneType = objectZoneType(recipientId, tables)
  const current = COMMANDER_RETURN_ZONES[zoneType]
  return {
    title: `Put ${commander} into the command zone?`,
    detail: `Accept to put ${commander} into the command zone. Decline to leave it ${current ? `in ${current}` : 'where it is'}.`,
    choiceLabels: {
      accept: 'Command zone',
      decline: current ? `Leave in ${zoneTypeLabel(zoneType).toLowerCase()}` : 'Leave it',
    },
  }
}

/** Where a declined commander stays, as prose. */
const COMMANDER_RETURN_ZONES: Partial<Record<number, string>> = {
  [ZoneType.Graveyard]: 'the graveyard',
  [ZoneType.Exile]: 'exile',
  [ZoneType.Hand]: "its owner's hand",
  [ZoneType.Library]: "its owner's library",
}

function optionalActionTypeText(actionTypes: number[], subject: string): string {
  if (actionTypes.includes(CARD_MECHANIC_ZONE_TRANSFER)) {
    return `Choose whether to move ${subject}.`
  }
  if (actionTypes.includes(CARD_MECHANIC_EXPLORE)) {
    return `Choose whether ${subject} explores.`
  }
  if (actionTypes.includes(CARD_MECHANIC_MUTATE)) {
    return `Choose whether to mutate ${subject}.`
  }
  if (actionTypes.includes(CARD_MECHANIC_PUT_TOP_OR_BOTTOM)) {
    return `Choose whether to put ${subject} on top or bottom.`
  }
  return ''
}

function optionalActionSubject(label: string): string {
  if (!label || label === 'Card') {
    return 'this card'
  }
  if (label === 'Ability') {
    return 'this ability'
  }
  return label
}

export function targetCandidateView(
  value: Target,
  targetIdx: number,
  tables: GreTables,
  cardMeta: Map<number, CardMeta>,
  viewerSeatId = 1,
): TargetCandidate | null {
  const targetInstanceId = value.targetInstanceId ?? 0
  if (targetInstanceId <= 0) {
    return null
  }
  const grpId = objectGrpId(targetInstanceId, tables)
  const player = tables.players.get(targetInstanceId)
  return {
    targetInstanceId,
    ...(player ? { isPlayer: true } : {}),
    targetIdx,
    ...(value.highlight != null ? { highlight: value.highlight } : {}),
    legalAction: value.legalAction ?? 0,
    grpId,
    name: player
      ? playerLabel(targetInstanceId, viewerSeatId, tables.players.size)
      : objectLabel(targetInstanceId, tables, cardMeta, 'Card'),
    selected: value.legalAction === SelectAction.Unselect,
  }
}

export function castingOptionCandidateView(
  value: CastingTimeOptionReq,
  tables: GreTables,
  cardMeta: Map<number, CardMeta>,
  selectedModalGrpIds: number[] = [],
  selectedManaColors = new Map<number, ManaColor>(),
  interactionKey = 0,
): CastingOptionCandidate | null {
  const ctoId = value.ctoId ?? 0
  const optionType = value.castingTimeOptionType ?? 0
  const grpId = value.grpId ?? 0
  const modalReq = value.modalReq
  const abilityGrpId = modalReq?.abilityGrpId ?? 0
  const minSelect = Math.max(0, modalReq?.minSel ?? 0)
  const maxSelect = modalReq ? modalReq.maxSel || minSelect : 0
  const { own, describe } = castingOptionAbility(value, tables, cardMeta)
  // A spell's option carries its card grpId, a trigger's its ability grpId; only an ability id
  // may be described by another card.
  const ability = grpId > 0 && grpId === abilityGrpId ? describe(grpId) : own(grpId)
  const offeredModalOptions = modalReq?.modalOptions ?? []
  const projectedModalOptions = modalReq
    ? [
        ...offeredModalOptions.map((option, index) =>
          modalOptionCandidate(option, index, describe, selectedModalGrpIds, true),
        ),
        ...(modalReq.excludedOptions ?? []).map((option, index) =>
          modalOptionCandidate(option, index, describe, selectedModalGrpIds, false),
        ),
      ].filter((option): option is ModalOptionCandidate => option != null)
    : []
  const availableGrpIds = new Set(
    projectedModalOptions.filter((option) => option.available).map((option) => option.grpId),
  )
  const selectedGrpIds = selectedModalGrpIds.filter((grpId) => availableGrpIds.has(grpId))
  const repeatsAllowed = modalReq?.repeatedSelectAllowed === true
  const weighted = modalReq?.isWeighted === true
  const spent = modeSelectionSpend(modalReq, selectedGrpIds)
  const fits = (grpId: number) =>
    maxSelect <= 0 || modeSelectionSpend(modalReq, [...selectedGrpIds, grpId]) <= maxSelect
  const modalOptions = projectedModalOptions.map((option) => ({
    ...option,
    selectable:
      option.available &&
      (repeatsAllowed
        ? fits(option.grpId) &&
          modeSelectionAllowed(modalReq, [...selectedGrpIds, option.grpId], true)
        : option.selected ||
          (fits(option.grpId) &&
            modeSelectionAllowed(modalReq, [...selectedGrpIds, option.grpId], maxSelect > 1))),
  }))
  return {
    interactionKey,
    ctoId,
    optionType,
    grpId,
    abilityGrpId,
    minSelect,
    maxSelect,
    repeatsAllowed,
    weighted,
    spent,
    selectionPayable:
      selectedGrpIds.length >= minSelect &&
      spent <= maxSelect &&
      modeSelectionAllowed(modalReq, selectedGrpIds),
    label:
      optionalCostText(value, optionType) ||
      (modalReq ? abilityLead(ability?.text ?? '') : ability?.text) ||
      castingOptionLabel(optionType),
    manaColors: castingManaColors(value),
    selectedManaColor: selectedManaColors.get(ctoId) ?? null,
    modalOptions,
    selectNOptions: castingOptionSelectCandidates(value),
  }
}

function optionalCostText(value: CastingTimeOptionReq, optionType: number): string {
  if (
    optionType !== CastingTimeOptionType.Kicker &&
    optionType !== CastingTimeOptionType.AdditionalCost &&
    optionType !== CastingTimeOptionType.OptionalCost
  ) {
    return ''
  }
  return nonLocalizedCostText(value.prompt)
}

function nonLocalizedCostText(prompt: Prompt | undefined): string {
  const parameter = prompt?.parameters?.find(
    (entry) => entry.parameterName === 'Cost' && entry.type === ParameterType.NonLocalizedString,
  )
  return parameter?.stringValue?.trim() ?? ''
}

export function castingManaColors(value: CastingTimeOptionReq): ManaColor[] {
  return value.selectManaTypeReq?.manaColors ?? []
}

export function emptyPlayer(seatId: number): PlayerView {
  return {
    seatId,
    teamId: seatId,
    lifeTotal: 0,
    startingLifeTotal: 0,
    handCount: 0,
    libraryCount: 0,
    graveyardCount: 0,
    exileCount: 0,
    isViewer: true,
    hasPriority: false,
    isActive: false,
  }
}

function castingOptionSelectCandidates(
  value: CastingTimeOptionReq,
): CastingOptionSelectCandidate[] {
  const selectNReq = value.selectNReq
  if (!selectNReq) {
    return []
  }
  const parameters = selectNReq.prompt?.parameters ?? []
  return (selectNReq.ids ?? []).flatMap((id, index) => {
    if (id <= 0) {
      return []
    }
    const parameter = parameters[index]
    const text =
      parameter?.type === ParameterType.NonLocalizedString
        ? (parameter.stringValue?.trim() ?? '')
        : ''
    return [
      {
        id,
        label:
          text ||
          costChoiceLabel(
            parameter?.type === ParameterType.PromptId ? (parameter.promptId ?? 0) : 0,
          ),
      },
    ]
  })
}

function modalOptionCandidate(
  value: ModalOption,
  index: number,
  describe: (grpId: number) => AbilityMeta | undefined,
  selectedModalGrpIds: number[],
  available: boolean,
): ModalOptionCandidate | null {
  const grpId = value.grpId ?? 0
  if (grpId <= 0) {
    return null
  }
  const ability = describe(grpId)
  return {
    index,
    grpId,
    label: ability?.text ?? (available ? fallbackModalLabel(index) : 'Unavailable choice'),
    ...(ability?.text && { rulesText: ability.text }),
    additionalCost: modalAdditionalCost(value),
    available,
    selectable: available,
    selected: available && selectedModalGrpIds.includes(grpId),
    ...((value.weight ?? 0) > 0 ? { weight: value.weight } : {}),
    selectedCount: available
      ? selectedModalGrpIds.filter((selectedGrpId) => selectedGrpId === grpId).length
      : 0,
  }
}

/**
 * Budget a mode selection spends against `maxSel`: on a weighted request
 * (`isWeighted`, such as a season's paw points) the summed `weight` of the
 * chosen modes, otherwise their number.
 */
export function modeSelectionSpend(
  modalReq: ModalReq | undefined,
  selectedGrpIds: number[],
): number {
  if (modalReq?.isWeighted !== true) {
    return selectedGrpIds.length
  }
  const weights = new Map(
    (modalReq.modalOptions ?? []).map((option) => [option.grpId ?? 0, option.weight ?? 0] as const),
  )
  return selectedGrpIds.reduce((sum, grpId) => sum + (weights.get(grpId) ?? 0), 0)
}

export function modeSelectionAllowed(
  modalReq: ModalReq | undefined,
  selectedGrpIds: number[],
  partial = false,
): boolean {
  if (!modalReq) {
    return true
  }
  const solutions = (modalReq.modeCostSolutions ?? [])
    .map((solution) => (solution.modeGrpIds ?? []).filter((grpId) => grpId > 0))
    .filter((grpIds) => grpIds.length > 0)
  if (solutions.length === 0 || selectedGrpIds.length === 0) {
    return true
  }
  return solutions.some((grpIds) => {
    const remaining = [...grpIds]
    const containsSelection = selectedGrpIds.every((id) => {
      const index = remaining.indexOf(id)
      if (index < 0) {
        return false
      }
      remaining.splice(index, 1)
      return true
    })
    return containsSelection && (partial || remaining.length === 0)
  })
}

function modalAdditionalCost(value: ModalOption): string | null {
  const costs = value.modeCost ?? []
  if (costs.length === 0) {
    return null
  }
  const text = costs
    .map((cost) => (cost.manaCost ? manaRequirementText(cost.manaCost) : ''))
    .join('')
  return text || 'Additional cost required'
}

function castingOptionAbility(
  value: CastingTimeOptionReq,
  tables: GreTables,
  cardMeta: Map<number, CardMeta>,
): {
  own: (grpId: number) => AbilityMeta | undefined
  describe: (grpId: number) => AbilityMeta | undefined
} {
  const object = tables.objects.get(value.affectedId ?? 0)
  const cardObject = object?.parentId ? tables.objects.get(object.parentId) : object
  const card = cardMeta.get(presentationGrpId(cardObject, tables))
  const own = (grpId: number) => card?.abilities?.[grpId]
  if (!value.modalReq) {
    return { own, describe: own }
  }
  // A copy that keeps its own name carries the copied card's modal abilities: the card that
  // prints a mode describes it, and the text names the copy, not the card it copies.
  const describe = (grpId: number) => {
    const printer = abilityCard(grpId, card, cardMeta)
    const ability = printer?.abilities?.[grpId]
    return ability && printer !== card && printer?.name && card?.name
      ? { ...ability, text: ability.text.replaceAll(printer.name, card.name) }
      : ability
  }
  return { own, describe }
}

function fallbackModalLabel(index: number): string {
  return ['First choice', 'Second choice', 'Third choice'][index] ?? `Choice ${index + 1}`
}

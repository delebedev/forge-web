import type { CastingPromptView } from '@engine/state/gre-prompt-types'
import {
  AllowCancel,
  CastingTimeOptionType,
  GameObjectType,
  ParameterType,
  ZoneType,
  type CastingTimeOptionReq,
  type CastingTimeOptionsResp,
  type GREToClientMessage,
  type ManaColor,
} from '@engine/generated/gre'
import type {
  CardMeta,
  CastingOptionCandidate,
  ModalOptionCandidate,
} from '@engine/state/gre-view-types'
import {
  abilitySourceName,
  objectName,
  presentationObject,
  type GreTables,
} from '@engine/state/gre-tables'
import {
  castingManaColors,
  castingOptionCandidateView,
  modeSelectionAllowed,
  modeSelectionSpend,
} from '@engine/state/gre-view'
import type { PromptFamily, PromptResponse } from './family'
import { optionalCastEffects } from './optional-cast-effects'

export function castingPrompt(message: GREToClientMessage): PromptFamily | null {
  const req = message.castingTimeOptionsReq
  if (!req) {
    return null
  }
  const options = req.castingTimeOptionReq ?? []
  const isVote = (message.prompt?.parameters ?? []).some(
    (parameter) =>
      parameter.parameterName === 'choiceKind' &&
      parameter.type === ParameterType.NonLocalizedString &&
      parameter.stringValue === 'vote',
  )
  const canCancel = !isVote && message.allowCancel === AllowCancel.Abort
  let selectedModes: number[] = []
  const selectedMana = new Map<number, ManaColor>()
  const modalReq = (raw: CastingTimeOptionReq) => raw.modalReq ?? null
  const selectIds = (raw: CastingTimeOptionReq) => raw.selectNReq?.ids ?? []
  const response = (value: CastingTimeOptionsResp): PromptResponse => ({
    type: 'CastingTimeOptionsResp_097b',
    payload: { castingTimeOptionsResp: value },
  })
  return {
    kind: 'castingOptions',
    project(context, interactionKey) {
      const { tables, cardMeta } = context
      const effects = isVote
        ? undefined
        : optionalCastEffects(options, tables, cardMeta, context.viewerSeatId)

      const castingOptions = options.flatMap((raw) => {
        const candidate = castingOptionCandidateView(
          raw,
          tables,
          cardMeta,
          selectedModes,
          selectedMana,
          interactionKey,
        )
        const effect = effects?.get(raw)
        return candidate ? [{ ...candidate, ...(effect && { effect }) }] : []
      })
      const spell = isVote ? undefined : spellOffTable(options, tables, cardMeta)
      const modeSourceId = options.find((option) => option.modalReq)?.affectedId
      const view: CastingPromptView = {
        ...(modeSourceId && { modeSourceId }),
        kind: 'castingOptions',
        interactionKey,
        message:
          (!isVote && modeChoiceHeading(castingOptions, options, tables, cardMeta)) ||
          (spell ? `Choose how to cast ${spell.name}` : 'CastingTimeOptionsReq'),
        isVote,
        canCancel,
        castingOptions,
        ...(spell ? { source: spell } : {}),
      }
      return { ...view, instruction: castingInstruction({ ...view, waiting: context.waiting }) }
    },
    bind(view, scope) {
      if (view.kind !== 'castingOptions') {
        return null
      }
      const match = (option: CastingOptionCandidate) =>
        option.interactionKey === view.interactionKey
          ? options.find((raw) => {
              const modal = modalReq(raw)
              return (
                (raw.ctoId ?? 0) === option.ctoId &&
                (raw.castingTimeOptionType ?? 0) === option.optionType &&
                (raw.grpId ?? 0) === option.grpId &&
                (modal?.abilityGrpId ?? 0) === option.abilityGrpId &&
                (modal ? Math.max(0, modal.minSel ?? 0) : 0) === option.minSelect &&
                (modal ? modal.maxSel || option.minSelect : 0) === option.maxSelect
              )
            })
          : undefined
      const matchMode = (raw: CastingTimeOptionReq, modal: ModalOptionCandidate) => {
        const offered = modalReq(raw)?.modalOptions?.[modal.index]
        return modal.available && offered != null && (offered.grpId ?? 0) === modal.grpId
      }
      const modeResponse = (option: CastingOptionCandidate, grpIds: number[]) =>
        response({
          castingTimeOptionResp: {
            ctoId: option.ctoId,
            castingTimeOptionType: option.optionType,
            chooseModalResp: { grpIds },
          },
        })
      const adjust = (option: CastingOptionCandidate, modal: ModalOptionCandidate, delta: number) =>
        scope?.edit(() => {
          const raw = match(option)
          const request = raw && modalReq(raw)
          if (
            !raw ||
            !request ||
            option.maxSelect <= 1 ||
            !matchMode(raw, modal) ||
            (delta !== -1 && delta !== 1)
          ) {
            return false
          }
          const selected = [...selectedModes]
          if (delta < 0) {
            const index = selected.lastIndexOf(modal.grpId)
            if (index < 0) {
              return false
            }
            selected.splice(index, 1)
          } else {
            if (
              modeSelectionSpend(request, [...selected, modal.grpId]) > option.maxSelect ||
              (request.repeatedSelectAllowed !== true && selected.includes(modal.grpId))
            ) {
              return false
            }
            selected.push(modal.grpId)
          }
          if (!modeSelectionAllowed(request, selected, true)) {
            return false
          }
          selectedModes = selected
          return true
        }) ?? false
      return {
        kind: 'castingOptions',
        view,
        controls: scope && {
          chooseCastingOption: (option) =>
            scope.submit(() => {
              const raw = match(option)
              return raw &&
                !modalReq(raw) &&
                !selectIds(raw).length &&
                !castingManaColors(raw).length
                ? response({ castingTimeOptionResp: { ctoId: option.ctoId } })
                : null
            }),
          chooseCastingOptionSelect: (option, choice) =>
            scope.submit(() => {
              const raw = match(option)
              return raw && selectIds(raw).includes(choice.id)
                ? response({
                    castingTimeOptionResp: {
                      ctoId: option.ctoId,
                      selectNResp: { ids: [choice.id] },
                    },
                  })
                : null
            }),
          selectManaType: (option, color) =>
            scope.edit(() => {
              const raw = match(option)
              if (
                !raw ||
                !castingManaColors(raw).includes(color) ||
                selectedMana.get(option.ctoId) === color
              ) {
                return false
              }
              selectedMana.set(option.ctoId, color)
              return true
            }),
          submitManaTypes: () =>
            scope.submit(() => {
              if (
                !options.length ||
                options.some(
                  (raw) => !castingManaColors(raw).includes(selectedMana.get(raw.ctoId ?? 0)!),
                )
              ) {
                return null
              }
              return response({
                castingTimeOptionResps: options.map((raw) => ({
                  ctoId: raw.ctoId ?? 0,
                  castingTimeOptionType: raw.castingTimeOptionType ?? 0,
                  selectManaTypeResp: { manaColor: selectedMana.get(raw.ctoId ?? 0) },
                })),
              })
            }),
          chooseModalOption: (option, modal) =>
            scope.submit(() => {
              const raw = match(option)
              const request = raw && modalReq(raw)
              return raw &&
                request &&
                option.maxSelect <= 1 &&
                option.minSelect <= 1 &&
                matchMode(raw, modal) &&
                modeSelectionAllowed(request, [modal.grpId])
                ? modeResponse(option, [modal.grpId])
                : null
            }),
          adjustModalOption: adjust,
          toggleModalOption: (option, modal) =>
            adjust(option, modal, selectedModes.includes(modal.grpId) ? -1 : 1),
          submitModalOptions: (option) =>
            scope.submit(() => {
              const raw = match(option)
              const request = raw && modalReq(raw)
              if (!request || (option.maxSelect <= 1 && option.minSelect > 0)) {
                return null
              }
              const offered = new Set((request.modalOptions ?? []).map((modal) => modal.grpId ?? 0))
              if (
                selectedModes.some((id) => !offered.has(id)) ||
                selectedModes.length < option.minSelect ||
                modeSelectionSpend(request, selectedModes) > option.maxSelect ||
                !modeSelectionAllowed(request, selectedModes)
              ) {
                return null
              }
              return modeResponse(option, [...selectedModes])
            }),
          cancel: () => scope.cancel(() => canCancel),
        },
      }
    },
  }
}

/** A mode choice is the request's only row; nothing else about casting is being chosen. */
function modeChoice(options: readonly CastingOptionCandidate[]): CastingOptionCandidate | null {
  const rows = options.filter((option) => option.optionType !== CastingTimeOptionType.Done)
  return rows.length === 1 && rows[0]!.optionType === CastingTimeOptionType.Modal ? rows[0]! : null
}

/** Rows only a spell being cast has. */
const SPELL_COSTS = new Set<number>([
  CastingTimeOptionType.Kicker,
  CastingTimeOptionType.AdditionalCost,
  CastingTimeOptionType.OptionalCost,
  CastingTimeOptionType.ChooseOrCost,
])

/**
 * The spell whose costs are chosen while it waits outside the hand and the stack, such as a card
 * cascade exiled: the table does not show it, so the prompt names it and shows its card. An
 * activation's mana choice names no card.
 */
function spellOffTable(
  options: readonly CastingTimeOptionReq[],
  tables: GreTables,
  cardMeta: ReadonlyMap<number, CardMeta>,
): { instanceId: number; name: string } | undefined {
  const instanceId =
    options.find((raw) => raw.affectedId && SPELL_COSTS.has(raw.castingTimeOptionType ?? 0))
      ?.affectedId ?? 0
  const object = tables.objects.get(instanceId)
  const zone = tables.zones.get(object?.zoneId ?? 0)?.type
  const name = objectName(presentationObject(object, tables), cardMeta)
  return object &&
    object.type !== GameObjectType.Ability &&
    name &&
    zone != null &&
    zone !== ZoneType.Hand &&
    zone !== ZoneType.Stack
    ? { instanceId, name }
    : undefined
}

/** Names the spell, or the card whose triggered or activated ability chooses its mode. */
function modeChoiceHeading(
  candidates: readonly CastingOptionCandidate[],
  options: readonly CastingTimeOptionReq[],
  tables: GreTables,
  cardMeta: ReadonlyMap<number, CardMeta>,
): string {
  const option = modeChoice(candidates)
  if (!option) {
    return ''
  }
  const affected = tables.objects.get(
    options.find((raw) => (raw.ctoId ?? 0) === option.ctoId)?.affectedId ?? 0,
  )
  const ability = affected?.type === GameObjectType.Ability
  const name = ability
    ? abilitySourceName(affected, tables, cardMeta)
    : objectName(presentationObject(affected, tables), cardMeta)
  const choose = option.maxSelect > 1 ? 'Choose modes' : 'Choose a mode'
  return name ? `${choose} for ${ability ? `${name}'s ability` : name}` : choose
}

export function castingInstruction(prompt: CastingPromptView): string {
  if (prompt.kind === 'castingOptions' && prompt.isVote) {
    return prompt.waiting ? 'Submitting your vote…' : 'Choose an option to cast your vote.'
  }
  if (prompt.waiting) {
    return 'Submitting your choice…'
  }
  const options = prompt.castingOptions ?? []
  const mode = modeChoice(options)
  if (mode) {
    return mode.maxSelect > 1
      ? 'Choose modes, then submit.'
      : mode.minSelect === 0
        ? 'Choose a mode, or none.'
        : 'Choose a mode.'
  }
  return options.some((option) => option.manaColors.length > 0)
    ? 'Choose one payment for each mana symbol.'
    : 'Choose a casting option.'
}

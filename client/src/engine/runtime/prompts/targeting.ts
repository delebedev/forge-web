import type { TargetPromptView } from '@engine/state/gre-prompt-types'
import {
  AllowCancel,
  GameObjectType,
  SelectAction,
  type GREToClientMessage,
} from '@engine/generated/gre'
import { abilityLead, distributedUnit } from '@engine/state/ability-text'
import { abilityCard } from '@engine/state/gre-view-types'
import { objectLabel, objectIsPhasedOut, presentationGrpId } from '@engine/state/gre-tables'
import { targetCandidateView } from '@engine/state/gre-view'
import type { PromptContext, PromptFamily, PromptResponse } from './family'

export function targetingPrompt(message: GREToClientMessage): PromptFamily | null {
  const req = message.selectTargetsReq
  if (!req) {
    return null
  }
  const groups = req.targets ?? []
  const candidates = ({ tables, cardMeta, viewerSeatId }: PromptContext) =>
    groups.flatMap((group) =>
      (group.targets ?? []).flatMap((target) => {
        const candidate = targetCandidateView(
          target,
          group.targetIdx ?? 0,
          tables,
          cardMeta,
          viewerSeatId,
        )
        return candidate ? [candidate] : []
      }),
    )
  const canSubmit = (context: PromptContext) =>
    groups.length > 0 &&
    groups.every((group) => {
      const selected = group.selectedTargets ?? 0
      return selected >= (group.minTargets ?? 0) && selected <= (group.maxTargets ?? 0)
    }) &&
    !candidates(context).some(
      (candidate) =>
        candidate.selected && objectIsPhasedOut(candidate.targetInstanceId, context.tables),
    )
  const completion = (context: PromptContext): PromptResponse | null =>
    canSubmit(context) ? { type: 'SubmitTargetsReq', payload: {} } : null
  const canCancel = message.allowCancel === AllowCancel.Abort
  const sourceId = req.sourceId ?? 0
  const effectIds = Array.from(
    new Set(groups.map((group) => group.targetingAbilityGrpId || req.abilityGrpId || 0)),
  )
  const targetingAbilityGrpIds = Array.from(
    new Set(
      [req.abilityGrpId ?? 0, ...groups.map((group) => group.targetingAbilityGrpId ?? 0)].filter(
        (id) => id > 0,
      ),
    ),
  )
  return {
    kind: 'targets',
    continuation: {
      key: JSON.stringify([
        sourceId,
        req.abilityGrpId ?? 0,
        groups.map((group) => [group.targetIdx ?? 0, group.prompt?.promptId ?? 0]),
      ]),
      automaticResponse(context) {
        // A single required target can finish on its echo. Leave a set of
        // targets open for review, even when every slot has to be filled.
        const [only] = groups
        return groups.length === 1 &&
          only?.minTargets === 1 &&
          only.maxTargets === 1 &&
          only.selectedTargets === 1
          ? completion(context)
          : null
      },
    },
    project(context, interactionKey) {
      const offered = candidates(context)
      const activeEffect =
        effectIds.length === 1 ? targetEffectText(context, sourceId, effectIds[0]!) : ''
      const abilityText = promptAbilityText(context, sourceId, targetingAbilityGrpIds)
      const distributes = distributedUnit(abilityText)

      const view: TargetPromptView = {
        kind: 'targets',
        interactionKey,
        message:
          context.waitingFor === 'cancellation'
            ? 'Cancelling action…'
            : context.waitingFor
              ? 'Confirming target…'
              : `Select target (${offered.length})`,
        ...(targetingAbilityGrpIds.length ? { targetingAbilityGrpIds } : {}),
        ...(abilityText ? { abilityText } : {}),
        ...(activeEffect ? { activeEffect } : {}),
        ...(distributes ? { distributes } : {}),
        candidates: offered.filter(
          (candidate) => !objectIsPhasedOut(candidate.targetInstanceId, context.tables),
        ),
        source:
          sourceId > 0
            ? {
                instanceId: sourceId,
                name: objectLabel(
                  context.tables.objects.get(sourceId)?.parentId || sourceId,
                  context.tables,
                  context.cardMeta,
                ),
              }
            : undefined,
        targetGroups: groups.map((group) => ({
          index: group.targetIdx ?? 0,
          min: group.minTargets ?? 0,
          max: group.maxTargets ?? 0,
          selected: group.selectedTargets ?? 0,
        })),
        canSubmit: canSubmit(context),
        canCancel,
      }
      return { ...view, instruction: targetingInstruction({ ...view, waiting: context.waiting }) }
    },
    bind(view, scope) {
      if (view.kind !== 'targets') {
        return null
      }
      return {
        kind: 'targets',
        view,
        controls: scope && {
          choose: (candidate) =>
            scope.continue(() => {
              if (objectIsPhasedOut(candidate.targetInstanceId, scope.context().tables)) {
                return null
              }
              const group = groups.find((group) => (group.targetIdx ?? 0) === candidate.targetIdx)
              const target =
                group &&
                (group.targets ?? []).find(
                  (target) =>
                    (target.targetInstanceId ?? 0) === candidate.targetInstanceId &&
                    (target.legalAction ?? 0) === candidate.legalAction,
                )
              if (!group || !target) {
                return null
              }
              return {
                type: 'SelectTargetsResp_097b',
                payload: {
                  selectTargetsResp: {
                    target: {
                      ...group,
                      selectedTargets: Math.max(
                        0,
                        (group.selectedTargets ?? 0) +
                          (target.legalAction === SelectAction.Unselect ? -1 : 1),
                      ),
                      targets: [target],
                    },
                  },
                },
              }
            }, 'request'),
          submit: () => scope.continue(() => completion(scope.context()), 'confirmation'),
          cancel: () => scope.cancel(() => canCancel),
        },
      }
    },
  }
}

/** A spell's target clause can be only one part of what it does. Only a named mode replaces it. */
function targetEffectText(context: PromptContext, sourceId: number, grpId: number): string {
  const ability = promptAbility(context, sourceId, [grpId])
  const source = context.tables.objects.get(sourceId)
  if (!source || !ability || ability.modalChildGrpIds?.length) {
    return ''
  }
  if (source.type !== GameObjectType.Ability) {
    const meta = context.cardMeta.get(presentationGrpId(source, context.tables))
    const chosenMode = Object.values(meta?.abilities ?? {}).some((row) =>
      row.modalChildGrpIds?.includes(grpId),
    )
    if (!chosenMode) {
      return ''
    }
  }
  return abilityLead(ability.text)
}

/** A zero ID lets the source ability provide the catalog row when the request has no ID. */
function promptAbility({ tables, cardMeta }: PromptContext, sourceId: number, grpIds: number[]) {
  const source = tables.objects.get(sourceId)
  const card = source?.parentId ? tables.objects.get(source.parentId) : source
  const meta = cardMeta.get(presentationGrpId(card, tables))
  const sourceGrpId = source?.type === GameObjectType.Ability ? (source.grpId ?? 0) : 0
  return grpIds
    .map((grpId) => grpId || sourceGrpId)
    .map((id) => abilityCard(id, meta, cardMeta)?.abilities?.[id])
    .find((ability) => ability?.text)
}

export function promptAbilityText(
  context: PromptContext,
  sourceId: number,
  grpIds: number[] = [],
): string {
  const text = promptAbility(context, sourceId, [...grpIds, 0])?.text
  return text ? abilityLead(text) : ''
}

type TargetGroup = NonNullable<TargetPromptView['targetGroups']>[number]

/** "2 of up to 4 targets chosen", from the counts the request carries. */
export function targetGroupCountText({ min, max, selected }: TargetGroup): string {
  const bound = min === max ? max : min === 0 ? 'up to ' + max : min + '–' + max
  return `${selected} of ${bound} ${max === 1 ? 'target' : 'targets'} chosen`
}

export function targetCountText(groups: TargetGroup[]): string {
  return groups.map(targetGroupCountText).join(' · ')
}

/** Submitting now would choose no target at all, which the request allows. */
export function submitsNoTargets(prompt: TargetPromptView): boolean {
  const groups = prompt.targetGroups ?? []
  return (
    !!prompt.canSubmit &&
    groups.some((group) => group.max > 0) &&
    groups.every((group) => group.selected === 0)
  )
}

/** Every offered target is a player, so the prompt can ask for a player by name. */
export function targetsOnlyPlayers(prompt: TargetPromptView): boolean {
  const candidates = prompt.candidates ?? []
  return candidates.length > 0 && candidates.every((candidate) => candidate.isPlayer)
}

export function targetingInstruction(prompt: TargetPromptView): string {
  if (prompt.waiting) {
    return 'Waiting for the game to confirm your target.'
  }
  const selected = (prompt.candidates ?? []).filter((candidate) => candidate.selected).length
  return `${selected} selected. ${targetsOnlyPlayers(prompt) ? 'Choose a player' : 'Choose or remove legal targets'}${prompt.canSubmit ? ', then submit.' : '.'}`
}

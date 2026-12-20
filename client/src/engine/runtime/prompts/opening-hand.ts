/**
 * Owns the opening-hand checklist: every offered action starts selected and the
 * player deselects what they do not use. Done takes the selected actions and,
 * through Pass, declines the rest in one response.
 */
import type { OpeningHandPromptView } from '@engine/state/gre-prompt-types'
import { objectLabel } from '@engine/state/gre-tables'
import { ActionType, type Action, type GREToClientMessage } from '@engine/generated/gre'
import type { PromptContext, PromptFamily } from './family'

/** An actions request listing opening-hand actions is asked before the first turn, never as priority. */
export function isOpeningHandRequest(message: GREToClientMessage): boolean {
  return (message.actionsAvailableReq?.actions ?? []).some(
    (action) => action.actionType === ActionType.OpeningHandAction,
  )
}

export function openingHandPrompt(message: GREToClientMessage): PromptFamily | null {
  if (!isOpeningHandRequest(message)) {
    return null
  }
  const all = message.actionsAvailableReq?.actions ?? []
  const offered = all.filter((action) => action.actionType === ActionType.OpeningHandAction)
  const pass: Action = all.find((action) => action.actionType === ActionType.Pass) ?? {
    actionType: ActionType.Pass,
  }
  const selected = new Set(offered.map((_, index) => index))
  function project(context: PromptContext, interactionKey: number): OpeningHandPromptView {
    const view: OpeningHandPromptView = {
      kind: 'openingHand',
      interactionKey,
      message: 'Opening hand actions',
      openingHandActions: offered.map((action, index) => {
        const instanceId = action.instanceId ?? 0
        const grpId = action.grpId ?? 0
        const abilityGrpId = action.abilityGrpId ?? 0
        return {
          index,
          instanceId,
          grpId,
          abilityGrpId,
          name: objectLabel(instanceId, context.tables, context.cardMeta, 'Card'),
          abilityText: context.cardMeta.get(grpId)?.abilities?.[abilityGrpId]?.text ?? '',
          selected: selected.has(index),
        }
      }),
      canSubmit: true,
    }
    return { ...view, instruction: openingHandInstruction(view) }
  }
  return {
    kind: 'openingHand',
    project,
    bind(view, scope) {
      if (view.kind !== 'openingHand') {
        return null
      }
      return {
        kind: 'openingHand',
        view,
        controls: scope && {
          toggle: (index) =>
            scope.edit(() => {
              if (!offered[index]) {
                return false
              }
              if (!selected.delete(index)) {
                selected.add(index)
              }
              return true
            }),
          submit: () =>
            scope.submit(() => ({
              type: 'PerformActionResp_097b',
              payload: {
                performActionResp: {
                  actions: [...offered.filter((_, index) => selected.has(index)), pass],
                },
              },
            })),
        },
      }
    },
  }
}

export function openingHandInstruction(prompt: OpeningHandPromptView): string {
  const taken = prompt.openingHandActions.filter((action) => action.selected).length
  return `${taken} of ${prompt.openingHandActions.length} selected. Deselect what you don’t use, then choose Done.`
}

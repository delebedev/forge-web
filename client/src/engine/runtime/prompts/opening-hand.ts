/**
 * Owns the opening-hand checklist: every offered action starts selected and the
 * player deselects what they do not use. Done answers as the Arena client does,
 * one action per response: the first selected action, or Pass with none
 * selected. The server asks again with the rest; each later request inherits
 * the player's deselections and is answered without drawing the list again,
 * with the next selected action or, when only deselected actions remain, Pass.
 */
import type { OpeningHandPromptView } from '@engine/state/gre-prompt-types'
import { objectLabel } from '@engine/state/gre-tables'
import { ActionType, type Action, type GREToClientMessage } from '@engine/generated/gre'
import type { PromptContext, PromptFamily, PromptResponse } from './family'

/** An actions request listing opening-hand actions is asked before the first turn, never as priority. */
export function isOpeningHandRequest(message: GREToClientMessage): boolean {
  return (message.actionsAvailableReq?.actions ?? []).some(
    (action) => action.actionType === ActionType.OpeningHandAction,
  )
}

type OpeningHandFamily = PromptFamily & {
  kind: 'openingHand'
  /** The actions the player deselected, by card and ability. */
  readonly declined: ReadonlySet<string>
}

const actionKey = (action: Action) => `${action.instanceId ?? 0}:${action.abilityGrpId ?? 0}`

/**
 * [previous] is the family of the request this one follows. When it is the
 * opening-hand list the player already submitted, this request is the server
 * asking again about the rest, so it keeps that list on screen and answers it.
 */
export function openingHandPrompt(
  message: GREToClientMessage,
  previous?: PromptFamily | null,
): PromptFamily | null {
  if (!isOpeningHandRequest(message)) {
    return null
  }
  const all = message.actionsAvailableReq?.actions ?? []
  const offered = all.filter((action) => action.actionType === ActionType.OpeningHandAction)
  const pass: Action = all.find((action) => action.actionType === ActionType.Pass) ?? {
    actionType: ActionType.Pass,
  }
  const submitted = previous?.kind === 'openingHand' ? (previous as OpeningHandFamily) : null
  const selected = new Set(
    offered.flatMap((action, index) => (submitted?.declined.has(actionKey(action)) ? [] : [index])),
  )
  /** One action per response: the first selected one, then the server asks again about the rest. */
  function answer(): { response: PromptResponse; last: boolean } {
    const next = offered.find((_, index) => selected.has(index))
    return {
      response: {
        type: 'PerformActionResp_097b',
        payload: { performActionResp: { actions: [next ?? pass] } },
      },
      last: !next || offered.length === 1,
    }
  }
  function project(context: PromptContext, interactionKey: number): OpeningHandPromptView {
    if (submitted) {
      return submitted.project(context, interactionKey) as OpeningHandPromptView
    }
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
  const family: OpeningHandFamily = {
    kind: 'openingHand',
    get declined() {
      return new Set([
        ...(submitted?.declined ?? []),
        ...offered.filter((_, index) => !selected.has(index)).map(actionKey),
      ])
    },
    continuation: {
      key: 'openingHand',
      automaticResponse: () => (submitted ? answer().response : null),
      // The last answer is followed by the game's state, not another request.
      automaticUntil: () => (answer().last ? 'state' : 'request'),
    },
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
          submit: () => {
            const { response, last } = answer()
            return last ? scope.submit(() => response) : scope.continue(() => response, 'request')
          },
        },
      }
    },
  }
  return family
}

export function openingHandInstruction(prompt: OpeningHandPromptView): string {
  const taken = prompt.openingHandActions.filter((action) => action.selected).length
  return `${taken} of ${prompt.openingHandActions.length} selected. Deselect what you don’t use, then choose Done.`
}

import type { OptionalActionPromptView } from '@engine/state/gre-prompt-types'
/**
 * Owns source-scoped presentation and the allow/decline choice. Enum numbers
 * come from the wire descriptor synchronously; asynchronous encoding, freshness,
 * waiting and retirement stay under the shared interaction owner.
 */
import { optionalActionPresentation } from '@engine/state/gre-view'
import type { PromptFamily } from './family'
import { OptionResponse, type GREToClientMessage } from '@engine/generated/gre'

export function optionalActionPrompt(message: GREToClientMessage): PromptFamily | null {
  if (!message.optionalActionMessage) {
    return null
  }
  return {
    kind: 'optionalAction',
    project(context, interactionKey) {
      const { tables, cardMeta } = context

      const presentation = optionalActionPresentation(
        message,
        tables,
        cardMeta,
        context.viewerSeatId,
      )

      const view: OptionalActionPromptView = {
        kind: 'optionalAction',
        interactionKey,
        message: presentation.title,
        result: presentation.detail,
        ...(presentation.untapTargetId && { untapTargetId: presentation.untapTargetId }),
        ...(presentation.paymentCost ? { paymentCost: presentation.paymentCost } : {}),
        ...(presentation.choiceLabels ? { choiceLabels: presentation.choiceLabels } : {}),
        canSubmit: true,
      }
      return {
        ...view,
        instruction: optionalActionInstruction({ ...view, waiting: context.waiting }),
      }
    },
    bind(view, scope) {
      if (view.kind !== 'optionalAction') {
        return null
      }
      return {
        kind: 'optionalAction',
        view,
        controls: scope && {
          respond: (accept) =>
            scope.submit(() => ({
              type: 'OptionalActionResp',
              payload: {
                optionalResp: {
                  response: accept ? OptionResponse.AllowYes : OptionResponse.CancelNo,
                },
              },
            })),
        },
      }
    },
  }
}

export function optionalActionInstruction(prompt: OptionalActionPromptView): string {
  return prompt.untapTargetId
    ? prompt.result
    : prompt.result || 'Choose whether to continue this optional effect.'
}

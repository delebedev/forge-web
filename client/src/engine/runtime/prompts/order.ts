import { PROMPT_IDS } from '@engine/generated/prompt-catalog'
/**
 * Owns the staged sequence; choosing an unplaced ID appends it and choosing a
 * placed ID removes it. Submission requires each offered ID exactly once.
 * Metadata changes labels without changing the draft or contextual ordering hint.
 */
import { orderCandidateView, orderContextLabel } from '@engine/state/gre-candidates'
import type { OrderPromptView } from '@engine/state/gre-prompt-types'
import { promptCardId, requestSource } from '@engine/state/gre-tables'
import { OrderingType, type GREToClientMessage } from '@engine/generated/gre'
import type { PromptContext, PromptFamily } from './family'

export function orderPrompt(message: GREToClientMessage): PromptFamily | null {
  const req = message.orderReq
  if (!req) {
    return null
  }
  const ids = req.ids ?? []
  const orderingContext = req.orderingContext ?? 0
  const top = message.prompt?.promptId === PROMPT_IDS.ORDER_LIBRARY_TOP
  const bottom = message.prompt?.promptId === PROMPT_IDS.ORDER_LIBRARY_BOTTOM
  const sourceId = top || bottom ? promptCardId(message.prompt) : undefined
  const offered = new Set(ids)
  let selected: number[] = []
  const valid = () =>
    ids.length > 0 &&
    offered.size === ids.length &&
    ids.every((id) => Number.isInteger(id) && id > 0) &&
    selected.length === ids.length &&
    new Set(selected).size === selected.length &&
    selected.every((id) => offered.has(id))
  function project(context: PromptContext, interactionKey: number): OrderPromptView {
    const view: OrderPromptView = {
      kind: 'order',
      interactionKey,
      ...requestSource(sourceId, context.tables, context.cardMeta, context.viewerSeatId),
      message: top
        ? 'Order cards on top of the library'
        : bottom
          ? 'Order cards on the bottom of the library'
          : 'OrderReq',
      orderCandidates: ids.flatMap((id) => {
        const candidate = orderCandidateView(id, selected, context.tables, context.cardMeta)
        return candidate ? [candidate] : []
      }),
      orderContextLabel: top
        ? 'Choose the card to be drawn first, then the rest in order.'
        : orderContextLabel(orderingContext),
      canSubmit: valid(),
    }
    return { ...view, instruction: orderInstruction({ ...view, waiting: context.waiting }) }
  }
  return {
    kind: 'order',
    project,
    bind(view, scope) {
      if (view.kind !== 'order') {
        return null
      }
      return {
        kind: 'order',
        view,
        controls: scope && {
          toggle: (id) =>
            scope.edit(() => {
              if (!offered.has(id)) {
                return false
              }
              selected = selected.includes(id)
                ? selected.filter((value) => value !== id)
                : [...selected, id]
              return true
            }),
          submit: () =>
            scope.submit(() =>
              valid()
                ? {
                    type: 'OrderResp_097b',
                    payload: {
                      orderResp: { ids: [...selected], ordering: OrderingType.OrderAsIndicated },
                    },
                  }
                : null,
            ),
        },
      }
    },
  }
}

export function orderInstruction(prompt: OrderPromptView): string {
  const candidates = prompt.orderCandidates ?? []
  const placed = candidates.filter((candidate) => candidate.position != null).length
  return `${placed} of ${candidates.length} placed. Choose cards in the order they should go.`
}

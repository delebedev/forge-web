import type { MulliganPromptView } from '@engine/state/gre-prompt-types'
import type { PromptFamily, PromptResponse } from './family'
import {
  MulliganOption,
  MulliganType,
  type GREToClientMessage,
  type MulliganReq,
} from '@engine/generated/gre'

export function mulliganResponse(decision: 'AcceptHand' | 'Mulligan'): PromptResponse {
  return {
    type: 'MulliganResp_097b',
    payload: {
      mulliganResp: {
        decision: MulliganOption[decision],
      },
    },
  }
}

export function mulliganPrompt(message: GREToClientMessage): PromptFamily | null {
  const request = message.mulliganReq
  if (!request) {
    return null
  }
  const count = request.mulliganCount ?? 0
  const result = mulliganCost(request)
  return {
    kind: 'mulligan',
    project(context, interactionKey) {
      const view: MulliganPromptView = {
        kind: 'mulligan',
        interactionKey,
        message: 'Opening hand',
        canSubmit: true,
        result,
        ...(request.mulliganType === MulliganType.London && {
          bottomOnKeep: Math.max(0, count - (request.freeMulliganCount ?? 0)),
          freeRedraw: (request.freeMulliganCount ?? 0) > count,
        }),
        ...(count > 0 && { mulligans: count }),
      }
      return { ...view, instruction: mulliganInstruction({ ...view, waiting: context.waiting }) }
    },
    bind(view, scope) {
      if (view.kind !== 'mulligan') {
        return null
      }
      return {
        kind: 'mulligan',
        view,
        controls: scope && {
          keep: () => scope.submit(() => mulliganResponse('AcceptHand')),
          mulligan: () => scope.submit(() => mulliganResponse('Mulligan')),
        },
      }
    },
  }
}

/** What a mulligan costs, from the request's own counts: London mulligans put cards on the bottom after the keep. */
export function mulliganCost(request: MulliganReq): string {
  const free = Math.max((request.freeMulliganCount ?? 0) - (request.mulliganCount ?? 0), 0)
  if (request.mulliganType !== MulliganType.London) {
    return 'A mulligan shuffles this hand away and draws a new one.'
  }
  if (free > 0) {
    return 'A mulligan draws a new hand of 7. Your next mulligan is free.'
  }
  return `A mulligan draws a new hand of 7. When you keep, you put 1 card on the bottom for each mulligan${
    request.freeMulliganCount ? ' after the free one' : ''
  }.`
}

export function mulliganInstruction(prompt: MulliganPromptView): string {
  const taken = prompt.mulligans ?? 0
  return taken > 0
    ? `You have taken ${taken} mulligan${taken === 1 ? '' : 's'}. Keep this hand or mulligan again.`
    : 'Keep this hand to start the game, or mulligan for a new one.'
}

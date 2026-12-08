import type { PaymentPromptView } from '@engine/state/gre-prompt-types'
import {
  ActionType,
  EffectCostType,
  type Action,
  type GREToClientMessage,
} from '@engine/generated/gre'
import { objectLabel } from '@engine/state/gre-tables'
import type { PromptFamily, PromptResponse } from './family'

export function paymentPrompt(message: GREToClientMessage): PromptFamily | null {
  const req = message.payCostsReq
  if (!req) {
    return null
  }
  const effect = req.effectCostReq
  const gather =
    effect?.effectCostType === EffectCostType.GatherCounters ? effect.gatherReq : undefined
  const payment = req.paymentActions
  if (!gather && !payment) {
    return null
  }
  const actions = payment?.actions ?? []
  const sources = (gather?.sources ?? []).flatMap((source) => {
    const id = source.sourceId ?? 0
    const min = Math.max(0, source.minAmount ?? 0)
    const max = source.maxAmount ?? 0
    return id > 0 && max > 0 && max >= min ? [{ id, min, max }] : []
  })
  const amounts = new Map(sources.map(({ id, min }) => [id, min]))
  const required = gather?.amountToGather ?? 0
  const total = () => [...amounts.values()].reduce((sum, value) => sum + value, 0)
  const valid = () =>
    sources.length > 0 &&
    total() === required &&
    sources.every(({ id, min, max }) => amounts.get(id)! >= min && amounts.get(id)! <= max)
  const actionResponse = (action: Action): PromptResponse => ({
    type: 'PerformActionResp_097b',
    payload: { performActionResp: { actions: [action] } },
  })
  return {
    kind: 'payCosts',
    project(context, interactionKey) {
      const { tables, cardMeta, waitingFor } = context

      if (gather) {
        const view: PaymentPromptView = {
          kind: 'payCosts',
          interactionKey,
          message: waitingFor ? 'Confirming counter payment…' : 'Remove counters',
          amountToGather: required,
          canSubmit: valid(),
          canCancel: true,
          gatherCounterCandidates: sources.map(({ id, min, max }) => ({
            interactionKey,
            instanceId: id,
            ...(tables.players.has(id) ? { isPlayer: true } : {}),
            grpId: tables.objects.get(id)?.grpId ?? 0,
            name: objectLabel(id, tables, cardMeta, 'Counter source'),
            minAmount: min,
            maxAmount: max,
            amount: amounts.get(id)!,
          })),
        }
        return { ...view, instruction: paymentInstruction({ ...view, waiting: context.waiting }) }
      }

      const view: PaymentPromptView = {
        kind: 'payCosts',
        interactionKey,
        message: waitingFor ? 'Confirming payment…' : 'Pay costs',
        canSubmit: true,
        payCostCandidates: actions.flatMap((action, actionIndex) => {
          if (action.actionType !== ActionType.MakePayment) {
            return []
          }
          const instanceId = action.instanceId ?? 0
          return [
            {
              interactionKey,
              actionIndex,
              instanceId,
              actionType: ActionType.MakePayment,
              grpId: action.grpId ?? 0,
              abilityGrpId: action.abilityGrpId ?? 0,
              name: objectLabel(instanceId, tables, cardMeta, 'Payment source'),
            },
          ]
        }),
      }
      return { ...view, instruction: paymentInstruction({ ...view, waiting: context.waiting }) }
    },
    bind(view, scope) {
      if (view.kind !== 'payCosts') {
        return null
      }
      return {
        kind: 'payCosts',
        view,
        controls: scope && {
          pay: (candidate) =>
            scope.continue(() => {
              const action = actions[candidate.actionIndex]
              if (
                gather ||
                candidate.interactionKey !== view.interactionKey ||
                !action ||
                action.actionType !== ActionType.MakePayment ||
                candidate.actionType !== ActionType.MakePayment ||
                (action.instanceId ?? 0) !== candidate.instanceId ||
                (action.grpId ?? 0) !== candidate.grpId ||
                (action.abilityGrpId ?? 0) !== candidate.abilityGrpId
              ) {
                return null
              }
              return actionResponse(action)
            }, 'state'),
          finish: () =>
            scope.continue(
              () => (gather ? null : actionResponse({ actionType: ActionType.Pass })),
              'state',
            ),
          adjust: (candidate, delta) =>
            scope.edit(() => {
              const source = sources.find(({ id }) => id === candidate.instanceId)
              if (
                !gather ||
                !source ||
                candidate.interactionKey !== view.interactionKey ||
                !Number.isInteger(delta)
              ) {
                return false
              }
              const next = amounts.get(source.id)! + delta
              if (
                next < source.min ||
                next > source.max ||
                total() + delta > required ||
                delta === 0
              ) {
                return false
              }
              amounts.set(source.id, next)
              return true
            }),
          submit: () =>
            scope.continue(
              () =>
                !gather || !valid()
                  ? null
                  : {
                      type: 'EffectCostResp_097b',
                      payload: {
                        effectCostResp: {
                          effectCostType: effect!.effectCostType,
                          gatherResp: {
                            gatherings: sources
                              .filter(({ id }) => amounts.get(id)! > 0)
                              .map(({ id }) => ({ instanceId: id, amount: amounts.get(id)! })),
                          },
                        },
                      },
                    },
              'state',
            ),
          // Counter-payment abort retains respId, unlike the ordinary cancellation envelope.
          cancel: () =>
            scope.continue(
              () => (gather ? { type: 'CancelActionReq_097b', payload: {} } : null),
              'state',
            ),
        },
      }
    },
  }
}

export function paymentInstruction(prompt: PaymentPromptView): string {
  if (prompt.waiting) {
    return 'Waiting for the game to confirm payment.'
  }
  if (prompt.gatherCounterCandidates) {
    const total = prompt.gatherCounterCandidates.reduce(
      (sum, candidate) => sum + candidate.amount,
      0,
    )
    return `${total} of ${prompt.amountToGather ?? 0} counters selected. Choose how many to remove from each creature, then submit.`
  }
  return 'Choose one payment source, or finish paying.'
}

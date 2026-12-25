import type { PaymentPromptView } from '@engine/state/gre-prompt-types'
import {
  ActionType,
  AllowCancel,
  EffectCostType,
  GameObjectType,
  ZoneType,
  type Action,
  type GREToClientMessage,
} from '@engine/generated/gre'
import { manaRequirementsText } from '@engine/state/gre-labels'
import { objectLabel, type GreTables } from '@engine/state/gre-tables'
import { abilityCard, type CardMeta } from '@engine/state/gre-view-types'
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
  // A payment that prevents an effect ("unless pays", ward): declining it lets the resolution go on.
  const optional = !gather && message.allowCancel === AllowCancel.Continue
  // Cancel takes the player's own spell or ability back. Leyline sends Abort for every such payment, but
  // when no cost is left, or no action is offered and unlisted mana covers the rest, its
  // MatchManaSourcePaymentRuntime.cancel pays instead. Offer no Cancel there: only Done paying.
  const canTakeBack =
    !gather &&
    message.allowCancel === AllowCancel.Abort &&
    actions.length > 0 &&
    (req.manaCost ?? []).some((entry) => (entry.count ?? 0) > 0)
  const cost = manaRequirementsText(req.manaCost)
  const sourceId = req.manaCost?.find((entry) => (entry.objectId ?? 0) > 0)?.objectId ?? 0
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

      const sourceName = sourceId ? objectLabel(sourceId, tables, cardMeta, '') : ''
      const view: PaymentPromptView = {
        kind: 'payCosts',
        interactionKey,
        message: waitingFor
          ? waitingFor === 'cancellation'
            ? optional
              ? 'Declining payment…'
              : 'Cancelling…'
            : 'Confirming payment…'
          : optional
            ? `Pay ${cost || 'this cost'}${sourceName ? ` for ${sourceName}` : ''}?`
            : 'Pay costs',
        ...(optional && sourceName ? { source: { instanceId: sourceId, name: sourceName } } : {}),
        ...(optional ? { optional: { cost, declineLabel: 'Don’t pay' } } : {}),
        canSubmit: true,
        canCancel: canTakeBack,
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
      const effect = optional ? resolvingAbilityText(sourceId, tables, cardMeta) : ''
      return {
        ...view,
        instruction: effect || paymentInstruction({ ...view, waiting: context.waiting }),
      }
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
            gather
              ? scope.continue(() => ({ type: 'CancelActionReq_097b', payload: {} }), 'state')
              : scope.cancel(() => canTakeBack),
          decline: () => scope.cancel(() => optional),
        },
      }
    },
  }
}

/**
 * The rules text of the source's ability on the stack, which says what happens if the payment is declined.
 */
function resolvingAbilityText(
  sourceId: number,
  tables: GreTables,
  cardMeta: Map<number, CardMeta>,
): string {
  if (!sourceId) {
    return ''
  }
  const stackZones = new Set(
    [...tables.zones.values()]
      .filter((zone) => zone.type === ZoneType.Stack)
      .map((zone) => zone.zoneId),
  )
  const abilities = [...tables.objects.values()].filter(
    (object) =>
      object.type === GameObjectType.Ability &&
      object.parentId === sourceId &&
      stackZones.has(object.zoneId ?? 0),
  )
  if (abilities.length !== 1) {
    return ''
  }
  const grpId = abilities[0]!.grpId ?? 0
  const source = cardMeta.get(tables.objects.get(sourceId)?.grpId ?? 0)
  return abilityCard(grpId, source, cardMeta)?.abilities?.[grpId]?.text ?? ''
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
  if (prompt.optional) {
    return 'Pay to stop the effect, or decline and let it happen.'
  }
  return 'Choose one payment source, or finish paying.'
}

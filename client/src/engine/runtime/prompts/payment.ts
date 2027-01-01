import type { PaymentPromptView } from '@engine/state/gre-prompt-types'
import {
  ActionType,
  AllowCancel,
  EffectCostType,
  GameObjectType,
  type Action,
  type GREToClientMessage,
} from '@engine/generated/gre'
import { printedActivationCost } from '@engine/state/ability-text'
import { manaColorLabel, manaRequirementsText } from '@engine/state/gre-labels'
import { manaActionColors, selectManaAction } from '@engine/state/gre-legal-actions'
import {
  abilitySourceGrpId,
  objectLabel,
  presentationGrpId,
  requestSource,
  type GameObject,
  type GreTables,
} from '@engine/state/gre-tables'
import { stackObjectIds } from '@engine/state/gre-zone-queries'
import { abilityCard, type CardMeta, type PayCostCandidate } from '@engine/state/gre-view-types'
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
  // A payment asked for while an ability resolves ("unless pays", ward, "you may pay"): declining it lets
  // the resolution go on.
  const optional = !gather && message.allowCancel === AllowCancel.Continue
  // Cancel takes the player's own spell or ability back, or returns to declaring attackers.
  const canTakeBack = !gather && message.allowCancel === AllowCancel.Abort
  const cost = manaRequirementsText(req.manaCost)
  // An attack tax names the paying seat, rather than a spell/ability instance.
  const paysForAttack = (seatId: number) =>
    canTakeBack && seatId > 0 && (req.manaCost ?? []).some((entry) => entry.objectId === seatId)
  const canPayAttack = !cost || (req.autoTapActionsReq?.autoTapSolutions?.length ?? 0) > 0
  const costObject = req.manaCost?.find((entry) => (entry.objectId ?? 0) > 0)?.objectId ?? 0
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
      const attack = paysForAttack(context.viewerSeatId)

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

      // A trigger's own cost names the trigger on the stack; the player knows it by its card.
      // Floating mana can leave no cost entry to name it: then it is what resolves, on top of the stack.
      const payingFor = costObject || (optional ? ([...stackObjectIds(tables)][0] ?? 0) : 0)
      const ability = resolvingAbility(payingFor, tables)
      const { source } = requestSource(payingFor, tables, cardMeta)
      const mana = manaCandidates(cost ? actions : [], interactionKey, tables, cardMeta)
      const manaSources = new Set(mana.map(({ instanceId }) => instanceId))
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
            ? `Pay ${cost || 'this cost'}${source ? ` for ${source.name}` : ''}?`
            : attack
              ? 'Pay attack cost'
              : 'Pay costs',
        ...(optional && source ? { source } : {}),
        ...(optional ? { optional: { cost, declineLabel: 'Don’t pay' } } : {}),
        ...(attack ? { attackCost: { remaining: cost } } : {}),
        canSubmit: !attack || canPayAttack,
        canCancel: canTakeBack,
        payCostCandidates:
          optional || attack
            ? mana
            : [
                ...actions.flatMap((action, actionIndex) => {
                  if (action.actionType !== ActionType.MakePayment) {
                    return []
                  }
                  const instanceId = action.instanceId ?? 0
                  const name = objectLabel(instanceId, tables, cardMeta, 'Payment source')
                  return [
                    {
                      interactionKey,
                      actionIndex,
                      instanceId,
                      actionType: ActionType.MakePayment,
                      grpId: action.grpId ?? 0,
                      abilityGrpId: action.abilityGrpId ?? 0,
                      name: manaSources.has(instanceId) ? `Use ${name} as a helper` : name,
                    },
                  ]
                }),
                ...mana,
              ],
      }
      const effect = optional ? resolvingText(payingFor, ability, tables, cardMeta) : ''
      return {
        ...view,
        instruction: effect || paymentInstruction({ ...view, waiting: context.waiting }),
      }
    },
    bind(view, scope) {
      if (view.kind !== 'payCosts') {
        return null
      }
      const manaOnly = optional || !!view.attackCost
      return {
        kind: 'payCosts',
        view,
        controls: scope && {
          pay: (candidate) =>
            scope.continue(() => {
              const action = actions[candidate.actionIndex]
              const useMana = action?.actionType === ActionType.ActivateMana
              if (
                gather ||
                candidate.interactionKey !== view.interactionKey ||
                !action ||
                (useMana ? !cost : manaOnly || action.actionType !== ActionType.MakePayment) ||
                candidate.actionType !== action.actionType ||
                (action.instanceId ?? 0) !== candidate.instanceId ||
                (action.grpId ?? 0) !== candidate.grpId ||
                (action.abilityGrpId ?? 0) !== candidate.abilityGrpId
              ) {
                return null
              }
              const chosen = useMana ? selectManaAction(action, candidate.manaColor) : action
              return chosen && actionResponse(chosen)
            }, 'state'),
          finish: () =>
            scope.continue(
              () =>
                gather || (view.attackCost && !canPayAttack)
                  ? null
                  : actionResponse({ actionType: ActionType.Pass }),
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

/** The mana a player can make during the open payment. */
function manaCandidates(
  actions: Action[],
  interactionKey: number,
  tables: GreTables,
  cardMeta: Map<number, CardMeta>,
): PayCostCandidate[] {
  const offers = actions.flatMap((action, actionIndex) => {
    if (action.actionType !== ActionType.ActivateMana) {
      return []
    }
    const instanceId = action.instanceId ?? 0
    const colors = manaActionColors(action)
    return (colors.length ? colors : [undefined]).map((color) => ({
      action,
      actionIndex,
      instanceId,
      color,
      several: colors.length > 1,
      cardName: objectLabel(instanceId, tables, cardMeta, 'Mana source'),
    }))
  })
  return offers.map(({ action, actionIndex, instanceId, color, several, cardName }) => {
    // One card can make different colours with one ability or with several.
    const named =
      color && offers.some((other) => other.cardName === cardName && other.color !== color)
    const abilityGrpId = action.abilityGrpId ?? 0
    const source = cardMeta.get(presentationGrpId(tables.objects.get(instanceId), tables))
    const card = abilityCard(abilityGrpId, source, cardMeta)
    const text = card?.abilities?.[abilityGrpId]?.text.trim() ?? ''
    // The game pays the ability's own mana, such as a Signet's {1}, from other sources.
    const price = manaRequirementsText(action.manaCost)
    // Check the card's own activation separately from quoted abilities it grants.
    const costs = [
      text.includes(':') ? text.split(':', 1)[0] : undefined,
      printedActivationCost(text, card?.rulesText),
      printedActivationCost(text, card?.rulesText?.replace(/["“”]/g, '\n')),
    ]
    const taps = !text || costs.some((cost) => cost?.includes('{T}'))
    const sacrifices = costs.some((cost) => /\bsacrifice\b/i.test(cost ?? ''))
    const verb = sacrifices ? 'sacrifice' : taps ? 'tap' : 'use'
    return {
      interactionKey,
      actionIndex,
      instanceId,
      actionType: ActionType.ActivateMana,
      grpId: action.grpId ?? 0,
      abilityGrpId,
      ...(several ? { manaColor: color } : {}),
      name: `${price ? `Pay ${price} ${verb === 'use' ? 'to use' : `and ${verb}`}` : sacrifices ? 'Sacrifice' : 'Tap'} ${cardName}${named ? ` for ${manaColorLabel(color).toLowerCase()}` : ''}`,
    }
  })
}

/** The ability on the stack a payment is for: named by the request, or the only one of the card it names. */
function resolvingAbility(payingFor: number, tables: GreTables): GameObject | undefined {
  if (!payingFor) {
    return undefined
  }
  const named = tables.objects.get(payingFor)
  if (named?.type === GameObjectType.Ability) {
    return named
  }
  const onStack = stackObjectIds(tables)
  const abilities = [...tables.objects.values()].filter(
    (object) =>
      object.type === GameObjectType.Ability &&
      object.parentId === payingFor &&
      onStack.has(object.instanceId),
  )
  return abilities.length === 1 ? abilities[0] : undefined
}

/** The rules text of the resolving ability or spell, which says what paying or declining does. */
function resolvingText(
  payingFor: number,
  ability: GameObject | undefined,
  tables: GreTables,
  cardMeta: Map<number, CardMeta>,
): string {
  if (!ability) {
    const spell = stackObjectIds(tables).has(payingFor) ? tables.objects.get(payingFor) : undefined
    return cardMeta.get(spell?.grpId ?? 0)?.rulesText ?? ''
  }
  const grpId = ability.grpId ?? 0
  const source = cardMeta.get(abilitySourceGrpId(ability, tables) ?? 0)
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
    return 'Choose whether to pay this cost.'
  }
  if (prompt.attackCost) {
    const { remaining } = prompt.attackCost
    if (!remaining) {
      return 'The mana in your pool covers this attack.'
    }
    if (!prompt.canSubmit && !prompt.payCostCandidates?.length) {
      return `${remaining} left to pay. No mana sources are offered here. Go back to change the attack.`
    }
    return prompt.canSubmit
      ? `${remaining} left to pay.`
      : `${remaining} left to pay. Tap mana sources or go back to attackers.`
  }
  return 'Choose one payment source, or finish paying.'
}

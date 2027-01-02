import type { PromptBinding } from '@engine/runtime/prompts/family'
import type { CardView } from '@engine/state/gre-view-types'
import { promptHeading } from '@engine/state/gre-prompt-view'
import { card, type Card } from './cards'
import { Decision, Stepper } from './decision'
import { isRenderableStackCard } from './stack'
import { Cost } from './mana'
import { labelPaymentSources } from '../board/board-derive'
import type { BoardArrow } from '@engine/state/arrow-view'

type AmountBinding = Extract<PromptBinding, { kind: 'numericInput' | 'distribution' | 'payCosts' }>

export function Amounts({
  binding: b,
  cards,
  battlefield = [],
  inspect,
  preview,
  targetArrows,
  notice,
}: {
  binding: AmountBinding
  cards: CardView[]
  battlefield?: CardView[]
  inspect: (c: Card) => void
  preview?: (c?: Card) => void
  targetArrows?: readonly BoardArrow[]
  notice?: string
}) {
  const { view } = b
  const numeric = b.kind === 'numericInput' ? b.view : null
  const costs = b.kind === 'payCosts' ? b.view : null
  const rows =
    b.kind === 'distribution' ? b.view.distributionCandidates : costs?.gatherCounterCandidates
  const total = rows?.reduce((sum, c) => sum + c.amount, 0) ?? 0
  const limit = b.kind === 'distribution' ? b.view.maxSelect : (costs?.amountToGather ?? 0)
  const optional = costs?.optional
  const attack = costs?.attackCost
  const payable = labelPaymentSources(costs?.payCostCandidates ?? [], cards, targetArrows)
  const previewSource = (id: number) => {
    const source = cards.find((c) => c.instanceId === id)
    preview?.(source && card(source))
  }
  const submitLabel = numeric
    ? (numeric.numericAmount || numeric.unit ? 'Choose ' : 'Choose X = ') + numeric.numericValue
    : costs
      ? rows
        ? 'Remove counters'
        : optional
          ? `Pay ${optional.cost}`.trim()
          : attack
            ? `Pay ${attack.remaining}`.trim()
            : 'Done paying'
      : 'Confirm split'
  // X can be announced while a spell is still in hand. A permanent may be paying
  // for an ability before the stack has an ID for it, so its own cost is unrelated.
  const printed =
    numeric &&
    !numeric.numericAmount &&
    !numeric.unit &&
    !numeric.sourceAbilityId &&
    !battlefield.some((c) => c.instanceId === numeric.source?.instanceId)
      ? cards.find(
          (c) =>
            c.instanceId === numeric.source?.instanceId && !c.faceDown && isRenderableStackCard(c),
        )?.manaCost
      : undefined
  const hint = rows
    ? [view.source?.name, total + ' / ' + limit + (costs ? ' counters' : distributed(b))]
        .filter(Boolean)
        .join(' · ')
    : printed?.includes('{X}') && !view.waiting
      ? [
          'Printed cost ' + printed,
          numeric &&
            (numeric.numericMin > 0 || numeric.numericMax < 2_147_483_647) &&
            numeric.instruction,
        ]
          .filter(Boolean)
          .join(' · ')
      : view.instruction
  return (
    <Decision
      besideBoard
      family={b.kind}
      heading={promptHeading(view)}
      kind="amount"
      hint={hint}
      notice={notice}
      disabled={!b.controls || !!view.waiting}
      cancel={
        b.kind === 'payCosts' && b.view.canCancel ? () => void b.controls?.cancel() : undefined
      }
      cancelLabel={attack ? 'Back to attackers' : undefined}
      actions={
        <>
          {b.kind === 'payCosts' && optional && (
            <button data-optional-response="no" onClick={() => void b.controls?.decline()}>
              {optional.declineLabel}
            </button>
          )}
          <button
            className="cast-submit"
            data-optional-response={optional ? 'yes' : undefined}
            data-attack-payment={attack ? 'pay' : undefined}
            aria-label={optional || attack ? submitLabel : undefined}
            disabled={!view.canSubmit && (!costs || !!rows || !!attack)}
            onClick={() =>
              void (b.kind === 'payCosts' && !rows ? b.controls?.finish() : b.controls?.submit())
            }
          >
            {optional || attack ? <Cost text={submitLabel} /> : submitLabel}
          </button>
        </>
      }
    >
      {b.kind === 'numericInput' && (
        <Stepper
          label={b.view.unit ?? (b.view.numericAmount ? 'amount' : 'X')}
          value={b.view.numericValue}
          less={b.view.decrementEnabled}
          more={b.view.incrementEnabled}
          adjust={(d) => b.controls?.adjust(d)}
        />
      )}
      {rows?.map((c) => {
        const gather = costs?.gatherCounterCandidates?.find(
          (item) => item.instanceId === c.instanceId,
        )
        const model = !c.isPlayer && cards.find((v) => v.instanceId === c.instanceId)
        const face = model && card(model)
        return (
          <div className="amount-row" data-instance-id={c.instanceId} key={c.instanceId}>
            <button disabled={!face} onClick={() => face && inspect(face)}>
              {face && face.art && <img src={face.art} alt="" />}
              {c.name} {face && face.identity}
            </button>
            <Stepper
              label={c.name}
              value={c.amount}
              less={c.amount > c.minAmount}
              more={total < limit && (!gather || c.amount < gather.maxAmount)}
              adjust={(delta) => {
                if (b.kind === 'distribution') {
                  b.controls?.adjust(c.instanceId, delta)
                }
                if (b.kind === 'payCosts' && gather) {
                  b.controls?.adjust(gather, delta)
                }
              }}
            />
          </div>
        )
      })}
      {b.kind === 'payCosts' &&
        !rows &&
        payable.map((c) => (
          <button
            key={[c.actionIndex, c.instanceId, c.abilityGrpId, c.manaColor].join('/')}
            className="cast-action"
            aria-label={c.name}
            data-instance-id={c.instanceId}
            onMouseEnter={() => previewSource(c.instanceId)}
            onMouseLeave={() => preview?.()}
            onFocus={() => previewSource(c.instanceId)}
            onBlur={() => preview?.()}
            onClick={() => {
              preview?.()
              void b.controls?.pay(c)
            }}
          >
            <Cost text={c.name} />
          </button>
        ))}
    </Decision>
  )
}

function distributed(b: AmountBinding) {
  const unit = b.kind === 'distribution' ? b.view.unit : undefined
  return (unit ? ' ' + unit : '') + ' assigned'
}

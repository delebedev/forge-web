import type { PaymentPromptView } from '@engine/state/gre-prompt-types'
import type { CardView } from '@engine/state/gre-view-types'
import { ObjectIdentity, choiceCard, choiceIdentityId, objectIdentityProps } from './ChoiceLabel'
import type { PaymentControls } from '@engine/runtime/prompts/family'
import { cx } from '@shared/react/cx'
import { manaChoices } from '../board/board-derive'
import styles from './PromptDock.module.css'

export function PaymentPrompt({
  view,
  controls,
  cards = [],
}: {
  view: PaymentPromptView
  cards?: CardView[]
  controls: PaymentControls | null
}) {
  const candidates = view.payCostCandidates ?? []
  const payable = view.optional ? manaChoices(candidates, cards) : candidates
  return (
    <>
      <div className={styles.promptBody}>
        {view.gatherCounterCandidates && (
          <div className={styles.damageList}>
            {view.gatherCounterCandidates.map((candidate) => {
              const card = choiceCard(cards, candidate.instanceId, { isPlayer: candidate.isPlayer })
              const identityId = choiceIdentityId(
                view.interactionKey,
                `gather-${candidate.instanceId}`,
              )
              return (
                <div
                  key={candidate.instanceId}
                  className={styles.damageRow}
                  data-instance-id={candidate.instanceId}
                  data-grp-id={candidate.grpId || undefined}
                >
                  <span>
                    {candidate.name}
                    <ObjectIdentity card={card} id={identityId} />
                  </span>
                  <div className={styles.damageControls}>
                    <button
                      className={styles.target}
                      aria-label={`Remove one fewer counter from ${candidate.name}`}
                      {...objectIdentityProps(card, identityId)}
                      onClick={() => controls?.adjust(candidate, -1)}
                      disabled={
                        !controls || view.waiting || candidate.amount <= candidate.minAmount
                      }
                    >
                      −
                    </button>
                    <strong
                      aria-label={`${candidate.amount} counters selected from ${candidate.name}`}
                    >
                      {candidate.amount}
                    </strong>
                    <button
                      className={styles.target}
                      aria-label={`Remove one counter from ${candidate.name}`}
                      {...objectIdentityProps(card, identityId)}
                      onClick={() => controls?.adjust(candidate, 1)}
                      disabled={
                        !controls ||
                        view.waiting ||
                        candidate.amount >= candidate.maxAmount ||
                        view.gatherCounterCandidates!.reduce((sum, item) => sum + item.amount, 0) >=
                          (view.amountToGather ?? 0)
                      }
                    >
                      +
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        )}

        {!view.gatherCounterCandidates && (
          <div className={styles.targetList}>
            {payable.map((candidate) => {
              const card = choiceCard(cards, candidate.instanceId)
              const identityId = choiceIdentityId(
                view.interactionKey,
                `pay-${candidate.actionIndex}-${candidate.instanceId}-${candidate.abilityGrpId}-${candidate.manaColor ?? 0}`,
              )
              return (
                <button
                  key={`${candidate.actionIndex}:${candidate.instanceId}:${candidate.abilityGrpId}:${candidate.manaColor ?? 0}`}
                  className={styles.target}
                  data-action-index={candidate.actionIndex}
                  data-instance-id={candidate.instanceId}
                  data-grp-id={candidate.grpId || undefined}
                  data-ability-grp-id={candidate.abilityGrpId || undefined}
                  onClick={() => void controls?.pay(candidate)}
                  disabled={!controls || view.waiting}
                  {...objectIdentityProps(card, identityId)}
                >
                  <span>
                    {candidate.name}
                    <ObjectIdentity card={card} id={identityId} described />
                  </span>
                </button>
              )
            })}
          </div>
        )}
      </div>
      <div className={styles.promptFooter}>
        <button
          className={cx(styles.target, styles.done)}
          data-optional-response={view.optional ? 'yes' : undefined}
          data-attack-payment={view.attackCost ? 'pay' : undefined}
          disabled={
            !controls ||
            view.waiting ||
            (!!(view.gatherCounterCandidates || view.attackCost) && !view.canSubmit)
          }
          onClick={() =>
            void (view.gatherCounterCandidates ? controls?.submit() : controls?.finish())
          }
        >
          {view.gatherCounterCandidates
            ? 'Remove counters'
            : view.optional
              ? `Pay ${view.optional.cost}`.trim()
              : view.attackCost
                ? `Pay ${view.attackCost.remaining}`.trim()
                : 'Done paying'}
        </button>
        {view.optional && (
          <button
            className={styles.target}
            data-optional-response="no"
            disabled={!controls || view.waiting}
            onClick={() => void controls?.decline()}
          >
            {view.optional.declineLabel}
          </button>
        )}
        {view.canCancel && (
          <button
            className={styles.target}
            disabled={!controls || view.waiting}
            onClick={() => void controls?.cancel()}
          >
            {view.attackCost ? 'Back to attackers' : 'Cancel'}
          </button>
        )}
      </div>
    </>
  )
}

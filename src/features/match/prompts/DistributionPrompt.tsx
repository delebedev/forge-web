/** Allocation controls use IDs bound to the displayed interaction, never stale rows. */
import type { CardView, DistributionPromptView } from '@engine/state/gre-state'
import { ObjectIdentity, objectIdentityProps } from './ChoiceLabel'
import type { DistributionControls } from '@engine/runtime/prompts/family'
import { cx } from '@shared/react/cx'
import styles from './PromptDock.module.css'

const cardIn = (cards: CardView[], id: number) => cards.find((card) => card.instanceId === id)

/** A player recipient has no card, even when its seat id equals some object's instance id. */
const recipientCard = (cards: CardView[], candidate: { instanceId: number; isPlayer?: boolean }) =>
  candidate.isPlayer ? undefined : cardIn(cards, candidate.instanceId)

export function DistributionPrompt({
  view,
  controls,
  cards = [],
}: {
  view: DistributionPromptView
  cards?: CardView[]
  controls: DistributionControls | null
}) {
  const total = view.distributionCandidates.reduce((sum, candidate) => sum + candidate.amount, 0)
  return (
    <>
      <div className={styles.promptBody}>
        <div className={styles.damageList}>
          {view.distributionCandidates.map((candidate) => (
            <div
              key={candidate.instanceId}
              className={styles.damageRow}
              data-instance-id={candidate.instanceId}
              data-grp-id={candidate.grpId || undefined}
            >
              <span>
                {candidate.name}
                <ObjectIdentity card={recipientCard(cards, candidate)} />
              </span>
              <div className={styles.damageControls}>
                <button
                  className={styles.target}
                  aria-label={`Remove 1 from ${candidate.name}`}
                  {...objectIdentityProps(recipientCard(cards, candidate))}
                  onClick={() => controls?.adjust(candidate.instanceId, -1)}
                  disabled={!controls || view.waiting || candidate.amount <= candidate.minAmount}
                >
                  −
                </button>
                <strong aria-label={`${candidate.amount} assigned`}>{candidate.amount}</strong>
                <button
                  className={styles.target}
                  aria-label={`Assign 1 to ${candidate.name}`}
                  {...objectIdentityProps(recipientCard(cards, candidate))}
                  onClick={() => controls?.adjust(candidate.instanceId, 1)}
                  disabled={!controls || view.waiting || total >= view.maxSelect}
                >
                  +
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
      <div className={styles.promptFooter}>
        <button
          className={cx(styles.target, styles.done)}
          onClick={() => void controls?.submit()}
          disabled={!controls || !view.canSubmit || view.waiting}
        >
          Submit distribution
        </button>
      </div>
    </>
  )
}

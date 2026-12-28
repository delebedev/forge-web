/** Allocation controls use IDs bound to the displayed interaction, never stale rows. */
import type { DistributionPromptView } from '@engine/state/gre-prompt-types'
import type { CardView } from '@engine/state/gre-view-types'
import { ObjectIdentity, choiceCard, choiceIdentityId, objectIdentityProps } from './ChoiceLabel'
import type { DistributionControls } from '@engine/runtime/prompts/family'
import { PromptActions } from './PromptActions'
import { QuantityStepper } from './QuantityStepper'
import styles from './PromptDock.module.css'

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
          {view.distributionCandidates.map((candidate) => {
            const card = choiceCard(cards, candidate.instanceId, { isPlayer: candidate.isPlayer })
            const identityId = choiceIdentityId(
              view.interactionKey,
              `distribute-${candidate.instanceId}`,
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
                <QuantityStepper
                  value={candidate.amount}
                  valueLabel={`${candidate.amount} assigned`}
                  {...objectIdentityProps(card, identityId)}
                  decrease={{
                    label: `Remove 1 from ${candidate.name}`,
                    disabled: !controls || view.waiting || candidate.amount <= candidate.minAmount,
                  }}
                  increase={{
                    label: `Assign 1 to ${candidate.name}`,
                    disabled: !controls || view.waiting || total >= view.maxSelect,
                  }}
                  onAdjust={(delta) => controls?.adjust(candidate.instanceId, delta)}
                />
              </div>
            )
          })}
        </div>
      </div>
      <PromptActions view={view} controls={controls} label="Submit distribution" />
    </>
  )
}

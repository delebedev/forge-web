import type { BlockersPromptView } from '@engine/state/gre-prompt-types'
import type { CardView } from '@engine/state/gre-view-types'
import type { BlockerControls } from '@engine/runtime/prompts/family'
import {
  ChoiceLabel,
  ObjectIdentity,
  choiceCard,
  choiceIdentityId,
  objectIdentityLabel,
  objectIdentityProps,
} from './ChoiceLabel'
import { cx } from '@shared/react/cx'
import styles from './PromptDock.module.css'

export function BlockersPrompt({
  view,
  controls,
  cards,
}: {
  view: BlockersPromptView
  controls: BlockerControls | null
  cards: CardView[]
}) {
  const required = new Set(view.required?.map((r) => r.instanceId))
  return (
    <>
      <div className={styles.promptBody}>
        <div className={cx(styles.targetList, styles.blockerList)}>
          {(view.blockers ?? []).map((blocker) => {
            const blockerCard = choiceCard(cards, blocker.blockerInstanceId)
            const blockerIdentity = objectIdentityLabel(blockerCard)
            return (
              <div
                key={blocker.blockerInstanceId}
                className={styles.blockerGroup}
                role="group"
                aria-label={`${blocker.blockerName}${blockerIdentity ? `, ${blockerIdentity}` : ''} blocking choices`}
                data-instance-id={blocker.blockerInstanceId}
                data-grp-id={blocker.blockerGrpId || undefined}
              >
                <strong>
                  {blocker.blockerName}
                  <ObjectIdentity card={blockerCard} />
                  {required.has(blocker.blockerInstanceId) && ' · must block'}
                </strong>
                {blocker.attackers.map((attacker) => {
                  const attackerCard = choiceCard(cards, attacker.attackerInstanceId)
                  const identityId = choiceIdentityId(
                    view.interactionKey,
                    `block-${blocker.blockerInstanceId}-${attacker.attackerInstanceId}`,
                  )
                  return (
                    <button
                      key={attacker.attackerInstanceId}
                      className={cx(styles.target, attacker.selected && styles.selected)}
                      data-instance-id={attacker.attackerInstanceId}
                      data-grp-id={attacker.grpId || undefined}
                      aria-pressed={attacker.selected}
                      {...objectIdentityProps(attackerCard, identityId)}
                      onClick={
                        controls
                          ? () => void controls.choose(blocker, attacker.attackerInstanceId)
                          : undefined
                      }
                      aria-disabled={!controls || view.waiting}
                      disabled={(!controls && !attackerCard) || Boolean(controls && view.waiting)}
                    >
                      <ChoiceLabel selected={attacker.selected}>
                        Block {attacker.name}
                        <ObjectIdentity card={attackerCard} id={identityId} described />
                      </ChoiceLabel>
                    </button>
                  )
                })}
              </div>
            )
          })}
        </div>
      </div>
      <div className={styles.promptFooter}>
        <button
          className={cx(styles.target, styles.done)}
          disabled={!controls || !view.canSubmit || view.waiting}
          onClick={() => void controls?.submit()}
        >
          Submit blockers
        </button>
      </div>
    </>
  )
}

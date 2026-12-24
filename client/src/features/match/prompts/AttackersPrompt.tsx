import type { AttackersPromptView } from '@engine/state/gre-prompt-types'
import type { CardView } from '@engine/state/gre-view-types'
import type { AttackerControls } from '@engine/runtime/prompts/family'
import { ChoiceLabel, choiceCard, choiceIdentityId, objectIdentityProps } from './ChoiceLabel'
import { cx } from '@shared/react/cx'
import styles from './PromptDock.module.css'

export function AttackersPrompt({
  view,
  controls,
  cards,
}: {
  view: AttackersPromptView
  controls: AttackerControls | null
  cards: CardView[]
}) {
  const cardFor = (id: number) => choiceCard(cards, id)
  const required = new Set(view.required?.map((r) => r.attackerInstanceId))
  return (
    <>
      <div className={styles.promptBody}>
        <div className={styles.targetList}>
          {(view.attackers ?? []).map((attacker) => {
            const identityId = choiceIdentityId(
              view.interactionKey,
              `attack-${attacker.attackerInstanceId}-${attacker.optionIndex}-${attacker.damageRecipientKey}`,
            )
            return (
              <button
                key={`${attacker.attackerInstanceId}-${attacker.optionIndex}-${attacker.damageRecipientKey}`}
                className={cx(styles.target, attacker.selected && styles.selected)}
                data-defender-id={
                  attacker.damageRecipient.playerSystemSeatId ||
                  attacker.damageRecipient.planeswalkerInstanceId
                }
                data-option-index={attacker.optionIndex}
                data-recipient={attacker.damageRecipientKey}
                data-instance-id={attacker.attackerInstanceId}
                data-grp-id={attacker.grpId || undefined}
                aria-pressed={attacker.selected}
                {...objectIdentityProps(cardFor(attacker.attackerInstanceId), identityId)}
                onClick={controls ? () => void controls.choose(attacker) : undefined}
                aria-disabled={!controls || view.waiting}
                disabled={
                  (!controls && !cardFor(attacker.attackerInstanceId)) ||
                  Boolean(controls && view.waiting)
                }
              >
                <ChoiceLabel
                  card={cardFor(attacker.attackerInstanceId)}
                  identityId={identityId}
                  selected={attacker.selected}
                >
                  {attacker.name} attacks {attacker.damageRecipientName}
                  {required.has(attacker.attackerInstanceId) && ' · must attack'}
                </ChoiceLabel>
              </button>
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
          Submit attackers
        </button>
      </div>
    </>
  )
}

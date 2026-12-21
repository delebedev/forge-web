import type { DamagePromptView } from '@engine/state/gre-prompt-types'
import type { CardView } from '@engine/state/gre-view-types'
import { ObjectIdentity, choiceCard, choiceIdentityId, objectIdentityProps } from './ChoiceLabel'
import type { DamageControls } from '@engine/runtime/prompts/family'
import { cx } from '@shared/react/cx'
import styles from './PromptDock.module.css'

export function DamagePrompt({
  view,
  controls,
  cards = [],
}: {
  view: DamagePromptView
  cards?: CardView[]
  controls: DamageControls | null
}) {
  if (view.asksIgnoreBlockers) {
    return ignoreBlockersQuestion(view, controls)
  }
  return (
    <>
      {damageRows(view, controls, cards)}
      <div className={styles.promptFooter}>
        <button
          className={cx(styles.target, styles.done)}
          disabled={!controls || !view.canSubmit || view.waiting}
          onClick={() => void controls?.submit()}
        >
          Assign damage
        </button>
      </div>
    </>
  )
}

export function damageRows(
  view: DamagePromptView,
  controls: DamageControls | null,
  cards: CardView[],
) {
  return (
    <div className={styles.promptBody}>
      <div
        className={styles.damageList}
        ref={
          view.damageAssigners.some((assigner) => assigner.canIgnoreBlockers)
            ? focusFirstControl
            : undefined
        }
      >
        {view.damageAssigners.map((assigner) => (
          <div
            key={assigner.instanceId}
            className={styles.damageAssigner}
            data-instance-id={assigner.instanceId}
            data-grp-id={assigner.grpId || undefined}
            data-damage-assigner-id={assigner.instanceId}
          >
            <strong>
              {assigner.name}
              <ObjectIdentity card={choiceCard(cards, assigner.instanceId)} />
            </strong>{' '}
            <small>
              {assigner.assignedTotal}/{assigner.totalDamage} damage assigned
            </small>
            {assigner.assignments.map((assignment) => {
              const card = choiceCard(cards, assignment.instanceId, {
                isPlayer: assignment.isDefender,
              })
              const identityId = choiceIdentityId(
                view.interactionKey,
                `damage-${assigner.instanceId}-${assignment.instanceId}`,
              )
              return (
                <div
                  key={assignment.instanceId}
                  className={styles.damageRow}
                  data-instance-id={assignment.instanceId}
                  data-grp-id={assignment.grpId || undefined}
                  data-damage-recipient-id={assignment.instanceId}
                  data-card-id={card?.instanceId}
                  data-assigned-damage={assignment.assignedDamage}
                >
                  <div>
                    <span>
                      {assignment.name}
                      <ObjectIdentity card={card} id={identityId} />
                    </span>{' '}
                    <small>
                      {assignment.isDefender ? 'defender' : `lethal ${assignment.minDamage || 0}`}
                      {assignment.maxDamage ? ` · max ${assignment.maxDamage}` : ''}
                    </small>
                  </div>
                  <div className={styles.damageControls}>
                    <button
                      className={styles.target}
                      aria-label={`Remove 1 damage from ${assignment.name}`}
                      {...objectIdentityProps(card, identityId)}
                      onClick={() => controls?.adjust(assigner, assignment, -1)}
                      disabled={!controls || view.waiting || assignment.assignedDamage <= 0}
                    >
                      −
                    </button>
                    <strong>{assignment.assignedDamage}</strong>
                    <button
                      className={styles.target}
                      aria-label={`Assign 1 damage to ${assignment.name}`}
                      {...objectIdentityProps(card, identityId)}
                      onClick={() => controls?.adjust(assigner, assignment, 1)}
                      disabled={
                        !controls ||
                        view.waiting ||
                        (assignment.maxDamage > 0
                          ? assignment.assignedDamage >= assignment.maxDamage
                          : assignment.assignedDamage >= assigner.totalDamage)
                      }
                    >
                      +
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        ))}
      </div>
    </div>
  )
}

/** No unmounts the question's buttons; the division that replaces them takes the focus. */
function focusFirstControl(list: HTMLDivElement | null) {
  list?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus()
}

/** Text only; the attacker's name opens the card preview on hover, like any prompt row with an instance id. */
function ignoreBlockersQuestion(view: DamagePromptView, controls: DamageControls | null) {
  const disabled = !controls || view.waiting
  return (
    <>
      <div className={styles.promptBody}>
        {view.damageAssigners
          .filter((assigner) => assigner.canIgnoreBlockers)
          .map((assigner) => (
            <p key={assigner.instanceId} data-ignore-blockers-question={assigner.instanceId}>
              Assign damage as though{' '}
              <strong
                data-instance-id={assigner.instanceId}
                data-grp-id={assigner.grpId || undefined}
              >
                {assigner.name}
              </strong>{' '}
              weren’t blocked?
            </p>
          ))}
      </div>
      <div className={styles.promptFooter}>
        <button
          className={cx(styles.target, styles.done)}
          data-ignore-blockers="yes"
          disabled={disabled}
          onClick={() => void controls?.ignoreBlockers()}
        >
          Yes
        </button>
        <button
          className={styles.target}
          data-ignore-blockers="no"
          disabled={disabled}
          onClick={() => void controls?.keepBlockers()}
        >
          No
        </button>
      </div>
    </>
  )
}

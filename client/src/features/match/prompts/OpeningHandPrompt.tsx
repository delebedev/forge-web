/** Text only; each card's name opens the card preview on hover, like any prompt row with an instance id. */
import type { OpeningHandPromptView } from '@engine/state/gre-prompt-types'
import type { OpeningHandControls } from '@engine/runtime/prompts/family'
import { ChoiceLabel } from './ChoiceLabel'
import { cx } from '@shared/react/cx'
import styles from './PromptDock.module.css'

export function OpeningHandPrompt({
  view,
  controls,
}: {
  view: OpeningHandPromptView
  controls: OpeningHandControls | null
}) {
  const disabled = !controls || view.waiting
  return (
    <>
      <div className={styles.promptBody}>
        <div className={styles.targetList}>
          {view.openingHandActions.map((action) => (
            <button
              key={action.index}
              className={cx(styles.target, action.selected && styles.selected)}
              data-opening-hand-action={action.index}
              aria-pressed={action.selected}
              disabled={disabled}
              onClick={() => controls?.toggle(action.index)}
            >
              <ChoiceLabel selected={action.selected}>
                <strong
                  data-instance-id={action.instanceId}
                  data-grp-id={action.grpId || undefined}
                >
                  {action.name}
                </strong>
                {action.abilityText && (
                  <small className={styles.openingHandAbility}>{action.abilityText}</small>
                )}
              </ChoiceLabel>
            </button>
          ))}
        </div>
      </div>
      <div className={styles.promptFooter}>
        <button
          className={cx(styles.target, styles.done)}
          disabled={disabled || !view.canSubmit}
          onClick={() => void controls?.submit()}
        >
          Done
        </button>
      </div>
    </>
  )
}

/** Renders the family draft; all mutations use controls bound to this interaction. */
import type { OrderPromptView } from '@engine/state/gre-prompt-types'
import type { CardView } from '@engine/state/gre-view-types'
import type { OrderControls } from '@engine/runtime/prompts/family'
import { ChoiceLabel, choiceCard } from './ChoiceLabel'
import { cx } from '@shared/react/cx'
import styles from './PromptDock.module.css'

export function OrderPrompt({
  view,
  controls,
  cards = [],
}: {
  view: OrderPromptView
  controls: OrderControls | null
  /** Cards whose faces the viewer may see, including library cards the prompt reveals. */
  cards?: CardView[]
}) {
  const faces =
    view.orderCandidates.length > 0 &&
    view.orderCandidates.every((candidate) => choiceCard(cards, candidate.instanceId))
  return (
    <>
      <div className={styles.promptBody}>
        {view.orderContextLabel && (
          <small className={styles.orderHint}>{view.orderContextLabel}</small>
        )}
        <div
          className={cx(styles.targetList, styles.orderList, faces && styles.faceRow)}
          data-count={faces ? view.orderCandidates.length : undefined}
        >
          {view.orderCandidates.map((candidate) => (
            <button
              key={candidate.instanceId}
              className={cx(
                styles.target,
                faces && styles.faceChoice,
                candidate.position != null && styles.selected,
              )}
              data-instance-id={candidate.instanceId}
              data-grp-id={candidate.grpId || undefined}
              aria-pressed={candidate.position != null}
              onClick={() => controls?.toggle(candidate.instanceId)}
              disabled={!controls || view.waiting}
            >
              {candidate.position != null && (
                <span className={styles.orderBadge}>{candidate.position}</span>
              )}
              <ChoiceLabel
                card={faces ? choiceCard(cards, candidate.instanceId) : undefined}
                selected={candidate.position != null}
                face={faces}
              >
                {candidate.name}
              </ChoiceLabel>
            </button>
          ))}
        </div>
      </div>
      <div className={styles.promptFooter}>
        <button
          className={cx(styles.target, styles.done)}
          onClick={() => void controls?.submit()}
          disabled={!controls || !view.canSubmit || view.waiting}
        >
          Submit order
        </button>
      </div>
    </>
  )
}

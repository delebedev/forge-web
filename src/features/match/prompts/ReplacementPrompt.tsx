import type { ReplacementPromptView } from '@engine/state/gre-prompt-types'
import type { CardView } from '@engine/state/gre-view-types'
import type { ReplacementControls } from '@engine/runtime/prompts/family'
import { ChoiceLabel } from './ChoiceLabel'
import { cx } from '@shared/react/cx'
import styles from './PromptDock.module.css'

export function ReplacementPrompt({
  view,
  controls,
  cards = [],
}: {
  view: ReplacementPromptView
  controls: ReplacementControls | null
  cards?: CardView[]
}) {
  const sourceOf = (id: number) => cards.find((card) => card.instanceId === id)
  const faces =
    view.replacementCandidates.length > 0 &&
    view.replacementCandidates.every((candidate) => sourceOf(candidate.sourceInstanceId))
  return (
    <div className={styles.promptBody}>
      <div
        className={cx(styles.targetList, faces && styles.faceRow)}
        data-count={faces ? view.replacementCandidates.length : undefined}
      >
        {view.replacementCandidates.map((candidate) => (
          <button
            key={candidate.replacementEffectId}
            className={cx(styles.target, faces && styles.faceChoice)}
            data-instance-id={candidate.sourceInstanceId || undefined}
            data-replacement-effect-id={candidate.replacementEffectId}
            onClick={() => void controls?.choose(candidate.replacementEffectId)}
            disabled={!controls || view.waiting}
          >
            <ChoiceLabel card={sourceOf(candidate.sourceInstanceId)} face={faces}>
              {candidate.name}
            </ChoiceLabel>
            <small className={styles.choiceState}>{candidate.detail}</small>
          </button>
        ))}
      </div>
    </div>
  )
}

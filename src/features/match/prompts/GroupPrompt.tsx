/** Renders the family draft; all mutations use controls bound to this interaction. */
import type { GroupPromptView } from '@engine/state/gre-prompt-types'
import type { CardView } from '@engine/state/gre-view-types'
import type { GroupControls } from '@engine/runtime/prompts/family'
import { ChoiceFace, ChoiceLabel, choiceCard } from './ChoiceLabel'
import { cx } from '@shared/react/cx'
import styles from './PromptDock.module.css'

export function GroupPrompt({
  view,
  controls,
  cards = [],
}: {
  view: GroupPromptView
  controls: GroupControls | null
  /** Cards whose faces the viewer may see, including library cards the prompt reveals. */
  cards?: CardView[]
}) {
  return (
    <>
      <div className={styles.promptBody}>
        <div className={styles.groupList}>
          <div className={styles.groupSpecs}>
            {view.groupSpecs.map((spec) => (
              <div key={spec.index} className={styles.groupSpec} data-group-index={spec.index}>
                <strong>{spec.label}</strong>{' '}
                <small>
                  {spec.count}/
                  {spec.lowerBound === spec.upperBound
                    ? spec.upperBound
                    : `${spec.lowerBound}-${spec.upperBound}`}{' '}
                  cards
                </small>
              </div>
            ))}
          </div>
          <div className={styles.groupCards} data-count={view.groupCandidates.length}>
            {view.groupCandidates.map((candidate) => {
              const card = choiceCard(cards, candidate.instanceId)
              return (
                <div
                  key={candidate.instanceId}
                  className={styles.groupCard}
                  data-card={candidate.name}
                  data-instance-id={candidate.instanceId}
                  data-grp-id={candidate.grpId || undefined}
                >
                  {card && <ChoiceFace card={card} />}
                  <div>
                    <strong>{candidate.name}</strong>
                  </div>
                  <div className={styles.groupControls}>
                    {view.groupSpecs.map((spec) => (
                      <button
                        key={spec.index}
                        className={cx(
                          styles.target,
                          candidate.selectedGroup === spec.index && styles.selected,
                        )}
                        data-group-index={spec.index}
                        data-group-zone-type={spec.zoneType}
                        data-group-sub-zone-type={spec.subZoneType}
                        aria-pressed={candidate.selectedGroup === spec.index}
                        onClick={() => controls?.move(candidate.instanceId, spec.index)}
                        disabled={!controls || view.waiting}
                      >
                        <ChoiceLabel selected={candidate.selectedGroup === spec.index}>
                          {spec.label}
                        </ChoiceLabel>
                      </button>
                    ))}
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      </div>
      <div className={styles.promptFooter}>
        <button
          className={cx(styles.target, styles.done)}
          onClick={() => void controls?.submit()}
          disabled={!controls || !view.canSubmit || view.waiting}
        >
          {view.mulliganBottom == null ? 'Submit groups' : 'Put on bottom'}
        </button>
      </div>
    </>
  )
}

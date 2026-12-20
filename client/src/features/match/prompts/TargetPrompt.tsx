import type { TargetPromptView } from '@engine/state/gre-prompt-types'
import type { CardView } from '@engine/state/gre-view-types'
import type { TargetControls } from '@engine/runtime/prompts/family'
import { ChoiceLabel, choiceCard, choiceIdentityId, objectIdentityProps } from './ChoiceLabel'
import { cx } from '@shared/react/cx'
import styles from './PromptDock.module.css'

/** One group taking one target: the heading says "Choose a target", so its count adds nothing. */
export function isSingleTarget(groups: NonNullable<TargetPromptView['targetGroups']>): boolean {
  return groups.length === 1 && groups[0]!.max === 1
}

export function TargetPrompt({
  view,
  controls,
  cards,
}: {
  view: TargetPromptView
  controls: TargetControls | null
  cards: CardView[]
}) {
  return (
    <>
      <div className={styles.promptBody}>
        {view.targetGroups && (
          <div
            className={styles.targetProgress}
            data-single-target={isSingleTarget(view.targetGroups) || undefined}
          >
            {view.targetGroups.map((group) => (
              <span key={group.index}>
                {view.targetGroups!.length > 1 ? `Selection ${group.index} · ` : ''}
                {group.selected} /{' '}
                {group.min === group.max ? group.max : `${group.min}–${group.max}`} targets
              </span>
            ))}
          </div>
        )}

        <div className={styles.targetList}>
          {view.candidates.map((target) => {
            const card = choiceCard(cards, target.targetInstanceId, { isPlayer: target.isPlayer })
            const identityId = choiceIdentityId(
              view.interactionKey,
              `target-${target.targetIdx}-${target.targetInstanceId}`,
            )
            return (
              <button
                key={`${target.targetIdx}:${target.targetInstanceId}:${target.legalAction}`}
                className={cx(
                  styles.target,
                  target.isPlayer && styles.playerChoice,
                  target.selected && styles.selected,
                )}
                data-target-index={target.targetIdx}
                data-instance-id={target.targetInstanceId}
                data-legal-action={target.legalAction}
                data-grp-id={target.grpId || undefined}
                aria-pressed={target.selected}
                {...objectIdentityProps(card, identityId)}
                onClick={controls ? () => void controls.choose(target) : undefined}
                aria-disabled={!controls || view.waiting}
                disabled={(!controls && !card) || Boolean(controls && view.waiting)}
              >
                <ChoiceLabel card={card} identityId={identityId} selected={target.selected}>
                  {target.name}
                </ChoiceLabel>
                {/* Pointer guidance only: the row's name stays the player's name. */}
                {target.isPlayer && <small aria-hidden>Player · or choose the life total</small>}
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
          Submit targets
        </button>
        {view.canCancel && (
          <button
            className={styles.target}
            disabled={!controls || view.waiting}
            onClick={() => void controls?.cancel()}
          >
            Cancel
          </button>
        )}
      </div>
    </>
  )
}

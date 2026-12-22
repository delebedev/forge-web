import type { NumericPromptView } from '@engine/state/gre-prompt-types'
import type { NumericControls } from '@engine/runtime/prompts/family'
import { cx } from '@shared/react/cx'
import styles from './PromptDock.module.css'

export function NumericPrompt({
  view,
  controls,
}: {
  view: NumericPromptView
  controls: NumericControls | null
}) {
  const noun = view.unit ?? (view.numericAmount ? 'amount' : 'X')
  return (
    <>
      <div className={styles.promptBody}>
        <div className={styles.numericChoice} role="group" aria-label={`Choose ${noun}`}>
          <button
            className={styles.target}
            aria-label={`Decrease ${noun}`}
            onClick={() => controls?.adjust(-1)}
            disabled={!controls || view.waiting || !view.decrementEnabled}
          >
            −
          </button>
          <strong
            aria-live="polite"
            aria-label={`${noun === 'amount' ? 'Amount' : noun} is ${view.numericValue}`}
          >
            {view.numericValue}
          </strong>
          <button
            className={styles.target}
            aria-label={`Increase ${noun}`}
            onClick={() => controls?.adjust(1)}
            disabled={!controls || view.waiting || !view.incrementEnabled}
          >
            +
          </button>
        </div>
      </div>
      <div className={styles.promptFooter}>
        <button
          className={cx(styles.target, styles.done)}
          onClick={() => void controls?.submit()}
          disabled={!controls || !view.canSubmit || view.waiting}
        >
          {view.numericAmount || view.unit
            ? `Choose ${view.numericValue}`
            : `Choose X = ${view.numericValue}`}
        </button>
      </div>
    </>
  )
}

import type { ReactNode } from 'react'
import { cx } from '@shared/react/cx'
import styles from './PromptDock.module.css'

export function PromptActions({
  view,
  controls,
  label,
  children,
}: {
  view: { canSubmit?: boolean; waiting?: boolean }
  controls: { submit: () => unknown } | null
  label: string
  children?: ReactNode
}) {
  return (
    <div className={styles.promptFooter}>
      <button
        type="button"
        className={cx(styles.target, styles.done)}
        disabled={!controls || !view.canSubmit || view.waiting}
        onClick={() => void controls?.submit()}
      >
        {label}
      </button>
      {children}
    </div>
  )
}

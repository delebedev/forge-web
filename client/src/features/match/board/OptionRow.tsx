import type { ComponentProps } from 'react'
import { cx } from '@shared/react/cx'
import styles from './OptionRow.module.css'

export function OptionRow({
  next,
  children,
  className,
  ...props
}: ComponentProps<'button'> & { next?: boolean }) {
  return (
    <button type="button" className={cx(styles.row, className)} {...props}>
      {children}
      {next && (
        <span className={styles.next} aria-hidden="true">
          ›
        </span>
      )}
    </button>
  )
}

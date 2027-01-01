import { type ReactNode, useEffect, useState } from 'react'
import styles from './LoadingStatus.module.css'

type LoadingStatusProps = {
  note?: ReactNode
  title: string
  detail?: string | undefined
  slowDetail?: string | undefined
  progress?: { label: string; percent: number } | undefined
  action?: { label: string; onClick: () => void; disabled?: boolean } | undefined
  /** Center over a positioned surface such as the playmat. Otherwise reserve room in the page. */
  overlay?: boolean
}

export function LoadingStatus({
  note,
  title,
  detail,
  slowDetail,
  progress,
  action,
  overlay,
}: LoadingStatusProps) {
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    if (!slowDetail) {
      return
    }
    const timer = window.setTimeout(() => setSlow(true), 8000)
    return () => window.clearTimeout(timer)
  }, [slowDetail])

  return (
    <div
      className={overlay ? styles.overlay : styles.space}
      data-loading-status={!overlay || undefined}
    >
      <div className={styles.loading}>
        <div role="status">
          <div className={styles.title} role="heading" aria-level={2}>
            {title}
          </div>
        </div>
        <div
          role="progressbar"
          aria-label={progress?.label ?? title}
          aria-valuenow={progress?.percent}
        >
          <span style={progress && { width: `${progress.percent}%` }} />
        </div>
        <div className={styles.detail} role={progress ? undefined : 'status'}>
          {slow && slowDetail && !progress ? slowDetail : detail}
        </div>
        {action && (
          <button type="button" disabled={action.disabled} onClick={action.onClick}>
            {action.label}
          </button>
        )}
        {note}
      </div>
    </div>
  )
}

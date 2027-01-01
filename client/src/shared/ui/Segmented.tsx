import type { ReactNode } from 'react'
import styles from './Segmented.module.css'

/** A few choices side by side, one of them on. */
export function Segmented<T extends string>({
  navigation,
  label,
  value,
  options,
  onChange,
}: {
  navigation?: boolean
  label: string
  value: T
  options: Record<T, ReactNode>
  onChange: (value: T) => void
}) {
  return (
    <div
      className={navigation ? styles.navigation : styles.segmented}
      role="group"
      aria-label={label}
    >
      {(Object.keys(options) as T[]).map((option) => (
        <button
          key={option}
          type="button"
          aria-pressed={option === value}
          onClick={() => onChange(option)}
        >
          {options[option]}
        </button>
      ))}
    </div>
  )
}

import styles from './PromptDock.module.css'

type Step = {
  label: string
  disabled: boolean
  'data-cto-id'?: number
  'data-grp-id'?: number
}

export function QuantityStepper({
  value,
  valueLabel,
  decrease,
  increase,
  onAdjust,
  ...identity
}: {
  value: number
  valueLabel?: string
  decrease: Step
  increase: Step
  onAdjust: (delta: -1 | 1) => void
  'aria-describedby'?: string
}) {
  function step({ label, ...props }: Step, delta: -1 | 1) {
    return (
      <button
        type="button"
        className={styles.target}
        aria-label={label}
        {...identity}
        {...props}
        onClick={() => onAdjust(delta)}
      >
        {delta === 1 ? '+' : '−'}
      </button>
    )
  }
  return (
    <div className={styles.damageControls}>
      {step(decrease, -1)}
      <strong aria-label={valueLabel}>{value}</strong>
      {step(increase, 1)}
    </div>
  )
}

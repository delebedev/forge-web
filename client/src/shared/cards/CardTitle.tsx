import { useLayoutEffect, useRef } from 'react'
import { parseManaSymbols } from './mana'
import { fitCardText } from './card-text-fit'
import styles from './ComposedCardBody.module.css'

export function CardTitle({
  name,
  cost,
  modified,
}: {
  name: string
  cost: string
  modified?: boolean
}) {
  const ref = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    return ref.current ? fitCardText(ref.current, 'title') : undefined
  }, [name, cost, modified])

  return (
    <div className={styles.titleBar}>
      <span ref={ref} className={styles.cardName}>
        {name}
      </span>
      <span className={styles.mana} data-modified-cost={modified || undefined} aria-label={cost}>
        {parseManaSymbols(cost).map((symbol, index) => (
          <i key={`${symbol.label}-${index}`} className={symbol.classes} aria-hidden="true" />
        ))}
      </span>
    </div>
  )
}

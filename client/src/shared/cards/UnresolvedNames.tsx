import { useId } from 'react'
import { Button } from '@shared/ui/Button'
import type { UnresolvedName } from './unresolved-card-names'
import styles from './UnresolvedNames.module.css'

/** Names the engine could not resolve, each with its closest card when one is near. */
export function UnresolvedNames({
  names,
  disabled,
  onAccept,
  onContinueWithout,
}: {
  names: UnresolvedName[]
  disabled: boolean
  onAccept: (names: UnresolvedName[]) => void
  onContinueWithout: () => void
}) {
  const suggested = names.filter(({ suggestion }) => suggestion)
  const titleId = useId()
  return (
    <section className={styles.unresolved} aria-labelledby={titleId} role="alert">
      <h3 id={titleId} className={styles.unresolvedTitle}>
        {names.length === 1 ? 'One card wasn’t found' : `${names.length} cards weren’t found`}
      </h3>
      <ul className={styles.unresolvedList}>
        {names.map((entry) => (
          <li key={entry.name} className={styles.unresolvedRow}>
            <div className={styles.unresolvedText}>
              <span className={styles.unresolvedName}>{entry.name}</span>
              <span className={styles.unresolvedHint}>
                {entry.suggestion ? (
                  <>
                    {entry.kind === 'alchemy_prefix'
                      ? 'The rebalanced version isn’t available. Use '
                      : 'Did you mean '}
                    <strong>{entry.suggestion}</strong>
                    {entry.kind === 'alchemy_prefix' ? ' instead?' : '?'}
                  </>
                ) : (
                  'No close match. Fix the line or leave the card out.'
                )}
              </span>
            </div>
            {entry.suggestion && (
              <Button
                size="compact"
                variant="secondary"
                disabled={disabled}
                onClick={() => onAccept([entry])}
              >
                Use {entry.suggestion}
              </Button>
            )}
          </li>
        ))}
      </ul>
      <div className={styles.unresolvedActions}>
        {suggested.length > 1 && (
          <Button size="compact" disabled={disabled} onClick={() => onAccept(suggested)}>
            Use all {suggested.length} suggestions
          </Button>
        )}
        <Button size="compact" variant="secondary" disabled={disabled} onClick={onContinueWithout}>
          {names.length === 1 ? 'Continue without it' : `Continue without these ${names.length}`}
        </Button>
      </div>
    </section>
  )
}

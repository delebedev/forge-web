import { useState } from 'react'
import { Modal } from '@shared/ui/Modal'
import { Segmented } from '@shared/ui/Segmented'
import { PHASES } from './PhaseRail'
import { OptionRow } from './OptionRow'
import styles from './TurnStops.module.css'

const groups = [
  {
    name: 'Outside combat',
    steps: PHASES.filter((p) => p.name !== 'Combat').flatMap((p) => p.steps),
  },
  { name: 'Combat', steps: PHASES.find((p) => p.name === 'Combat')!.steps },
]

export function TurnStops({
  disabled,
  stops,
  toggle,
  defaults,
  reset,
  close,
}: {
  disabled: boolean
  stops: Set<string>
  toggle: (key: string) => void
  defaults?: ReadonlySet<string>
  reset?: (scope: 'self' | 'opponent') => void
  close: () => void
}) {
  const [scope, setScope] = useState<'self' | 'opponent'>('self')
  const changed =
    defaults &&
    groups.some((group) =>
      group.steps.some(([key]) => {
        const id = scope + ':' + key
        return defaults.has(id) !== stops.has(id)
      }),
    )
  return (
    <Modal
      zIndex={500}
      open
      compact
      onClose={close}
      title="Turn stops"
      subtitle="Pause at checked steps when you can act."
      headerActions={
        <Segmented
          navigation
          label="Whose turn"
          value={scope}
          onChange={setScope}
          options={{ self: 'My turn', opponent: 'Opponents’ turns' }}
        />
      }
    >
      <div className={styles.stopLists}>
        {groups.map((group) => (
          <section key={group.name} aria-label={group.name}>
            <h3>{group.name}</h3>
            {group.steps.map(([key, label]) => {
              const id = scope + ':' + key
              return (
                <OptionRow
                  key={id}
                  type="button"
                  disabled={disabled}
                  aria-pressed={stops.has(id)}
                  onClick={() => toggle(id)}
                >
                  {label}
                  <span aria-hidden="true">{stops.has(id) ? '✓' : ''}</span>
                </OptionRow>
              )
            })}
            {group.name === 'Outside combat' && (
              <div className={styles.stopActions}>
                {reset && (
                  <OptionRow
                    type="button"
                    disabled={disabled || !changed}
                    onClick={() => reset(scope)}
                  >
                    Restore defaults
                  </OptionRow>
                )}
              </div>
            )}
          </section>
        ))}
      </div>
    </Modal>
  )
}

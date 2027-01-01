import { cx } from '@shared/react/cx'
import styles from './PhaseRail.module.css'

export const PHASES = [
  {
    name: 'Beginning',
    phases: ['Beginning', 'Untap', 'Upkeep', 'Draw'],
    steps: [
      ['upkeep', 'Upkeep'],
      ['draw', 'After drawing'],
    ],
  },
  { name: 'Main 1', phases: ['Main1'], steps: [['main1', 'First main phase']] },
  {
    name: 'Combat',
    phases: ['Combat'],
    steps: [
      ['begincombat', 'Before attackers'],
      ['declareattack', 'After attackers'],
      ['declareblock', 'After blockers'],
      ['firststrike', 'After first-strike damage'],
      ['combatdamage', 'After combat damage'],
      ['endcombat', 'End of combat'],
    ],
  },
  { name: 'Main 2', phases: ['Main2'], steps: [['main2', 'Second main phase']] },
  { name: 'Ending', phases: ['End', 'Ending'], steps: [['end', 'End step']] },
]

/** The board shows progress. The game menu owns stop preferences. */
export function PhaseRail({
  seat,
  taking,
  phaseName,
  stepName,
  spectating = false,
}: {
  seat: 'self' | 'opponent'
  taking: boolean
  phaseName: string
  stepName: string
  /** A replay or watched game has no "you": the head names the side instead. */
  spectating?: boolean
}) {
  const current = PHASES.findIndex(
    (phase) => phase.phases.includes(phaseName) || phase.phases.includes(stepName),
  )
  return (
    <nav
      className={styles.phaseRail}
      data-seat={seat}
      data-taking={taking}
      data-spectating={spectating || undefined}
      aria-label="Turn phases"
    >
      {PHASES.map((phase, index) => {
        const active =
          taking && (phase.phases.includes(phaseName) || phase.phases.includes(stepName))
        const state = active ? 'current' : taking && index < current ? 'past' : 'upcoming'
        return (
          <span
            key={phase.name}
            className={cx(styles.readOnly, active && styles.active)}
            data-state={state}
            aria-current={active ? 'step' : undefined}
          >
            {phase.name}
          </span>
        )
      })}
    </nav>
  )
}

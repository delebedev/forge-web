import { REVIEW_INTERACTIONS } from './interaction-catalogue'
import styles from './InteractionCatalogue.module.css'

export function InteractionCatalogue() {
  return (
    <section aria-labelledby="interactions-title">
      <h2 id="interactions-title">Interactions</h2>
      <p>Starting a game replaces the current solo game on this device.</p>
      <ul className={styles.list} role="list">
        {REVIEW_INTERACTIONS.map(({ title, goal, puzzle }) => (
          <li key={title}>
            <a href={puzzle ? `/dev/puzzle/${puzzle}?review=1` : '/dev/game?review=1'}>
              <strong>{title}</strong>
              <span>{goal}</span>
            </a>
          </li>
        ))}
      </ul>
    </section>
  )
}

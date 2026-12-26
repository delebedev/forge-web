import { CARD_STATES, REVIEW_INTERACTIONS } from './interaction-catalogue'
import styles from './InteractionCatalogue.module.css'

export function InteractionCatalogue() {
  return (
    <>
      <section aria-labelledby="card-states">
        <h2 id="card-states">Battlefield states</h2>
        <p>
          Hover to inspect a card. Reopen a position to reset it. Starting a game replaces the
          current solo game on this device.
        </p>
        <Positions items={CARD_STATES} />
      </section>
      <section aria-labelledby="interactions-title">
        <h2 id="interactions-title">Interactions</h2>
        <Positions items={REVIEW_INTERACTIONS} />
      </section>
    </>
  )
}

function Positions({ items }: { items: typeof REVIEW_INTERACTIONS }) {
  return (
    <ul className={styles.list} role="list">
      {items.map(({ title, goal, puzzle }) => (
        <li key={title}>
          <a href={puzzle ? `/dev/puzzle/${puzzle}?review=1` : '/dev/game?review=1'}>
            <strong>{title}</strong>
            <span>{goal}</span>
          </a>
        </li>
      ))}
    </ul>
  )
}

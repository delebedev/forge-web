import { useMemo } from 'react'
import type { CardIndex } from '@shared/cards/card-index'
import { hydratedCard, type LibraryCard } from './deck-value'
import styles from './DeckScreen.module.css'

export function CompanionPicker({
  index,
  choice,
  onChoose,
  problem,
}: {
  index: CardIndex | null
  choice?: LibraryCard
  onChoose: (cards: LibraryCard[]) => void
  problem?: string
}) {
  const options = useMemo(() => index?.cards.filter((card) => card.hasCompanion) ?? [], [index])
  return (
    <div className={styles.companion}>
      <select
        aria-label="Companion"
        value={choice?.name ?? ''}
        onChange={(event) => {
          const card = index?.card(event.currentTarget.value)
          onChoose(card ? [hydratedCard({ cardName: card.name, quantity: 1 }, card)] : [])
        }}
      >
        <option value="">{choice ? 'Remove companion' : 'Add companion'}</option>
        {choice && !options.some((card) => card.name === choice.name) && (
          <option>{choice.name}</option>
        )}
        {options.map((card) => (
          <option key={card.name}>{card.name}</option>
        ))}
      </select>
      {problem && <p role="status">{problem}</p>}
    </div>
  )
}

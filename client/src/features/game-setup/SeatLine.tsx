import { DeckBracket } from '@features/decks/DeckBracket'
import { ViewDeck } from '@features/decks/ViewDeck'
import type { DeckDetail } from '@shared/api/contracts'
import { canWarmEngine } from './warm-engine'
import styles from './GameSetup.module.css'

/** Under a seat's chosen deck: the way to see it and, once there are two to compare, its bracket. */
export function SeatLine({
  seat,
  owner,
  deck,
  compare,
}: {
  seat: string
  owner: string
  deck: DeckDetail
  compare: boolean
}) {
  return (
    <div className={styles.deckLine}>
      <ViewDeck seat={seat} owner={owner} />
      {/* Visiting Play alone must not start the engine; opening the deck checks its bracket. */}
      {compare && canWarmEngine() && <DeckBracket deck={deck} quiet />}
    </div>
  )
}

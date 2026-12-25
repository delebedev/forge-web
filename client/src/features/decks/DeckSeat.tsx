import type { ReactNode } from 'react'
import { cardPicture } from '@shared/cards/card-picture'
import { scryfallUrl } from '@shared/cards/scryfall'
import type { SeatDeck } from './open-seat'
import { SeatLinks } from './SeatLinks'
import styles from './DeckSeat.module.css'

/** A seat with its deck, and the ways to see and change it. */
export function DeckSeat({
  empty,
  children,
  ...seat
}: SeatDeck & {
  /** Says what plays here while no deck is chosen. */
  empty: string
  children?: ReactNode
}) {
  const { deck, owner } = seat
  const cover =
    deck?.commandZone?.[0] ??
    deck?.cards.find((card) => !/^(Forest|Mountain|Plains|Island|Swamp)$/.test(card.name)) ??
    deck?.cards[0]
  return (
    <div className={styles.seat} role="group" aria-label={owner}>
      {cover ? (
        <img src={cardPicture(scryfallUrl(cover))} alt="" />
      ) : (
        <div className={styles.back} aria-hidden="true" />
      )}
      <div>
        <span>{owner}</span>
        <h3>{deck?.name ?? empty}</h3>
        <SeatLinks {...seat}>{children}</SeatLinks>
      </div>
    </div>
  )
}

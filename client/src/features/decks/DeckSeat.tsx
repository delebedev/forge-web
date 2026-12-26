import type { ReactNode } from 'react'
import { cardPicture } from '@shared/cards/card-picture'
import { artCropUrl, scryfallUrl } from '@shared/cards/scryfall'
import type { SeatDeck } from './open-seat'
import { SeatLinks } from './SeatLinks'
import styles from './DeckSeat.module.css'

/** A seat with its deck, and the ways to see and change it. */
export function DeckSeat({
  empty,
  matchup,
  children,
  ...seat
}: SeatDeck & {
  /** Says what plays here while no deck is chosen. */
  empty: string
  matchup?: boolean
  children?: ReactNode
}) {
  const { deck, owner } = seat
  const cover = matchup
    ? (deck?.commandZone?.[0] ?? deck?.cards[0])
    : (deck?.commandZone?.[0] ??
      deck?.cards.find((card) => !/^(Forest|Mountain|Plains|Island|Swamp)$/.test(card.name)) ??
      deck?.cards[0])
  return (
    <div
      className={styles.seat}
      data-matchup={matchup ? '' : undefined}
      data-mine={seat.seat === 'mine' ? '' : undefined}
      role="group"
      aria-label={owner}
    >
      {cover ? (
        <img
          src={
            matchup
              ? artCropUrl(scryfallUrl({ name: cover.name }))
              : cardPicture(scryfallUrl(cover))
          }
          alt=""
        />
      ) : (
        <div className={styles.back} aria-hidden="true">
          {seat.change === 'tiles' && (
            <svg
              viewBox="0 0 24 24"
              width="22"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              {empty === 'A random deck' ? (
                <path d="M3 6h2c6 0 7 12 13 12h3m-3-3 3 3-3 3M3 18h2c2 0 3-1 5-4m4-5c2-3 3-3 5-3h2m-3-3 3 3-3 3" />
              ) : (
                <path d="M12 5v14M5 12h14" />
              )}
            </svg>
          )}
        </div>
      )}
      <div>
        <div className={styles.label}>
          <span>{owner}</span>
          {children}
        </div>
        <h3>{deck?.name ?? empty}</h3>
        <SeatLinks {...seat} />
      </div>
    </div>
  )
}

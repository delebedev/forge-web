import { useId, type ReactNode } from 'react'
import { artCropUrl, CARD_BACK_URL, scryfallUrl } from '@shared/cards/scryfall'
import { cx } from '@shared/react/cx'
import { DeckColors } from './DeckColors'
import styles from './DeckTiles.module.css'

/** A deck among others to choose from. */
export function DeckTile({
  name,
  cardCount,
  cover,
  colors,
  about,
  unfinished = false,
  chosen,
  disabled,
  onChoose,
}: {
  name: string
  cardCount: number
  cover: string | undefined
  colors?: string[]
  about?: ReactNode
  /** It cannot start a game yet. */
  unfinished?: boolean
  chosen?: boolean
  disabled?: boolean
  onChoose: () => void
}) {
  const colorsId = useId()
  return (
    <button
      type="button"
      className={cx(styles.deckTile, unfinished && styles.unfinished)}
      disabled={disabled}
      aria-label={`${name} ${cardCount} cards`}
      aria-describedby={colors?.length ? colorsId : undefined}
      aria-pressed={chosen}
      onClick={onChoose}
    >
      <img src={artCropUrl(cover ? scryfallUrl({ name: cover }) : CARD_BACK_URL)} alt="" />
      <div>
        <span className={styles.deckName}>{name}</span>
        {(about || colors) && (
          <span className={styles.about}>
            {about}
            {colors && <DeckColors id={colorsId} colors={colors} />}
          </span>
        )}
      </div>
    </button>
  )
}

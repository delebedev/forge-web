import type { Printing } from '@contract/wire-schemas'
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
  printing,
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
  printing?: Printing
  colors?: string[]
  about?: ReactNode
  /** It cannot start a game yet. */
  unfinished?: boolean
  chosen?: boolean
  disabled?: boolean
  onChoose: () => void
}) {
  const colorsId = useId()
  const split = name.indexOf(' - ')
  const title = split < 0 ? name : name.slice(0, split)
  const subtitle = split < 0 ? null : name.slice(split + 3)
  return (
    <button
      type="button"
      className={cx(styles.deckTile, unfinished && styles.unfinished)}
      title={name}
      disabled={disabled}
      aria-label={`${name} ${cardCount} cards`}
      aria-describedby={colors?.length ? colorsId : undefined}
      aria-pressed={chosen}
      onClick={onChoose}
    >
      <img
        src={artCropUrl(cover ? scryfallUrl({ name: cover, printing }) : CARD_BACK_URL)}
        alt=""
      />
      <div>
        <span className={styles.deckName}>{title}</span>
        <span className={styles.about}>
          <span>{unfinished ? about : subtitle || about}</span>
          {!!colors?.length && (
            <DeckColors id={colorsId} colors={[...'WUBRG'].filter((c) => colors.includes(c))} />
          )}
        </span>
      </div>
      {chosen && (
        <span aria-hidden="true" className={styles.check}>
          ✓
        </span>
      )}
    </button>
  )
}

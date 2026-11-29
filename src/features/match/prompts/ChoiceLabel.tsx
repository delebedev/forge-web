import type { ReactNode } from 'react'
import { GAME_OBJECT_TYPE_TOKEN, type CardView } from '@engine/state/gre-state'
import { artCropUrl } from '@shared/cards/scryfall'
import styles from './PromptDock.module.css'

/** Names what kind of object a choice is when it is not a plain card. */
export function objectIdentityLabel(card: CardView | undefined): string | undefined {
  const token = card?.objectType === GAME_OBJECT_TYPE_TOKEN
  if (token && card.copy) {
    return 'Token copy'
  }
  // Most token names already end in "Token"; repeating it adds no distinction.
  if (token && !/\btoken$/i.test(card.name)) {
    return 'Token'
  }
  if (card?.copy) {
    return 'Copy'
  }
  return undefined
}

/** Marks a token or copy so it stays distinguishable from a card with the same name. */
export function ObjectIdentity({ card }: { card: CardView | undefined }) {
  const label = objectIdentityLabel(card)
  return label ? <small className={styles.choiceIdentity}>{label}</small> : null
}

export function ChoiceLabel({
  children,
  card,
  selected = false,
  unavailable = false,
}: {
  children: ReactNode
  card?: CardView
  selected?: boolean
  unavailable?: boolean
}) {
  return (
    <>
      {card?.imageUrl && (
        <img className={styles.choiceArt} src={artCropUrl(card.imageUrl)} alt="" />
      )}
      <span>{children}</span>
      <ObjectIdentity card={card} />
      {unavailable && <small className={styles.choiceState}>Unavailable</small>}
      {selected && (
        <small className={styles.choiceState} aria-hidden="true">
          ✓
        </small>
      )}
    </>
  )
}

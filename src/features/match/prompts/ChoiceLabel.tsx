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

/**
 * Describes a token or copy on its control without changing the control's accessible name,
 * so same-named originals and copies keep stable names and still read differently.
 */
export function objectIdentityProps(card: CardView | undefined): { 'aria-description'?: string } {
  const label = objectIdentityLabel(card)
  return label ? { 'aria-description': label } : {}
}

/**
 * Marks a token or copy so it stays distinguishable from a card with the same name.
 * Inside a control, pass `described` and spread `objectIdentityProps` onto that control.
 */
export function ObjectIdentity({
  card,
  described = false,
}: {
  card: CardView | undefined
  described?: boolean
}) {
  const label = objectIdentityLabel(card)
  return label ? (
    <small className={styles.choiceIdentity} aria-hidden={described || undefined}>
      {label}
    </small>
  ) : null
}

export function ChoiceLabel({
  children,
  card,
  selected = false,
  unavailable = false,
  identity = true,
}: {
  children: ReactNode
  card?: CardView
  selected?: boolean
  unavailable?: boolean
  /** False when `card` is not the choice itself, such as a replacement effect's source. */
  identity?: boolean
}) {
  return (
    <>
      {card?.imageUrl && (
        <img className={styles.choiceArt} src={artCropUrl(card.imageUrl)} alt="" />
      )}
      <span>{children}</span>
      {identity && <ObjectIdentity card={card} described />}
      {unavailable && <small className={styles.choiceState}>Unavailable</small>}
      {selected && (
        <small className={styles.choiceState} aria-hidden="true">
          ✓
        </small>
      )}
    </>
  )
}

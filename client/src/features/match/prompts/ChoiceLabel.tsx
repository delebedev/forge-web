import type { ReactNode } from 'react'
import type { CardView } from '@engine/state/gre-view-types'
import { GameObjectType } from '@engine/generated/gre'
import { artCropUrl } from '@shared/cards/scryfall'
import { ComposedCardBody, cardBodyFromView } from '@shared/cards/ComposedCardBody'
import styles from './PromptDock.module.css'

/** Names what kind of object a choice is when it is not a plain card. */
export function objectIdentityLabel(card: CardView | undefined): string | undefined {
  const token = card?.objectType === GameObjectType.Token
  if (token && card.copy) {
    return 'Token copy'
  }
  // Most token names already end in "Token"; repeating it adds no distinction.
  if (token && !/\btoken$/i.test(card.name)) {
    return 'Token'
  }
  // A nontoken copy, such as a Clone, once the engine flags it.
  if (card?.copy) {
    return 'Copy'
  }
  return undefined
}

/**
 * The card behind a choice row. A player has no card, even when its seat id equals
 * some object's instance id.
 */
export function choiceCard(
  cards: CardView[],
  id: number,
  { isPlayer = false }: { isPlayer?: boolean } = {},
): CardView | undefined {
  return isPlayer ? undefined : cards.find((card) => card.instanceId === id)
}

/** A document-unique id for one row's marker within the displayed interaction. */
export function choiceIdentityId(interactionKey: number, row: string): string {
  return `choice-identity-${interactionKey}-${row}`
}

/**
 * Points a control at its row's visible marker without changing the control's accessible
 * name, so same-named originals and copies keep stable names and still read differently.
 */
export function objectIdentityProps(
  card: CardView | undefined,
  id: string,
): { 'aria-describedby'?: string } {
  return objectIdentityLabel(card) ? { 'aria-describedby': id } : {}
}

/**
 * Marks a token or copy so it stays distinguishable from a card with the same name.
 * Inside a control, pass `described`; the control references `id` via `objectIdentityProps`.
 */
export function ObjectIdentity({
  card,
  id,
  described = false,
}: {
  card: CardView | undefined
  id?: string
  described?: boolean
}) {
  const label = objectIdentityLabel(card)
  return label ? (
    <small id={id} className={styles.choiceIdentity} aria-hidden={described || undefined}>
      {label}
    </small>
  ) : null
}

/**
 * The printed face of a card choice, for a tray. Decorative: the control keeps its text label as its
 * accessible name, so a choice reads the same with or without its face.
 */
export function ChoiceFace({ card }: { card: CardView }) {
  return (
    <span className={styles.choiceFace} aria-hidden="true">
      <ComposedCardBody card={cardBodyFromView(card)} decorativeArt />
    </span>
  )
}

export function ChoiceLabel({
  children,
  card,
  identityId,
  selected = false,
  unavailable = false,
  face = false,
}: {
  children: ReactNode
  card?: CardView
  /** The marker id the control references. Omit when `card` is not the choice itself. */
  identityId?: string
  selected?: boolean
  unavailable?: boolean
  /** Shows the card's printed face instead of its art thumbnail. */
  face?: boolean
}) {
  return (
    <>
      {card && face ? (
        <ChoiceFace card={card} />
      ) : (
        card?.artwork && (
          <img className={styles.choiceArt} src={artCropUrl(card.artwork.imageUrl)} alt="" />
        )
      )}
      <span>{children}</span>
      {identityId && <ObjectIdentity card={card} id={identityId} described />}
      {unavailable && <small className={styles.choiceState}>Unavailable</small>}
      {selected && (
        <small className={styles.choiceState} aria-hidden="true">
          ✓
        </small>
      )}
    </>
  )
}

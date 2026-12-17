import { useEffect, useRef, useState } from 'react'
import { GameObjectType } from '@engine/generated/gre'
import type { CardView } from '@engine/state/gre-view-types'
import { ComposedCardBody, cardBodyFromView } from '../../../shared/cards/ComposedCardBody'
import { isRenderableStackCard } from './StackPanel'
import styles from './OpponentPlay.module.css'

/** Long enough to read a card name and glance at its text when the play resolves at once. */
export const OPPONENT_PLAY_HOLD_MS = 2400

/** What the opponent just put on the stack, in the words the spotlight shows above it. */
export function opponentPlayCaption(card: CardView): string {
  if (
    card.objectType === GameObjectType.Ability ||
    card.objectType === GameObjectType.TriggerHolder
  ) {
    const source = card.sourceCard?.name ?? card.name
    return card.triggeredBy?.length
      ? `Opponent's ${source} triggered`
      : `Opponent activated ${source}`
  }
  return `Opponent cast ${card.name}`
}

/**
 * The opponent's newest stack object, shown large in the middle of the table: for a moment
 * after it arrives, and for as long as it waits on the viewer's answer. A play that resolves at
 * once is still seen; the stack rail keeps the full list. It gives way for good once the viewer
 * points at a card, so it never stands between them and the board.
 */
export function useOpponentPlay(
  stack: readonly CardView[],
  viewerSeatId: number,
  deciding: boolean,
  pointing: boolean,
): CardView | null {
  const seen = useRef(new Set<number>())
  const [dismissed, setDismissed] = useState<number | null>(null)
  const [recent, setRecent] = useState<CardView | null>(null)
  const top = stack[0]
  const newest = top && top.controllerSeatId !== viewerSeatId ? top : undefined
  const shown = newest && deciding ? newest : recent

  useEffect(() => {
    if (pointing && shown) {
      setDismissed(shown.instanceId)
      setRecent(null)
    }
  }, [pointing, shown])

  useEffect(() => {
    if (!newest || seen.current.has(newest.instanceId)) {
      return
    }
    seen.current.add(newest.instanceId)
    setRecent(newest)
  }, [newest])

  useEffect(() => {
    if (!recent) {
      return
    }
    const timer = setTimeout(() => setRecent(null), OPPONENT_PLAY_HOLD_MS)
    return () => clearTimeout(timer)
  }, [recent])

  return shown && shown.instanceId !== dismissed ? shown : null
}

export function OpponentPlay({ card, targets }: { card: CardView | null; targets?: string[] }) {
  if (!card) {
    return null
  }
  const face = card.sourceCard ?? card
  const caption = opponentPlayCaption(card)
  return (
    <div
      className={styles.spotlight}
      role="status"
      aria-label={caption}
      data-opponent-play={card.name}
    >
      <p className={styles.caption}>
        <strong>{caption}</strong>
        {targets?.length ? <span>Targets {targets.join(', ')}</span> : null}
      </p>
      {(isRenderableStackCard(card) || card.sourceCard) && (
        <div className={styles.face}>
          <ComposedCardBody card={cardBodyFromView(face)} showFaceRules />
        </div>
      )}
    </div>
  )
}

import { useEffect, useRef, useState } from 'react'
import { GameObjectType } from '@engine/generated/gre'
import type { CardView } from '@engine/state/gre-view-types'
import { ComposedCardBody, cardBodyFromView } from '../../../shared/cards/ComposedCardBody'
import { isRenderableStackCard, targetLabel } from './StackPanel'
import styles from './OpponentPlay.module.css'

/** Long enough to read a card name and glance at its text when the play resolves at once. */
export const OPPONENT_PLAY_HOLD_MS = 2400

/**
 * What the opponent just put on the stack, in the words the spotlight shows above it. It names
 * only what the view records: an ability by its source, never whether it was activated or
 * triggered, and a copy as a copy, never as cast.
 */
export function opponentPlayCaption(card: CardView): string {
  if (
    card.objectType === GameObjectType.Ability ||
    card.objectType === GameObjectType.TriggerHolder
  ) {
    return `Opponent's ${card.sourceCard?.name ?? card.name} ability`
  }
  return card.copy ? `Opponent's copy of ${card.name}` : `Opponent cast ${card.name}`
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
  const wasPointing = useRef(pointing)
  const [dismissed, setDismissed] = useState<number | null>(null)
  const [recent, setRecent] = useState<CardView | null>(null)
  const top = stack[0]
  const newest = top && top.controllerSeatId !== viewerSeatId ? top : undefined
  const shown = newest && deciding ? newest : recent

  // Only pointing that starts while a play shows dismisses it. A play that arrives under an
  // existing hover waits hidden until the hover ends.
  useEffect(() => {
    const started = pointing && !wasPointing.current
    wasPointing.current = pointing
    if (started && shown) {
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

  // The hold runs only while the play can show: a play hidden under a pointer gets its full hold
  // once the pointer leaves.
  useEffect(() => {
    if (!recent || pointing) {
      return
    }
    const timer = setTimeout(() => setRecent(null), OPPONENT_PLAY_HOLD_MS)
    return () => clearTimeout(timer)
  }, [recent, pointing])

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
        {targets?.length ? (
          <span>
            {targetLabel(targets)} {targets.join(', ')}
          </span>
        ) : null}
      </p>
      {(isRenderableStackCard(card) || card.sourceCard) && (
        <div className={styles.face}>
          <ComposedCardBody card={cardBodyFromView(face)} showFaceRules />
        </div>
      )}
    </div>
  )
}

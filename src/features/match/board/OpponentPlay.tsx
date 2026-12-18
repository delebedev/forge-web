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

/** A hover dismisses a play only once it has been in view this long; a pointer crossing the gap
 * between two cards on its way to the table is not pointing at a card. */
export const OPPONENT_PLAY_SETTLE_MS = 500

export type OpponentPlayInput = {
  /** The stack, top first. */
  stack: readonly CardView[]
  viewerSeatId: number
  /** The viewer holds priority over a nonempty stack with no prompt open. */
  deciding: boolean
  /** The pointer is on a card, which hides the spotlight. */
  pointing: boolean
}

/**
 * `held` is the play shown after it arrives, kept by its last view so it outlives its stack
 * entry. `inView` is the shown play while no pointer hides it, from the time it came into view.
 */
export type OpponentPlayState = {
  seen: ReadonlySet<number>
  held: CardView | null
  inView: { instanceId: number; since: number } | null
  dismissed: number | null
  pointing: boolean
}

export const OPPONENT_PLAY_IDLE: OpponentPlayState = {
  seen: new Set(),
  held: null,
  inView: null,
  dismissed: null,
  pointing: false,
}

/** A view whose card details have loaded: a hidden card arrives as a nameless placeholder. */
function detailsKnown(card: CardView): boolean {
  return !card.detailsPending
}

function newestPlay({ stack, viewerSeatId }: OpponentPlayInput): CardView | undefined {
  const top = stack[0]
  return top && top.controllerSeatId !== viewerSeatId && detailsKnown(top) ? top : undefined
}

function shownPlay(held: CardView | null, input: OpponentPlayInput): CardView | null {
  const newest = newestPlay(input)
  if (newest && input.deciding) {
    return newest
  }
  return held
    ? (input.stack.find((card) => card.instanceId === held.instanceId && detailsKnown(card)) ??
        held)
    : null
}

/** The play the spotlight shows for this state and input, or null. */
export function opponentPlayOf(
  state: OpponentPlayState,
  input: OpponentPlayInput,
): CardView | null {
  const shown = shownPlay(state.held, input)
  return shown && shown.instanceId !== state.dismissed ? shown : null
}

/** Advance the spotlight to `now`. Returns `state` itself when nothing changes. */
export function nextOpponentPlay(
  state: OpponentPlayState,
  input: OpponentPlayInput,
  now: number,
): OpponentPlayState {
  let { seen, held, inView, dismissed } = state
  const newest = newestPlay(input)
  if (newest && !seen.has(newest.instanceId)) {
    seen = new Set(seen).add(newest.instanceId)
    held = newest
  } else if (held) {
    held = shownPlay(held, { ...input, deciding: false })
  }
  // While the viewer decides, the spotlight shows the newest play; it takes over a running hold,
  // so a held play that resolved meanwhile does not come back once the decision ends.
  if (held && newest && input.deciding && held.instanceId !== newest.instanceId) {
    held = newest
  }
  const shown = opponentPlayOf({ ...state, held, dismissed }, input)
  const startsPointing = input.pointing && !state.pointing
  if (
    startsPointing &&
    shown &&
    inView?.instanceId === shown.instanceId &&
    now - inView.since >= OPPONENT_PLAY_SETTLE_MS
  ) {
    dismissed = shown.instanceId
    held = null
  }
  // The hold runs only while the play is in view: a play hidden under a pointer gets its full
  // hold once the pointer leaves.
  if (
    held &&
    inView?.instanceId === held.instanceId &&
    now - inView.since >= OPPONENT_PLAY_HOLD_MS
  ) {
    held = null
  }
  const after = opponentPlayOf({ ...state, held, dismissed }, input)
  inView =
    after && !input.pointing
      ? inView?.instanceId === after.instanceId
        ? inView
        : { instanceId: after.instanceId, since: now }
      : null
  return seen === state.seen &&
    held === state.held &&
    inView === state.inView &&
    dismissed === state.dismissed &&
    input.pointing === state.pointing
    ? state
    : { seen, held, inView, dismissed, pointing: input.pointing }
}

/** When the hold of the play in view ends, or null when only new input can change the state. */
export function opponentPlayDueAt(state: OpponentPlayState): number | null {
  return state.held && state.inView?.instanceId === state.held.instanceId
    ? state.inView.since + OPPONENT_PLAY_HOLD_MS
    : null
}

/**
 * The opponent's newest stack object, shown large in the middle of the table: for a moment
 * after it arrives, and for as long as it waits on the viewer's answer. A play that resolves at
 * once is still seen; the stack rail keeps the full list. A play shows only once its card
 * details have loaded, and always from its newest view. A play that arrives under a hover waits
 * hidden until the pointer is on no card; once it has been in view, pointing at a card dismisses
 * it for good, so it never stands between the viewer and the board.
 */
export function useOpponentPlay(
  stack: readonly CardView[],
  viewerSeatId: number,
  deciding: boolean,
  pointing: boolean,
): CardView | null {
  const [state, setState] = useState<OpponentPlayState>(OPPONENT_PLAY_IDLE)
  const input: OpponentPlayInput = { stack, viewerSeatId, deciding, pointing }
  const latest = useRef(input)
  latest.current = input

  useEffect(() => {
    setState((previous) =>
      nextOpponentPlay(previous, { stack, viewerSeatId, deciding, pointing }, performance.now()),
    )
  }, [stack, viewerSeatId, deciding, pointing])

  useEffect(() => {
    const due = opponentPlayDueAt(state)
    if (due == null) {
      return
    }
    // A timer may fire a little before `due` by the page clock; the hold has ended either way.
    const timer = setTimeout(
      () =>
        setState((previous) =>
          nextOpponentPlay(previous, latest.current, Math.max(due, performance.now())),
        ),
      Math.max(0, due - performance.now()),
    )
    return () => clearTimeout(timer)
  }, [state])

  return opponentPlayOf(state, input)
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

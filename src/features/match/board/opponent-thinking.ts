/**
 * Whether the board should say the opponent is thinking.
 *
 * Derived from the board snapshot alone, so it reads the same for any engine
 * host. The opponent counts as thinking while the match is live, nothing waits
 * on the player, and the presentation cursor has caught up with the newest
 * state. Frames still playing out are the opponent acting, not thinking.
 *
 * A short delay keeps ordinary fast replies from flashing the indicator. Once
 * shown it stays until the player has a decision or the match stops, so the
 * frames of one opponent turn do not make it blink.
 */
import { useEffect, useRef, useState } from 'react'
import type { BoardSnapshot } from '@engine/runtime/snapshot'

/** Quiet time after the board catches up before the indicator appears. */
export const THINKING_SHOW_AFTER_MS = 800
/** Time the indicator has been visible before its wording turns reassuring. */
export const THINKING_STILL_AFTER_MS = 6000

export const THINKING_LABEL = 'Opponent is thinking'
export const STILL_THINKING_LABEL = 'Opponent is still thinking'

export type ThinkingInput = {
  /** A live match the viewer plays in: connected, started and not over. */
  live: boolean
  /** A prompt, priority or legal action waits on the viewer. */
  awaitingPlayer: boolean
  /** The board is still presenting frames behind the newest state. */
  presenting: boolean
}

/**
 * `pending` counts the quiet time before showing; `since` is when it began.
 * `thinking` and `still` are visible; `since` is when the indicator appeared.
 */
export type ThinkingState =
  { phase: 'idle' } | { phase: 'pending' | 'thinking' | 'still'; since: number }

export const THINKING_IDLE: ThinkingState = { phase: 'idle' }

export function thinkingInputOf(board: BoardSnapshot, interactive: boolean): ThinkingInput {
  return {
    live:
      interactive &&
      board.connected &&
      !board.connectionClose &&
      !board.gameOver &&
      board.gameStateId > 0,
    awaitingPlayer: board.prompt != null || board.canPass || board.legalActions.length > 0,
    presenting: board.presentation?.lagging === true,
  }
}

/** Advance the indicator to `now`. Returns `state` itself when nothing changes. */
export function nextThinking(
  state: ThinkingState,
  input: ThinkingInput,
  now: number,
): ThinkingState {
  if (!input.live || input.awaitingPlayer) {
    return state.phase === 'idle' ? state : THINKING_IDLE
  }
  switch (state.phase) {
    case 'idle':
      return input.presenting ? state : { phase: 'pending', since: now }
    case 'pending':
      if (input.presenting) {
        return THINKING_IDLE
      }
      return now - state.since >= THINKING_SHOW_AFTER_MS
        ? { phase: 'thinking', since: state.since + THINKING_SHOW_AFTER_MS }
        : state
    case 'thinking':
      return now - state.since >= THINKING_STILL_AFTER_MS ? { ...state, phase: 'still' } : state
    case 'still':
      return state
  }
}

/** When the next timed transition is due, or null when only new input can change it. */
export function thinkingDueAt(state: ThinkingState): number | null {
  switch (state.phase) {
    case 'pending':
      return state.since + THINKING_SHOW_AFTER_MS
    case 'thinking':
      return state.since + THINKING_STILL_AFTER_MS
    default:
      return null
  }
}

export function thinkingLabelOf(state: ThinkingState): string | null {
  switch (state.phase) {
    case 'thinking':
      return THINKING_LABEL
    case 'still':
      return STILL_THINKING_LABEL
    default:
      return null
  }
}

/** The indicator's wording for the current board, or null while it is hidden. */
export function useOpponentThinking(input: ThinkingInput): string | null {
  const [state, setState] = useState<ThinkingState>(THINKING_IDLE)
  const latest = useRef(input)
  latest.current = input
  const { live, awaitingPlayer, presenting } = input

  useEffect(() => {
    setState((previous) =>
      nextThinking(previous, { live, awaitingPlayer, presenting }, performance.now()),
    )
  }, [live, awaitingPlayer, presenting])

  useEffect(() => {
    const due = thinkingDueAt(state)
    if (due == null) {
      return
    }
    // A timer may fire a little before `due` by the page clock; the transition
    // is due either way, and an unchanged state would schedule no retry.
    const timer = setTimeout(
      () =>
        setState((previous) =>
          nextThinking(previous, latest.current, Math.max(due, performance.now())),
        ),
      Math.max(0, due - performance.now()),
    )
    return () => clearTimeout(timer)
  }, [state])

  return thinkingLabelOf(state)
}

/**
 * Whether the board should say the game is waiting on the opponent.
 *
 * Derived from the board snapshot alone, so it reads the same for any engine
 * host. A wait starts while the match is live, nothing is offered to the
 * player, and the board has caught up with the newest state. Frames still
 * playing out, or any new frame, are the opponent acting, not thinking, and
 * restart the quiet delay.
 *
 * A short delay keeps ordinary fast replies from flashing the indicator. Once
 * shown it stays until the player has a decision or the match stops, so the
 * frames of one opponent turn do not make it blink.
 *
 * The engine owns who is deciding. The wording names the opponent only once a
 * frame of this wait has named the opponent as the priority or decision
 * player; until then it says the game is working, without naming anyone.
 */
import { useEffect, useRef, useState } from 'react'
import type { BoardSnapshot } from '@engine/runtime/snapshot'
import { viewerHasDecision } from './board-derive'

/** Quiet time after the board catches up before the indicator appears. */
export const THINKING_SHOW_AFTER_MS = 800
/** Time the indicator has been visible before its wording turns reassuring. */
export const THINKING_STILL_AFTER_MS = 6000

export const THINKING_LABEL = 'Opponent is thinking'
export const STILL_THINKING_LABEL = 'Opponent is still thinking'
export const WAITING_LABEL = 'Waiting for the game'
export const STILL_WAITING_LABEL = 'Still waiting for the game'

export type ThinkingInput = {
  /** A live match the viewer plays in: connected, started, not failed and not over. */
  live: boolean
  /** A prompt, priority or legal action is offered to the viewer. */
  awaitingPlayer: boolean
  /** The board is still presenting frames behind the newest state. */
  presenting: boolean
  /** Identity of the newest state; a change is a new frame. */
  frame: number
  /** The newest state names the opponent as the priority or decision player. */
  opponentNamed: boolean
}

/**
 * `pending` counts the quiet time since the last frame. `shown` is visible
 * from `since`; `still` and `opponent` only ever turn on during one wait.
 */
export type ThinkingState =
  | { phase: 'idle' }
  | { phase: 'pending'; since: number; frame: number }
  | { phase: 'shown'; since: number; still: boolean; opponent: boolean }

export const THINKING_IDLE: ThinkingState = { phase: 'idle' }

export function thinkingInputOf(board: BoardSnapshot, interactive: boolean): ThinkingInput {
  const opponent = board.opponentSeatId
  return {
    live:
      interactive &&
      board.connected &&
      !board.connectionClose &&
      !board.gameOver &&
      !board.status.includes('error') &&
      board.gameStateId > 0,
    awaitingPlayer: viewerHasDecision(board),
    presenting: board.presentation?.lagging === true,
    frame: board.gameStateId,
    opponentNamed:
      opponent > 0 && (board.prioritySeatId === opponent || board.decisionSeatId === opponent),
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
      return input.presenting ? state : { phase: 'pending', since: now, frame: input.frame }
    case 'pending':
      if (input.presenting) {
        return THINKING_IDLE
      }
      if (input.frame !== state.frame) {
        return { phase: 'pending', since: now, frame: input.frame }
      }
      return now - state.since >= THINKING_SHOW_AFTER_MS
        ? {
            phase: 'shown',
            since: state.since + THINKING_SHOW_AFTER_MS,
            still: false,
            opponent: input.opponentNamed,
          }
        : state
    case 'shown': {
      const still = state.still || now - state.since >= THINKING_STILL_AFTER_MS
      const opponent = state.opponent || input.opponentNamed
      return still === state.still && opponent === state.opponent
        ? state
        : { ...state, still, opponent }
    }
  }
}

/** When the next timed transition is due, or null when only new input can change it. */
export function thinkingDueAt(state: ThinkingState): number | null {
  switch (state.phase) {
    case 'pending':
      return state.since + THINKING_SHOW_AFTER_MS
    case 'shown':
      return state.still ? null : state.since + THINKING_STILL_AFTER_MS
    default:
      return null
  }
}

export function thinkingLabelOf(state: ThinkingState): string | null {
  if (state.phase !== 'shown') {
    return null
  }
  if (state.opponent) {
    return state.still ? STILL_THINKING_LABEL : THINKING_LABEL
  }
  return state.still ? STILL_WAITING_LABEL : WAITING_LABEL
}

/** The indicator's wording for the current board, or null while it is hidden. */
export function useOpponentThinking(input: ThinkingInput): string | null {
  const [state, setState] = useState<ThinkingState>(THINKING_IDLE)
  const latest = useRef(input)
  latest.current = input
  const { live, awaitingPlayer, presenting, frame, opponentNamed } = input

  useEffect(() => {
    setState((previous) =>
      nextThinking(
        previous,
        { live, awaitingPlayer, presenting, frame, opponentNamed },
        performance.now(),
      ),
    )
  }, [live, awaitingPlayer, presenting, frame, opponentNamed])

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

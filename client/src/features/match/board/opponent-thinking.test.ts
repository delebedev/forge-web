import { expect, test } from 'bun:test'
import type { BoardSnapshot } from '@engine/runtime/snapshot'
import { midgameBoard, targetingBoard } from '../catalogue/fixtures'
import {
  FRIEND_STILL_THINKING_LABEL,
  FRIEND_THINKING_LABEL,
  nextThinking,
  STILL_THINKING_LABEL,
  THINKING_IDLE,
  THINKING_LABEL,
  THINKING_SHOW_AFTER_MS,
  THINKING_STILL_AFTER_MS,
  thinkingDueAt,
  thinkingInputOf,
  thinkingLabelOf,
  type ThinkingInput,
  type ThinkingState,
} from './opponent-thinking'

const WAITING: ThinkingInput = {
  live: true,
  awaitingPlayer: false,
  presenting: false,
  frame: 12,
}
/** The opponent's next state arrives in a single frame, already caught up. */
const NEXT_FRAME: ThinkingInput = { ...WAITING, frame: 13 }
const PRESENTING: ThinkingInput = { ...WAITING, presenting: true }
const PLAYER_DECIDES: ThinkingInput = { ...WAITING, awaitingPlayer: true }
const ENDED: ThinkingInput = { ...WAITING, live: false }

/** Feed inputs at the given times, returning the visible label after each. */
function run(steps: [number, ThinkingInput][]): (string | null)[] {
  let state: ThinkingState = THINKING_IDLE
  return steps.map(([now, input]) => {
    state = nextThinking(state, input, now)
    return thinkingLabelOf(state)
  })
}

test('the indicator appears only after the quiet delay', () => {
  expect(
    run([
      [0, WAITING],
      [THINKING_SHOW_AFTER_MS - 1, WAITING],
      [THINKING_SHOW_AFTER_MS, WAITING],
    ]),
  ).toEqual([null, null, THINKING_LABEL])
})

test('a reply inside the delay never shows it', () => {
  expect(
    run([
      [0, WAITING],
      [THINKING_SHOW_AFTER_MS - 100, PLAYER_DECIDES],
      [THINKING_SHOW_AFTER_MS * 3, PLAYER_DECIDES],
    ]),
  ).toEqual([null, null, null])
})

test('frames still being presented are not thinking, and the delay restarts once they drain', () => {
  expect(
    run([
      [0, PRESENTING],
      [THINKING_SHOW_AFTER_MS * 2, PRESENTING],
      [THINKING_SHOW_AFTER_MS * 2 + 10, WAITING],
      [THINKING_SHOW_AFTER_MS * 3, WAITING],
      [THINKING_SHOW_AFTER_MS * 3 + 10, WAITING],
    ]),
  ).toEqual([null, null, null, null, THINKING_LABEL])
})

test('a frame arriving during the delay resets it', () => {
  expect(
    run([
      [0, WAITING],
      [THINKING_SHOW_AFTER_MS - 100, PRESENTING],
      [THINKING_SHOW_AFTER_MS, WAITING],
      [THINKING_SHOW_AFTER_MS + 100, WAITING],
      [THINKING_SHOW_AFTER_MS * 2, WAITING],
    ]),
  ).toEqual([null, null, null, null, THINKING_LABEL])
})

test('a single caught-up frame during the delay restarts it', () => {
  expect(
    run([
      [0, WAITING],
      [500, NEXT_FRAME],
      [THINKING_SHOW_AFTER_MS, NEXT_FRAME],
      [500 + THINKING_SHOW_AFTER_MS - 1, NEXT_FRAME],
      [500 + THINKING_SHOW_AFTER_MS, NEXT_FRAME],
    ]),
  ).toEqual([null, null, null, null, THINKING_LABEL])
})

test('once shown it does not blink between the frames of one opponent turn', () => {
  const shown = THINKING_SHOW_AFTER_MS
  expect(
    run([
      [0, WAITING],
      [shown, WAITING],
      [shown + 100, PRESENTING],
      [shown + 400, NEXT_FRAME],
      [shown + 500, { ...PRESENTING, frame: 14 }],
      [shown + 900, { ...WAITING, frame: 14 }],
    ]),
  ).toEqual([null, THINKING_LABEL, THINKING_LABEL, THINKING_LABEL, THINKING_LABEL, THINKING_LABEL])
})

test('a long wait turns reassuring, counted from when it appeared and across frames', () => {
  const shown = THINKING_SHOW_AFTER_MS
  expect(
    run([
      [0, WAITING],
      [shown, WAITING],
      [shown + 1000, PRESENTING],
      [shown + THINKING_STILL_AFTER_MS - 1, NEXT_FRAME],
      [shown + THINKING_STILL_AFTER_MS, PRESENTING],
      [shown + THINKING_STILL_AFTER_MS * 5, WAITING],
    ]),
  ).toEqual([
    null,
    THINKING_LABEL,
    THINKING_LABEL,
    THINKING_LABEL,
    STILL_THINKING_LABEL,
    STILL_THINKING_LABEL,
  ])
})

test('a decision for the player hides it at once, and the next wait starts over', () => {
  const shown = THINKING_SHOW_AFTER_MS
  expect(
    run([
      [0, WAITING],
      [shown, WAITING],
      [shown + THINKING_STILL_AFTER_MS, WAITING],
      [shown + THINKING_STILL_AFTER_MS + 1, PLAYER_DECIDES],
      [shown + THINKING_STILL_AFTER_MS + 2, WAITING],
      [shown * 2 + THINKING_STILL_AFTER_MS + 2, WAITING],
    ]),
  ).toEqual([null, THINKING_LABEL, STILL_THINKING_LABEL, null, null, THINKING_LABEL])
})

test('the end of the match hides it', () => {
  expect(
    run([
      [0, WAITING],
      [THINKING_SHOW_AFTER_MS, WAITING],
      [THINKING_SHOW_AFTER_MS + 1, ENDED],
      [THINKING_SHOW_AFTER_MS * 10, ENDED],
    ]),
  ).toEqual([null, THINKING_LABEL, null, null])
})

test('an unchanged state keeps its identity so React skips the update', () => {
  const pending = nextThinking(THINKING_IDLE, WAITING, 0)
  expect(nextThinking(pending, WAITING, 10)).toBe(pending)
  expect(nextThinking(THINKING_IDLE, ENDED, 10)).toBe(THINKING_IDLE)
})

test('timers are due exactly at each transition', () => {
  const pending = nextThinking(THINKING_IDLE, WAITING, 100)
  expect(thinkingDueAt(pending)).toBe(100 + THINKING_SHOW_AFTER_MS)
  const shown = nextThinking(pending, WAITING, thinkingDueAt(pending)!)
  expect(thinkingDueAt(shown)).toBe(100 + THINKING_SHOW_AFTER_MS + THINKING_STILL_AFTER_MS)
  expect(thinkingDueAt(nextThinking(shown, WAITING, thinkingDueAt(shown)!))).toBeNull()
  expect(thinkingDueAt(THINKING_IDLE)).toBeNull()
})

function opponentWaiting(): BoardSnapshot {
  const board = midgameBoard()
  return {
    ...board,
    gameStateId: 12,
    prioritySeatId: board.opponentSeatId,
    decisionSeatId: board.opponentSeatId,
    prompt: null,
    canPass: false,
    legalActions: [],
  }
}

test('the board reads as waiting on the opponent only when nothing is offered to the player', () => {
  expect(thinkingInputOf(opponentWaiting(), true)).toEqual(WAITING)
  expect(thinkingInputOf({ ...opponentWaiting(), canPass: true }, true).awaitingPlayer).toBe(true)
  const actions = midgameBoard().legalActions
  expect(actions.length).toBeGreaterThan(0)
  expect(
    thinkingInputOf({ ...opponentWaiting(), legalActions: actions }, true).awaitingPlayer,
  ).toBe(true)
  const prompt = targetingBoard().prompt
  expect(prompt).not.toBeNull()
  expect(thinkingInputOf({ ...opponentWaiting(), prompt }, true).awaitingPlayer).toBe(true)
})

test('a wait whose frames name the viewer still reads as the opponent thinking', () => {
  const board = opponentWaiting()
  const viewer = board.viewerSeatId
  // The engine's states while the AI decides keep naming the viewer as priority and decision player.
  const input = thinkingInputOf({ ...board, prioritySeatId: viewer, decisionSeatId: viewer }, true)
  const shown = THINKING_SHOW_AFTER_MS
  expect(
    run([
      [0, input],
      [shown, input],
      [shown + THINKING_STILL_AFTER_MS, input],
    ]),
  ).toEqual([null, THINKING_LABEL, STILL_THINKING_LABEL])
})

test('only a live match the viewer plays in can show it', () => {
  expect(thinkingInputOf(opponentWaiting(), false).live).toBe(false)
  expect(thinkingInputOf({ ...opponentWaiting(), gameOver: true }, true).live).toBe(false)
  expect(thinkingInputOf({ ...opponentWaiting(), connected: false }, true).live).toBe(false)
  expect(thinkingInputOf({ ...opponentWaiting(), gameStateId: 0 }, true).live).toBe(false)
  expect(thinkingInputOf({ ...opponentWaiting(), status: 'frame decode error' }, true).live).toBe(
    false,
  )
})

test('a lagging presentation counts as presenting', () => {
  const presentation = { seq: 3, lagging: true, newStackAbility: false, hints: [], moves: [] }
  expect(thinkingInputOf({ ...opponentWaiting(), presentation }, true).presenting).toBe(true)
  expect(
    thinkingInputOf(
      { ...opponentWaiting(), presentation: { ...presentation, lagging: false } },
      true,
    ).presenting,
  ).toBe(false)
})

test('at a friend table the wait is named as the friend’s', () => {
  const shown: ThinkingState = { phase: 'shown', since: 0, still: false }
  expect(thinkingLabelOf(shown, 'friend')).toBe(FRIEND_THINKING_LABEL)
  expect(thinkingLabelOf({ ...shown, still: true }, 'friend')).toBe(FRIEND_STILL_THINKING_LABEL)
  expect(thinkingLabelOf(shown)).toBe(THINKING_LABEL)
})

test('a pod wait names no particular opponent before or after the extended delay', () => {
  const pending = nextThinking(THINKING_IDLE, WAITING, 0)
  expect(thinkingLabelOf(pending, 'pod')).toBeNull()
  const shown = nextThinking(pending, WAITING, THINKING_SHOW_AFTER_MS)
  expect(thinkingLabelOf(shown, 'pod')).toBe('An opponent is thinking')
  const still = nextThinking(shown, WAITING, THINKING_SHOW_AFTER_MS + THINKING_STILL_AFTER_MS)
  expect(thinkingLabelOf(still, 'pod')).toBe('An opponent is still thinking')
  expect(
    thinkingLabelOf(nextThinking(still, { ...WAITING, awaitingPlayer: true }, 8000), 'pod'),
  ).toBeNull()
})

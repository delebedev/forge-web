import { expect, test } from 'bun:test'
import { GameObjectType } from '@engine/generated/gre'
import type { CardView } from '@engine/state/gre-view-types'
import {
  nextOpponentPlay,
  OPPONENT_PLAY_HOLD_MS,
  OPPONENT_PLAY_IDLE,
  opponentPlayCaption,
  opponentPlayDueAt,
  opponentPlayOf,
  type OpponentPlayInput,
  type OpponentPlayState,
} from './OpponentPlay'

const view = (fields: Partial<CardView>) => ({ name: 'Opt', ...fields }) as CardView

test('The spotlight caption names only what the view records', () => {
  expect(opponentPlayCaption(view({ objectType: GameObjectType.Card }))).toBe('Opponent cast Opt')
  // A copy is never cast.
  expect(opponentPlayCaption(view({ objectType: GameObjectType.Card, copy: true }))).toBe(
    "Opponent's copy of Opt",
  )
  // An ability is named by its source, whether or not the view lists what triggered it.
  const source = view({ name: 'Llanowar Elves' })
  for (const triggeredBy of [undefined, ['Forest']]) {
    expect(
      opponentPlayCaption(
        view({
          name: 'Ability',
          objectType: GameObjectType.Ability,
          sourceCard: source,
          triggeredBy,
        }),
      ),
    ).toBe("Opponent's Llanowar Elves ability")
  }
})

const VIEWER = 1
const spell = (instanceId: number, name: string, fields: Partial<CardView> = {}) =>
  view({ instanceId, name, objectType: GameObjectType.Card, controllerSeatId: 2, ...fields })

type Step = [now: number, input: Partial<OpponentPlayInput>]

/**
 * Feed board inputs at the given times, firing the hold timer when it falls due, and return the
 * caption the board shows after each: the board hides the spotlight while the pointer is on a card.
 */
function run(steps: Step[]): (string | null)[] {
  let state: OpponentPlayState = OPPONENT_PLAY_IDLE
  let input: OpponentPlayInput = {
    stack: [],
    viewerSeatId: VIEWER,
    deciding: false,
    pointing: false,
  }
  return steps.map(([now, change]) => {
    const due = opponentPlayDueAt(state)
    if (due != null && due <= now) {
      state = nextOpponentPlay(state, input, due)
    }
    input = { ...input, ...change }
    state = nextOpponentPlay(state, input, now)
    const card = input.pointing ? null : opponentPlayOf(state, input)
    return card ? opponentPlayCaption(card) : null
  })
}

test('A spell cast from a hidden hand shows once its details load, never as a placeholder', () => {
  // A local game: the opponent's Opt reaches the stack before its details have loaded, under the
  // placeholder name, and its details arrive about 50ms later. The viewer then holds priority
  // over it, passes, and it resolves.
  const pending = spell(235, 'Card', { detailsPending: true })
  const opt = spell(235, 'Opt', { manaCost: '{U}' })
  expect(
    run([
      [26_466, {}],
      [26_528, { stack: [pending] }],
      [26_579, { stack: [opt] }],
      [27_225, { deciding: true }],
      [27_371, { deciding: false }],
      [27_457, { stack: [] }],
      [26_579 + OPPONENT_PLAY_HOLD_MS + 10, {}],
    ]),
  ).toEqual([
    null,
    null,
    'Opponent cast Opt',
    'Opponent cast Opt',
    'Opponent cast Opt',
    'Opponent cast Opt',
    null,
  ])
  // Even while the viewer decides, a placeholder never shows.
  expect(run([[0, { stack: [pending], deciding: true }]])).toEqual([null])
})

test('A play that arrives under a hover shows once the pointer is on no card', () => {
  // A local game: the pointer rests on a hand card while the opponent casts two creatures, which
  // resolve. On its way to an empty part of the table the pointer leaves the hand for about 60ms,
  // crosses another card, and comes to rest on no card.
  const first = spell(227, 'Faerie Seer')
  const second = spell(230, 'Faerie Seer')
  const arrival: Step[] = [
    [15_669, { pointing: true }],
    [16_086, { stack: [first] }],
    [16_741, { stack: [second, first] }],
    [17_394, { stack: [] }],
    [17_495, { pointing: false }],
    [17_556, { pointing: true }],
    [17_658, { pointing: false }],
  ]
  expect(run([...arrival, [17_658 + OPPONENT_PLAY_HOLD_MS + 10, {}]])).toEqual([
    null,
    null,
    null,
    null,
    'Opponent cast Faerie Seer',
    null,
    'Opponent cast Faerie Seer',
    null,
  ])
  // Once it has been in view, pointing at a card dismisses it for good.
  expect(
    run([...arrival, [18_400, { pointing: true }], [18_900, { pointing: false }]]).slice(-2),
  ).toEqual([null, null])
})

test("A newer play replaces the held one and gets its own hold; the viewer's reply leaves it", () => {
  const opt = spell(240, 'Opt')
  const shock = spell(241, 'Shock', { controllerSeatId: VIEWER })
  const negate = spell(242, 'Negate')
  expect(
    run([
      [0, { stack: [opt] }],
      [1_000, { stack: [shock, opt] }],
      [2_000, { stack: [negate, shock, opt] }],
      [2_000 + OPPONENT_PLAY_HOLD_MS - 10, {}],
      [2_000 + OPPONENT_PLAY_HOLD_MS + 10, {}],
    ]),
  ).toEqual([
    'Opponent cast Opt',
    'Opponent cast Opt',
    'Opponent cast Negate',
    'Opponent cast Negate',
    null,
  ])
})

test('A play that resolved while the viewer decided on an older one does not come back', () => {
  const opt = spell(250, 'Opt')
  const trigger = view({
    instanceId: 251,
    name: 'Ability',
    objectType: GameObjectType.Ability,
    controllerSeatId: 2,
    sourceCard: view({ name: 'Monastery Swiftspear' }),
  })
  expect(
    run([
      [0, { stack: [opt] }],
      [100, { stack: [trigger, opt] }],
      [400, { stack: [opt], deciding: true }],
      [3_400, { stack: [], deciding: false }],
    ]),
  ).toEqual([
    'Opponent cast Opt',
    "Opponent's Monastery Swiftspear ability",
    'Opponent cast Opt',
    null,
  ])
})

test('A play hidden under a hover longer than its hold gets a full hold once in view', () => {
  const leave = 100 + OPPONENT_PLAY_HOLD_MS + 500
  expect(
    run([
      [0, { pointing: true }],
      [100, { stack: [spell(260, 'Opt')] }],
      [300, { stack: [] }],
      [leave, { pointing: false }],
      [leave + OPPONENT_PLAY_HOLD_MS - 10, {}],
      [leave + OPPONENT_PLAY_HOLD_MS + 10, {}],
    ]),
  ).toEqual([null, null, null, 'Opponent cast Opt', 'Opponent cast Opt', null])
})

test('A play whose hold ended shows only while the viewer decides on it', () => {
  const opt = spell(280, 'Opt')
  expect(
    run([
      [0, { stack: [opt] }],
      [OPPONENT_PLAY_HOLD_MS + 100, {}],
      [OPPONENT_PLAY_HOLD_MS + 200, { deciding: true }],
      [OPPONENT_PLAY_HOLD_MS + 400, { stack: [], deciding: false }],
    ]),
  ).toEqual(['Opponent cast Opt', null, 'Opponent cast Opt', null])
})

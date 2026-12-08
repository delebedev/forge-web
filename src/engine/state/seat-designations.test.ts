import { expect, test } from 'bun:test'
import { applyGsm, EMPTY_GAME_STATE } from './gre-accumulator'
import { buildBoardProjection } from './gre-projection'
import type { AnnotationInfo, GameStateMessage } from '../generated/gre'
import { seatDesignations } from './seat-designations'

function count(
  id: number,
  seat: number,
  word: string,
  value: number,
  threshold: number,
): AnnotationInfo {
  return {
    id,
    type: [39],
    affectorId: seat,
    affectedIds: [300 + id],
    details: [
      { key: 'AbilityWordName', valueString: [word] },
      { key: 'threshold', valueInt32: [threshold] },
      { key: 'value', valueInt32: [value] },
    ],
  }
}

function designation(
  id: number,
  seat: number,
  designationType: number,
  prompt: number,
): AnnotationInfo {
  return {
    id,
    type: [45],
    affectorId: seat,
    affectedIds: [seat],
    details: [
      { key: 'DesignationType', valueInt32: [designationType] },
      { key: 'PromptMessage', valueInt32: [prompt] },
    ],
  }
}

function gsm(gameStateId: number, extra: GameStateMessage): GameStateMessage {
  return {
    type: 2,
    gameStateId,
    players: [
      { systemSeatNumber: 1, lifeTotal: 20 },
      { systemSeatNumber: 2, lifeTotal: 20 },
    ],
    turnInfo: { turnNumber: 3, phase: 2, activePlayer: 1, priorityPlayer: 1 },
    ...extra,
  }
}

function plates(state: typeof EMPTY_GAME_STATE) {
  const board = buildBoardProjection(state, new Map(), false)
  return { viewer: board.viewer.designations, opponent: board.opponent?.designations }
}

test('shows the Storied count, then the enduring story it gains, and keeps it after the count row leaves', () => {
  const counting = applyGsm(
    { ...EMPTY_GAME_STATE, viewerSeatId: 1 },
    gsm(10, { persistentAnnotations: [count(7, 1, 'Storied', 2, 3)] }),
  )
  expect(plates(counting).viewer).toMatchObject([
    { name: 'Enduring story', gained: false, progress: { value: 2, threshold: 3 } },
  ])

  const gained = applyGsm(
    counting,
    gsm(11, {
      persistentAnnotations: [
        {
          ...count(7, 1, 'Storied', 3, 3),
          details: [
            ...(count(7, 1, 'Storied', 3, 3).details ?? []),
            { key: 'Enduring Story', valueInt32: [1] },
          ],
        },
        designation(8, 1, 25, 186),
      ],
    }),
  )
  expect(plates(gained).viewer).toMatchObject([
    { designationType: 25, gained: true, progress: { value: 3, threshold: 3 } },
  ])

  const permanentLeft = applyGsm(gained, gsm(12, { diffDeletedPersistentAnnotationIds: [7] }))
  expect(plates(permanentLeft).viewer).toMatchObject([
    {
      name: 'Enduring story',
      gained: true,
      progress: null,
      card: { name: 'Enduring story', typeLine: 'Designation' },
    },
  ])
  expect(plates(permanentLeft).opponent).toEqual([])
})

test("keeps the city's blessing when the Ascend count drops and attributes it to its seat", () => {
  const designations = seatDesignations([
    count(20, 2, 'Ascend', 8, 10),
    designation(21, 2, 6, 126),
    count(22, 1, 'Ascend', 4, 10),
  ])
  expect(designations.get(2)).toMatchObject([
    { name: "City's blessing", abilityWord: 'Ascend', gained: true, progress: { value: 8 } },
  ])
  expect(designations.get(1)).toMatchObject([
    { name: "City's blessing", gained: false, progress: { value: 4, threshold: 10 } },
  ])
})

test('ignores other designations and card-owned ability-word counts', () => {
  expect(
    seatDesignations([
      designation(30, 1, 1, 0),
      { ...designation(31, 1, 15, 0), affectedIds: [412] },
      count(32, 412, 'Threshold', 4, 7),
      {
        ...count(33, 1, 'Raid', 0, 0),
        details: [{ key: 'AbilityWordName', valueString: ['Raid'] }],
      },
    ]),
  ).toEqual(new Map())
})

test('a card-owned Ascend or Storied row creates no seat entry', () => {
  expect(
    seatDesignations([
      count(40, 412, 'Ascend', 9, 10),
      { ...designation(41, 412, 25, 186), affectedIds: [412] },
    ]),
  ).toEqual(new Map())
})

test('reads designation, value and threshold sent as uint32 details', () => {
  expect(
    seatDesignations([
      {
        ...count(50, 1, 'Storied', 0, 0),
        details: [
          { key: 'AbilityWordName', valueString: ['Storied'] },
          { key: 'threshold', valueUint32: [3] },
          { key: 'value', valueUint32: [2] },
        ],
      },
      {
        ...designation(51, 2, 0, 0),
        details: [{ key: 'DesignationType', valueUint32: [6] }],
      },
    ]),
  ).toEqual(
    new Map([
      [1, [expect.objectContaining({ gained: false, progress: { value: 2, threshold: 3 } })]],
      [2, [expect.objectContaining({ name: "City's blessing", gained: true })]],
    ]),
  )
})

import { afterEach, beforeEach, expect, jest, test } from 'bun:test'
import type { GreFrameSink, GreFrameSource } from './gre-frame-source'
import { AnnotationType, KeyValuePairValueType, type AnnotationInfo } from '@engine/generated/gre'
import type { GameStateFrameFields } from '../testing/gre-test-frames'
import { availableActions, diffGameState, fullGameState } from '../testing/gre-test-frames'
import {
  COLLAPSE_AFTER_STEPS,
  COMBAT_MS,
  CONTACT_MS,
  HUMAN_DWELL,
  humanDwellPolicy,
  NO_DWELL,
  presentationZoneDuration,
  STACK_ABILITY_DWELL_MS,
  TAP_DWELL,
  TAP_DWELL_MS,
} from '@engine/state/presentation-policy'
import { TURN_HANDOFF_MS } from '@engine/state/presentation-queue'
import { STEP_RING_CAPACITY } from '@engine/state/gre-accumulator'
import { pendingChances, pendingHits } from '@features/match/board/DamageNumbers'
import {
  ActionType,
  GameObjectType,
  GREMessageType,
  Phase,
  Step,
  Visibility,
  ZoneType,
} from '@engine/generated/gre'

/**
 * What the board shows versus what the server has said.
 *
 * The cursor is the whole animation mechanism: holding one step on screen is
 * what gives a CSS transition time to run. These tests read `battlefield`
 * (drawn from the cursor) against `gameStateId` (always the newest) to tell the
 * two apart.
 */

class FakeSource implements GreFrameSource {
  canSend: boolean
  sink: GreFrameSink | null = null
  isOpen = true
  constructor(canSend = false) {
    this.canSend = canSend
  }
  start(sink: GreFrameSink): void {
    this.sink = sink
  }
  stop(): void {}
  send(): void {}
}

const BATTLEFIELD = { zoneId: 28, type: ZoneType.Battlefield, ownerSeatId: 0 }
const TAP_ANNOTATION: AnnotationInfo = {
  id: 1,
  affectedIds: [100],
  type: [AnnotationType.TappedUntappedPermanent],
  details: [{ key: 'tapped', type: KeyValuePairValueType.Int32, valueInt32: [1] }],
}

/** One creature on the battlefield, tapped or not, optionally with the annotation. */
function frame(gameStateId: number, tapped: boolean, annotations: AnnotationInfo[] = []) {
  const fields: GameStateFrameFields = {
    update: 3,
    annotations,
    zones: [{ ...BATTLEFIELD, objectInstanceIds: [100] }],
    gameObjects: [
      {
        instanceId: 100,
        type: 1,
        grpId: 7,
        ownerSeatId: 1,
        controllerSeatId: 1,
        isTapped: tapped,
      },
    ],
  }
  return gameStateId === 1 ? fullGameState(gameStateId, fields) : diffGameState(gameStateId, fields)
}

async function boardWith(policy = TAP_DWELL, canSend = false) {
  Object.defineProperty(globalThis, 'location', {
    configurable: true,
    value: new URL('http://localhost'),
  })
  const { GreStore } = await import('./gre-store')
  const store = new GreStore()
  const source = new FakeSource(canSend)
  store.attachSource(source)
  store.setDwellPolicy(policy)
  return { store, source }
}

// Dwell holds run on fake timers so the tests advance them instead of waiting.
beforeEach(() => {
  jest.useFakeTimers()
})

afterEach(() => {
  jest.useRealTimers()
})

const tappedOnBoard = (store: { battlefield: { tapped: boolean }[] }) =>
  store.battlefield[0]?.tapped

test('the next play is available on the frame that shows the final spell result', async () => {
  const { store, source } = await boardWith(HUMAN_DWELL, true)
  source.sink!.onBatch({
    byteLength: 0,
    messages: [
      fullGameState(1, { turnInfo: { turnNumber: 1, activePlayer: 1 } }),
      diffGameState(2, {
        annotations: [{ type: [AnnotationType.PlayerSubmittedTargets], affectedIds: [200] }],
      }),
      diffGameState(3, {
        annotations: [{ type: [AnnotationType.ResolutionComplete], affectedIds: [200] }],
      }),
      diffGameState(4, {}),
      availableActions(4, 5, [{ actionType: ActionType.Pass }]),
    ],
  })
  expect(store.snapshot().canPass).toBe(false)
  jest.advanceTimersByTime(presentationZoneDuration('CastSpell'))
  expect(store.snapshot().canPass).toBe(true)
  expect(store.snapshot().presentation?.hints).toContainEqual({
    kind: 'resolve',
    affectedIds: [200],
  })
  expect(store.snapshot().presentation?.lagging).toBe(false)
})

test('stack abilities are shown in order before the next decision', async () => {
  const { store, source } = await boardWith(HUMAN_DWELL, true)
  source.sink!.onBatch({
    byteLength: 0,
    messages: [
      fullGameState(1, {
        zones: [{ zoneId: 27, type: ZoneType.Stack, ownerSeatId: 0, objectInstanceIds: [] }],
      }),
    ],
  })
  source.sink!.onBatch({
    byteLength: 0,
    messages: [diffGameState(2, { annotations: [TAP_ANNOTATION] })],
  })
  source.sink!.onBatch({
    byteLength: 0,
    messages: [
      diffGameState(3, {
        annotations: [{ id: 1, type: [36], affectorId: 100, affectedIds: [107] }],
        gameObjects: [
          {
            instanceId: 107,
            grpId: 900,
            type: GameObjectType.Ability,
            zoneId: 27,
            ownerSeatId: 1,
            controllerSeatId: 1,
          },
        ],
      }),
    ],
  })
  // The animation can mask a decision even at the newest sequence number.
  expect(store.snapshot().stack.map((card) => card.instanceId)).toEqual([107])
  expect(store.snapshot().presentation?.lagging).toBe(true)
  source.sink!.onBatch({
    byteLength: 0,
    messages: [
      diffGameState(4, { diffDeletedInstanceIds: [107] }),
      diffGameState(5, {
        annotations: [{ id: 2, type: [36], affectorId: 100, affectedIds: [111] }],
        gameObjects: [
          {
            instanceId: 111,
            grpId: 901,
            type: GameObjectType.Ability,
            zoneId: 27,
            ownerSeatId: 1,
            controllerSeatId: 1,
          },
        ],
      }),
      diffGameState(6, { diffDeletedInstanceIds: [111] }),
      availableActions(6, 4, [{ actionType: ActionType.Pass }]),
      {
        type: 26,
        gameStateId: 6,
        msgId: 5,
        declareAttackersReq: { canSubmitAttackers: true, attackers: [] },
      },
    ],
  })

  expect(store.snapshot().stack.map((card) => card.instanceId)).toEqual([107])
  expect(store.snapshot().prompt).toBeNull()
  expect(store.snapshot().canPass).toBe(false)
  expect(store.authoritativeSnapshot().stack).toEqual([])
  expect(store.authoritativeSnapshot().canPass).toBe(true)
  jest.advanceTimersByTime(STACK_ABILITY_DWELL_MS + 60)
  expect(store.snapshot().stack.map((card) => card.instanceId)).toEqual([111])
  expect(store.snapshot().prompt).toBeNull()
  jest.advanceTimersByTime(STACK_ABILITY_DWELL_MS + 60)
  expect(store.snapshot().stack).toEqual([])
  expect(store.snapshot().prompt?.kind).toBe('attackers')
  expect(store.snapshot().presentation?.lagging).toBe(false)
})

test('replay holds consecutive stack abilities before a later decision', async () => {
  const { store, source } = await boardWith(HUMAN_DWELL, false)
  source.sink!.onBatch({
    byteLength: 0,
    messages: [
      fullGameState(1, {
        zones: [{ zoneId: 27, type: ZoneType.Stack, ownerSeatId: 0, objectInstanceIds: [] }],
      }),
    ],
  })
  const ability = (gameStateId: number, instanceId: number) =>
    diffGameState(gameStateId, {
      annotations: [{ id: gameStateId, type: [36], affectorId: 100, affectedIds: [instanceId] }],
      gameObjects: [
        {
          instanceId,
          grpId: 900 + instanceId,
          type: GameObjectType.Ability,
          zoneId: 27,
          ownerSeatId: 1,
          controllerSeatId: 1,
        },
      ],
    })
  source.sink!.onBatch({ byteLength: 0, messages: [ability(2, 107)] })
  source.sink!.onBatch({
    byteLength: 0,
    messages: [
      diffGameState(3, { diffDeletedInstanceIds: [107] }),
      ability(4, 111),
      diffGameState(5, { diffDeletedInstanceIds: [111] }),
      availableActions(5, 4, [{ actionType: ActionType.Pass }]),
      {
        type: 26,
        gameStateId: 5,
        msgId: 5,
        declareAttackersReq: { canSubmitAttackers: true, attackers: [] },
      },
    ],
  })

  expect(store.snapshot().stack.map((card) => card.instanceId)).toEqual([107])
  expect(store.snapshot().prompt).toBeNull()
  jest.advanceTimersByTime(STACK_ABILITY_DWELL_MS + 60)
  expect(store.snapshot().stack.map((card) => card.instanceId)).toEqual([111])
  expect(store.snapshot().prompt).toBeNull()
  jest.advanceTimersByTime(STACK_ABILITY_DWELL_MS + 60)
  expect(store.snapshot().prompt?.kind).toBe('attackers')
})

test('a tap is held on screen while the newest state has already moved on', async () => {
  const { store, source } = await boardWith()
  source.sink!.onBatch({ byteLength: 0, messages: [frame(1, false)] })
  expect(tappedOnBoard(store)).toBe(false)

  // Tap, then two more states arrive immediately after it.
  source.sink!.onBatch({
    byteLength: 0,
    messages: [frame(2, true, [TAP_ANNOTATION]), frame(3, true), frame(4, true)],
  })

  // The newest state is 4, but the board is still showing the tap frame — which
  // is the point: the rotation has time to run.
  expect(store.gameStateId).toBe(4)
  expect(tappedOnBoard(store)).toBe(true)

  jest.advanceTimersByTime(TAP_DWELL_MS + 60)
  expect(store.gameStateId).toBe(4)
})

test('without the annotation the board never lags', async () => {
  const { store, source } = await boardWith()
  source.sink!.onBatch({ byteLength: 0, messages: [frame(1, false)] })
  source.sink!.onBatch({ byteLength: 0, messages: [frame(2, false), frame(3, false)] })

  // No tap anywhere, so every step is consumed in the same pass.
  expect(store.gameStateId).toBe(3)
  expect(store.battlefield.length).toBe(1)
})

test('the default policy leaves the board level with the newest state', async () => {
  const { store, source } = await boardWith(NO_DWELL)
  source.sink!.onBatch({ byteLength: 0, messages: [frame(1, false)] })
  source.sink!.onBatch({ byteLength: 0, messages: [frame(2, true, [TAP_ANNOTATION])] })

  // This is the live-session posture: an annotation-carrying frame paints at once.
  expect(tappedOnBoard(store)).toBe(true)
  expect(store.gameStateId).toBe(2)
})

test('a deep backlog collapses instead of playing out one hold at a time', async () => {
  const { store, source } = await boardWith()
  source.sink!.onBatch({ byteLength: 0, messages: [frame(1, false)] })

  // Far more taps than the collapse threshold, all at once — a seek or a resync.
  const burst = Array.from({ length: COLLAPSE_AFTER_STEPS + 12 }, (_, i) =>
    frame(i + 2, i % 2 === 0, [TAP_ANNOTATION]),
  )
  source.sink!.onBatch({ byteLength: 0, messages: burst })

  // Straight to the newest: the queued frames were stale before they could show.
  const newest = COLLAPSE_AFTER_STEPS + 13
  expect(store.gameStateId).toBe(newest)
  expect(tappedOnBoard(store)).toBe(
    burst[burst.length - 1]!.gameStateMessage.gameObjects![0]!.isTapped ?? false,
  )
})

test('a live opponent burst keeps its first semantic step instead of jumping to the end', async () => {
  const { store, source } = await boardWith(TAP_DWELL, true)
  source.sink!.onBatch({ byteLength: 0, messages: [frame(1, false)] })

  const burst = Array.from({ length: COLLAPSE_AFTER_STEPS + 12 }, (_, i) =>
    frame(i + 2, i % 2 === 0, [TAP_ANNOTATION]),
  )
  source.sink!.onBatch({ byteLength: 0, messages: burst })

  expect(store.gameStateId).toBe(COLLAPSE_AFTER_STEPS + 13)
  expect(tappedOnBoard(store)).toBe(true)
  expect(store.snapshot().presentation?.lagging).toBe(true)
})

test('a live burst stays on the oldest retained step when it exceeds presentation capacity', async () => {
  const { store, source } = await boardWith(TAP_DWELL, true)
  source.sink!.onBatch({ byteLength: 0, messages: [frame(1, false)] })

  const burst = Array.from({ length: STEP_RING_CAPACITY + 7 }, (_, i) =>
    frame(i + 2, i % 2 === 0, [TAP_ANNOTATION]),
  )
  source.sink!.onBatch({ byteLength: 0, messages: burst })

  const oldestRetained = burst[burst.length - STEP_RING_CAPACITY]!
  expect(store.gameStateId).toBe(STEP_RING_CAPACITY + 8)
  expect(tappedOnBoard(store)).toBe(
    oldestRetained.gameStateMessage.gameObjects![0]!.isTapped ?? false,
  )
  expect(store.snapshot().presentation?.lagging).toBe(true)
})

test('a live spell response window catches the presentation up before exposing actions', async () => {
  const { store, source } = await boardWith(TAP_DWELL, true)
  source.sink!.onBatch({ byteLength: 0, messages: [frame(1, false)] })
  source.sink!.onBatch({
    byteLength: 0,
    messages: [
      frame(2, true, [TAP_ANNOTATION]),
      diffGameState(3, {
        update: 3,
        zones: [
          { ...BATTLEFIELD, objectInstanceIds: [100] },
          { zoneId: 27, type: ZoneType.Stack, ownerSeatId: 0, objectInstanceIds: [200] },
        ],
        gameObjects: [
          {
            instanceId: 100,
            type: 1,
            grpId: 7,
            ownerSeatId: 1,
            controllerSeatId: 1,
            isTapped: true,
          },
          { instanceId: 200, type: 1, grpId: 8, ownerSeatId: 2, controllerSeatId: 2 },
        ],
      }),
      availableActions(3, 4, [
        { actionType: 1, instanceId: 100, grpId: 7, shouldStop: true },
        { actionType: 5 },
      ]),
    ],
  })

  expect(store.snapshot().presentation?.lagging).toBe(false)
  expect(store.snapshot().stack).toHaveLength(1)
  expect(store.snapshot().legalActions).toHaveLength(2)
})

test('a reset clears the cursor so a seek does not resume mid-hold', async () => {
  const { store, source } = await boardWith()
  source.sink!.onBatch({
    byteLength: 0,
    messages: [frame(1, false), frame(2, true, [TAP_ANNOTATION])],
  })
  source.sink!.onReset()

  expect(store.gameStateId).toBe(0)
  expect(store.battlefield.length).toBe(0)

  source.sink!.onBatch({ byteLength: 0, messages: [frame(1, false)] })
  expect(tappedOnBoard(store)).toBe(false)
})

test('ordinary player priority catches up immediately after an opponent animation burst', async () => {
  const { store, source } = await boardWith(TAP_DWELL, true)
  source.sink!.onBatch({ byteLength: 0, messages: [frame(1, false)] })
  source.sink!.onBatch({
    byteLength: 0,
    messages: [frame(2, true, [TAP_ANNOTATION]), frame(3, false)],
  })
  expect(store.snapshot().presentation?.lagging).toBe(true)

  source.sink!.onBatch({
    byteLength: 0,
    messages: [availableActions(3, 4, [{ actionType: 5 }])],
  })

  expect(store.snapshot().presentation?.lagging).toBe(false)
  expect(tappedOnBoard(store)).toBe(false)
  expect(store.snapshot().canPass).toBe(true)
})

for (const mode of ['solo', 'puzzle', 'constructed'] as const) {
  test(`an unblocked attacker stages contact only against the AI (${mode})`, async () => {
    const { store, source } = await boardWith(HUMAN_DWELL, true)
    if (mode !== 'solo') {
      store.connectSource(source, {
        matchId: 'private',
        gameType: mode,
        privateMatch: true,
        fetchCardMeta: async () => new Map(),
      })
      store.setDwellPolicy(HUMAN_DWELL)
    }
    const turn = { turnNumber: 1, activePlayer: 1, phase: Phase.Combat }
    const players = (lifeTotal: number) => [
      { systemSeatNumber: 1, lifeTotal: 20 },
      { systemSeatNumber: 2, lifeTotal },
    ]
    source.sink!.onBatch({
      byteLength: 0,
      messages: [
        fullGameState(1, { turnInfo: { ...turn, step: Step.DeclareAttack }, players: players(20) }),
        diffGameState(2, { annotations: [TAP_ANNOTATION] }),
        diffGameState(3, { turnInfo: { ...turn, step: Step.DeclareBlock } }),
        diffGameState(4, {
          turnInfo: { ...turn, step: Step.CombatDamage },
          players: players(18),
          annotations: [
            {
              type: [AnnotationType.DamageDealt],
              affectorId: 100,
              affectedIds: [2],
              details: [
                { key: 'damage', valueInt32: [2] },
                { key: 'type', valueInt32: [1] },
              ],
            },
          ],
        }),
        diffGameState(5, { turnInfo: { ...turn, step: Step.EndCombat } }),
        availableActions(5, 6, [{ actionType: ActionType.Pass }]),
      ],
    })
    expect(store.authoritativeSnapshot().opponent?.lifeTotal).toBe(18)
    jest.advanceTimersByTime(TAP_DWELL_MS)
    if (mode === 'constructed') {
      expect(store.snapshot().presentation?.contact).toBeUndefined()
      expect(store.snapshot().opponent?.lifeTotal).toBe(18)
      return
    }
    expect(store.snapshot().presentation?.contact?.sources).toEqual([100])
    expect(store.snapshot().opponent?.lifeTotal).toBe(20)
    expect(store.snapshot().canPass).toBe(false)
    jest.advanceTimersByTime(CONTACT_MS)
    expect(store.snapshot().opponent?.lifeTotal).toBe(18)
    expect(store.snapshot().presentation?.contact).toBeUndefined()
    expect(store.snapshot().canPass).toBe(false)
    jest.advanceTimersByTime(COMBAT_MS - CONTACT_MS)
    expect(store.snapshot().canPass).toBe(true)
  })
}

test('priority can overtake damage without losing it or replaying it across resets', async () => {
  const { store, source } = await boardWith(NO_DWELL, true)
  const hit = {
    id: 10,
    type: [AnnotationType.DamageDealt],
    affectedIds: [100],
    details: [{ key: 'damage', valueInt32: [2] }],
  }
  const sink = source.sink!
  sink.onBatch({
    byteLength: 0,
    messages: [
      frame(1, false),
      frame(2, false, [
        hit,
        hit,
        { ...hit, id: 11, excludedSeatIds: [1] },
        { ...hit, id: 12, temporarilyExcludedSeatIds: [1] },
      ]),
      frame(3, false),
    ],
  })
  const snap = store.snapshot()
  expect(snap.presentation?.seq).toBe(2)
  expect(snap.presentation?.openingBatch).toBe(true)
  expect(snap.presentation?.lastingSteps).toEqual([
    { seq: 1, hints: [{ kind: 'damage', amount: 2, affectedIds: [100] }] },
  ])
  sink.onReset()
  sink.onBatch({ byteLength: 0, messages: [frame(1, false), frame(2, false), frame(3, false)] })
  expect(store.snapshot().motionGeneration).not.toBe(snap.motionGeneration)
  expect(store.snapshot().presentation?.lastingSteps).toEqual([])
  const generation = store.snapshot().motionGeneration
  sink.onBatch({
    byteLength: 0,
    messages: [frame(4, false, [hit]), frame(1, false), frame(2, false)],
  })
  expect(store.snapshot().motionGeneration).not.toBe(generation)
  expect(store.snapshot().presentation?.lastingSteps).toEqual([])
})

test('a hit survives a live burst that evicts its step before the board shows it', async () => {
  const { store, source } = await boardWith(TAP_DWELL, true)
  const hit = {
    id: 10,
    type: [AnnotationType.DamageDealt],
    affectedIds: [100],
    details: [{ key: 'damage', valueInt32: [2] }],
  }
  source.sink!.onBatch({ byteLength: 0, messages: [frame(1, false)] })
  // The board holds a tap, then the hit and a whole opponent turn arrive behind it.
  source.sink!.onBatch({ byteLength: 0, messages: [frame(2, true, [TAP_ANNOTATION])] })
  const shownBefore = store.snapshot().presentation!.seq
  source.sink!.onBatch({
    byteLength: 0,
    messages: [
      frame(3, true, [hit]),
      ...Array.from({ length: STEP_RING_CAPACITY + 4 }, (_, i) => frame(i + 4, true)),
    ],
  })
  jest.advanceTimersByTime(TAP_DWELL_MS + 60)

  // The board's next frame is past the evicted step, and it still plays the hit.
  const presentation = store.snapshot().presentation!
  expect(presentation.seq).toBeGreaterThan(shownBefore + 1)
  expect(pendingHits(presentation, shownBefore)).toEqual([
    { kind: 'damage', amount: 2, affectedIds: [100] },
  ])
})

test('a coin flip survives a live burst that evicts its step before the board shows it', async () => {
  const { store, source } = await boardWith(TAP_DWELL, true)
  const flip = {
    id: 10,
    type: [AnnotationType.CoinFlip],
    affectorId: 100,
    affectedIds: [1],
    details: [{ key: 'CoinFlipResult', valueInt32: [1] }],
  }
  source.sink!.onBatch({ byteLength: 0, messages: [frame(1, false)] })
  source.sink!.onBatch({ byteLength: 0, messages: [frame(2, true, [TAP_ANNOTATION])] })
  const shownBefore = store.snapshot().presentation!.seq
  source.sink!.onBatch({
    byteLength: 0,
    messages: [
      frame(3, true, [flip]),
      ...Array.from({ length: STEP_RING_CAPACITY + 4 }, (_, i) => frame(i + 4, true)),
    ],
  })
  jest.advanceTimersByTime(TAP_DWELL_MS + 60)

  const presentation = store.snapshot().presentation!
  expect(presentation.seq).toBeGreaterThan(shownBefore + 1)
  expect(pendingChances(presentation, shownBefore)).toEqual([
    { sourceId: 100, seatId: 1, won: true },
  ])
  expect(pendingChances(presentation, presentation.seq)).toEqual([])
})

test('rapid solo turns keep their handoffs through phase eviction before ordinary priority', async () => {
  const { store, source } = await boardWith(HUMAN_DWELL, true)
  const messages = [
    fullGameState(1, { turnInfo: { turnNumber: 0 } }),
    diffGameState(2, { pendingMessageCount: 1, turnInfo: { turnNumber: 1, activePlayer: 2 } }),
    ...Array.from({ length: STEP_RING_CAPACITY + 2 }, (_, i) =>
      diffGameState(3 + i, { turnInfo: { turnNumber: 1, activePlayer: 2 } }),
    ),
    diffGameState(50, { turnInfo: { turnNumber: 2, activePlayer: 1 } }),
  ]
  source.sink!.onBatch({ byteLength: 0, messages })
  source.sink!.onBatch({
    byteLength: 0,
    messages: [availableActions(50, 51, [{ actionType: ActionType.Pass }])],
  })
  expect(store.authoritativeSnapshot().turnNumber).toBe(2)
  expect(store.snapshot().turnNumber).toBe(1)
  expect(store.snapshot().canPass).toBe(false)
  jest.advanceTimersByTime(TURN_HANDOFF_MS)
  expect(store.snapshot().turnNumber).toBe(2)
  expect(store.snapshot().canPass).toBe(false)
  jest.advanceTimersByTime(TURN_HANDOFF_MS)
  expect(store.snapshot().canPass).toBe(true)
  expect(store.snapshot().presentation?.lagging).toBe(false)
})

test('a required combat choice interrupts a solo turn handoff on its own board', async () => {
  const { store, source } = await boardWith(HUMAN_DWELL, true)
  source.sink!.onBatch({
    byteLength: 0,
    messages: [
      fullGameState(1, { turnInfo: { turnNumber: 0 } }),
      diffGameState(2, { turnInfo: { turnNumber: 1, activePlayer: 1 } }),
      {
        type: GREMessageType.DeclareAttackersReq,
        msgId: 12,
        gameStateId: 2,
        declareAttackersReq: { canSubmitAttackers: true, attackers: [] },
      },
    ],
  })
  expect(store.snapshot().presentation?.lagging).toBe(false)
  expect(store.snapshot().prompt?.kind).toBe('attackers')
})

test('closing a source cancels the visible handoff and its pending successor', async () => {
  const { store, source } = await boardWith(HUMAN_DWELL, true)
  source.sink!.onBatch({
    byteLength: 0,
    messages: [
      fullGameState(1, { turnInfo: { turnNumber: 0 } }),
      diffGameState(2, { turnInfo: { turnNumber: 1 } }),
      diffGameState(3, { turnInfo: { turnNumber: 2 } }),
    ],
  })
  expect(store.snapshot().turnNumber).toBe(1)
  source.sink!.onClose()
  expect(store.snapshot().turnNumber).toBe(2)
  expect(store.snapshot().presentation?.lagging).toBe(false)
  jest.advanceTimersByTime(TURN_HANDOFF_MS * 2)
  expect(store.snapshot().connected).toBe(false)
  expect(store.snapshot().turnNumber).toBe(2)
})

test('a land play stays visible between handoffs even with an ordinary AAR pending', async () => {
  const { store, source } = await boardWith(HUMAN_DWELL, true)
  source.sink!.onBatch({
    byteLength: 0,
    messages: [
      fullGameState(1, { turnInfo: { turnNumber: 1, activePlayer: 1 } }),
      diffGameState(2, { turnInfo: { turnNumber: 2, activePlayer: 2 } }),
      diffGameState(3, {
        pendingMessageCount: 1,
        turnInfo: { turnNumber: 2, activePlayer: 2 },
        annotations: [
          {
            id: 1,
            type: [AnnotationType.ZoneTransfer],
            affectedIds: [100],
            details: [
              {
                key: 'category',
                valueString: ['PlayLand'],
              },
            ],
          },
        ],
      }),
      availableActions(3, 3, [{ actionType: ActionType.Pass }]),
      diffGameState(4, { turnInfo: { turnNumber: 3, activePlayer: 1 } }),
    ],
  })
  expect(store.snapshot().turnNumber).toBe(2)
  jest.advanceTimersByTime(TURN_HANDOFF_MS)
  expect(store.snapshot().turnNumber).toBe(2)
  expect(store.snapshot().presentation?.hints.some((hint) => hint.category === 'PlayLand')).toBe(
    true,
  )
})

test('the opposing draw, land play and cleanup reach the board and history in order', async () => {
  const { store, source } = await boardWith(HUMAN_DWELL, true)
  store.seedCardMeta(new Map([[904, { grpId: 904, name: 'Island' }]]))
  const library = { zoneId: 40, type: ZoneType.Library, ownerSeatId: 2 }
  const hand = { zoneId: 41, type: ZoneType.Hand, ownerSeatId: 2 }
  const turn = { turnNumber: 1, activePlayer: 2 }
  const transfer = (id: number, category: string, from: number, to: number): AnnotationInfo => ({
    id,
    type: [AnnotationType.ZoneTransfer],
    affectedIds: [100],
    details: [
      { key: 'category', valueString: [category] },
      { key: 'zone_src', valueInt32: [from] },
      { key: 'zone_dest', valueInt32: [to] },
    ],
  })
  source.sink!.onBatch({
    byteLength: 0,
    messages: [
      fullGameState(1, {
        turnInfo: { turnNumber: 0 },
        players: [
          { systemSeatNumber: 1, lifeTotal: 20 },
          { systemSeatNumber: 2, lifeTotal: 20 },
        ],
        zones: [
          { ...library, objectInstanceIds: [100] },
          { ...hand, objectInstanceIds: [] },
          { ...BATTLEFIELD, objectInstanceIds: [] },
        ],
      }),
      diffGameState(2, { turnInfo: { ...turn, phase: Phase.Beginning, step: Step.Upkeep } }),
      diffGameState(3, {
        turnInfo: { ...turn, phase: Phase.Beginning, step: Step.Draw },
        zones: [
          { ...library, objectInstanceIds: [] },
          { ...hand, objectInstanceIds: [100] },
        ],
        annotations: [transfer(1, 'Draw', library.zoneId, hand.zoneId)],
      }),
      diffGameState(4, {
        turnInfo: { ...turn, phase: Phase.Main1, step: Step.None },
        zones: [
          { ...hand, objectInstanceIds: [] },
          { ...BATTLEFIELD, objectInstanceIds: [100] },
        ],
        gameObjects: [
          {
            instanceId: 100,
            grpId: 904,
            type: GameObjectType.Card,
            visibility: Visibility.Public,
            ownerSeatId: 2,
            controllerSeatId: 2,
            zoneId: BATTLEFIELD.zoneId,
          },
        ],
        annotations: [
          transfer(2, 'PlayLand', hand.zoneId, BATTLEFIELD.zoneId),
          {
            id: 3,
            type: [AnnotationType.UserActionTaken],
            affectorId: 2,
            affectedIds: [100],
            details: [{ key: 'actionType', valueInt32: [ActionType.Play] }],
          },
        ],
      }),
      diffGameState(5, { turnInfo: { ...turn, phase: Phase.Ending, step: Step.Cleanup } }),
      availableActions(5, 6, [{ actionType: ActionType.Pass }]),
    ],
  })
  expect(store.authoritativeSnapshot().stepName).toBe('Cleanup')
  expect(store.snapshot()).toMatchObject({
    turnNumber: 1,
    stepName: 'Upkeep',
    opponentBattlefield: [],
    gameLog: [],
    canPass: false,
  })
  jest.advanceTimersByTime(TURN_HANDOFF_MS)
  expect(store.snapshot()).toMatchObject({
    stepName: 'Draw',
    opponentBattlefield: [],
    canPass: false,
  })
  expect(store.snapshot().gameLog?.some((row) => row.text.includes('plays'))).toBe(false)
  jest.advanceTimersByTime(presentationZoneDuration('Draw'))
  expect(store.snapshot().opponentBattlefield.map((card) => card.instanceId)).toEqual([100])
  expect(store.snapshot().gameLog?.map((row) => row.text)).toContain('Opponent plays Island.')
  expect(store.snapshot().canPass).toBe(false)
  jest.advanceTimersByTime(presentationZoneDuration('PlayLand'))
  expect(store.snapshot()).toMatchObject({ stepName: 'Cleanup', canPass: true })
})

test('a spell response interrupts an active handoff before its dwell elapses', async () => {
  const { store, source } = await boardWith(HUMAN_DWELL, true)
  source.sink!.onBatch({
    byteLength: 0,
    messages: [
      fullGameState(1, { turnInfo: { turnNumber: 1, activePlayer: 1 } }),
      diffGameState(2, { turnInfo: { turnNumber: 2, activePlayer: 2 } }),
    ],
  })
  expect(store.snapshot().presentation?.lagging).toBe(true)
  source.sink!.onBatch({
    byteLength: 0,
    messages: [
      diffGameState(3, {
        pendingMessageCount: 1,
        turnInfo: { turnNumber: 2, activePlayer: 2 },
        zones: [{ zoneId: 27, type: ZoneType.Stack, ownerSeatId: 0, objectInstanceIds: [200] }],
        gameObjects: [
          {
            instanceId: 200,
            type: GameObjectType.Card,
            grpId: 8,
            ownerSeatId: 2,
            controllerSeatId: 2,
          },
        ],
      }),
      availableActions(3, 4, [
        { actionType: ActionType.Cast, instanceId: 100, grpId: 7, shouldStop: true },
        { actionType: ActionType.Pass },
      ]),
    ],
  })
  expect(store.snapshot().stack.map((card) => card.instanceId)).toEqual([200])
  expect(store.snapshot().legalActions).toHaveLength(2)
  expect(store.snapshot().presentation?.lagging).toBe(false)
  jest.advanceTimersByTime(TURN_HANDOFF_MS)
  expect(store.snapshot().legalActions).toHaveLength(2)
})

test('an in-progress stack ability stays on screen before the next turn', async () => {
  const { store, source } = await boardWith(HUMAN_DWELL, true)
  source.sink!.onBatch({
    byteLength: 0,
    messages: [
      fullGameState(1, {
        turnInfo: { turnNumber: 1, activePlayer: 1 },
        zones: [{ zoneId: 27, type: ZoneType.Stack, ownerSeatId: 0, objectInstanceIds: [] }],
      }),
      diffGameState(2, {
        annotations: [
          {
            id: 1,
            type: [AnnotationType.AbilityInstanceCreated],
            affectorId: 100,
            affectedIds: [107],
          },
        ],
        gameObjects: [
          {
            instanceId: 107,
            grpId: 900,
            type: GameObjectType.Ability,
            zoneId: 27,
            ownerSeatId: 1,
            controllerSeatId: 1,
          },
        ],
      }),
    ],
  })
  expect(store.snapshot().stack.map((card) => card.instanceId)).toEqual([107])
  source.sink!.onBatch({
    byteLength: 0,
    messages: [
      diffGameState(3, { diffDeletedInstanceIds: [107] }),
      diffGameState(4, { turnInfo: { turnNumber: 2, activePlayer: 2 } }),
    ],
  })
  expect(store.snapshot().stack.map((card) => card.instanceId)).toEqual([107])
  jest.advanceTimersByTime(STACK_ABILITY_DWELL_MS)
  expect(store.snapshot().turnNumber).toBe(2)
})

for (const reduced of [false, true]) {
  test(`pending triggers get separate reading time in stack order (reduced=${reduced})`, async () => {
    const { store, source } = await boardWith(humanDwellPolicy(reduced), true)
    const stack = { zoneId: 27, type: ZoneType.Stack, ownerSeatId: 0 }
    const pending = { zoneId: 29, type: ZoneType.Pending, ownerSeatId: 0 }
    const ids = [107, 111]
    source.sink!.onBatch({
      byteLength: 0,
      messages: [
        fullGameState(1, { zones: [{ ...stack, objectInstanceIds: [] }] }),
        diffGameState(2, {
          zones: [{ ...pending, objectInstanceIds: ids }],
          gameObjects: ids.map((instanceId) => ({
            instanceId,
            grpId: instanceId,
            type: GameObjectType.Ability,
            zoneId: 29,
            ownerSeatId: 1,
            controllerSeatId: 1,
          })),
          annotations: [{ id: 1, type: [AnnotationType.AbilityInstanceCreated], affectedIds: ids }],
        }),
        diffGameState(3, {
          zones: [
            { ...pending, objectInstanceIds: [] },
            { ...stack, objectInstanceIds: ids },
          ],
        }),
        diffGameState(4, {}),
        diffGameState(5, {
          zones: [{ ...stack, objectInstanceIds: [111] }],
          diffDeletedInstanceIds: [107],
        }),
        diffGameState(6, {
          zones: [{ ...stack, objectInstanceIds: [] }],
          diffDeletedInstanceIds: [111],
        }),
        availableActions(6, 7, [{ actionType: ActionType.Pass }]),
      ],
    })
    const visible = () => store.snapshot().stack.map((card) => card.instanceId)
    expect(visible()).toEqual(ids)
    expect(store.authoritativeSnapshot().stack).toEqual([])
    jest.advanceTimersByTime(STACK_ABILITY_DWELL_MS)
    expect(visible()).toEqual([111])
    expect(store.snapshot().presentation?.newStackAbility).toBe(false)
    jest.advanceTimersByTime(STACK_ABILITY_DWELL_MS)
    expect(visible()).toEqual([])
    expect(store.snapshot().canPass).toBe(true)
  })
}

test('pass-only priority on a live stack interrupts an ability hold', async () => {
  const { store, source } = await boardWith(HUMAN_DWELL, true)
  source.sink!.onBatch({
    byteLength: 0,
    messages: [
      fullGameState(1, {
        zones: [{ zoneId: 27, type: ZoneType.Stack, ownerSeatId: 0, objectInstanceIds: [] }],
      }),
      diffGameState(2, {
        gameObjects: [
          {
            instanceId: 107,
            type: GameObjectType.Ability,
            zoneId: 27,
            grpId: 123,
            ownerSeatId: 1,
            controllerSeatId: 1,
          },
        ],
      }),
      availableActions(2, 3, [{ actionType: ActionType.Pass }]),
    ],
  })
  expect(store.snapshot().stack.map((card) => card.instanceId)).toEqual([107])
  expect(store.snapshot().canPass).toBe(true)
  expect(store.snapshot().presentation?.lagging).toBe(false)
})

for (const live of [false, true]) {
  for (const tail of [7, 8]) {
    test(`a ${tail + 2}-update burst keeps the ability until its result (live=${live})`, async () => {
      const { store, source } = await boardWith(HUMAN_DWELL, live)
      const stack = { zoneId: 27, type: ZoneType.Stack, ownerSeatId: 0 }
      source.sink!.onBatch({
        byteLength: 0,
        messages: [fullGameState(1, { zones: [{ ...stack, objectInstanceIds: [] }] })],
      })
      source.sink!.onBatch({
        byteLength: 0,
        messages: [
          diffGameState(2, {
            zones: [{ ...stack, objectInstanceIds: [107] }],
            annotations: [{ type: [AnnotationType.AbilityInstanceCreated], affectedIds: [107] }],
            gameObjects: [
              {
                instanceId: 107,
                type: GameObjectType.Ability,
                zoneId: 27,
                grpId: 123,
                ownerSeatId: 1,
                controllerSeatId: 1,
              },
            ],
          }),
          diffGameState(3, {
            diffDeletedInstanceIds: [107],
            zones: [{ ...stack, objectInstanceIds: [] }],
          }),
          ...Array.from({ length: tail }, (_, i) => diffGameState(4 + i, {})),
        ],
      })
      expect(store.snapshot().stack.map((card) => card.instanceId)).toEqual([107])
      jest.advanceTimersByTime(STACK_ABILITY_DWELL_MS)
      expect(store.snapshot().stack).toEqual([])
    })
  }
}

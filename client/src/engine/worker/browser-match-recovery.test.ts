import { expect, it, mock, spyOn } from 'bun:test'
import {
  AnnotationType,
  AttackState,
  GameObjectType,
  GameStage,
  GREMessageType,
  Visibility,
  ZoneType,
} from '@engine/generated/gre'
import { applyGsm, EMPTY_GAME_STATE } from '@engine/state/gre-accumulator'
import { buildBoardProjection } from '@engine/state/gre-projection'
import { grantedKeywordRow } from '@engine/testing/granted-keyword-row'
import { GameReleases } from '@engine/runtime/game-releases'
import { openPractice } from '@engine/runtime/practice'
import {
  buildGreWrapper,
  decodeMessage,
  encodeMessage,
  type ProtoObject,
} from '@engine/wire/gre-proto'
import { buildBootstrapMessages } from '@engine/wire/gre-bootstrap'
import { BrowserReplayCollector } from '@engine/replay/browser-replay-collector'
import { commitRebuiltSave, GreMatchSaver } from '@engine/runtime/gre-match-saver'
import { MemorySavedMatches } from '@engine/runtime/saved-match'
import { savedPlan } from '@engine/runtime/saved-match-plan'
import { BrowserMatchSource } from './browser-match-source'
import { BrowserEngineFailure, BrowserEngine } from './browser-engine'
import type { EngineCopy } from './engine-tape'
import type { BrowserRelease } from './browser-release'
import type { BrowserRecoveryReason } from '@shared/observability/analytics'
import {
  BrowserRecoveryError,
  fingerprintState,
  journalPayloads,
  journalPlan,
  replayBrowserMatch,
  RESYNC,
  type ReplayPlan,
} from './browser-match-recovery'
import type { TranscriptBundle } from '@engine/replay/gre-transcript'

it('keeps the numeric attachment targets of checkpoints saved before typed links', () => {
  const state = applyGsm(EMPTY_GAME_STATE, {
    players: [{ systemSeatNumber: 1 }, { systemSeatNumber: 2 }],
    zones: [{ zoneId: 28, type: ZoneType.Battlefield, objectInstanceIds: [101, 102, 103] }],
    gameObjects: [101, 102, 103].map((instanceId) => ({
      instanceId,
      grpId: instanceId,
      controllerSeatId: 1,
    })),
    persistentAnnotations: [101, 2].map((target, i) => ({
      id: 10 + i,
      type: [AnnotationType.Attachment],
      affectorId: 102 + i,
      affectedIds: [target],
    })),
  })
  expect(JSON.parse(fingerprintState(state)).board.battlefield).toMatchObject([
    { instanceId: 101 },
    { instanceId: 102, attachedTo: 101 },
    { instanceId: 103, attachedTo: 2 },
  ])
})

it('keeps the presentation-only trample cue out of the saved board comparison', () => {
  const state = applyGsm(EMPTY_GAME_STATE, {
    zones: [{ zoneId: 28, type: ZoneType.Battlefield, objectInstanceIds: [101] }],
    gameObjects: [
      {
        instanceId: 101,
        controllerSeatId: 1,
        attackState: AttackState.Attacking,
        attackInfo: { targetId: 2 },
        uniqueAbilities: [{ id: 50, grpId: grantedKeywordRow('Trample') }],
      },
    ],
  })
  expect(buildBoardProjection(state, new Map(), false).battlefield[0]?.activeTrample).toBe(true)
  expect(JSON.parse(fingerprintState(state)).board.battlefield[0]).not.toHaveProperty(
    'activeTrample',
  )
})

/** Recover game's replay of a page's journal. */
async function replayJournal(
  engine: BrowserEngine,
  match: Parameters<typeof replayBrowserMatch>[1],
  config: Parameters<typeof replayBrowserMatch>[2],
  journal: TranscriptBundle,
  signal: AbortSignal,
) {
  const plan: ReplayPlan = await journalPlan(journal)
  return replayBrowserMatch(engine, match, config, plan, signal)
}

const config = {
  execution: 'browser' as const,
  gameType: 'constructed' as const,
  matchId: 'new-match',
  seed: 42,
  engineBuild: 'same-engine',
  seat1Deck: '1 Forest',
  seat2Deck: '1 Forest',
}
const request = (state: number, msg: number): ProtoObject => ({
  type: 2,
  gameStateId: state,
  msgId: msg,
  actionsAvailableReq: { actions: [{ actionType: 5 }] },
})
async function frame(messages: ProtoObject[]) {
  const bytes = await encodeMessage('MatchServiceToClientMessage', {
    greToClientEvent: { greToClientMessages: messages },
  })
  const decoded = await decodeMessage('MatchServiceToClientMessage', bytes)
  const normalized = (decoded['greToClientEvent'] as ProtoObject)[
    'greToClientMessages'
  ] as ProtoObject[]
  return { payload: bytes, messages: normalized }
}
async function fixture(
  diverge = false,
  wrongBoard = false,
  resync:
    'full' | 'diff' | 'no-connect' | 'split' | 'skipped-id' | 'wrong-id' | 'wrong-offers' = 'full',
  trailing = false,
  pending: 'actions' | 'optional' | 'explore' | 'number' = 'actions',
  // Where the engine's random stream stood as each answer arrived: recorded, and in the replay the
  // same or moved on.
  stream?: 'same' | 'moved',
  tail?: 'accepted' | 'rejected' | 'missing-next' | 'wrong-random' | 'delayed',
) {
  const recordedRandom = (position: number) => (stream ? position : undefined)
  // The pending decision: another actions request, or a prompt of another kind such as a land's
  // pay-life entry choice.
  const decision = (state: number, msg: number): ProtoObject =>
    pending === 'actions'
      ? request(state, msg)
      : pending === 'explore'
        ? {
            type: GREMessageType.OptionalActionMessage,
            gameStateId: state,
            msgId: msg,
            prompt: {
              promptId: 115,
              parameters: [302, 407].map((numberValue) => ({
                parameterName: 'CardId',
                type: 2,
                numberValue,
              })),
            },
            optionalActionMessage: { sourceId: 7005, recipientIds: [407] },
          }
        : {
            type: pending === 'number' ? GREMessageType.NumericInputReq : 45,
            gameStateId: state,
            msgId: msg,
            prompt: {
              promptId: 2233,
              parameters: [{ parameterName: 'CardId', type: 2, numberValue: 302 }],
            },
            ...(pending === 'optional' ? { optionalActionMessage: { sourceId: 7005 } } : {}),
          }
  const board = (state: number, life = 20): ProtoObject => ({
    type: 1,
    gameStateId: state,
    gameStateMessage: {
      type: 1,
      gameStateId: state,
      players: [{ systemSeatNumber: 1, lifeTotal: life }],
      turnInfo: { turnNumber: 2, activePlayer: 1, priorityPlayer: 1 },
    },
  })
  const first = await frame([board(3), request(3, 7)])
  const second = await frame([board(9), decision(9, 11)])
  // Older clients answered with the state id of an update that followed the request.
  const update = await frame([
    { type: 1, gameStateId: 10, gameStateMessage: { type: 2, gameStateId: 10, update: 1 } },
  ])
  const answered = trailing ? 10 : 9
  // The resync's state id follows the saved match's, unless the fixture skips one.
  const next = answered + (resync === 'skipped-id' ? 2 : 1) + (tail ? 1 : 0)
  const response = await buildGreWrapper({
    type: 15,
    gameStateId: 3,
    respId: 7,
    performActionResp: { actions: [{ actionType: 5 }] },
  })
  const final = await buildGreWrapper(
    pending === 'actions'
      ? {
          type: 15,
          gameStateId: answered,
          respId: 11,
          performActionResp: { actions: [{ actionType: 5 }] },
        }
      : { type: 25, gameStateId: answered, respId: 11, optionalResp: { response: 1 } },
  )
  const collector = new BrowserReplayCollector({ ...config, matchId: 'old-match' })
  for (const bytes of await buildBootstrapMessages('old-match', 1)) {
    collector.outgoing(bytes)
  }
  collector.incoming(first.messages)
  collector.outgoing(response)
  collector.inputArrived(response, recordedRandom(30))
  collector.incoming(second.messages)
  if (trailing) {
    collector.incoming(update.messages)
  }
  collector.outgoing(final)
  collector.inputArrived(final, recordedRandom(40))
  const sent: Uint8Array[] = []
  const source = new BrowserMatchSource({ send() {} }, 'new-match')
  const engine = {
    releaseId: 'same-engine',
    liveAiClock: async () => {},
    randomPosition: async () => recordedRandom(stream === 'moved' ? 41 : 40),
    sendAndWait: async (_source: unknown, bytes: Uint8Array) => {
      sent.push(bytes)
      // The replayed match: its opening request after the handshake, then the next decision.
      if (sent.length === 2) {
        source.receiveFrame(first.payload)
      }
      if (sent.length === 3) {
        const prompt = decision(9, resync === 'wrong-id' ? 99 : 11)
        if (diverge) {
          prompt['actionsAvailableReq'] = { actions: [{ actionType: 4 }] }
        }
        source.receiveFrame((await frame([board(9, wrongBoard ? 19 : 20), prompt])).payload)
        if (trailing) {
          source.receiveFrame(update.payload)
        }
      }
      if (tail && sent.length === 4) {
        const after =
          tail === 'rejected'
            ? [{ type: 12, msgId: 12 }]
            : tail === 'missing-next'
              ? [
                  {
                    ...board(answered + 1),
                    gameStateMessage: { gameInfo: { stage: GameStage.GameOver } },
                  },
                ]
              : [board(answered + 1), ...(tail === 'delayed' ? [] : [request(answered + 1, 12)])]
        source.receiveFrame((await frame(after)).payload)
        return tail === 'wrong-random' ? 41 : 40
      }
      if (sent.length === (tail ? 6 : 5)) {
        const prompt = tail ? request(next, 14) : decision(next, 14)
        if (resync === 'wrong-offers') {
          prompt['actionsAvailableReq'] = { actions: [{ actionType: 4 }] }
        }
        const currentBoard = board(next, wrongBoard ? 19 : 20)
        if (resync === 'diff') {
          ;(currentBoard['gameStateMessage'] as ProtoObject)['type'] = 2
        }
        if (resync === 'split') {
          source.receiveFrame((await frame([{ type: 7, msgId: 12, connectResp: {} }])).payload)
        }
        source.receiveFrame(
          (
            await frame([
              ...(resync === 'no-connect' || resync === 'split'
                ? []
                : [{ type: 7, msgId: 12, connectResp: {} }]),
              currentBoard,
              prompt,
            ])
          ).payload,
        )
      }
      if (tail && sent.length === 7) {
        source.receiveFrame((await frame([board(next + 1), request(next + 1, 15)])).payload)
      }
      return undefined
    },
  } as unknown as BrowserEngine
  return {
    engine,
    match: { source, matchId: 'new-match' },
    journal: collector.snapshot('failure'),
    sent,
    final,
  }
}

it('does not reconnect until the replayed answer produces its next decision', async () => {
  const f = await fixture(false, false, 'full', false, 'actions', 'same', 'delayed')
  const plan = { ...(await journalPlan(f.journal)), tail: [f.final] }
  const result = replayBrowserMatch(
    f.engine,
    f.match,
    config,
    plan,
    AbortSignal.timeout(1000),
  ).catch((error: unknown) => error)
  await new Promise<void>((resolve) => setImmediate(resolve))
  expect(f.sent).toHaveLength(4)
  f.match.source.receiveFrame((await frame([request(10, 12)])).payload)
  expect(await result).toMatchObject({ history: expect.arrayContaining([{ ...request(10, 12) }]) })
  expect(f.sent).toHaveLength(6)
})

it('leaves an unsettled replay to the existing abort deadline', async () => {
  const f = await fixture(false, false, 'full', false, 'actions', 'same', 'delayed')
  const plan = { ...(await journalPlan(f.journal)), tail: [f.final] }
  const clock = new AbortController()
  const result = replayBrowserMatch(f.engine, f.match, config, plan, clock.signal).catch(
    (error: unknown) => error,
  )
  await new Promise<void>((resolve) => setImmediate(resolve))
  const timeout = new DOMException('Replay deadline', 'TimeoutError')
  clock.abort(timeout)
  expect(await result).toBe(timeout)
  expect(f.sent).toHaveLength(4)
})

it('reopens the next decision after a verified cross-build replay and accepts its answer', async () => {
  const f = await fixture(false, false, 'full', false, 'actions', 'same', 'accepted')
  const plan = { ...(await journalPlan(f.journal)), tail: [f.final], crossBuildTo: 'new-engine' }
  f.engine.releaseId = 'new-engine'
  const signal = AbortSignal.timeout(1000)
  const recovered = await replayBrowserMatch(f.engine, f.match, config, plan, signal)
  expect(f.sent[3]).toEqual(f.final)
  expect(recovered.collector.snapshot('saved').context?.engineBuild).toBe('new-engine')
  const pending = recovered.batches.at(-1)!.messages.at(-1)!
  expect(pending).toMatchObject({ gameStateId: 11, msgId: 14 })
  await f.engine.sendAndWait(
    f.match.source,
    await buildGreWrapper({
      type: 15,
      gameStateId: pending.gameStateId,
      respId: pending.msgId,
      performActionResp: { actions: [{ actionType: 5 }] },
    }),
  )
  await f.match.source.flush()
  expect(recovered.batches.at(-1)!.messages.at(-1)).toMatchObject({ gameStateId: 12, msgId: 15 })
})

it.each([
  ['rejected', 'decision-differs'],
  ['missing-next', 'cross-build-next-decision-unverified'],
  ['wrong-random', 'random-differs'],
] as const)(
  'does not publish a cross-build replay with a %s saved answer',
  async (tail, reason) => {
    const f = await fixture(false, false, 'full', false, 'actions', 'same', tail)
    const plan = { ...(await journalPlan(f.journal)), tail: [f.final], crossBuildTo: 'new-engine' }
    f.engine.releaseId = 'new-engine'
    await expectFailure(
      replayBrowserMatch(f.engine, f.match, config, plan, AbortSignal.timeout(1000)),
      'differs',
      reason,
    )
  },
)

it('recovers a match that failed before the first decision as the same game from its first request', async () => {
  // A match that failed at its start holds only the handshake.
  const started = new BrowserReplayCollector({ ...config, matchId: 'old-match' })
  for (const bytes of await buildBootstrapMessages('old-match', 1)) {
    started.outgoing(bytes)
  }
  const sent: Uint8Array[] = []
  const source = new BrowserMatchSource({ send() {} }, 'new-match')
  const engine = {
    releaseId: 'same-engine',
    liveAiClock: async () => {},
    failureCause: () => null,
    sendAndWait: async (_source: unknown, bytes: Uint8Array) => {
      sent.push(bytes)
      if (sent.length === 4) {
        source.receiveFrame(
          (
            await frame([
              { type: 7, msgId: 1, connectResp: {} },
              {
                type: 1,
                gameStateId: 1,
                gameStateMessage: { type: 1, gameStateId: 1, turnInfo: { turnNumber: 1 } },
              },
              request(1, 2),
            ])
          ).payload,
        )
      }
    },
  } as unknown as BrowserEngine
  const recovered = await replayJournal(
    engine,
    { source, matchId: 'new-match' },
    config,
    started.snapshot('failure'),
    AbortSignal.timeout(1000),
  )
  // Only the handshake, once to start and once to resync: no saved answer is sent.
  expect(sent).toHaveLength(4)
  expect(recovered.request).toBeNull()
  expect(recovered.batches.flatMap((batch) => batch.messages).at(-1)?.['msgId']).toBe(2)
})

it('replays only through the previous decision and retains a complete continuation journal', async () => {
  const f = await fixture()
  const recovered = await replayJournal(
    f.engine,
    f.match,
    config,
    f.journal,
    AbortSignal.timeout(1000),
  )
  expect(f.sent).toHaveLength(5)
  expect(f.sent.some((bytes) => Buffer.from(bytes).equals(Buffer.from(f.final)))).toBe(false)
  expect(recovered.batches.at(-1)?.messages.at(-1)?.['msgId']).toBe(14)
  // Everything the replayed match sent before the resync, for the client's running totals.
  expect(recovered.history.map((message) => message.msgId ?? message.gameStateId)).toEqual([
    3, 7, 9, 11,
  ])
  expect(recovered.collector.snapshot('continued').responses).toHaveLength(5)
  expect(recovered.collector.snapshot('continued').matchId).toBe('new-match')
  expect(recovered.collector.snapshot('continued').responses?.slice(0, 2)).toEqual(
    f.sent.slice(0, 2).map((bytes) => ({
      encoding: 'base64',
      payload: btoa(String.fromCharCode(...bytes)),
    })),
  )
  const connect = await decodeMessage('ClientToMatchServiceMessage', f.sent[1]!)
  const routing = await decodeMessage(
    'ClientToMatchDoorConnectRequest',
    connect['payload'] as Uint8Array,
  )
  expect(routing['matchId']).toBe('new-match')
})

it('recovers an older-client journal whose response carries a later state id', async () => {
  const f = await fixture(false, false, 'full', true)
  const recovered = await replayJournal(
    f.engine,
    f.match,
    config,
    f.journal,
    AbortSignal.timeout(1000),
  )
  expect(f.sent).toHaveLength(5)
  expect(recovered.request!['msgId']).toBe(14)
  expect(recovered.request!['gameStateId']).toBe(11)
})

it('accepts full state and a choice delivered after a separate connection response', async () => {
  const f = await fixture(false, false, 'split')
  const recovered = await replayJournal(
    f.engine,
    f.match,
    config,
    f.journal,
    AbortSignal.timeout(1000),
  )
  expect(recovered.batches).toHaveLength(2)
  expect(recovered.request!['msgId']).toBe(14)
})

it('recovers a pending prompt that follows an answered actions request', async () => {
  const f = await fixture(false, false, 'full', false, 'optional')
  const recovered = await replayJournal(
    f.engine,
    f.match,
    config,
    f.journal,
    AbortSignal.timeout(1000),
  )
  expect(recovered.request!['msgId']).toBe(14)
  expect(recovered.request!['optionalActionMessage']).toEqual({ sourceId: 7005 })
})

it('recovers the same Explore question and recipient after replaying a saved answer', async () => {
  const f = await fixture(false, false, 'full', false, 'explore')
  const recovered = await replayJournal(
    f.engine,
    f.match,
    config,
    f.journal,
    AbortSignal.timeout(1000),
  )
  expect(recovered.request).toMatchObject({
    msgId: 14,
    prompt: { promptId: 115, parameters: [{ numberValue: 302 }, { numberValue: 407 }] },
    optionalActionMessage: { sourceId: 7005, recipientIds: [407] },
  })
})

it('rejects a different prompt instead of enabling stale decisions', async () => {
  const f = await fixture(true)
  await expectFailure(
    replayJournal(f.engine, f.match, config, f.journal, AbortSignal.timeout(1000)),
    'differs',
    'decision-differs',
    { found: 'changed', request: 'ActionsAvailableReq' },
  )
})

it('tells a saved request the replay did not stand at from one that changed', async () => {
  const f = await fixture()
  const plan = await journalPlan(f.journal)
  plan.target!.request = { ...plan.target!.request, type: GREMessageType.GroupReq }
  await expectFailure(
    replayBrowserMatch(f.engine, f.match, config, plan, AbortSignal.timeout(1000)),
    'differs',
    'decision-differs',
    { found: 'absent', request: 'GroupReq' },
  )
})

it.each([
  ['changed', GREMessageType.NumericInputReq, 'NumericInputReq'],
  ['absent', GREMessageType.ActionsAvailableReq, 'ActionsAvailableReq'],
] as const)(
  'a replay standing at a number prompt: %s for a saved %p',
  async (found, type, name) => {
    const f = await fixture(false, false, 'full', false, 'number')
    const plan = await journalPlan(f.journal)
    plan.target!.request = { ...plan.target!.request, type, prompt: { promptId: 1 } }
    await expectFailure(
      replayBrowserMatch(f.engine, f.match, config, plan, AbortSignal.timeout(1000)),
      'differs',
      'decision-differs',
      { found, request: name },
    )
  },
)

it('refuses an incomplete prefix and an engine version change before sending', async () => {
  const f = await fixture()
  f.journal.status!.truncated = true
  await expectFailure(
    replayJournal(f.engine, f.match, config, f.journal, AbortSignal.timeout(1000)),
    'incomplete',
    'journal-truncated',
  )
  f.journal.status!.truncated = false
  f.journal.context!.engineBuild = 'other-engine'
  await expectFailure(
    replayJournal(f.engine, f.match, config, f.journal, AbortSignal.timeout(1000)),
    'different engine',
    'engine-changed',
  )
  expect(f.sent).toHaveLength(0)
})

it('does not replay on a worker different from the selected destination', async () => {
  const f = await fixture()
  const plan = { ...(await journalPlan(f.journal)), crossBuildTo: 'selected-destination' }
  f.engine.releaseId = 'different-worker'
  await expectFailure(
    replayBrowserMatch(f.engine, f.match, config, plan, AbortSignal.timeout(1000)),
    'different engine',
    'engine-changed',
  )
  expect(f.sent).toHaveLength(0)
})

it('rejects a changed board even when legal choices match', async () => {
  for (const pending of ['actions', 'optional'] as const) {
    const f = await fixture(false, true, 'full', false, pending)
    await expectFailure(
      replayJournal(f.engine, f.match, config, f.journal, AbortSignal.timeout(1000)),
      'differs',
      'state-differs',
    )
  }
})

it('rejects a replay whose random stream moved elsewhere while the board looks the same', async () => {
  const same = await fixture(false, false, 'full', false, 'actions', 'same')
  const plan = await journalPlan(same.journal)
  expect(plan.target?.random).toBe(40)
  await replayBrowserMatch(same.engine, same.match, config, plan, AbortSignal.timeout(1000))
  const moved = await fixture(false, false, 'full', false, 'actions', 'moved')
  await expectFailure(
    replayJournal(moved.engine, moved.match, config, moved.journal, AbortSignal.timeout(1000)),
    'differs',
    'random-differs',
  )
})

it('rejects a replay that reached an AI search its recorded cuts do not cover', async () => {
  const f = await fixture()
  const plan = { ...(await journalPlan(f.journal)), aiCuts: [] }
  f.engine.liveAiClock = async () => true
  await expectFailure(
    replayBrowserMatch(f.engine, f.match, config, plan, AbortSignal.timeout(1000)),
    'differs',
    'ai-search-unrepeatable',
  )
})

it('requires a connection resync, full state and the next state id before enabling choices', async () => {
  for (const resync of ['diff', 'no-connect', 'skipped-id'] as const) {
    const f = await fixture(false, false, resync)
    const replay = replayJournal(f.engine, f.match, config, f.journal, AbortSignal.timeout(1000))
    expect(await replay.catch((cause: unknown) => cause)).toMatchObject({
      reason: resync === 'skipped-id' ? 'reconnect-state-id-differs' : 'reconnect-state-missing',
      sequence: {
        phase: 'reconnect',
        expected: 10,
        actual: resync === 'skipped-id' ? 11 : undefined,
      },
    })
  }
})

/**
 * A match copied at its second request, its first answered. `taken` is the random position recorded
 * with that answer; `now`, `life` and `offers` are what the engine that loads the copy holds.
 */
async function copied({
  taken = 30,
  now = 40,
  life = 20,
  offers = 5,
  sideboard = [],
}: {
  taken?: number
  now?: number
  life?: number
  offers?: number | null
  sideboard?: number[]
} = {}) {
  const board = (state: number, life = 20, cards: ProtoObject[] = []): ProtoObject => ({
    type: 1,
    gameStateId: state,
    gameStateMessage: {
      type: 1,
      gameStateId: state,
      players: [{ systemSeatNumber: 1, lifeTotal: life }],
      turnInfo: { turnNumber: 2, activePlayer: 1, priorityPlayer: 1 },
      zones: [
        {
          zoneId: 34,
          type: ZoneType.Sideboard,
          ownerSeatId: 1,
          objectInstanceIds: sideboard,
        },
      ],
      gameObjects: cards,
    },
  })
  const sideboardCards = sideboard.map((instanceId) => ({
    instanceId,
    grpId: 1000 + instanceId,
    zoneId: 34,
    type: GameObjectType.Card,
    visibility: Visibility.Private,
    viewers: [1],
    ownerSeatId: 1,
    controllerSeatId: 1,
  }))
  const first = await frame([board(3), request(3, 7)])
  const second = await frame([board(9), request(9, 11)])
  const answer = await buildGreWrapper({
    type: 15,
    gameStateId: 3,
    respId: 7,
    performActionResp: { actions: [{ actionType: 5 }] },
  })
  const handshake = await buildBootstrapMessages('new-match', 1)
  const journal = new BrowserReplayCollector({ ...config, matchId: 'new-match' })
  handshake.forEach((bytes) => journal.outgoing(bytes))
  journal.incoming(first.messages)
  journal.outgoing(answer)
  journal.inputArrived(answer, 30)
  const sent: Uint8Array[] = []
  const source = new BrowserMatchSource({ send() {} }, 'new-match')
  const engine = {
    releaseId: 'same-engine',
    liveAiClock: async () => {},
    randomPosition: async () => now,
    sendAndWait: async (_source: unknown, bytes: Uint8Array) => {
      sent.push(bytes)
      if (sent.length === 2) {
        const pending = {
          ...request(10, 13),
          actionsAvailableReq: { actions: [{ actionType: offers }] },
        }
        const resync = [
          { type: 7, msgId: 12, connectResp: {} },
          board(10, life, sideboardCards),
          ...(offers === null ? [] : [pending]),
        ]
        source.receiveFrame((await frame(resync)).payload)
      }
    },
  } as unknown as BrowserEngine
  const copy: EngineCopy = {
    engineBuild: 'engine-a',
    image: new Uint8Array(),
    random: 40,
    tape: [
      ...handshake.map((bytes) => ({ sent: bytes })),
      { frame: first.payload },
      { sent: answer, random: taken },
      { frame: second.payload },
    ],
  }
  const plan: ReplayPlan = {
    ...(await journalPlan(journal.snapshot('failure'))),
    prefix: [],
    copy: { engine: copy, answerAt: 2 },
  }
  const replayed = () =>
    replayBrowserMatch(
      engine,
      { source, matchId: 'new-match' },
      config,
      plan,
      AbortSignal.timeout(1000),
    )
  return { sent, handshake, answer, replayed }
}

it('goes on from a copied engine, its half of the match taken from the tape', async () => {
  // Messages carry the time, and the handshake is built twice.
  const clock = spyOn(Date, 'now').mockReturnValue(1)
  const f = await copied()
  const recovered = await f.replayed().finally(() => clock.mockRestore())
  // Only the closing handshake is sent; the journal still holds the whole match.
  expect(f.sent).toEqual(f.handshake)
  expect(recovered.history.map((message) => message.msgId ?? message.gameStateId)).toEqual([
    3, 7, 9, 11,
  ])
  expect(recovered.request?.msgId).toBe(13)
  expect(recovered.checkpoint).toMatchObject({ inputCount: 2, random: 30, stateId: 3 })
  expect(journalPayloads(recovered.collector.snapshot('saved'))).toEqual([
    ...f.handshake,
    f.answer,
    ...f.handshake,
  ])
})

it('goes on from a copy when only the board sent again shows the sideboard cards', async () => {
  const f = await copied({ sideboard: [501, 502] })
  expect((await f.replayed()).request?.msgId).toBe(13)
})

it.each([
  ['the answer was given at another random position', { taken: 31 }, 'random-differs'],
  ['the engine stands at another random position', { now: 41 }, 'random-differs'],
  ['the engine shows another board', { life: 19 }, 'state-differs'],
  ['the engine offers another choice', { offers: 1 }, 'decision-differs'],
  ['the engine asks for no choice', { offers: null }, 'decision-differs'],
] as const)('refuses a copy when %s', async (_name, wrong, reason) => {
  const f = await copied(wrong)
  await expectFailure(f.replayed(), 'differs', reason)
})

it('indexes the verified checkpoint into the rebuilt inputs for another reload', async () => {
  const f = await fixture(false, false, 'full', false, 'actions', 'same')
  const plan = await journalPlan(f.journal)
  const result = await replayBrowserMatch(
    f.engine,
    f.match,
    config,
    plan,
    AbortSignal.timeout(1000),
  )
  expect(result.checkpoint).toMatchObject({ ...plan.target!, inputCount: 3, random: 40 })
  // Recover game compares boards; the save it leaves can be checked on its engine from now on.
  expect(result.checkpoint?.check).toEqual({ version: 1, frames: expect.any(String) })
  expect(journalPayloads(result.collector.snapshot('saved'))).toEqual(f.sent)
})

it('reports a checkpoint sequence mismatch before sending the saved answer', async () => {
  const f = await fixture()
  const plan = await journalPlan(f.journal)
  const actual = plan.target!.stateId
  plan.target!.stateId = actual + 1
  const error = await replayBrowserMatch(
    f.engine,
    f.match,
    config,
    plan,
    AbortSignal.timeout(1000),
  ).catch((cause: unknown) => cause)
  expect(error).toMatchObject({
    reason: 'checkpoint-state-id-differs',
    sequence: { phase: 'checkpoint', expected: actual + 1, actual },
  })
  expect(f.sent).toHaveLength(3)
})

it('names a journal without the answered request', async () => {
  const f = await fixture()
  for (const batch of f.journal.batches) {
    for (const message of batch.messages ?? []) {
      if ((message as ProtoObject)['msgId'] === 11) {
        ;(message as ProtoObject)['msgId'] = 99
      }
    }
  }
  await expectFailure(
    replayJournal(f.engine, f.match, config, f.journal, AbortSignal.timeout(1000)),
    'request is missing',
    'decision-request-missing',
  )
  expect(f.sent).toHaveLength(0)
})

it('names a replayed match that closes mid-replay', async () => {
  const f = await fixture()
  const send = f.engine.sendAndWait.bind(f.engine)
  f.engine.sendAndWait = async (...args: Parameters<BrowserEngine['sendAndWait']>) => {
    await send(...args)
    f.match.source.receiveClose()
    await f.match.source.flush()
    return undefined
  }
  await expectFailure(
    replayJournal(f.engine, f.match, config, f.journal, AbortSignal.timeout(1000)),
    'closed',
    'replayed-match-closed',
  )
})

it('reports the engine failure when the replayed match errors', async () => {
  const f = await fixture()
  const engineFailure = new BrowserEngineFailure('Forge threw', {
    category: 'runtime',
    operation: 'match',
    kind: 'engine-error',
    lastStage: 'match-started',
  })
  const send = f.engine.sendAndWait.bind(f.engine)
  Object.assign(f.engine, {
    failureCause: () => engineFailure,
    sendAndWait: async (...args: Parameters<BrowserEngine['sendAndWait']>) => {
      await send(...args)
      f.match.source.receiveError()
    },
  })
  const error = await replayJournal(
    f.engine,
    f.match,
    config,
    f.journal,
    AbortSignal.timeout(1000),
  ).then(
    () => null,
    (error: unknown) => error,
  )
  expect(error).toBe(engineFailure)
})

it('names a replayed match that errors without an engine failure', async () => {
  const f = await fixture()
  const send = f.engine.sendAndWait.bind(f.engine)
  Object.assign(f.engine, {
    failureCause: () => null,
    sendAndWait: async (...args: Parameters<BrowserEngine['sendAndWait']>) => {
      await send(...args)
      f.match.source.receiveError()
    },
  })
  await expectFailure(
    replayJournal(f.engine, f.match, config, f.journal, AbortSignal.timeout(1000)),
    'failed',
    'replayed-match-failed',
  )
})

it('handshakes again where the saved match resynced, so later ids line up', async () => {
  const f = await fixture()
  // A resumed match: its journal holds the replay's handshake and the resync's.
  const resumed = new BrowserReplayCollector({ ...config, matchId: 'old-match' })
  const bootstrap = await buildBootstrapMessages('old-match', 1)
  bootstrap.forEach((bytes) => resumed.outgoing(bytes))
  resumed.incoming((await frame([request(3, 7)])).messages)
  const answer = await buildGreWrapper({
    type: 15,
    gameStateId: 3,
    respId: 7,
    performActionResp: { actions: [{ actionType: 5 }] },
  })
  resumed.outgoing(answer)
  bootstrap.forEach((bytes) => resumed.outgoing(bytes))
  resumed.incoming((await frame([request(9, 11)])).messages)
  resumed.outgoing(f.final)
  const plan = await journalPlan(resumed.snapshot('failure'))
  expect(plan.prefix).toEqual([answer, RESYNC])

  const sent: Uint8Array[] = []
  const source = new BrowserMatchSource({ send() {} }, 'new-match')
  const resync = (state: number) =>
    frame([
      { type: 7, msgId: state, connectResp: {} },
      { type: 1, gameStateId: state, gameStateMessage: { type: 1, gameStateId: state } },
      request(state, state + 4),
    ])
  const engine = {
    releaseId: 'same-engine',
    failureCause: () => null,
    liveAiClock: async () => '',
    sendAndWait: async (_source: unknown, bytes: Uint8Array) => {
      sent.push(bytes)
      if (sent.length === 5 || sent.length === 7) {
        source.receiveFrame((await resync(sent.length === 5 ? 5 : 6)).payload)
      }
    },
  } as unknown as BrowserEngine
  const recovered = await replayBrowserMatch(
    engine,
    { source, matchId: 'new-match' },
    config,
    { ...plan, target: null },
    AbortSignal.timeout(1000),
  )
  // The start's handshake, the answer, the saved resync, and the replay's own resync.
  expect(sent).toHaveLength(7)
  // The saved resync's board is history: the replay resynced where the saved match did.
  expect(recovered.history.map((message) => message.gameStateId)).toEqual([undefined, 5, 5])
  expect(recovered.batches.flatMap((batch) => batch.messages).at(-1)?.gameStateId).toBe(6)
})

it('carries only the AI cuts made before the answer Recover undoes', async () => {
  const journal = new BrowserReplayCollector({ ...config, matchId: 'old-match' })
  // A resumed match: its replay carried cut 2 over.
  const bootstrap = await buildBootstrapMessages('old-match', 1)
  bootstrap.forEach((bytes) => journal.outgoing(bytes))
  journal.continueAiCuts([2])
  bootstrap.forEach((bytes) => journal.outgoing(bytes))
  journal.aiCut(5)
  journal.incoming((await frame([request(3, 7)])).messages)
  journal.outgoing(
    await buildGreWrapper({
      type: 15,
      gameStateId: 3,
      respId: 7,
      performActionResp: { actions: [{ actionType: 5 }] },
    }),
  )
  // The AI's turn after the answer is undone with it.
  journal.aiCut(11)
  expect(journal.snapshot('failure').context?.aiCuts).toEqual([2, 5, 11])
  expect((await journalPlan(journal.snapshot('failure'))).aiCuts).toEqual([2, 5])
  // A journal without their positions does not say which cuts the replay reaches.
  const { aiCutsAt: _at, ...context } = journal.snapshot('failure').context!
  expect((await journalPlan({ ...journal.snapshot('failure'), context })).aiCuts).toBeNull()
})

it('does not place carried-over AI cuts when Recover undoes an answer the replay sent', async () => {
  const journal = new BrowserReplayCollector({ ...config, matchId: 'old-match' })
  const bootstrap = await buildBootstrapMessages('old-match', 1)
  bootstrap.forEach((bytes) => journal.outgoing(bytes))
  journal.incoming((await frame([request(3, 7)])).messages)
  // The replay resent the saved answer; the cuts it carried over may have followed it.
  journal.outgoing(
    await buildGreWrapper({
      type: 15,
      gameStateId: 3,
      respId: 7,
      performActionResp: { actions: [{ actionType: 5 }] },
    }),
  )
  journal.continueAiCuts([2, 8])
  bootstrap.forEach((bytes) => journal.outgoing(bytes))
  expect((await journalPlan(journal.snapshot('failure'))).aiCuts).toBeNull()
})

it('aborts before advancing saved input', async () => {
  const f = await fixture()
  const abort = new AbortController()
  abort.abort(new Error('Cancelled'))
  await expectFailure(
    replayJournal(f.engine, f.match, config, f.journal, abort.signal),
    'Cancelled',
  )
  expect(f.sent).toHaveLength(0)
})

async function expectFailure(
  promise: Promise<unknown>,
  text: string,
  reason?: BrowserRecoveryReason,
  decision?: BrowserRecoveryError['decision'],
) {
  const error: unknown = await promise.then(
    () => null,
    (error: unknown) => error,
  )
  expect(error).toBeInstanceOf(Error)
  expect((error as Error).message).toContain(text)
  if (reason) {
    expect(error).toBeInstanceOf(BrowserRecoveryError)
    expect((error as BrowserRecoveryError).reason).toBe(reason)
    if (decision) {
      expect((error as BrowserRecoveryError).decision).toEqual(decision)
    }
  }
}

it('opens the chosen occurrence before its answer and drops all later inputs', async () => {
  const f = await fixture(false, false, 'full', false, 'actions', 'same')
  const answers = f.journal.events!.filter((event) => event.random != null)
  const early = await journalPlan(f.journal, answers[0]!.seq)
  expect(early.prefix).toEqual([])
  expect(early.target?.request.msgId).toBe(7)
  expect(early.target?.random).toBe(30)
  expect(early.tail).toEqual([])
  const later = await journalPlan(f.journal, answers[1]!.seq)
  expect(later.prefix).toHaveLength(1)
  expect(later.target?.request.msgId).toBe(11)
  const replay = await replayBrowserMatch(
    f.engine,
    f.match,
    config,
    later,
    AbortSignal.timeout(1000),
  )
  expect(replay.request?.msgId).toBe(14)
  await expectFailure(
    journalPlan(f.journal, answers[1]!.seq + 1),
    'Missing answer',
    'decision-request-missing',
  )
})

for (const mismatch of ['wrong-id', 'wrong-offers'] as const) {
  it('refuses to reopen a practice choice with ' + mismatch, async () => {
    const f = await fixture(false, false, mismatch, false, 'actions', 'same')
    const answers = f.journal.events!.filter((event) => event.random != null)
    const plan = await journalPlan(f.journal, answers[1]!.seq)
    await expectFailure(
      replayBrowserMatch(f.engine, f.match, config, plan, AbortSignal.timeout(1000)),
      'differs',
      'decision-differs',
    )
  })
}

it("practises on the game's own engine, and disconnects once when that fails", async () => {
  const f = await fixture(false, false, 'full', false, 'actions', 'same')
  const answers = f.journal.events!.filter((event) => event.random != null)
  const controller = new AbortController()
  const stopped = mock(() => {})
  let engine!: BrowserEngine
  // Use the recorded transport but keep the real failure path and practice store.
  const launch = spyOn(BrowserEngine.prototype, 'createMatch').mockImplementation(async function (
    this: BrowserEngine,
  ) {
    const { releaseProvider } = this as unknown as {
      releaseProvider: () => Promise<BrowserRelease>
    }
    const { releaseId } = await releaseProvider()
    engine = Object.assign(this, f.engine, { releaseId })
    return f.match
  })
  try {
    const { store } = await openPractice(
      config,
      f.journal,
      answers[1]!.seq,
      controller.signal,
      () => {},
      { stopped, responseSent() {} },
      new GameReleases(
        async () => ({ releaseId: 'today' }),
        async (releaseId) => ({ releaseId }) as unknown as BrowserRelease,
      ),
    )
    expect(store.connected).toBe(true)
    await engine.terminateWithFailure('progress stopped', {
      category: 'progress',
      operation: 'progress',
      kind: 'timeout',
      lastStage: 'match-started',
    })
    expect(store.connected).toBe(false)
    expect(store.connectionClose).toBeTruthy()
    controller.abort()
    expect(stopped).toHaveBeenCalledTimes(1)
  } finally {
    launch.mockRestore()
    controller.abort()
  }
})

/**
 * Plays to an answer with the saver attached, as a page does, and replays the save on an engine
 * that sends `replayed` instead. With `playedOn` the resumed game gets one more answer, and what
 * returns is the replay of that second save.
 */
async function savedAndReplayed(options: {
  replayed?: (messages: ProtoObject[]) => void
  save?: (plan: ReplayPlan) => void
  settingsReply?: 'before' | 'after' | 'mid-turn'
  playedOn?: boolean
}) {
  const position = (): ProtoObject[] => [
    {
      type: 1,
      gameStateId: 3,
      gameStateMessage: {
        type: 1,
        gameStateId: 3,
        players: [{ systemSeatNumber: 1, lifeTotal: 20 }],
        turnInfo: { turnNumber: 2, activePlayer: 1, priorityPlayer: 1 },
        zones: [
          { zoneId: 28, type: ZoneType.Battlefield, objectInstanceIds: [101] },
          { zoneId: 33, type: ZoneType.Graveyard, ownerSeatId: 1, objectInstanceIds: [102] },
        ],
        gameObjects: [101, 102].map((instanceId) => ({
          instanceId,
          grpId: instanceId,
          zoneId: instanceId === 101 ? 28 : 33,
          controllerSeatId: 1,
          ownerSeatId: 1,
        })),
        persistentAnnotations: [
          {
            id: 10,
            type: [AnnotationType.Counter],
            affectedIds: [101],
            details: [
              { key: 'counter_type', type: 1, valueInt32: [1] },
              { key: 'count', type: 1, valueInt32: [2] },
            ],
          },
        ],
      },
    },
    request(3, 7),
  ]
  const settings = await frame([
    { type: GREMessageType.SetSettingsResp, msgId: 6, setSettingsResp: {} },
  ])
  const answerTo = (respId: number, gameStateId: number) =>
    buildGreWrapper({
      type: 15,
      gameStateId,
      respId,
      performActionResp: { actions: [{ actionType: 5 }] },
    })
  const answer = await answerTo(7, 3)
  const storage = new MemorySavedMatches()
  const saver = new GreMatchSaver(storage)
  saver.sourceAttached({ ...config, attemptId: 'attempt' })
  const live = new BrowserMatchSource({ send() {} }, 'new-match')
  live.start({
    onOpen() {},
    onReset() {},
    onClose() {},
    onError() {},
    onBatch: ({ messages, digest }) => saver.framesFolded(messages, true, true, digest),
  })
  // A settings reply takes a message number: before the board on one side, after it on the other.
  const numbered = (messages: ProtoObject[], msgId: number) => {
    if (options.settingsReply === 'mid-turn') {
      messages[0]!['msgId'] = msgId
    }
    return messages
  }
  if (options.settingsReply === 'mid-turn') {
    live.receiveFrame(
      (await frame([{ type: GREMessageType.SetSettingsResp, msgId: 5, setSettingsResp: {} }]))
        .payload,
    )
  }
  const opening = await frame(numbered(position(), 6))
  for (const bytes of await buildBootstrapMessages('new-match', 1)) {
    saver.framesSent(bytes)
  }
  live.receiveFrame(opening.payload)
  if (options.settingsReply === 'before') {
    live.receiveFrame(settings.payload)
  }
  await live.flush()
  saver.framesSent(answer)
  saver.inputArrived(answer, 40)
  await saver.settled()
  const plan = await savedPlan((await storage.load())!)
  options.save?.(plan)

  const changed = numbered(position(), 5)
  options.replayed?.(changed)
  const first = [
    ...(options.settingsReply === 'mid-turn'
      ? [await frame(changed.slice(0, 1)), settings, await frame(changed.slice(1))]
      : [await frame(changed), ...(options.settingsReply ? [settings] : [])]),
  ]
  const board = (gameStateId: number, msgId: number) =>
    frame([
      { type: 7, msgId, connectResp: {} },
      { type: 1, gameStateId, gameStateMessage: { type: 1, gameStateId } },
      request(gameStateId, msgId + 1),
    ])
  const afterAnswer = (gameStateId: number, msgId: number) =>
    frame([
      { type: 1, gameStateId, gameStateMessage: { type: 2, gameStateId } },
      request(gameStateId, msgId),
    ])
  const advanced = await afterAnswer(4, 8)
  const resync = await board(5, 9)
  /** Replays `saved` on an engine that sends `script[n]` when the nth message reaches it. */
  const replay = (saved: ReplayPlan, script: Record<number, { payload: Uint8Array }[]>) => {
    const source = new BrowserMatchSource({ send() {} }, 'new-match')
    let sent = 0
    const engine = {
      releaseId: 'same-engine',
      liveAiClock: async () => {},
      randomPosition: async () => 40,
      sendAndWait: async () => {
        for (const { payload } of script[++sent] ?? []) {
          source.receiveFrame(payload)
        }
        return undefined
      },
    } as unknown as BrowserEngine
    return replayBrowserMatch(
      engine,
      { source, matchId: 'new-match' },
      config,
      saved,
      AbortSignal.timeout(1000),
    )
  }
  const recovered = await replay(plan, { 2: first, 3: [advanced], 5: [resync] })
  if (!options.playedOn) {
    return recovered
  }
  const next = await afterAnswer(6, 12)
  const original = (await storage.load())!
  const rebuilt = await commitRebuiltSave(
    storage,
    { ...original.config, attemptId: 'resumed' },
    recovered,
    original,
    AbortSignal.timeout(1000),
  )
  saver.sourceAttached({ ...config, attemptId: 'resumed' }, undefined, rebuilt)
  live.receiveFrame(next.payload)
  await live.flush()
  const second = await answerTo(12, 6)
  saver.framesSent(second)
  saver.inputArrived(second, 40)
  await saver.settled()
  const secondPlan = await savedPlan((await storage.load())!)
  // The engine check alone has to accept it.
  secondPlan.target!.fingerprint = 'another page'
  return replay(secondPlan, {
    2: first,
    3: [advanced],
    5: [resync, next],
    6: [await afterAnswer(7, 13)],
    8: [await board(8, 14)],
  })
}
const gsm = (messages: ProtoObject[]) =>
  messages[0]!['gameStateMessage'] as Record<string, ProtoObject[]>

it.each([
  ['life total', 'state-differs', (m) => (gsm(m)['players']![0]!['lifeTotal'] = 19)],
  [
    'zone',
    'state-differs',
    (m) => {
      gsm(m)['zones']![0]!['objectInstanceIds'] = [101, 102]
      gsm(m)['zones']![1]!['objectInstanceIds'] = []
      gsm(m)['gameObjects']![1]!['zoneId'] = 28
    },
  ],
  [
    'counter',
    'state-differs',
    (m) =>
      ((gsm(m)['persistentAnnotations']![0]!['details'] as ProtoObject[])[1]!['valueInt32'] = [3]),
  ],
  ['tapped state', 'state-differs', (m) => (gsm(m)['gameObjects']![0]!['isTapped'] = true)],
  [
    'pending request',
    'decision-differs',
    (m) => (m[1]!['actionsAvailableReq'] = { actions: [{ actionType: 4 }] }),
  ],
] as [string, BrowserRecoveryReason, (messages: ProtoObject[]) => void][])(
  'refuses a save whose replay has another %s, with the engine check and without it',
  async (_what, reason, replayed) => {
    await expectFailure(savedAndReplayed({ replayed }), 'differs', reason)
    const old = (plan: ReplayPlan) => delete plan.target!.check
    await expectFailure(savedAndReplayed({ replayed, save: old }), 'differs', reason)
  },
)

it('resumes on its engine a save whose page drew the same game differently', async () => {
  const otherPage = (plan: ReplayPlan) => {
    plan.target!.fingerprint = '{"board":{"fieldOfAnotherPage":1}}'
  }
  const { checkpoint } = await savedAndReplayed({ save: otherPage })
  // The next checkpoint is this page's own.
  expect(JSON.parse(checkpoint!.fingerprint).board.players).toHaveLength(1)
  // A save from before the engine check, or with one this page does not know, keeps the old check.
  for (const check of [undefined, { version: 2, frames: 'x' } as never]) {
    const save = (plan: ReplayPlan) => {
      otherPage(plan)
      plan.target!.check = check
    }
    await expectFailure(savedAndReplayed({ save }), 'differs', 'state-differs')
  }
})

it('resumes again after a resumed game was played on', async () => {
  expect((await savedAndReplayed({ playedOn: true })).checkpoint).toMatchObject({ stateId: 6 })
})

it.each(['before', 'after'] as const)(
  'resumes when the reply to a settings change came %s the answer, by the engine check alone',
  async (settingsReply) => {
    const save = (plan: ReplayPlan) => {
      plan.target!.fingerprint = 'another page'
    }
    const { checkpoint } = await savedAndReplayed({ settingsReply, save })
    expect(checkpoint).toMatchObject({ stateId: 3 })
  },
)

it('resumes by the board when a settings reply renumbered a computer turn', async () => {
  const { checkpoint } = await savedAndReplayed({ settingsReply: 'mid-turn' })
  expect(checkpoint).toMatchObject({ stateId: 3 })
})

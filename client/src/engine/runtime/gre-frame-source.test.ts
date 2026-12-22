import { AnnotationHistory } from './annotation-history'
import type { PromptBinding } from './prompts/family'
import { viewFor } from '@engine/testing/prompt-test-harness'
import { httpCardMeta } from '@shared/api/http-test-fixtures'
import { parseGreCardMeta } from './gre-card-meta'
import type { GreStore, GreStoreDependencies } from './gre-store'
import type { ReplacementControls, OptionalActionControls, PaymentControls } from './prompts/family'
import { expect, spyOn, test } from 'bun:test'
import { GameAnalytics } from './gre-game-analytics'
import { LiveMatchMarkers } from './browser-match-marker'
import { fakeOrigin } from '../testing/live-match-origin'
import type { GreFrameSink, GreFrameSource } from './gre-frame-source'
import { availableActions, fullGameState, diffGameState } from '../testing/gre-test-frames'
import { RemoteMatchSource } from './remote-match-source'
import { decodeMessage, encodeMessage } from '@engine/wire/gre-proto'
import { BrowserReplayCollector } from '@engine/replay/browser-replay-collector'
import { deriveLegalActions } from '@engine/state/gre-legal-actions'
import { applyGsmToTables } from '@engine/state/gre-tables'
import type { CardMeta } from '@engine/state/gre-view-types'
import {
  ActionType,
  AutoPassOption,
  ClientMessageType,
  GameStage,
  GameStateType,
  GREMessageType,
  MatchState,
  ZoneType,
  type GREToClientMessage,
  type SettingsMessage,
  type Action,
} from '@engine/generated/gre'
import { hasPlayOf } from '@engine/priority/priority-derive'
import type { GreStoreEvents } from './gre-store-events'

/**
 * The store is a frame sink. These tests drive it through the sink contract with
 * no socket involved, which is the same door a source that reads frames from
 * somewhere other than a live match comes through.
 *
 * Enums are NUMBERS here, matching what `gre-proto.ts` hands the store — a
 * string-typed fixture would pass while never firing in production.
 */

class FakeSource implements GreFrameSource {
  canSend: boolean = false
  sink: GreFrameSink | null = null
  isOpen = true
  sent: Uint8Array[] = []
  stopped = false

  start(sink: GreFrameSink): void {
    this.sink = sink
  }
  stop(): void {
    this.stopped = true
    this.isOpen = false
  }
  send(bytes: Uint8Array): void {
    this.sent.push(bytes)
  }
}

const HAND_ZONE = { zoneId: 31, type: ZoneType.Hand, ownerSeatId: 1 }
const BATTLEFIELD_ZONE = { zoneId: 28, type: ZoneType.Battlefield, ownerSeatId: 0 }
const GRAVEYARD_ZONE = { zoneId: 29, type: ZoneType.Graveyard, ownerSeatId: 1 }
const EXILE_ZONE = { zoneId: 30, type: ZoneType.Exile, ownerSeatId: 1 }

async function freshStore(dependencies: Partial<GreStoreDependencies> = {}) {
  Object.defineProperty(globalThis, 'location', {
    configurable: true,
    value: new URL('http://localhost'),
  })
  const { offlineGreStore } = await import('../testing/offline-match')
  return offlineGreStore(dependencies)
}

for (const seats of [
  [1, 2],
  [1, 2, 3, 4],
]) {
  test(`the defender submits no blocks as the viewer in a ${seats.length}-seat match`, async () => {
    const store = await freshStore()
    const source = new FakeSource()
    source.canSend = true
    store.attachSource(source)
    const attacker = seats.at(-1)!
    source.sink!.onBatch({
      byteLength: 0,
      messages: [
        fullGameState(70, {
          players: seats.map((systemSeatNumber) => ({ systemSeatNumber })),
          turnInfo: { activePlayer: attacker, priorityPlayer: attacker, decisionPlayer: attacker },
        }),
        {
          type: GREMessageType.DeclareBlockersReq,
          systemSeatIds: [1],
          gameStateId: 70,
          msgId: 71,
          declareBlockersReq: { blockers: [] },
        },
      ],
    })

    const binding = store.bindPrompt(store.prompt)
    if (binding?.kind !== 'blockers' || !binding.controls) {
      throw new Error('Missing blocker controls')
    }
    expect(await binding.controls.submit()).toBe(true)
    const wrapper = await decodeMessage('ClientToMatchServiceMessage', source.sent[0]!)
    const response = await decodeMessage('ClientToGREMessage', expectBytes(wrapper.payload))
    expect(response).toMatchObject({
      type: ClientMessageType.SubmitBlockersReq,
      systemSeatId: 1,
      gameStateId: 70,
      respId: 71,
    })
  })
}

test('a private guest plays and closes as seat 2 without reporting match data', async () => {
  let uploads = 0
  let reports = 0
  const replayUpload = Object.assign(
    async () => {
      uploads++
      return new Response('')
    },
    { preconnect: fetch.preconnect },
  )
  const store = await freshStore({
    replayUpload,
    report: () => {
      reports++
    },
  })
  const sent: Uint8Array[] = []
  let bootstrapped!: () => void
  const bootstrap = new Promise<void>((resolve) => {
    bootstrapped = resolve
  })
  const source = new RemoteMatchSource((bytes) => {
    sent.push(bytes)
    if (sent.length === 2) {
      bootstrapped()
    }
  })
  store.connectSource(source, {
    matchId: 'friend-room',
    privateMatch: true,
    viewerSeat: 2,
    fetchCardMeta: async () => new Map(),
  })
  await bootstrap
  const connect = await decodeMessage('ClientToMatchServiceMessage', sent[1]!)
  const request = await decodeMessage('ClientToMatchDoorConnectRequest', connect.payload!)
  expect(request.matchId).toBe('friend-room')
  const gre = await decodeMessage('ClientToGREMessage', request.clientToGreMessageBytes!)
  expect(gre.systemSeatId).toBe(2)
  const frame = await encodeMessage('MatchServiceToClientMessage', {
    greToClientEvent: {
      greToClientMessages: [fullGameState(1, { turnInfo: { priorityPlayer: 1 } })],
    },
  })
  source.receiveFrame(frame)
  await source.flush()
  expect(store.prioritySeatId).toBe(1)
  await store.concede()
  const wrapper = await decodeMessage('ClientToMatchServiceMessage', sent[2]!)
  const concede = await decodeMessage('ClientToGREMessage', wrapper.payload!)
  expect(concede.systemSeatId).toBe(2)

  source.receiveFrame(Uint8Array.of(0xff))
  await source.flush()
  expect(store.errorCount).toBe(1)
  source.receiveFrame(
    await encodeMessage('MatchServiceToClientMessage', {
      greToClientEvent: {
        greToClientMessages: [
          fullGameState(2, {
            gameInfo: { stage: GameStage.GameOver, matchState: MatchState.MatchComplete },
          }),
        ],
      },
    }),
  )
  source.receiveClose()
  await source.flush()
  expect(store.gameOver).toBe(true)
  expect(store.browserReplaySnapshot()).toBeNull()
  expect(await store.uploadBrowserReplay('report')).toBe(false)
  expect(store.reportingContext()).toBeUndefined()
  store.clearSession()
  expect(reports).toBe(0)
  expect(uploads).toBe(0)
})

test('a batch folds every message it carries and publishes exactly once', async () => {
  const store = await freshStore()
  const source = new FakeSource()
  let publications = 0
  store.attachSource(source)
  store.subscribe(() => {
    publications += 1
  })

  source.sink!.onBatch({
    byteLength: 0,
    messages: [
      fullGameState(1, {
        zones: [{ ...HAND_ZONE, objectInstanceIds: [100] }],
        gameObjects: [{ instanceId: 100, grpId: 1, ownerSeatId: 1, controllerSeatId: 1 }],
      }),
      fullGameState(2, {
        zones: [{ ...HAND_ZONE, objectInstanceIds: [100, 101] }],
        gameObjects: [
          { instanceId: 100, grpId: 1, ownerSeatId: 1, controllerSeatId: 1 },
          { instanceId: 101, grpId: 2, ownerSeatId: 1, controllerSeatId: 1 },
        ],
      }),
    ],
  })

  // Two frames folded, one publish: a batch is one arrival event, not two.
  expect(store.gameStateId).toBe(2)
  expect(store.hand.length).toBe(2)
  expect(publications).toBe(1)
})

test('only the debug store retains annotations, with the same board and game log', async () => {
  const normal = await freshStore()
  const debug = await freshStore({ annotationHistory: new AnnotationHistory() })
  for (const store of [normal, debug]) {
    const source = new FakeSource()
    store.attachSource(source)
    source.sink!.onBatch({
      byteLength: 0,
      messages: [
        fullGameState(1, {
          players: [{ systemSeatNumber: 1, lifeTotal: 20 }],
          annotations: [{ id: 1, type: [34] }],
          persistentAnnotations: [{ id: 2, type: [26] }],
        }),
        diffGameState(2, { annotations: [{ id: 3, type: [16] }] }),
      ],
    })
  }

  expect(normal.gameStateId).toBe(2)
  expect(normal.snapshot()).toEqual(debug.snapshot())
  expect(normal.annotationHistory).toEqual([])
  // A persistent annotation appears only on the frame that published it.
  expect(debug.annotationHistory.map(({ seq, types }) => [seq, types])).toEqual([
    [0, [34]],
    [0, [26]],
    [1, [16]],
  ])
})

test('annotation telemetry outlives the bounded presentation ring', async () => {
  const store = await freshStore({ annotationHistory: new AnnotationHistory() })
  const source = new FakeSource()
  store.attachSource(source)

  source.sink!.onBatch({
    byteLength: 0,
    messages: Array.from({ length: 40 }, (_, index) => ({
      type: 1,
      gameStateId: index + 1,
      gameStateMessage: {
        type: index === 0 ? GameStateType.Full : undefined,
        gameStateId: index + 1,
        annotations: [{ id: index + 1, type: [16] }],
      },
    })),
  })

  expect(store.annotationHistory).toHaveLength(40)
  expect(store.annotationHistory[0]?.seq).toBe(0)
  expect(store.annotationHistory[39]?.seq).toBe(39)

  store.clearSession()
  expect(store.annotationHistory).toEqual([])
})

test('a current action horizon routes once while the board cursor trails', async () => {
  const store = await freshStore()
  const source = new FakeSource()
  source.canSend = true
  store.attachSource(source)
  store.seedCardMeta(new Map([[7, { grpId: 7, name: 'Plains' }]]))
  store.setDwellPolicy({ dwellFor: (step) => (step.state.gameStateId === 58 ? 100 : 0) })

  source.sink!.onBatch({
    byteLength: 0,
    messages: [
      fullGameState(58, { zones: [{ ...HAND_ZONE, objectInstanceIds: [] }], gameObjects: [] }),
    ],
  })
  source.sink!.onBatch({
    byteLength: 0,
    messages: [
      fullGameState(59, {
        zones: [{ ...HAND_ZONE, objectInstanceIds: [100] }],
        gameObjects: [
          {
            instanceId: 100,
            grpId: 7,
            ownerSeatId: 1,
            controllerSeatId: 1,
            zoneId: HAND_ZONE.zoneId,
          },
        ],
      }),
    ],
  })
  const action = { actionType: ActionType.Play, instanceId: 100, shouldStop: true }
  source.sink!.onBatch({
    byteLength: 0,
    messages: [availableActions(59, 60, [action])],
  })

  expect(store.decisionHorizon).toEqual({
    kind: 'actions',
    promptKey: '59:60',
    gameStateId: 59,
    respId: 60,
  })
  expect(store.hand).toHaveLength(0)
  const view = store.legalActions[0]!
  expect(view).toMatchObject({
    grpId: 7,
    zoneType: ZoneType.Hand,
    cardName: 'Plains',
    label: 'Play Plains',
  })

  source.isOpen = false
  expect(store.performLegalAction(view)).resolves.toBeUndefined()
  expect(store.legalActions).toHaveLength(1)

  source.isOpen = true
  await Promise.all([store.performLegalAction(view), store.performLegalAction(view)])
  expect(source.sent).toHaveLength(1)
  const wrapper = await decodeMessage('ClientToMatchServiceMessage', source.sent[0]!)
  const response = await decodeMessage('ClientToGREMessage', expectBytes(wrapper['payload']))
  expect(response['gameStateId']).toBe(59)
  expect(response['respId']).toBe(60)
  expect(response['performActionResp']).toEqual({ actions: [action] })
})

test('local disconnect presents a reconnectable fallback without replacing a terminal close', async () => {
  const store = await freshStore()
  const source = new FakeSource()
  store.attachSource(source)

  store.disconnect()
  expect(store.snapshot().connectionClose).toEqual({ category: 'transient', code: 0 })

  const terminal = new FakeSource()
  store.attachSource(terminal)
  terminal.sink!.onClose({ code: 1011, reason: 'match_engine_failed', wasClean: true })
  store.disconnect()
  expect(store.snapshot().connectionClose).toEqual({ category: 'terminated', code: 1011 })
})

test('a pass after a later state update answers with the request state id', async () => {
  const store = await freshStore()
  const source = new FakeSource()
  source.canSend = true
  store.attachSource(source)
  source.sink!.onBatch({ byteLength: 0, messages: [actionsRequest(916)] })
  source.sink!.onBatch({ byteLength: 0, messages: [diffGameState(917, {})] })
  expect(store.gameStateId).toBe(917)
  expect(store.decisionHorizon).toMatchObject({ gameStateId: 916, respId: 917 })

  await store.passPriority()

  const wrapper = await decodeMessage('ClientToMatchServiceMessage', source.sent[0]!)
  const response = await decodeMessage('ClientToGREMessage', expectBytes(wrapper['payload']))
  expect(response).toMatchObject({ gameStateId: 916, respId: 917 })
})

test('an action whose source closes during its write can be retried', async () => {
  const store = await freshStore()
  const source = new FakeSource()
  source.canSend = true
  store.attachSource(source)
  source.sink!.onBatch({ byteLength: 0, messages: [actionsRequest(20)] })
  const send = source.send.bind(source)
  source.send = () => {
    source.isOpen = false
    throw new DOMException('Socket closed', 'InvalidStateError')
  }

  expect(store.passPriority()).resolves.toBeUndefined()
  expect(store.legalActions).toHaveLength(1)

  source.isOpen = true
  source.send = send
  await store.passPriority()
  expect(source.sent).toHaveLength(1)
})

test('a mulligan decision interrupted during encoding can be retried after reconnect', async () => {
  const store = await freshStore()
  const stale = new FakeSource()
  stale.canSend = true
  store.attachSource(stale)
  stale.sink!.onBatch({
    byteLength: 0,
    messages: [{ type: 15, gameStateId: 3, msgId: 4, mulliganReq: { mulliganCount: 0 } }],
  })

  const old = store.bindPrompt(store.prompt) as Extract<PromptBinding, { kind: 'mulligan' }>
  const keep = old.controls!.keep()
  const current = new FakeSource()
  current.canSend = true
  store.attachSource(current)
  await keep
  expect(await old.controls!.keep()).toBe(false)
  const rebound = store.bindPrompt(store.prompt)
  if (rebound?.kind !== 'mulligan' || !rebound.controls) {
    throw new Error('Expected opening hand')
  }
  expect(await rebound.controls.keep()).toBe(true)

  expect(stale.sent).toHaveLength(0)
  expect(current.sent).toHaveLength(1)
})

test('non-hand action cards use current zones and the offered face while the board trails', async () => {
  const store = await freshStore()
  const source = new FakeSource()
  source.canSend = true
  store.attachSource(source)
  store.seedCardMeta(
    new Map([
      [7, { grpId: 7, name: 'Front face' }],
      [70, { grpId: 70, name: 'Disturb back', imageUrl: 'back.jpg', types: 'Creature' }],
      [8, { grpId: 8, name: 'Exiled spell' }],
    ]),
  )
  store.setDwellPolicy({ dwellFor: (step) => (step.state.gameStateId === 70 ? 100 : 0) })
  source.sink!.onBatch({
    byteLength: 0,
    messages: [fullGameState(70, { zones: [], gameObjects: [] })],
  })
  source.sink!.onBatch({
    byteLength: 0,
    messages: [
      fullGameState(71, {
        zones: [
          { ...GRAVEYARD_ZONE, objectInstanceIds: [100] },
          { ...EXILE_ZONE, objectInstanceIds: [101] },
        ],
        gameObjects: [
          {
            instanceId: 100,
            grpId: 7,
            ownerSeatId: 1,
            controllerSeatId: 1,
            zoneId: GRAVEYARD_ZONE.zoneId,
          },
          {
            instanceId: 101,
            grpId: 8,
            ownerSeatId: 1,
            controllerSeatId: 1,
            zoneId: EXILE_ZONE.zoneId,
          },
        ],
      }),
    ],
  })
  const actions = [
    {
      actionType: ActionType.Cast,
      instanceId: 100,
      grpId: 70,
      facetId: 2,
      abilityGrpId: 145173,
      shouldStop: true,
    },
    { actionType: ActionType.Cast, instanceId: 101, grpId: 8 },
  ]
  source.sink!.onBatch({
    byteLength: 0,
    messages: [availableActions(71, 72, actions)],
  })

  expect(store.graveyard).toHaveLength(0)
  expect(store.exile).toHaveLength(0)
  expect(
    store
      .snapshot()
      .nonHandActionCards.map(({ card, action }) => [card.name, card.imageUrl, action.zoneType]),
  ).toEqual([
    ['Disturb back', 'back.jpg', ZoneType.Graveyard],
    ['Exiled spell', '', ZoneType.Exile],
  ])
  expect(hasPlayOf(store.snapshot())).toBe(true)
  await store.performLegalAction(store.snapshot().nonHandActionCards[0]!.action)
  const wrapper = await decodeMessage('ClientToMatchServiceMessage', source.sent.at(-1)!)
  const response = await decodeMessage('ClientToGREMessage', expectBytes(wrapper['payload']))
  expect(response['performActionResp']).toEqual({ actions: [actions[0]] })
})

test('an inspected opponent-owned face-down exile spell retains its exact cast action', async () => {
  const store = await freshStore()
  const source = new FakeSource()
  source.canSend = true
  store.attachSource(source)
  store.seedCardMeta(
    new Map([[8, { grpId: 8, name: 'Centaur Courser', power: '3', toughness: '3' }]]),
  )
  source.sink!.onBatch({
    byteLength: 0,
    messages: [
      fullGameState(71, {
        zones: [{ ...EXILE_ZONE, ownerSeatId: 0, objectInstanceIds: [101] }],
        gameObjects: [
          {
            instanceId: 101,
            grpId: 8,
            ownerSeatId: 2,
            controllerSeatId: 2,
            zoneId: EXILE_ZONE.zoneId,
            visibility: 2,
            viewers: [1],
            isFacedown: true,
            overlayGrpId: 3,
          },
        ],
      }),
    ],
  })
  const action = { actionType: ActionType.Cast, instanceId: 101, grpId: 8, shouldStop: true }
  source.sink!.onBatch({ byteLength: 0, messages: [availableActions(71, 72, [action])] })
  const entries = store.snapshot().nonHandActionCards
  expect(entries).toHaveLength(1)
  expect(entries[0]!.card).toMatchObject({
    name: 'Centaur Courser',
    controllerSeatId: 2,
    faceDown: true,
    powerToughness: '3/3',
  })
  expect(entries[0]!.action.zoneType).toBe(ZoneType.Exile)
  await store.performLegalAction(entries[0]!.action)
  const wrapper = await decodeMessage('ClientToMatchServiceMessage', source.sent.at(-1)!)
  const response = await decodeMessage('ClientToGREMessage', expectBytes(wrapper['payload']))
  expect(response['performActionResp']).toEqual({ actions: [action] })
})

function connectWithMeta(
  store: GreStore,
  source: FakeSource,
  requested: number[][],
  lookup: (ids: number[]) => Record<string, unknown>,
): void {
  store.connectSource(source, {
    matchId: 'metadata',
    gameType: 'constructed',
    fetchCardMeta: async (ids) => {
      requested.push(ids)
      return parseGreCardMeta(lookup(ids))
    },
  })
}

test('an emblem-only full state fetches creator metadata and publishes its effect', async () => {
  const store = await freshStore()
  const source = new FakeSource()
  const requested: number[][] = []
  let publications = 0
  store.subscribe(() => {
    publications += 1
  })
  connectWithMeta(store, source, requested, () => {
    return {
      700: httpCardMeta(700, {
        name: 'Creator',
        abilities: { 900: { text: 'An emblem effect.', keyword: null, manaCost: null } },
      }),
    }
  })
  try {
    source.sink!.onBatch({
      byteLength: 0,
      messages: [
        fullGameState(80, {
          zones: [{ zoneId: 26, type: 7, ownerSeatId: 0, objectInstanceIds: [131] }],
          gameObjects: [
            {
              instanceId: 131,
              type: 4,
              grpId: 2,
              objectSourceGrpId: 700,
              uniqueAbilities: [{ id: 50, grpId: 900 }],
              zoneId: 26,
              ownerSeatId: 1,
              controllerSeatId: 1,
            },
          ],
        }),
      ],
    })
    const before = publications
    await new Promise((resolve) => setTimeout(resolve, 70))
    expect(requested.some((ids) => ids.includes(700))).toBe(true)
    expect(requested.some((ids) => ids.includes(2))).toBe(false)
    expect(store.snapshot().emblems?.[0]).toMatchObject({
      name: 'Creator',
      typeLine: 'Emblem',
      rulesText: 'An emblem effect.',
    })
    expect(publications).toBeGreaterThan(before)
  } finally {
    store.disconnect()
  }
})

test('action face grpIds join the metadata fetch set', async () => {
  const store = await freshStore()
  const source = new FakeSource()
  const requested: number[][] = []
  connectWithMeta(store, source, requested, () => {
    return {}
  })
  try {
    source.sink!.onBatch({
      byteLength: 0,
      messages: [
        fullGameState(80, {
          zones: [{ ...GRAVEYARD_ZONE, objectInstanceIds: [100] }],
          gameObjects: [
            {
              instanceId: 100,
              grpId: 7,
              ownerSeatId: 1,
              controllerSeatId: 1,
              zoneId: GRAVEYARD_ZONE.zoneId,
            },
          ],
        }),
      ],
    })
    source.sink!.onBatch({
      byteLength: 0,
      messages: [availableActions(80, 81, [{ actionType: 1, instanceId: 100, grpId: 70 }])],
    })
    await new Promise((resolve) => setTimeout(resolve, 70))
    expect(requested).toContainEqual([7, 70])
  } finally {
    store.disconnect()
  }
})

test('linked face grpIds join the existing metadata fetch queue once', async () => {
  const store = await freshStore()
  const source = new FakeSource()
  const requested: number[][] = []
  connectWithMeta(store, source, requested, (ids) => {
    if (ids.includes(7)) {
      return { 7: httpCardMeta(7, { name: 'Room', linkedFaceGrpIds: [70, 71] }) }
    }
    return {
      70: httpCardMeta(70, { name: 'Left', linkedFaceGrpIds: [7] }),
      71: httpCardMeta(71, { name: 'Right', linkedFaceGrpIds: [7] }),
    }
  })
  try {
    source.sink!.onBatch({
      byteLength: 0,
      messages: [
        fullGameState(80, {
          zones: [{ ...GRAVEYARD_ZONE, objectInstanceIds: [100] }],
          gameObjects: [
            {
              instanceId: 100,
              grpId: 7,
              ownerSeatId: 1,
              controllerSeatId: 1,
              zoneId: GRAVEYARD_ZONE.zoneId,
            },
          ],
        }),
      ],
    })
    for (let attempt = 0; attempt < 100 && requested.length < 2; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    expect(requested).toHaveLength(2)
    expect(requested[1]).toEqual([70, 71])
  } finally {
    store.disconnect()
  }
})

test('static card-name choices join the metadata fetch set', async () => {
  const store = await freshStore()
  const source = new FakeSource()
  const requested: number[][] = []
  connectWithMeta(store, source, requested, () => {
    return { '488161': httpCardMeta(488161, { name: 'Named card' }) }
  })
  try {
    source.sink!.onBatch({
      byteLength: 0,
      messages: [
        {
          type: 22,
          gameStateId: 82,
          msgId: 83,
          selectNReq: { minSel: 1, maxSel: 1, listType: 3, staticList: 13, ids: [488161] },
        },
      ],
    })
    await new Promise((resolve) => setTimeout(resolve, 70))
    expect(requested).toContainEqual([488161])
    expect(viewFor(store, 'selectN').selectNCandidates).toMatchObject([{ name: 'Named card' }])
  } finally {
    store.disconnect()
  }
})

test('a source that needs no handshake is not greeted', async () => {
  const store = await freshStore()
  const reading = new FakeSource()
  store.attachSource(reading)
  reading.sink!.onOpen()
  await Promise.resolve()

  // Greeting a source with nowhere to send would report outbound traffic that
  // never left, and log a handshake that never happened.
  expect(store.connected).toBe(true)
  expect(store.trafficStats.sentBytes).toBe(0)
  expect(store.logs.some((line) => line.includes('Bootstrap'))).toBe(false)
})

test('an embedded match greets its identity and resolves metadata from its engine', async () => {
  const store = await freshStore()
  const source = new FakeSource()
  source.canSend = true
  const requested: number[][] = []
  store.connectSource(source, {
    matchId: 'embedded-42',
    gameType: 'commander',
    fetchCardMeta: async (ids) => {
      requested.push(ids)
      return new Map([[200_000_001, { grpId: 200_000_001, name: 'Mountain' } as CardMeta]])
    },
  })
  source.sink!.onOpen()
  await new Promise((resolve) => setTimeout(resolve, 0))
  const wrapper = await decodeMessage('ClientToMatchServiceMessage', source.sent[1]!)
  const connect = await decodeMessage(
    'ClientToMatchDoorConnectRequest',
    wrapper['payload'] as Uint8Array,
  )
  expect(connect['matchId']).toBe('embedded-42')
  expect(store.currentGameType).toBe('commander')
  source.sink!.onBatch({
    byteLength: 0,
    messages: [
      fullGameState(1, {
        zones: [{ ...HAND_ZONE, objectInstanceIds: [100] }],
        gameObjects: [{ instanceId: 100, grpId: 200_000_001, ownerSeatId: 1, controllerSeatId: 1 }],
      }),
    ],
  })
  await new Promise((resolve) => setTimeout(resolve, 70))
  expect(requested).toEqual([[200_000_001]])
  expect(store.hand[0]?.name).toBe('Mountain')
  store.clearSession()
})

test('completed dungeon metadata hydrates after a fresh game snapshot', async () => {
  const store = await freshStore()
  const source = new FakeSource()
  const requested: number[][] = []
  store.connectSource(source, {
    matchId: 'completed-dungeon',
    fetchCardMeta: async (ids) => {
      requested.push(ids)
      return new Map([[78769, { grpId: 78769, name: 'Lost Mine of Phandelver' } as CardMeta]])
    },
  })
  source.sink!.onBatch({
    byteLength: 0,
    messages: [
      fullGameState(1, {
        persistentAnnotations: [
          {
            id: 609,
            type: [86],
            affectorId: 1,
            affectedIds: [1],
            details: [
              { key: 'CurrentDungeon', valueString: ['nil'] },
              { key: 'CurrentRoom', valueString: ['nil'] },
              { key: 'AllDungeonsCompleted', valueInt32: [78769] },
            ],
          },
        ],
      }),
    ],
  })
  await new Promise((resolve) => setTimeout(resolve, 70))

  expect(requested).toEqual([[78769]])
  expect(store.snapshot().dungeon?.completed).toEqual(['Lost Mine of Phandelver'])
  store.clearSession()
})

test('a recovered browser source restores only its live request without a second handshake', async () => {
  const store = await freshStore()
  const source = new FakeSource()
  source.canSend = true
  const config = {
    execution: 'browser' as const,
    matchId: 'recovered',
    gameType: 'constructed' as const,
  }
  const collector = new BrowserReplayCollector(config)
  const request = availableActions(32, 33, [{ actionType: ActionType.Pass }])
  try {
    store.connectSource(
      source,
      { ...config, fetchCardMeta: async () => new Map() },
      {
        collector,
        request,
        batches: [
          {
            byteLength: 0,
            messages: [
              { type: 15, gameStateId: 3, msgId: 7, mulliganReq: {} },
              fullGameState(32, {}),
              request,
            ],
          },
        ],
      },
    )
    source.sink!.onOpen()
    await Promise.resolve()
    expect(store.connected).toBe(true)
    expect(store.prompt).toBeNull()
    expect(store.decisionHorizon?.kind).toBe('actions')
    expect(source.sent).toHaveLength(0)
    expect(store.browserReplaySnapshot()?.responses).toHaveLength(0)
    await store.passPriority()
    expect(source.sent).toHaveLength(1)
    expect(store.browserReplaySnapshot()?.responses).toHaveLength(1)
  } finally {
    store.clearSession()
  }
})

test('browser match reaches game over when replay upload fails', async () => {
  const requests: string[] = []
  const replayUpload = (async (input: RequestInfo | URL) => {
    requests.push(String(input))
    throw new Error('Replay endpoint unavailable')
  }) as unknown as typeof fetch
  const store = await freshStore({ replayUpload })
  try {
    const source = new FakeSource()
    source.canSend = true
    store.connectSource(source, {
      execution: 'browser',
      attemptId: '22222222-2222-4222-8222-222222222222',
      matchId: 'browser-11111111-1111-4111-8111-111111111111',
      gameType: 'constructed',
      fetchCardMeta: async () => new Map(),
    })
    source.sink!.onOpen()
    source.sink!.onBatch({ byteLength: 1, messages: [fullGameState(1, {})] })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(requests.some((url) => url.endsWith('/chunks'))).toBe(true)
    expect(store.connected).toBe(true)
    expect(source.sent.length).toBeGreaterThan(0)
    expect(store.gameStateId).toBe(1)
    source.sink!.onBatch({
      byteLength: 1,
      messages: [{ type: 37, gameStateId: 2, msgId: 2, intermissionReq: {} }],
    })
    expect(store.gameOver).toBe(true)
  } finally {
    store.clearSession()
  }
})

test('terminal replay completion includes the asynchronous checkpoint after the final game state', async () => {
  const uploads: {
    status: number
    complete: boolean
    events: { seq: number; direction: string; message?: { payload: string } }[]
  }[] = []
  let committedComplete = false
  let committedSeq = 0
  const replayUpload = (async (_input: RequestInfo | URL, options: RequestInit) => {
    const chunk = JSON.parse(String(options.body))
    const status = committedComplete && chunk.events.length ? 400 : 200
    uploads.push({ status, complete: chunk.status.complete, events: chunk.events })
    if (status === 400) {
      return new Response('Replay is already complete', { status })
    }
    expect(Number((options.headers as Record<string, string>)['X-Replay-After-Seq'])).toBe(
      committedSeq,
    )
    for (const event of chunk.events) {
      expect(event.seq).toBe(++committedSeq)
    }
    committedComplete ||= chunk.status.complete
    return new Response(String(committedSeq))
  }) as typeof fetch
  const store = await freshStore({ replayUpload })
  const source = new FakeSource()
  source.canSend = true
  try {
    store.connectSource(source, {
      execution: 'browser',
      attemptId: '22222222-2222-4222-8222-222222222222',
      matchId: 'browser-11111111-1111-4111-8111-111111111111',
      gameType: 'draft',
      fetchCardMeta: async () => new Map(),
    })
    source.sink!.onOpen()
    source.sink!.onBatch({ byteLength: 1, messages: [fullGameState(1, {})] })
    await Bun.sleep(0)
    source.sink!.onBatch({
      byteLength: 1,
      messages: [
        fullGameState(2, {
          zones: [],
          gameInfo: { stage: GameStage.GameOver, matchState: MatchState.MatchComplete },
        }),
      ],
    })
    expect(store.gameOver).toBe(true)
    source.sink!.onBatch({
      byteLength: 1,
      messages: [{ type: 37, gameStateId: 2, msgId: 32, intermissionReq: {} }],
    })
    await Bun.sleep(0)
    expect(uploads.filter((upload) => upload.status !== 200)).toEqual([])
    const final = uploads.find((upload) => upload.complete)!
    expect(final).toBeDefined()
    const last = final.events.at(-1)!
    expect(last.direction).toBe('inbound')
    const wrapper = await decodeMessage(
      'ClientToMatchServiceMessage',
      Buffer.from(last.message!.payload, 'base64'),
    )
    expect(
      await decodeMessage('ClientToGREMessage', wrapper['payload'] as Uint8Array),
    ).toMatchObject({ type: 10, respId: 32 })
    expect(committedSeq).toBe(store.browserReplaySnapshot()!.events!.at(-1)!.seq)
  } finally {
    store.clearSession()
  }
})

for (const fence of ['closed-checkpoint', 'source-close', 'disconnect'] as const) {
  test(`terminal replay drains at ${fence} without a successful checkpoint send`, async () => {
    const uploads: { status: { complete: boolean }; events: { seq: number }[] }[] = []
    const replayUpload = (async (_input: RequestInfo | URL, options: RequestInit) => {
      const chunk = JSON.parse(String(options.body))
      uploads.push(chunk)
      return new Response(
        String(
          chunk.events.at(-1)?.seq ??
            Number((options.headers as Record<string, string>)['X-Replay-After-Seq']),
        ),
      )
    }) as typeof fetch
    const store = await freshStore({ replayUpload })
    const source = new FakeSource()
    source.canSend = true
    try {
      store.connectSource(source, {
        execution: 'browser',
        matchId: 'terminal',
        gameType: 'constructed',
        fetchCardMeta: async () => new Map(),
      })
      source.sink!.onBatch({
        byteLength: 1,
        messages: [
          fullGameState(1, {
            zones: [],
            gameInfo: { stage: GameStage.GameOver, matchState: MatchState.MatchComplete },
          }),
        ],
      })
      await Bun.sleep(0)
      expect(store.gameOver).toBe(true)
      expect(uploads.every((chunk) => !chunk.status.complete)).toBe(true)
      source.isOpen = false
      if (fence === 'closed-checkpoint') {
        source.sink!.onBatch({
          byteLength: 1,
          messages: [{ type: 37, gameStateId: 1, msgId: 32, intermissionReq: {} }],
        })
      } else if (fence === 'source-close') {
        source.sink!.onClose({ code: 1000, reason: 'completed', wasClean: true })
      } else {
        store.disconnect()
      }
      await Bun.sleep(0)
      expect(uploads.some((chunk) => chunk.status.complete)).toBe(true)
      expect(source.sent).toHaveLength(0)
    } finally {
      store.clearSession()
    }
  })
}

test('an old terminal checkpoint cannot finish a replacement match replay', async () => {
  const uploads: { matchId: string; status: { complete: boolean }; events: { seq: number }[] }[] =
    []
  const replayUpload = (async (_input: RequestInfo | URL, options: RequestInit) => {
    const chunk = JSON.parse(String(options.body))
    uploads.push(chunk)
    return new Response(
      String(
        chunk.events.at(-1)?.seq ??
          Number((options.headers as Record<string, string>)['X-Replay-After-Seq']),
      ),
    )
  }) as typeof fetch
  const store = await freshStore({ replayUpload })
  const oldSource = new FakeSource()
  oldSource.canSend = true
  try {
    store.connectSource(oldSource, {
      execution: 'browser',
      matchId: 'old-terminal',
      fetchCardMeta: async () => new Map(),
    })
    oldSource.sink!.onBatch({
      byteLength: 1,
      messages: [{ type: 37, gameStateId: 1, msgId: 32, intermissionReq: {} }],
    })
    const replacement = new FakeSource()
    replacement.canSend = true
    store.connectSource(replacement, {
      execution: 'browser',
      matchId: 'replacement',
      fetchCardMeta: async () => new Map(),
    })
    replacement.sink!.onBatch({ byteLength: 1, messages: [fullGameState(1, {})] })
    await Bun.sleep(0)
    const current = uploads.filter((chunk) => chunk.matchId === 'replacement')
    expect(current.length).toBeGreaterThan(0)
    expect(current.every((chunk) => !chunk.status.complete)).toBe(true)
    expect(oldSource.sent).toHaveLength(0)
    expect(store.gameOver).toBe(false)
  } finally {
    store.clearSession()
  }
})

test('metadata from a retired embedded catalog cannot replace the next catalog', async () => {
  const store = await freshStore()
  let resolveOld!: (cards: Map<number, CardMeta>) => void
  const first = new FakeSource()
  store.connectSource(first, {
    matchId: 'first',
    fetchCardMeta: () =>
      new Promise((resolve) => {
        resolveOld = resolve
      }),
  })
  const batch = {
    byteLength: 0,
    messages: [
      fullGameState(1, {
        zones: [{ ...HAND_ZONE, objectInstanceIds: [100] }],
        gameObjects: [{ instanceId: 100, grpId: 200_000_001, ownerSeatId: 1, controllerSeatId: 1 }],
      }),
    ],
  }
  first.sink!.onBatch(batch)
  await new Promise((resolve) => setTimeout(resolve, 70))
  const second = new FakeSource()
  store.connectSource(second, {
    matchId: 'second',
    fetchCardMeta: async () =>
      new Map([[200_000_001, { grpId: 200_000_001, name: 'Forest' } as CardMeta]]),
  })
  second.sink!.onBatch(batch)
  await new Promise((resolve) => setTimeout(resolve, 70))
  resolveOld(new Map([[200_000_001, { grpId: 200_000_001, name: 'Mountain' } as CardMeta]]))
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(first.stopped).toBe(true)
  expect(store.hand[0]?.name).toBe('Forest')
  store.clearSession()
})

test('ConnectResp adopts runtime priority settings without overriding them', async () => {
  const store = await freshStore()
  const source = new FakeSource()
  source.canSend = true
  store.attachSource(source)
  const settings: SettingsMessage = {
    autoPassOption: AutoPassOption.ResolveMyStackEffects,
    stackAutoPassOption: AutoPassOption.Clear,
  }
  source.sink!.onBatch({ byteLength: 0, messages: [{ type: 7, connectResp: { settings } }] })
  await Promise.resolve()
  expect(source.sent).toHaveLength(0)
  expect(store.prioritySettings).toEqual(settings)
  source.sink!.onBatch({
    byteLength: 0,
    messages: [{ type: 10, setSettingsResp: { settings: { autoPassOption: 7 } } }],
  })
  expect(store.prioritySettings).toEqual({ autoPassOption: 7 })
  store.attachSource(new FakeSource())
  expect(store.prioritySettings).toEqual({})
})

test('an empty batch still publishes, so a non-game frame refreshes diagnostics', async () => {
  const store = await freshStore()
  const source = new FakeSource()
  let publications = 0
  store.attachSource(source)
  store.subscribe(() => {
    publications += 1
  })

  source.sink!.onBatch({ byteLength: 12, messages: [], authenticated: true })

  expect(publications).toBe(1)
  expect(store.logs.some((line) => line.includes('Authenticated'))).toBe(true)
})

test('pending casting options refresh after card metadata arrives', async () => {
  const store = await freshStore()
  const source = new FakeSource()
  store.attachSource(source)
  source.sink!.onBatch({
    byteLength: 0,
    messages: [
      fullGameState(1, {
        zones: [],
        gameObjects: [{ instanceId: 100, grpId: 42, ownerSeatId: 1, controllerSeatId: 1 }],
      }),
      {
        type: 46,
        gameStateId: 1,
        msgId: 8,
        castingTimeOptionsReq: {
          castingTimeOptionReq: [
            { ctoId: 3, castingTimeOptionType: 5, affectedId: 100, grpId: 700 },
          ],
        },
      },
    ],
  })

  expect(viewFor(store, 'castingOptions').castingOptions?.[0]?.label).toBe(
    'Pay the additional cost',
  )
  store.seedCardMeta(
    new Map([
      [
        42,
        {
          grpId: 42,
          abilities: { 700: { text: 'Gift a tapped Fish token — {1}', manaCost: '{1}' } },
        },
      ],
    ]),
  )
  expect(viewFor(store, 'castingOptions').castingOptions?.[0]?.label).toBe(
    'Gift a tapped Fish token — {1}',
  )
})

test('exact legal-action identity routes the selected raw command', async () => {
  const store = await freshStore()
  const source = new FakeSource()
  source.canSend = true
  store.attachSource(source)
  const actions: Action[] = [
    { actionType: 1, instanceId: 100, facetId: 44, uniqueAbilityId: 801 },
    { actionType: 1, instanceId: 100, facetId: 44, uniqueAbilityId: 802 },
  ]
  const gsm = fullGameState(1, {
    zones: [{ ...HAND_ZONE, objectInstanceIds: [100] }],
    gameObjects: [{ instanceId: 100, grpId: 10, ownerSeatId: 1, controllerSeatId: 1 }],
  })
  source.sink!.onBatch({
    byteLength: 0,
    messages: [gsm, availableActions(1, 7, actions)],
  })

  const gsmPayload = gsm['gameStateMessage'] as Record<string, unknown>
  const tables = applyGsmToTables(
    { objects: new Map(), zones: new Map(), players: new Map() },
    gsmPayload,
  )
  const views = deriveLegalActions(actions, tables, new Map())
  expect(views).toHaveLength(2)
  expect(views[0] && views[1] && views[0].uniqueAbilityId !== views[1].uniqueAbilityId).toBe(true)
  await store.performLegalAction(views[1]!)

  const outer = await decodeMessage('ClientToMatchServiceMessage', source.sent[0]!)
  const response = await decodeMessage('ClientToGREMessage', outer['payload'] as Uint8Array)
  expect(response['performActionResp']).toMatchObject({
    actions: [{ actionType: 1, instanceId: 100, facetId: 44, uniqueAbilityId: 802 }],
  })
})

test('onReset rewinds the fold to empty so a source can seek backwards', async () => {
  const store = await freshStore()
  const source = new FakeSource()
  store.attachSource(source)

  source.sink!.onBatch({
    byteLength: 0,
    messages: [
      fullGameState(7, {
        zones: [{ ...BATTLEFIELD_ZONE, objectInstanceIds: [200] }],
        gameObjects: [{ instanceId: 200, grpId: 3, ownerSeatId: 1, controllerSeatId: 1 }],
      }),
    ],
  })
  expect(store.gameStateId).toBe(7)
  expect(store.battlefield.length).toBe(1)

  source.sink!.onReset()

  expect(store.gameStateId).toBe(0)
  expect(store.battlefield.length).toBe(0)

  source.sink!.onBatch({
    byteLength: 0,
    messages: [fullGameState(8, { zones: [], gameObjects: [] })],
  })
  expect(store.gameStateId).toBe(8)
})

/**
 * A DeclareBlockersReq is the cheapest real request to raise: the dispatch path
 * needs only the attacker list to build a prompt.
 */
function blockersRequest(gameStateId: number): GREToClientMessage {
  return {
    type: 28,
    gameStateId,
    msgId: gameStateId,
    declareBlockersReq: { blockers: [{ blockerInstanceId: 101, attackerInstanceIds: [100] }] },
  }
}

function actionsRequest(gameStateId: number, action: Action = { actionType: ActionType.Pass }) {
  return availableActions(gameStateId, gameStateId + 1, [action])
}

test('a request nobody can answer is dropped once the game moves past it', async () => {
  const store = await freshStore()
  const source = new FakeSource()
  store.attachSource(source)

  source.sink!.onBatch({ byteLength: 0, messages: [blockersRequest(10)] })
  expect(store.prompt).not.toBeNull()

  // Same state id: the request is still the live question.
  source.sink!.onBatch({
    byteLength: 0,
    messages: [fullGameState(10, { zones: [], gameObjects: [] })],
  })
  expect(store.prompt).not.toBeNull()

  // The game advanced, so the decision was made — by whoever recorded this.
  source.sink!.onBatch({
    byteLength: 0,
    messages: [fullGameState(11, { zones: [], gameObjects: [] })],
  })
  expect(store.prompt).toBeNull()
})

test('a live socket keeps its request across state updates', async () => {
  const store = await freshStore()
  const live = new FakeSource()
  live.canSend = true
  store.attachSource(live)

  live.sink!.onBatch({ byteLength: 0, messages: [blockersRequest(10)] })
  expect(store.prompt).not.toBeNull()

  // A live prompt outlives state updates while the player thinks: the game
  // state id advances for annotations and timers on its own. Expiring here
  // would tear the prompt down mid-decision.
  live.sink!.onBatch({
    byteLength: 0,
    messages: [fullGameState(11, { zones: [], gameObjects: [] })],
  })
  live.sink!.onBatch({
    byteLength: 0,
    messages: [fullGameState(12, { zones: [], gameObjects: [] })],
  })

  expect(store.prompt).not.toBeNull()
})

test('an action and a prompt answer open a wait for the next decision; a settings change does not', async () => {
  const store = await freshStore()
  const responses = spyOn(GameAnalytics.prototype, 'responseSent')
  try {
    const live = new FakeSource()
    live.canSend = true
    store.attachSource(live)
    live.sink!.onBatch({
      byteLength: 0,
      messages: [fullGameState(1, {}), availableActions(1, 1, [{ actionType: ActionType.Pass }])],
    })
    await store.passPriority()
    expect(live.sent).toHaveLength(1)
    expect(responses).toHaveBeenCalledTimes(1)

    expect(await store.setPrioritySettings({})).toBe(true)
    expect(live.sent).toHaveLength(2)
    expect(responses).toHaveBeenCalledTimes(1)

    live.sink!.onBatch({
      byteLength: 0,
      messages: [{ type: 45, gameStateId: 2, msgId: 3, optionalActionMessage: {} }],
    })
    await choiceControls(store, 'optionalAction').respond(true)
    expect(live.sent).toHaveLength(3)
    expect(responses).toHaveBeenCalledTimes(2)
  } finally {
    responses.mockRestore()
  }
})

test('a live prompt response keeps the request game state after a later GSM', async () => {
  const store = await freshStore()
  const live = new FakeSource()
  live.canSend = true
  store.attachSource(live)

  live.sink!.onBatch({
    byteLength: 0,
    messages: [{ type: 45, gameStateId: 40, msgId: 41, optionalActionMessage: {} }],
  })
  live.sink!.onBatch({
    byteLength: 0,
    messages: [fullGameState(42, { zones: [], gameObjects: [] })],
  })
  expect(store.prompt?.kind).toBe('optionalAction')

  await choiceControls(store, 'optionalAction').respond(true)

  expect(live.sent).toHaveLength(1)
  const wrapper = await decodeMessage('ClientToMatchServiceMessage', live.sent[0]!)
  const response = await decodeMessage('ClientToGREMessage', expectBytes(wrapper['payload']))
  expect(response).toMatchObject({ gameStateId: 40, respId: 41 })
})

for (const encoding of [false, true]) {
  test(`new priority retires a live optional request ${encoding ? 'during encoding' : 'without a response'}`, async () => {
    const store = await freshStore()
    const source = new FakeSource()
    source.canSend = true
    store.attachSource(source)
    source.sink!.onBatch({
      byteLength: 0,
      messages: [
        {
          type: GREMessageType.OptionalActionMessage,
          gameStateId: 40,
          msgId: 41,
          optionalActionMessage: {},
        },
      ],
    })
    const controls = choiceControls(store, 'optionalAction')
    const pending = encoding ? controls.respond(true) : null
    source.sink!.onBatch({
      byteLength: 0,
      messages: [availableActions(40, 42, [])],
    })
    expect(store.prompt?.kind).toBe('optionalAction')
    expect(store.decisionHorizon?.respId).toBe(41)
    const published: Array<{ prompt: string | null; request: number | undefined }> = []
    const unsubscribe = store.subscribe(() => {
      published.push({
        prompt: store.prompt?.kind ?? null,
        request: store.decisionHorizon?.respId,
      })
    })

    source.sink!.onBatch({
      byteLength: 0,
      messages: [
        diffGameState(42, {}),
        availableActions(42, 44, [{ actionType: ActionType.Pass }]),
      ],
    })
    unsubscribe()

    expect(published).toEqual([{ prompt: null, request: 44 }])
    expect(await pending).not.toBe(true)
    expect(await controls.respond(true)).toBe(false)
    expect(source.sent).toHaveLength(0)

    source.sink!.onBatch({
      byteLength: 0,
      messages: [{ type: GREMessageType.IllegalRequest, gameStateId: 42 }],
    })
    expect(store.prompt).toBeNull()
    expect(store.decisionHorizon?.respId).toBe(44)
    await store.passPriority()
    expect(source.sent).toHaveLength(1)
    const wrapper = await decodeMessage('ClientToMatchServiceMessage', source.sent[0]!)
    const response = await decodeMessage('ClientToGREMessage', expectBytes(wrapper['payload']))
    expect(response).toMatchObject({
      gameStateId: 42,
      respId: 44,
      performActionResp: { actions: [{ actionType: ActionType.Pass }] },
    })
  })
}

test('a live numeric request becomes a button-ready prompt and submits X', async () => {
  const store = await freshStore()
  const live = new FakeSource()
  live.canSend = true
  store.attachSource(live)

  live.sink!.onBatch({
    byteLength: 0,
    messages: [
      {
        type: 43,
        gameStateId: 40,
        msgId: 41,
        numericInputReq: { minValue: 0, maxValue: 3, stepSize: 1, numericInputType: 1 },
      },
    ],
  })
  expect(store.prompt).toMatchObject({
    kind: 'numericInput',
    numericValue: 0,
    numericMin: 0,
    numericMax: 3,
  })

  const binding = store.bindPrompt(store.prompt)
  if (binding?.kind !== 'numericInput' || !binding.controls) {
    throw new Error('Missing numeric controls')
  }
  binding.controls.adjust(1)
  await binding.controls.submit()

  const wrapper = await decodeMessage('ClientToMatchServiceMessage', live.sent[0]!)
  const response = await decodeMessage('ClientToGREMessage', expectBytes(wrapper['payload']))
  expect(response).toMatchObject({
    type: 43,
    gameStateId: 40,
    respId: 41,
    numericInputResp: { numericInputValue: 1 },
  })
})

test('a live replacement request renders exact candidates and writes the selected descriptor to the wire', async () => {
  const store = await freshStore()
  const live = new FakeSource()
  live.canSend = true
  store.attachSource(live)
  store.seedCardMeta(
    new Map<number, CardMeta>([
      [
        201,
        { grpId: 201, name: 'Rest in Peace', abilities: { 401: { text: 'Exile it instead.' } } },
      ],
      [
        202,
        {
          grpId: 202,
          name: 'Kalitas, Traitor of Ghet',
          abilities: { 402: { text: 'Exile it and create a Zombie instead.' } },
        },
      ],
    ]),
  )
  live.sink!.onBatch({
    byteLength: 0,
    messages: [
      fullGameState(40, {
        zones: [],
        gameObjects: [
          { instanceId: 101, grpId: 201, ownerSeatId: 1, controllerSeatId: 1 },
          { instanceId: 102, grpId: 202, ownerSeatId: 2, controllerSeatId: 2 },
        ],
      }),
    ],
  })
  const replacements = [
    {
      objectInstance: 101,
      uniqueAbilityId: 301,
      abilityGrpId: 401,
      affectedObject: 103,
      replacementEffectId: 501,
    },
    {
      objectInstance: 102,
      uniqueAbilityId: 302,
      abilityGrpId: 402,
      affectedObject: 103,
      replacementEffectId: 502,
      conferringObjectZcid: 601,
    },
  ]
  live.sink!.onBatch({
    byteLength: 0,
    messages: [{ type: 39, gameStateId: 40, msgId: 41, selectReplacementReq: { replacements } }],
  })

  expect(store.prompt).toMatchObject({
    kind: 'replacement',
    replacementCandidates: [
      { replacementEffectId: 501, sourceInstanceId: 101, name: 'Rest in Peace' },
      { replacementEffectId: 502, sourceInstanceId: 102, name: 'Kalitas, Traitor of Ghet' },
    ],
  })
  await choiceControls(store, 'replacement').choose(502)

  expect(live.sent).toHaveLength(1)
  const wrapper = await decodeMessage('ClientToMatchServiceMessage', live.sent[0]!)
  const response = await decodeMessage('ClientToGREMessage', expectBytes(wrapper['payload']))
  expect(response).toEqual(
    expect.objectContaining({
      type: 39,
      gameStateId: 40,
      respId: 41,
      selectReplacementResp: { replacement: replacements[1] },
    }),
  )
  expect(store.prompt).toBeNull()

  live.sink!.onBatch({
    byteLength: 0,
    messages: [fullGameState(42, { zones: [], gameObjects: [] })],
  })
  expect(store.gameStateId).toBe(42)
  expect(store.prompt).toBeNull()
})

test('a game-over notice is not expired by whatever follows it', async () => {
  const store = await freshStore()
  const source = new FakeSource()
  store.attachSource(source)

  source.sink!.onBatch({
    byteLength: 0,
    messages: [{ type: 37, gameStateId: 20, msgId: 20, intermissionReq: {} }],
  })
  expect(store.prompt?.kind).toBe('gameOver')

  source.sink!.onBatch({
    byteLength: 0,
    messages: [fullGameState(21, { zones: [], gameObjects: [] }), actionsRequest(21)],
  })

  expect(store.prompt?.kind).toBe('gameOver')
})

test('a stale source cannot mutate state after another is attached', async () => {
  const store = await freshStore()
  const stale = new FakeSource()
  store.attachSource(stale)
  const staleSink = stale.sink!

  const current = new FakeSource()
  store.attachSource(current)
  current.sink!.onBatch({
    byteLength: 0,
    messages: [
      fullGameState(4, {
        zones: [{ ...HAND_ZONE, objectInstanceIds: [100] }],
        gameObjects: [{ instanceId: 100, grpId: 1, ownerSeatId: 1, controllerSeatId: 1 }],
      }),
    ],
  })

  // Attaching stops the source it replaced, but an in-flight delivery can still
  // land afterwards; the generation guard is what makes it inert.
  expect(stale.stopped).toBe(true)
  staleSink.onBatch({
    byteLength: 0,
    messages: [fullGameState(99, { zones: [], gameObjects: [] })],
  })
  staleSink.onReset()

  expect(store.gameStateId).toBe(4)
  expect(store.hand.length).toBe(1)
})

test('replacing the source during action encoding drops the send and releases its gate', async () => {
  const store = await freshStore()
  const stale = new FakeSource()
  stale.canSend = true
  store.attachSource(stale)
  stale.sink!.onBatch({ byteLength: 0, messages: [actionsRequest(40)] })

  const pass = store.passPriority()
  expect(store.legalActions).toHaveLength(0)
  const current = new FakeSource()
  current.canSend = true
  store.attachSource(current)
  await pass

  expect(stale.sent).toHaveLength(0)
  expect(current.sent).toHaveLength(0)
  expect(store.legalActions).toHaveLength(1)
})

test('replacing the source during legal-action encoding cannot send to the replacement', async () => {
  const store = await freshStore()
  const stale = new FakeSource()
  stale.canSend = true
  store.attachSource(stale)
  stale.sink!.onBatch({
    byteLength: 0,
    messages: [actionsRequest(45, { actionType: 3, instanceId: 100 })],
  })

  const action = store.performLegalAction(store.legalActions[0]!)
  const current = new FakeSource()
  current.canSend = true
  store.attachSource(current)
  await action

  expect(stale.sent).toHaveLength(0)
  expect(current.sent).toHaveLength(0)
  expect(store.legalActions).toHaveLength(1)
})

test('replacing the source during generic response encoding cannot send to the replacement', async () => {
  const store = await freshStore()
  const stale = new FakeSource()
  stale.canSend = true
  store.attachSource(stale)
  stale.sink!.onBatch({
    byteLength: 0,
    messages: [{ type: 45, gameStateId: 50, msgId: 51, optionalActionMessage: {} }],
  })

  const response = choiceControls(store, 'optionalAction').respond(true)
  const current = new FakeSource()
  current.canSend = true
  store.attachSource(current)
  current.sink!.onBatch({
    byteLength: 0,
    messages: [
      {
        type: 22,
        gameStateId: 52,
        msgId: 53,
        selectNReq: { ids: [1], minSel: 1, maxSel: 1, listType: 1 },
      },
    ],
  })
  await response

  expect(stale.sent).toHaveLength(0)
  expect(current.sent).toHaveLength(0)
  expect(store.prompt?.kind).toBe('selectN')
})

test('replacing the source during payment encoding drops the action and preserves the new prompt', async () => {
  const store = await freshStore()
  const stale = new FakeSource()
  stale.canSend = true
  store.attachSource(stale)
  stale.sink!.onBatch({
    byteLength: 0,
    messages: [
      {
        type: 36,
        gameStateId: 50,
        msgId: 51,
        payCostsReq: {
          paymentActions: {
            actions: [
              {
                actionType: 12,
                instanceId: 101,
                grpId: 201,
                manaPaymentOptions: [{ mana: [{ manaId: 7 }] }],
              },
            ],
          },
          paymentSelection: { ids: [7] },
        },
      },
    ],
  })

  const payment = choiceControls(store, 'payCosts').pay(
    viewFor(store, 'payCosts').payCostCandidates![0]!,
  )
  const current = new FakeSource()
  current.canSend = true
  store.attachSource(current)
  current.sink!.onBatch({
    byteLength: 0,
    messages: [
      {
        type: 22,
        gameStateId: 52,
        msgId: 53,
        selectNReq: { ids: [1], minSel: 1, maxSel: 1, listType: 1 },
      },
    ],
  })
  expect(await payment).toBe(false)

  expect(stale.sent).toHaveLength(0)
  expect(current.sent).toHaveLength(0)
  expect(store.prompt?.kind).toBe('selectN')
})

test('a sent payment stays gated until authoritative state retires it', async () => {
  const store = await freshStore()
  const source = new FakeSource()
  source.canSend = true
  store.attachSource(source)
  source.sink!.onBatch({
    byteLength: 0,
    messages: [
      {
        type: 36,
        gameStateId: 50,
        msgId: 51,
        payCostsReq: {
          paymentActions: { actions: [{ actionType: 12, instanceId: 101 }] },
          paymentSelection: {},
        },
      },
    ],
  })

  expect(
    await choiceControls(store, 'payCosts').pay(viewFor(store, 'payCosts').payCostCandidates![0]!),
  ).toBe(true)
  expect(store.prompt).toMatchObject({ kind: 'payCosts', waiting: true })
  expect(
    await choiceControls(store, 'payCosts').pay(viewFor(store, 'payCosts').payCostCandidates![0]!),
  ).toBe(false)

  source.sink!.onBatch({
    byteLength: 0,
    messages: [fullGameState(51, { zones: [], gameObjects: [] })],
  })
  expect(store.prompt).toBeNull()
})

test('replacing the source during concede encoding cannot concede the replacement', async () => {
  const store = await freshStore()
  const stale = new FakeSource()
  stale.canSend = true
  store.attachSource(stale)

  const concede = store.concede()
  const current = new FakeSource()
  current.canSend = true
  store.attachSource(current)
  await concede

  expect(stale.sent).toHaveLength(0)
  expect(current.sent).toHaveLength(0)
})

test('stale action completion cannot release a newer generation submit', async () => {
  const store = await freshStore()
  const source = new FakeSource()
  source.canSend = true
  store.attachSource(source)
  source.sink!.onBatch({ byteLength: 0, messages: [actionsRequest(50)] })

  const stalePass = store.passPriority()
  source.sink!.onReset()
  source.sink!.onBatch({ byteLength: 0, messages: [actionsRequest(60)] })
  const currentPass = store.passPriority()
  await Promise.all([stalePass, currentPass])

  expect(source.sent).toHaveLength(1)
  expect(store.legalActions).toHaveLength(0)
})

function expectBytes(value: unknown): Uint8Array {
  expect(value).toBeInstanceOf(Uint8Array)
  return value as Uint8Array
}

type AnalyticsEvent = { name: string; data?: Record<string, string | number | boolean> }

function captureAnalytics(): { events: AnalyticsEvent[]; restore(): void } {
  const events: AnalyticsEvent[] = []
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      sessionStorage: { getItem: () => null },
      umami: {
        track: (name: string, data?: Record<string, string | number | boolean>) =>
          events.push({ name, data }),
        identify: () => undefined,
      },
    },
  })
  return {
    events,
    restore: () => {
      if (previousWindow) {
        Object.defineProperty(globalThis, 'window', previousWindow)
      } else {
        Reflect.deleteProperty(globalThis, 'window')
      }
    },
  }
}

test('GRE records the first sent non-pass action once', async () => {
  const store = await freshStore()
  const analytics = captureAnalytics()
  const originalFetch = globalThis.fetch
  const originalAttach = store.attachSource
  globalThis.fetch = (async () => ({
    ok: true,
    status: 200,
    json: async () => ({ matchId: 'first-action-match', wireMatchId: 'synthetic-wire' }),
  })) as unknown as typeof fetch
  store.attachSource = () => {}

  try {
    store.connectSource(new FakeSource(), {
      ...{ gameType: 'constructed', deckId: 'deck-1' },
      execution: 'browser',
      matchId: 'first-action-match',
      fetchCardMeta: async () => new Map(),
    })
    store.attachSource = originalAttach
    const source = new FakeSource()
    source.canSend = true
    store.attachSource(source)
    const actions = [
      { actionType: ActionType.Pass },
      { actionType: ActionType.Play, instanceId: 100, grpId: 10 },
    ]
    const available = (msgId: number) => availableActions(1, msgId, actions)
    source.sink!.onBatch({
      byteLength: 0,
      messages: [
        fullGameState(1, {
          zones: [{ ...HAND_ZONE, objectInstanceIds: [100] }],
          gameObjects: [{ instanceId: 100, grpId: 10, ownerSeatId: 1, controllerSeatId: 1 }],
        }),
        available(1),
      ],
    })

    await store.passPriority()
    expect(analytics.events.filter(({ name }) => name === 'game-first-action')).toHaveLength(0)
    source.sink!.onBatch({ byteLength: 0, messages: [available(2)] })
    await store.performLegalAction(
      store.legalActions.find(({ actionType }) => actionType === ActionType.Play)!,
    )
    source.sink!.onBatch({ byteLength: 0, messages: [available(3)] })
    await store.performLegalAction(
      store.legalActions.find(({ actionType }) => actionType === ActionType.Play)!,
    )

    const firstActions = analytics.events.filter(({ name }) => name === 'game-first-action')
    expect(firstActions).toHaveLength(1)
    expect(firstActions[0]?.data).toMatchObject({
      actionType: ActionType.Play,
      gameType: 'constructed',
      format: 'constructed',
      match_id: 'first-action-match',
      deck_id: 'deck-1',
    })
  } finally {
    store.attachSource = originalAttach
    globalThis.fetch = originalFetch
    analytics.restore()
  }
})

test('browser GRE reports board-ready once when the first playable frames fold', async () => {
  const store = await freshStore()
  const analytics = captureAnalytics()
  const originalAttach = store.attachSource
  store.attachSource = () => {}

  try {
    const player = new FakeSource()
    player.canSend = true
    store.connectSource(player, {
      gameType: 'constructed',
      deckId: 'deck-1',
      execution: 'browser',
      attemptId: 'attempt-1',
      matchId: 'ready-match',
      fetchCardMeta: async () => new Map(),
    })
    store.attachSource = originalAttach
    const source = new FakeSource()
    source.canSend = true
    store.attachSource(source)
    expect(store.isBrowserBoardReady).toBe(false)
    // The opening state alone is not playable: the player has no decision yet.
    source.sink!.onBatch({ byteLength: 0, messages: [fullGameState(1, {})] })
    expect(store.isBrowserBoardReady).toBe(false)
    const playable = {
      byteLength: 0,
      messages: [fullGameState(1, {}), availableActions(1, 1, [{ actionType: ActionType.Pass }])],
    }
    source.sink!.onBatch(playable)
    source.sink!.onBatch(playable)

    const ready = analytics.events.filter(
      ({ name, data }) => name === 'browser-lifecycle' && data?.['stage'] === 'board-ready',
    )
    expect(ready).toHaveLength(1)
    expect(store.isBrowserBoardReady).toBe(true)
  } finally {
    store.attachSource = originalAttach
    analytics.restore()
  }
})

test('a spectated browser match is board-ready from its first game state', async () => {
  const store = await freshStore()
  const analytics = captureAnalytics()
  const originalAttach = store.attachSource
  store.attachSource = () => {}

  try {
    store.connectSource(new FakeSource(), {
      gameType: 'constructed',
      deckId: 'deck-1',
      execution: 'browser',
      attemptId: 'attempt-1',
      matchId: 'spectated-match',
      fetchCardMeta: async () => new Map(),
    })
    store.attachSource = originalAttach
    const source = new FakeSource()
    source.canSend = false
    store.attachSource(source)
    source.sink!.onBatch({ byteLength: 0, messages: [fullGameState(1, {})] })

    expect(store.isBrowserBoardReady).toBe(true)
  } finally {
    store.attachSource = originalAttach
    analytics.restore()
  }
})

test('browser GRE marks board-ready from an automatic restart', async () => {
  const store = await freshStore()
  const analytics = captureAnalytics()
  const originalAttach = store.attachSource
  store.attachSource = () => {}

  try {
    store.connectSource(new FakeSource(), {
      gameType: 'constructed',
      deckId: 'deck-1',
      execution: 'browser',
      attemptId: 'attempt-1',
      matchId: 'ready-match',
      autoRetry: true,
      fetchCardMeta: async () => new Map(),
    })
    store.attachSource = originalAttach
    const source = new FakeSource()
    source.canSend = true
    store.attachSource(source)
    expect(store.isBrowserBoardReady).toBe(false)
    const playable = {
      byteLength: 0,
      messages: [fullGameState(1, {}), availableActions(1, 1, [{ actionType: ActionType.Pass }])],
    }
    source.sink!.onBatch(playable)

    const ready = analytics.events.filter(
      ({ name, data }) => name === 'browser-lifecycle' && data?.['stage'] === 'board-ready',
    )
    expect(ready).toHaveLength(1)
    expect(ready[0]?.data?.['auto_retry']).toBe(1)
  } finally {
    store.attachSource = originalAttach
    analytics.restore()
  }
})

test('local GRE records bounded turn milestones once across repeated frames', async () => {
  const store = await freshStore()
  const analytics = captureAnalytics()
  const originalFetch = globalThis.fetch
  const originalAttach = store.attachSource
  globalThis.fetch = (async () => ({
    ok: true,
    status: 200,
    json: async () => ({ matchId: 'milestone-match', wireMatchId: 'synthetic-wire' }),
  })) as unknown as typeof fetch
  store.attachSource = () => {}

  try {
    store.connectSource(new FakeSource(), {
      ...{ gameType: 'commander', deckId: 'deck-1' },
      execution: 'browser',
      matchId: 'milestone-match',
      fetchCardMeta: async () => new Map(),
    })
    const applyGsmPayload = (
      store as unknown as { applyGsmPayload(message: Record<string, unknown>): void }
    ).applyGsmPayload.bind(store)
    const turn = (turnNumber: number) =>
      applyGsmPayload({
        gameStateMessage: {
          type: GameStateType.Full,
          gameStateId: turnNumber,
          turnInfo: { turnNumber },
        },
      })
    turn(1)
    turn(1)
    turn(5)
    turn(5)
    turn(6)
    turn(10)
    turn(20)
    turn(20)

    const milestones = analytics.events.filter(({ name }) => name === 'turn-milestone')
    expect(milestones.map(({ data }) => data?.['turn'])).toEqual([1, 5, 10, 20])
    expect(milestones[0]?.data).toMatchObject({
      gameType: 'commander',
      format: 'commander',
      match_id: 'milestone-match',
      deck_id: 'deck-1',
    })
  } finally {
    store.attachSource = originalAttach
    globalThis.fetch = originalFetch
    analytics.restore()
  }
})

test('GRE omits player engagement events for puzzles', async () => {
  const store = await freshStore()
  const analytics = captureAnalytics()
  const originalAttach = store.attachSource
  store.attachSource = () => {}

  try {
    store.connectSource(new FakeSource(), {
      execution: 'browser',
      matchId: 'puzzle-match',
      gameType: 'puzzle',
      fetchCardMeta: async () => new Map(),
    })
    const privateStore = store as unknown as {
      events: GreStoreEvents
      applyGsmPayload(message: Record<string, unknown>): void
    }
    privateStore.events.emit('actionSent', ActionType.Play)
    privateStore.applyGsmPayload({
      gameStateMessage: { type: GameStateType.Full, gameStateId: 1, turnInfo: { turnNumber: 1 } },
    })
    expect(
      analytics.events.filter(
        ({ name }) => name === 'game-first-action' || name === 'turn-milestone',
      ),
    ).toHaveLength(0)

    privateStore.events.emit('actionSent', ActionType.Play)
    privateStore.applyGsmPayload({
      gameStateMessage: { type: GameStateType.Full, gameStateId: 2, turnInfo: { turnNumber: 5 } },
    })
    expect(
      analytics.events.filter(
        ({ name }) => name === 'game-first-action' || name === 'turn-milestone',
      ),
    ).toHaveLength(0)
  } finally {
    store.attachSource = originalAttach
    analytics.restore()
  }
})

test('GRE completion emits one result when normal game-over frames repeat', async () => {
  const store = await freshStore()
  const analytics = captureAnalytics()
  const originalFetch = globalThis.fetch
  const originalAttach = store.attachSource
  globalThis.fetch = (async () => ({
    ok: true,
    status: 200,
    json: async () => ({ matchId: 'result-match', wireMatchId: 'synthetic-wire' }),
  })) as unknown as typeof fetch
  store.attachSource = () => {}

  try {
    store.connectSource(new FakeSource(), {
      ...{ gameType: 'constructed' as const },
      execution: 'browser',
      matchId: 'complete-match',
      fetchCardMeta: async () => new Map(),
    })
    const applyGsmPayload = (
      store as unknown as { applyGsmPayload(message: Record<string, unknown>): void }
    ).applyGsmPayload.bind(store)
    const gameOver = (gameStateId: number) =>
      applyGsmPayload({
        gameStateMessage: {
          type: GameStateType.Full,
          gameStateId,
          gameInfo: { stage: 3, results: [{ scope: 2, result: 2, reason: 1 }] },
        },
      })
    gameOver(1)
    gameOver(2)

    const results = analytics.events.filter(({ name }) => name === 'game-complete')
    expect(results).toHaveLength(1)
    expect(results[0]?.data).toMatchObject({
      mode: 'play',
      gameType: 'constructed',
      result: 'draw',
      puzzle: false,
    })
  } finally {
    store.attachSource = originalAttach
    globalThis.fetch = originalFetch
    analytics.restore()
  }
})

test('a browser game reports the AI decisions its engine cut off, also while it started', async () => {
  const liveMatches = new LiveMatchMarkers(fakeOrigin().page().marker)
  liveMatches.set({
    attemptId: 'ai-timeout-attempt',
    matchId: 'ai-timeout-match',
    gameType: 'constructed',
  })
  const store = await freshStore({ liveMatches })
  const analytics = captureAnalytics()
  const originalAttach = store.attachSource
  store.attachSource = () => {}

  try {
    // An earlier match's expiry, then one while this match's `start` runs, before it connects.
    store.recordAiTimeout('earlier-match')
    store.recordAiTimeout('ai-timeout-match')
    expect(store.aiTimeoutsIn('earlier-match')).toBe(0)
    store.connectSource(new FakeSource(), {
      gameType: 'constructed',
      execution: 'browser',
      attemptId: 'ai-timeout-attempt',
      matchId: 'ai-timeout-match',
      fetchCardMeta: async () => new Map(),
    })
    store.recordAiTimeout('ai-timeout-match')
    const applyGsmPayload = (
      store as unknown as { applyGsmPayload(message: Record<string, unknown>): void }
    ).applyGsmPayload.bind(store)
    applyGsmPayload({
      gameStateMessage: {
        type: GameStateType.Full,
        gameStateId: 1,
        gameInfo: { stage: 3, results: [{ scope: 2, result: 2, reason: 1 }] },
      },
    })

    const results = analytics.events.filter(({ name }) => name === 'game-complete')
    expect(results).toHaveLength(1)
    expect(results[0]?.data).toMatchObject({ ai_timeouts: 2, hidden: false, hidden_ms: 0 })
    // The finished match is no longer live, so the next page load does not report it lost.
    expect(liveMatches.read()).toEqual([])
  } finally {
    store.attachSource = originalAttach
    analytics.restore()
  }
})

test('object-free combat echoes retain granted Flying while re-prompts alone drive provisional attacker and blocker selection', async () => {
  const store = await freshStore()
  const source = new FakeSource()
  source.canSend = true
  store.seedCardMeta(new Map([[10, { grpId: 10, name: 'Granted flyer', keywords: [] }]]))
  store.attachSource(source)
  source.sink!.onBatch({
    byteLength: 0,
    messages: [
      fullGameState(1, {
        zones: [{ ...BATTLEFIELD_ZONE, objectInstanceIds: [100, 101] }],
        gameObjects: [
          {
            instanceId: 100,
            grpId: 10,
            zoneId: 28,
            controllerSeatId: 1,
            uniqueAbilities: [{ id: 61, grpId: 8 }],
          },
          { instanceId: 101, grpId: 11, zoneId: 28, controllerSeatId: 2 },
        ],
        persistentAnnotations: [
          {
            id: 1,
            type: [9, 51],
            affectedIds: [100],
            details: [{ key: 'grpid', valueInt32: [8] }],
          },
        ],
      }),
    ],
  })
  let sequence = 2
  for (const selected of [true, false, true, false]) {
    source.sink!.onBatch({
      byteLength: 0,
      messages: [
        diffGameState(sequence, { gameObjects: [] }),
        {
          type: 26,
          msgId: sequence++,
          gameStateId: sequence,
          declareAttackersReq: {
            canSubmitAttackers: true,
            attackers: [
              {
                attackerInstanceId: 100,
                legalDamageRecipients: [{ type: 1, playerSystemSeatId: 2 }],
                ...(selected
                  ? { selectedDamageRecipient: { type: 1, playerSystemSeatId: 2 } }
                  : {}),
              },
            ],
          },
        },
      ],
    })
    expect(viewFor(store.snapshot(), 'attackers').attackers?.[0]?.selected).toBe(selected)
    expect(store.battlefield[0]?.keywords).toContain('Flying')
    source.sink!.onBatch({
      byteLength: 0,
      messages: [
        diffGameState(sequence, { gameObjects: [] }),
        {
          type: 28,
          msgId: sequence++,
          gameStateId: sequence,
          declareBlockersReq: {
            blockers: [
              {
                blockerInstanceId: 100,
                attackerInstanceIds: [101],
                selectedAttackerInstanceIds: selected ? [101] : [],
              },
            ],
          },
        },
      ],
    })
    expect(viewFor(store.snapshot(), 'blockers').blockers?.[0]?.attackers[0]?.selected).toBe(
      selected,
    )
    expect(store.battlefield[0]?.keywords).toContain('Flying')
  }
  store.disconnect()
})

test('prompt controls omit phased-out target and combat candidates and restore their raw offers', async () => {
  const store = await freshStore()
  const source = new FakeSource()
  source.canSend = true
  store.attachSource(source)
  const state = (zoneId: number) =>
    diffGameState(1, {
      zones: [{ ...BATTLEFIELD_ZONE, objectInstanceIds: [100, 101] }],
      gameObjects: [
        { instanceId: 100, grpId: 10, zoneId, ownerSeatId: 1, controllerSeatId: 1 },
        { instanceId: 101, grpId: 11, zoneId: 28, ownerSeatId: 1, controllerSeatId: 1 },
      ],
    })
  source.sink!.onBatch({ byteLength: 0, messages: [state(12)] })
  source.sink!.onBatch({
    byteLength: 0,
    messages: [
      {
        type: 34,
        msgId: 10,
        gameStateId: 1,
        selectTargetsReq: {
          targets: [
            {
              targetIdx: 0,
              minTargets: 0,
              maxTargets: 2,
              selectedTargets: 0,
              targets: [100, 101].map((targetInstanceId) => ({ targetInstanceId, legalAction: 1 })),
            },
          ],
        },
      },
    ],
  })
  expect(
    viewFor(store.snapshot(), 'targets').candidates?.map((candidate) => candidate.targetInstanceId),
  ).toEqual([101])
  source.sink!.onBatch({ byteLength: 0, messages: [state(28)] })
  expect(
    viewFor(store.snapshot(), 'targets').candidates?.map((candidate) => candidate.targetInstanceId),
  ).toEqual([100, 101])

  source.sink!.onBatch({
    byteLength: 0,
    messages: [
      {
        type: 26,
        msgId: 11,
        gameStateId: 1,
        declareAttackersReq: {
          canSubmitAttackers: true,
          attackers: [100, 101].map((attackerInstanceId) => ({
            attackerInstanceId,
            legalDamageRecipients: [{ type: 1, playerSystemSeatId: 2 }],
            selectedDamageRecipient: { type: 1, playerSystemSeatId: 2 },
          })),
        },
      },
    ],
  })
  source.sink!.onBatch({ byteLength: 0, messages: [state(12)] })
  expect(
    viewFor(store.snapshot(), 'attackers').attackers?.map(
      (candidate) => candidate.attackerInstanceId,
    ),
  ).toEqual([101])
  expect(store.snapshot().prompt?.canSubmit).toBe(false)
  source.sink!.onBatch({ byteLength: 0, messages: [state(28)] })
  expect(viewFor(store.snapshot(), 'attackers').attackers).toHaveLength(2)
  expect(store.snapshot().prompt?.canSubmit).toBe(true)

  source.sink!.onBatch({
    byteLength: 0,
    messages: [
      {
        type: 28,
        msgId: 12,
        gameStateId: 1,
        declareBlockersReq: {
          blockers: [100, 101].map((blockerInstanceId) => ({
            blockerInstanceId,
            attackerInstanceIds: [100, 101],
            selectedAttackerInstanceIds: [100],
          })),
        },
      },
    ],
  })
  source.sink!.onBatch({ byteLength: 0, messages: [state(12)] })
  expect(viewFor(store.snapshot(), 'blockers').blockers).toMatchObject([
    { blockerInstanceId: 101, attackers: [{ attackerInstanceId: 101 }] },
  ])
  expect(store.snapshot().prompt?.canSubmit).toBe(false)
  source.sink!.onBatch({ byteLength: 0, messages: [state(28)] })
  expect(viewFor(store.snapshot(), 'blockers').blockers).toHaveLength(2)
  expect(store.snapshot().prompt?.canSubmit).toBe(true)
})

test('retained legal actions cannot activate a phased-out card while sibling and pass actions remain usable', async () => {
  const store = await freshStore()
  const source = new FakeSource()
  source.canSend = true
  store.attachSource(source)
  const actions: Action[] = [
    { actionType: ActionType.Activate, instanceId: 100, grpId: 10, uniqueAbilityId: 801 },
    { actionType: ActionType.Activate, instanceId: 101, grpId: 11, uniqueAbilityId: 802 },
    { actionType: ActionType.Pass },
  ]
  source.sink!.onBatch({
    byteLength: 0,
    messages: [
      fullGameState(1, {
        zones: [{ ...BATTLEFIELD_ZONE, objectInstanceIds: [100, 101] }],
        gameObjects: [100, 101].map((instanceId) => ({
          instanceId,
          grpId: instanceId === 100 ? 10 : 11,
          zoneId: 28,
          ownerSeatId: 1,
          controllerSeatId: 1,
        })),
      }),
      availableActions(1, 7, actions),
    ],
  })
  const retained = store.legalActions.find((action) => action.instanceId === 100)!
  const sibling = store.legalActions.find((action) => action.instanceId === 101)!
  const pass = store.legalActions.find((action) => action.actionType === ActionType.Pass)!
  source.sink!.onBatch({
    byteLength: 0,
    messages: [diffGameState(1, { gameObjects: [{ instanceId: 100, zoneId: 12 }] })],
  })
  await store.performLegalAction(retained)
  expect(source.sent).toHaveLength(0)
  await store.performLegalAction(sibling)
  expect(source.sent).toHaveLength(1)
  source.sink!.onBatch({ byteLength: 0, messages: [availableActions(1, 8, actions)] })
  await store.performLegalAction(pass)
  expect(source.sent).toHaveLength(2)
  source.sink!.onBatch({
    byteLength: 0,
    messages: [
      diffGameState(1, { gameObjects: [{ instanceId: 100, zoneId: 28 }] }),
      availableActions(1, 9, actions),
    ],
  })
  await store.performLegalAction(retained)
  expect(source.sent).toHaveLength(3)
  const wrapper = await decodeMessage('ClientToMatchServiceMessage', source.sent[2]!)
  const response = await decodeMessage('ClientToGREMessage', wrapper['payload'] as Uint8Array)
  expect(response['performActionResp']).toMatchObject({ actions: [actions[0]] })
})

function choiceControls<K extends 'replacement' | 'optionalAction' | 'payCosts'>(
  store: GreStore,
  kind: K,
) {
  const bound = store.bindPrompt(store.prompt)
  if (bound?.kind !== kind || !bound.controls) {
    throw new Error('Expected choice controls')
  }
  return bound.controls as K extends 'replacement'
    ? ReplacementControls
    : K extends 'payCosts'
      ? PaymentControls
      : OptionalActionControls
}

test('mana choice narrows the exact offered option and rejects a retired color', async () => {
  const store = await freshStore()
  const source = new FakeSource()
  source.canSend = true
  store.attachSource(source)
  const mana: Action = {
    actionType: ActionType.ActivateMana,
    instanceId: 100,
    abilityGrpId: 401,
    manaPaymentOptions: [
      {
        optionIndex: 3,
        mana: [{ color: 1, count: 2, srcInstanceId: 100, manaId: 7, specs: [{ type: 1 }] }],
      },
      {
        optionIndex: 4,
        mana: [{ color: 2, count: 2, srcInstanceId: 100, manaId: 8, specs: [{ type: 1 }] }],
      },
    ],
    manaSelections: [
      {
        instanceId: 100,
        abilityGrpId: 401,
        selectionCount: 1,
        options: [{ selectedColor: 1 }, { selectedColor: 2 }],
      },
    ],
  }
  source.sink!.onBatch({ byteLength: 0, messages: [availableActions(1, 7, [mana])] })
  const blue = store.legalActions.find((view) => view.label.endsWith('(Blue)'))
  expect(blue).toBeDefined()
  await store.performLegalAction(blue!)
  const outer = await decodeMessage('ClientToMatchServiceMessage', source.sent[0]!)
  const response = await decodeMessage('ClientToGREMessage', outer['payload'] as Uint8Array)
  expect(response['performActionResp']).toMatchObject({
    actions: [
      {
        ...mana,
        manaPaymentOptions: [mana.manaPaymentOptions![1]],
        manaSelections: [{ ...mana.manaSelections![0], options: [{ selectedColor: 2 }] }],
      },
    ],
  })
  source.sink!.onBatch({
    byteLength: 0,
    messages: [
      availableActions(1, 8, [
        {
          ...mana,
          manaPaymentOptions: [mana.manaPaymentOptions![0]],
          manaSelections: [{ ...mana.manaSelections![0], options: [{ selectedColor: 1 }] }],
        },
      ]),
    ],
  })
  expect(store.performLegalAction(blue!)).rejects.toThrow('Action is no longer legal')
  expect(source.sent).toHaveLength(1)
})

test('replacing a mana offer during encoding prevents the old color response', async () => {
  const store = await freshStore()
  const source = new FakeSource()
  source.canSend = true
  store.attachSource(source)
  const mana: Action = {
    actionType: ActionType.ActivateMana,
    instanceId: 100,
    manaPaymentOptions: [{ mana: [{ color: 1 }] }, { mana: [{ color: 2 }] }],
    manaSelections: [{ selectionCount: 1, options: [{ selectedColor: 1 }, { selectedColor: 2 }] }],
  }
  source.sink!.onBatch({ byteLength: 0, messages: [availableActions(1, 7, [mana])] })
  const blue = store.legalActions.find((view) => view.label.endsWith('(Blue)'))!
  const pending = store.performLegalAction(blue)
  source.sink!.onBatch({ byteLength: 0, messages: [availableActions(1, 8, [mana])] })
  await pending
  expect(source.sent).toHaveLength(0)
  await store.performLegalAction(store.legalActions.find((view) => view.label.endsWith('(Blue)'))!)
  expect(source.sent).toHaveLength(1)
  source.sink!.onBatch({ byteLength: 0, messages: [availableActions(1, 9, [mana, { ...mana }])] })
  expect(store.performLegalAction(blue)).rejects.toThrow('Action is no longer legal')
  expect(source.sent).toHaveLength(1)
})

test('replay seek preserves the viewer, private faces and opening actor until a new session', async () => {
  const store = await freshStore()
  store.setViewerSeat(2)
  store.seedCardMeta(new Map([[301, { grpId: 301, name: 'Forest' }]]))
  const source = new FakeSource()
  store.attachSource(source)
  const start = fullGameState(1, {
    players: [{ systemSeatNumber: 1 }, { systemSeatNumber: 2 }],
    zones: [
      { zoneId: 28, type: ZoneType.Battlefield, objectInstanceIds: [100] },
      { zoneId: 32, type: ZoneType.Hand, ownerSeatId: 1, objectInstanceIds: [101, 102] },
    ],
    gameObjects: [
      {
        instanceId: 100,
        grpId: 301,
        ownerSeatId: 1,
        controllerSeatId: 1,
        visibility: 1,
        zoneId: 28,
      },
      { instanceId: 101, grpId: 303, visibility: 2, viewers: [1], ownerSeatId: 1, zoneId: 32 },
      { instanceId: 102, grpId: 304, visibility: 2, viewers: [2], ownerSeatId: 1, zoneId: 32 },
    ],
    annotations: [
      {
        id: 1,
        type: [73],
        affectorId: 1,
        affectedIds: [100],
        details: [{ key: 'actionType', valueInt32: [3] }],
      },
    ],
  })
  for (let i = 0; i < 2; i++) {
    if (i) {
      source.sink!.onReset()
    }
    source.sink!.onBatch({ byteLength: 0, messages: [start] })
    const view = store.snapshot()
    expect(view.viewerSeatId).toBe(2)
    expect(view.gameLog?.map((row) => row.text)).toEqual(['Opponent plays Forest.'])
    expect(view.opponentHand.map((card) => card.instanceId)).toEqual([102])
  }
  store.clearSession()
  expect(store.viewerSeatId).toBe(1)
})

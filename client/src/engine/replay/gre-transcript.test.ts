import { expect, jest, test } from 'bun:test'
import ring from '@engine/testing/saved-messages/ring-bearer-leaves.json'
import {
  TranscriptFrameSource,
  attachTranscript,
  parseTranscriptBundle,
  transcriptCardMeta,
  transcriptFrames,
  type TranscriptBundle,
} from './gre-transcript'
import {
  ActionType,
  GameObjectType,
  GameStateType,
  ManaColor,
  Visibility,
  ZoneType,
} from '@engine/generated/gre'
import { diffGameState, fullGameState } from '@engine/testing/gre-test-frames'

const BUNDLE_URL = new URL(
  '../../../public/replays/cloud-atraxa-vivi-hearthhull-v1.greplay.json',
  import.meta.url,
)

function bundleOf(batches: { messages: unknown[] }[]): TranscriptBundle {
  return {
    version: 1,
    label: 'test',
    source: 'test',
    viewerSeatId: 1,
    batches,
    cards: {},
    responses: [],
  }
}

function gsm(gameStateId: number, hand: number[]) {
  return {
    type: 'GREMessageType_GameStateMessage',
    gameStateId,
    gameStateMessage: {
      type: gameStateId === 1 ? 'Full' : 'Diff',
      gameStateId,
      zones: [{ zoneId: 31, type: 'ZoneType_Hand', ownerSeatId: 1, objectInstanceIds: hand }],
      gameObjects: hand.map((instanceId) => ({
        instanceId,
        grpId: instanceId,
        ownerSeatId: 1,
        controllerSeatId: 1,
      })),
    },
  }
}

async function storeWithSource(
  bundle: TranscriptBundle,
  options?: ConstructorParameters<typeof TranscriptFrameSource>[1],
) {
  Object.defineProperty(globalThis, 'location', {
    configurable: true,
    value: new URL('http://localhost'),
  })
  const { GreStore } = await import('@engine/runtime/gre-store')
  const store = new GreStore()
  const source = new TranscriptFrameSource(bundle, options)
  await source.ready()
  store.attachSource(source)
  return { store, source }
}

test('stepping is per frame, not per arrival', async () => {
  // One arrival carrying three states: stepping it as a unit would skip two.
  const bundle = bundleOf([
    { messages: [gsm(1, [100]), gsm(2, [100, 101]), gsm(3, [100, 101, 102])] },
  ])
  const { store, source } = await storeWithSource(bundle)

  expect(source.position.total).toBe(3)
  expect(source.position.batchTotal).toBe(1)

  source.stepForward()
  expect(store.gameStateId).toBe(1)
  expect(store.hand.length).toBe(1)

  source.stepForward()
  expect(store.gameStateId).toBe(2)
  expect(store.hand.length).toBe(2)
})

test('a frame reports which arrival it came in', async () => {
  const bundle = bundleOf([
    { messages: [gsm(1, [100])] },
    { messages: [gsm(2, [100, 101]), gsm(3, [100])] },
  ])
  const { source } = await storeWithSource(bundle)

  source.stepForward()
  expect(source.position.batchIndex).toBe(0)
  source.stepForward()
  expect(source.position.batchIndex).toBe(1)
  source.stepForward()
  expect(source.position.batchIndex).toBe(1)
})

test('batch autoplay publishes each arrival with the colored actions already projected', async () => {
  const colors = ['Green', 'Blue']
  const arrival = [
    {
      type: 'GREMessageType_GameStateMessage',
      gameStateId: 1,
      gameStateMessage: {
        type: 'GameStateType_Full',
        gameStateId: 1,
        zones: [{ zoneId: 28, type: 'ZoneType_Battlefield', objectInstanceIds: [100] }],
        gameObjects: [{ instanceId: 100, grpId: 500, zoneId: 28, controllerSeatId: 1 }],
      },
    },
    {
      type: 'GREMessageType_ActionsAvailableReq',
      gameStateId: 1,
      msgId: 2,
      actionsAvailableReq: {
        actions: [
          {
            actionType: 'ActionType_Activate_Mana',
            instanceId: 100,
            abilityGrpId: 401,
            manaPaymentOptions: colors.map((color, optionIndex) => ({
              optionIndex,
              mana: [{ color: `ManaColor_${color}`, count: 1, srcInstanceId: 100 }],
            })),
            manaSelections: [
              {
                instanceId: 100,
                abilityGrpId: 401,
                selectionCount: 1,
                options: colors.map((color) => ({ selectedColor: `ManaColor_${color}` })),
              },
            ],
          },
        ],
      },
    },
  ]
  const bundle = bundleOf([{ messages: arrival }, { messages: [gsm(2, []), gsm(3, [101])] }])
  const { promise: finished, resolve } = Promise.withResolvers<void>()
  const { store, source } = await storeWithSource(bundle, {
    playback: 'batch',
    stepMs: 1,
    onPosition(position) {
      if (!position.playing && position.index === position.total) {
        resolve()
      }
    },
  })
  const publications: { gameStateId: number; actions: typeof store.legalActions }[] = []
  const unsubscribe = store.subscribe(() => {
    publications.push({ gameStateId: store.gameStateId, actions: store.legalActions })
  })
  try {
    source.play()
    await finished
    expect(publications.map(({ gameStateId }) => gameStateId)).toEqual([1, 3])
    const actions = publications[0]!.actions
    expect(actions).toMatchObject([
      { actionType: ActionType.ActivateMana, instanceId: 100, manaColor: ManaColor.Green },
      { actionType: ActionType.ActivateMana, instanceId: 100, manaColor: ManaColor.Blue },
    ])
    expect(actions.every((action, i) => action.label.endsWith(`(${colors[i]})`))).toBe(true)
    expect(source.misses).toEqual([])
    expect(source.position).toMatchObject({ index: 4, batchIndex: 1, playing: false })
  } finally {
    unsubscribe()
    source.stop()
  }
})

test('batch seek preserves complete arrivals and lands on the exact frame inside an arrival', async () => {
  const bundle = bundleOf([
    { messages: [gsm(1, [100]), gsm(2, [100, 101])] },
    { messages: [gsm(3, [102]), gsm(4, [103]), gsm(5, [104])] },
  ])
  const { store, source } = await storeWithSource(bundle, { playback: 'batch' })
  const states: number[] = []
  const unsubscribe = store.subscribe(() => states.push(store.gameStateId))
  try {
    source.seek(3)
    expect(states).toEqual([0, 2, 3])
    expect(source.position).toMatchObject({ index: 3, batchIndex: 1 })
    expect(store.hand[0]?.instanceId).toBe(102)

    source.stepForward()
    expect(source.position.index).toBe(4)
    expect(store.gameStateId).toBe(4)

    source.seek(source.position.index - 1)
    expect(source.position.index).toBe(3)
    expect(store.gameStateId).toBe(3)
    states.length = 0

    source.stepBatchForward()
    expect(states).toEqual([5])
    expect(source.position.index).toBe(5)
    expect(store.hand[0]?.instanceId).toBe(104)
  } finally {
    unsubscribe()
  }
})

test('seeking backwards re-folds from empty rather than inverting a diff', async () => {
  const bundle = bundleOf([
    { messages: [gsm(1, [100]), gsm(2, [100, 101]), gsm(3, [100, 101, 102])] },
  ])
  const { store, source } = await storeWithSource(bundle)

  source.seek(3)
  expect(store.hand.length).toBe(3)

  source.seek(1)
  expect(store.gameStateId).toBe(1)
  expect(store.hand.length).toBe(1)

  // Forward again from the rewound position lands on the same state as before,
  // which is what makes scrubbing repeatable.
  source.seek(3)
  expect(store.hand.length).toBe(3)
})

test('rewinding the Ring restores its bearer and only the abilities earned so far', async () => {
  const bundle = { ...bundleOf([{ messages: ring.messages }]), cards: ring.cards }
  const { store, source } = await storeWithSource(bundle)
  store.seedCardMeta(transcriptCardMeta(bundle))
  const priority = ring.messages.flatMap((message, i) =>
    message.actionsAvailableReq ? [i + 1] : [],
  )
  function check(frame: number, level: number, bearers: string[]) {
    source.seek(frame)
    const { battlefield, emblems } = store.snapshot()
    expect(battlefield.filter((card) => card.ringBearer).map((card) => card.name)).toEqual(bearers)
    expect(emblems).toMatchObject([{ name: 'The Ring', ringAbilities: level }])
    const rules = emblems?.[0]?.rulesText
    expect(rules).toContain('greater power')
    expect(rules?.includes('sacrifices')).toBe(level === 3)
  }
  check(priority.at(-2)!, 3, ['Llanowar Elves'])
  check(priority[1]!, 1, ['Grizzly Bears'])
  check(source.position.total, 3, [])
})

test('seek clamps instead of throwing at either end', async () => {
  const { source } = await storeWithSource(bundleOf([{ messages: [gsm(1, [100])] }]))

  source.seek(-5)
  expect(source.position.index).toBe(0)
  source.seek(99)
  expect(source.position.index).toBe(1)
})

test('a transcript source sends nothing, so the store cannot answer a prompt', async () => {
  const { store, source } = await storeWithSource(bundleOf([{ messages: [gsm(1, [100])] }]))
  source.stepForward()

  await store.passPriority()

  expect(store.trafficStats.sentBytes).toBe(0)
  expect(store.trafficStats.sentMessages).toBe(0)
})

test('a malformed bundle is rejected with a reason, not silently emptied', () => {
  expect(() => parseTranscriptBundle(null)).toThrow('not an object')
  expect(() => parseTranscriptBundle({ batches: [] })).toThrow('no batches')
})

test('an incomplete zero-frame export keeps its failure and submitted choices', () => {
  const bundle = parseTranscriptBundle({
    version: 2,
    batches: [],
    status: { complete: false, reason: 'storage_quota_exhausted', truncated: true },
    events: [
      {
        seq: 4,
        timeMs: 5,
        direction: 'inbound',
        seatId: 1,
        batchIndex: 0,
        message: { type: 'MulliganResp' },
      },
    ],
  })

  expect(bundle.status).toEqual({
    complete: false,
    reason: 'storage_quota_exhausted',
    truncated: true,
  })
  expect(bundle.events?.[0]?.message).toEqual({ type: 'MulliganResp' })
})

test('bundle card metadata fills the store cache shape', () => {
  const cards = transcriptCardMeta({
    ...bundleOf([{ messages: [] }]),
    cards: { '77': { name: 'Test Card', manaCost: '{1}{G}' } },
  })

  expect(cards.get(77)).toEqual({
    grpId: 77,
    name: 'Test Card',
    manaCost: '{1}{G}',
    power: null,
    toughness: null,
    types: null,
    subtypes: null,
    imageUrl: null,
    keywords: [],
    rulesText: null,
    rulesUnavailable: true,
    mechanicHelp: [],
  })
})

test('the curated transcript folds into a populated board', async () => {
  const bundle = parseTranscriptBundle(await Bun.file(BUNDLE_URL).json())
  const { store, source } = await storeWithSource(bundle)
  store.setViewerSeat(bundle.viewerSeatId)

  source.seek(transcriptFrames(bundle).length)

  expect(source.misses).toEqual([])
  expect(store.gameStateId).toBeGreaterThan(0)
  expect(store.turnNumber).toBeGreaterThan(1)
  // Zones, not names: the store reads no card metadata here.
  const permanents = [...store.battlefield, ...store.opponentBattlefield]
  expect(permanents.length).toBeGreaterThan(0)
  expect(store.viewer.lifeTotal).toBeLessThan(store.viewer.startingLifeTotal)
  expect(store.viewer.graveyardCount).toBeGreaterThan(0)
})

test('seeded metadata is what turns grpId labels into names', async () => {
  const bundle = parseTranscriptBundle(await Bun.file(BUNDLE_URL).json())
  const { store, source } = await storeWithSource(bundle)
  source.seek(transcriptFrames(bundle).length)

  // Unseeded cards use a neutral label until their details arrive.
  const before = [...store.battlefield, ...store.opponentBattlefield]
  expect(before.length).toBeGreaterThan(0)
  expect(before.every((card) => card.name === 'Card')).toBe(true)

  const grpId = before[0]!.grpId
  store.seedCardMeta(
    new Map([
      [
        grpId,
        {
          grpId,
          name: 'Seeded Card',
          manaCost: null,
          power: null,
          toughness: null,
          types: null,
          subtypes: null,
          imageUrl: null,
          keywords: [],
        },
      ],
    ]),
  )

  const after = [...store.battlefield, ...store.opponentBattlefield].find(
    (card) => card.grpId === grpId,
  )
  expect(after?.name).toBe('Seeded Card')
})

test('the curated transcript names the keyword an attachment gave its creature', async () => {
  const bundle = parseTranscriptBundle(await Bun.file(BUNDLE_URL).json())
  const { store, source } = await storeWithSource(bundle)
  store.setViewerSeat(bundle.viewerSeatId)
  store.seedCardMeta(transcriptCardMeta(bundle))
  const granted = new Set<string>()
  for (let frame = 0; frame < transcriptFrames(bundle).length; frame += 1) {
    source.stepForward()
    for (const card of [...store.battlefield, ...store.opponentBattlefield]) {
      for (const keyword of card.grantedKeywords ?? []) {
        granted.add(`${card.name}: ${keyword}`)
      }
    }
  }
  expect([...granted]).toContain('Ardenn, Intrepid Archaeologist: Double strike')
})

test('the curated transcript carries card data for every card it shows', async () => {
  const bundle = parseTranscriptBundle(await Bun.file(BUNDLE_URL).json())
  const frames = transcriptFrames(bundle)
  const fulls = frames.filter((frame) => {
    const message = frame.message as { gameStateMessage?: { type?: unknown } }
    return (
      message.gameStateMessage?.type === 'Full' ||
      message.gameStateMessage?.type === GameStateType.Full
    )
  })
  const shown = new Set(
    frames
      .flatMap(
        (frame) =>
          (
            frame.message as {
              gameStateMessage?: {
                gameObjects?: { type?: string; grpId?: number; objectSourceGrpId?: number }[]
              }
            }
          ).gameStateMessage?.gameObjects ?? [],
      )
      // An ability is drawn from the card it came from.
      .map((object) =>
        object.type?.endsWith('Ability') ? object.objectSourceGrpId : object.grpId,
      ),
  )

  expect(bundle.version).toBe(2)
  expect(fulls.length).toBeGreaterThan(0)
  expect(bundle.viewerSeatId).toBeGreaterThan(0)
  expect(shown.size).toBeGreaterThan(0)
  const cards = transcriptCardMeta(bundle)
  expect([...shown].filter((grpId) => grpId === undefined || !cards.has(grpId))).toEqual([])
})

test('replay card inspection retains rules, ability text and linked faces without a lookup', () => {
  const bundle = bundleOf([])
  bundle.cards['7'] = {
    name: 'Authored card',
    rulesText: 'Create a token.',
    loyalty: '3',
    abilities: { 42: { text: 'Create a token.' } },
    linkedFaceGrpIds: [8],
    mechanicHelp: [],
  }
  const card = transcriptCardMeta(bundle).get(7)
  expect(card?.rulesText).toBe('Create a token.')
  expect(card?.abilities).toEqual({ 42: { text: 'Create a token.' } })
  expect(card?.linkedFaceGrpIds).toEqual([8])
  expect(card?.loyalty).toBe('3')
})

test('a replacement transcript with the same opening state id cannot inherit the previous viewer, board, names or log', async () => {
  const opening = (viewerSeatId: number, name: string): TranscriptBundle => ({
    ...bundleOf([
      {
        messages: [
          {
            type: 1,
            gameStateId: 1,
            gameStateMessage: {
              type: 1,
              gameStateId: 1,
              zones: [{ zoneId: 28, type: ZoneType.Battlefield, objectInstanceIds: [105] }],
              gameObjects: [
                { instanceId: 105, grpId: 902, ownerSeatId: 1, controllerSeatId: 1, visibility: 1 },
              ],
              annotations: [
                {
                  id: 1,
                  type: [73],
                  affectorId: 1,
                  affectedIds: [105],
                  details: [{ key: 'actionType', valueInt32: [3] }],
                },
              ],
            },
          },
        ],
      },
    ]),
    viewerSeatId,
    cards: { 902: { grpId: 902, name } },
  })
  const { store, source } = await storeWithSource(opening(1, 'Island'))
  store.seedCardMeta(transcriptCardMeta(source.bundle))
  source.stepForward()
  expect(store.snapshot().gameLog?.map((entry) => entry.text)).toEqual(['You play Island.'])
  expect(store.battlefield[0]?.name).toBe('Island')
  const next = new TranscriptFrameSource(opening(2, 'Forest'))
  await next.ready()
  attachTranscript(store, next)
  expect(store.snapshot().gameLog).toEqual([])
  expect(store.gameStateId).toBe(0)
  expect(store.battlefield).toHaveLength(0)
  next.stepForward()
  expect(store.snapshot().gameLog?.map((entry) => entry.text)).toEqual(['Opponent plays Forest.'])
  next.seek(0)
  next.stepForward()
  expect(store.snapshot().gameLog?.map((entry) => entry.text)).toEqual(['Opponent plays Forest.'])
  next.stop()
})

function abilityArrival(tail: number) {
  const ability = gsm(2, [])
  Object.assign(ability.gameStateMessage, {
    pendingMessageCount: 1,
    zones: [{ zoneId: 27, type: 'ZoneType_Stack', ownerSeatId: 0, objectInstanceIds: [107] }],
    gameObjects: [
      {
        instanceId: 107,
        grpId: 123,
        type: 'GameObjectType_Ability',
        zoneId: 27,
        ownerSeatId: 1,
        controllerSeatId: 1,
      },
    ],
  })
  const resolved = gsm(3, [202])
  Object.assign(resolved.gameStateMessage, {
    diffDeletedInstanceIds: [107],
    zones: [
      ...resolved.gameStateMessage.zones,
      { zoneId: 27, type: 'ZoneType_Stack', ownerSeatId: 0, objectInstanceIds: [] },
    ],
  })
  return [
    gsm(1, []),
    ability,
    {
      type: 'GREMessageType_ActionsAvailableReq',
      gameStateId: 2,
      msgId: 3,
      actionsAvailableReq: { actions: [{ actionType: 'ActionType_Pass' }] },
    },
    resolved,
    ...Array.from({ length: tail }, (_, i) => gsm(i + 4, [202])),
  ]
}

for (const tail of [7, 8, 40]) {
  test(`play retains an ability before ${tail} trailing updates and pauses at the shown offset`, async () => {
    const { humanDwellPolicy, STACK_ABILITY_DWELL_MS } =
      await import('../state/presentation-policy')
    const messages = abilityArrival(tail)
    const { store, source } = await storeWithSource(
      bundleOf([{ messages }, { messages: [gsm(44, [])] }]),
      { playback: 'batch', stepMs: 100 },
    )
    store.setDwellPolicy(humanDwellPolicy(true))
    jest.useFakeTimers()
    try {
      source.play()
      jest.advanceTimersByTime(300)
      expect(store.gameStateId).toBe(3 + tail)
      expect(store.snapshot().stack.map((c) => c.instanceId)).toEqual([107])
      expect(source.position.index).toBe(2)
      source.pause()
      jest.advanceTimersByTime(2000)
      expect(source.position.index).toBe(2)
      source.stepForward()
      expect(source.position.index).toBe(3)
      expect(store.gameStateId).toBe(2)
      source.stepForward()
      expect(store.snapshot().stack).toEqual([])
      expect(store.snapshot().silentNavigation).toBe(true)
      source.seek(1)
      source.play()
      jest.advanceTimersByTime(100)
      source.pause()
      source.play()
      jest.advanceTimersByTime(STACK_ABILITY_DWELL_MS + 1)
      expect(source.position.index).toBe(messages.length)
      expect(store.snapshot().stack).toEqual([])
      source.seek(2)
      jest.advanceTimersByTime(2000)
      expect(source.position.index).toBe(2)
    } finally {
      source.stop()
      jest.useRealTimers()
    }
  })
}

test('a paused automatic hold hides a revoked library reveal but seeking restores it', async () => {
  const stack = (objectInstanceIds: number[]) => ({
    zoneId: 27,
    type: ZoneType.Stack,
    objectInstanceIds,
  })
  const library = (seat: number) => ({
    zoneId: 30 + seat,
    type: ZoneType.Library,
    ownerSeatId: seat,
    objectInstanceIds: [100 + seat],
  })
  const face = (seat: number, viewers: number[]) => ({
    instanceId: 100 + seat,
    grpId: 320 + seat,
    type: GameObjectType.Card,
    zoneId: 30 + seat,
    ownerSeatId: seat,
    visibility: Visibility.Private,
    viewers,
  })
  const messages = [
    fullGameState(1, {
      players: [1, 2, 3].map((systemSeatNumber) => ({ systemSeatNumber })),
      zones: [stack([]), library(1), library(2), library(3)],
      gameObjects: [face(1, [1]), face(2, [2]), face(3, [1, 3])],
    }),
    diffGameState(2, {
      zones: [stack([107])],
      gameObjects: [
        {
          instanceId: 107,
          grpId: 777,
          zoneId: 27,
          type: GameObjectType.Ability,
          controllerSeatId: 1,
        },
        face(2, [1, 2]),
      ],
    }),
    diffGameState(3, {
      zones: [stack([])],
      diffDeletedInstanceIds: [107],
      gameObjects: [face(2, [2])],
    }),
  ]
  const { store, source } = await storeWithSource(bundleOf([{ messages }]), {
    playback: 'batch',
    stepMs: 20,
  })
  const { humanDwellPolicy, STACK_ABILITY_DWELL_MS } = await import('../state/presentation-policy')
  store.setDwellPolicy(humanDwellPolicy(true))
  jest.useFakeTimers()
  try {
    source.play()
    jest.advanceTimersByTime(60)
    source.pause()
    jest.advanceTimersByTime(STACK_ABILITY_DWELL_MS + 1)

    expect(store.gameStateId).toBe(3)
    expect(source.position.index).toBe(2)
    const paused = store.snapshot()
    expect(paused.stack.map((card) => card.instanceId)).toEqual([107])
    expect(paused.opponentLibraryTop).toBeNull()
    expect(paused.seatBoards?.map((seat) => seat.libraryTop?.instanceId)).toEqual([
      101,
      undefined,
      103,
    ])

    source.seek(2)
    const sought = store.snapshot()
    expect(sought.opponentLibraryTop?.instanceId).toBe(102)
    expect(sought.seatBoards?.map((seat) => seat.libraryTop?.instanceId)).toEqual([101, 102, 103])
  } finally {
    source.stop()
    jest.useRealTimers()
  }
})

test('a full replacement discards earlier holds without stalling the next arrival', async () => {
  const { humanDwellPolicy } = await import('../state/presentation-policy')
  const messages = [...abilityArrival(0), gsm(1, [])]
  const { store, source } = await storeWithSource(
    bundleOf([{ messages }, { messages: [gsm(2, [])] }]),
    { playback: 'batch', stepMs: 100 },
  )
  store.setDwellPolicy(humanDwellPolicy(false))
  jest.useFakeTimers()
  try {
    source.play()
    jest.advanceTimersByTime(350)
    expect(source.position.index).toBe(messages.length + 1)
    expect(store.snapshot().stack).toEqual([])
    expect(source.position.playing).toBe(false)
  } finally {
    source.stop()
    jest.useRealTimers()
  }
})

test('changing speed replaces the running clock and respects pause', async () => {
  const { source } = await storeWithSource(
    bundleOf([{ messages: [gsm(1, []), gsm(2, []), gsm(3, []), gsm(4, [])] }]),
    { playback: 'message', stepMs: 200 },
  )
  jest.useFakeTimers()
  try {
    source.play()
    source.setStepMs(100)
    jest.advanceTimersByTime(200)
    expect(source.position.index).toBe(2)
    source.pause()
    source.setStepMs(50)
    jest.advanceTimersByTime(200)
    expect(source.position.index).toBe(2)
    source.play()
    jest.advanceTimersByTime(50)
    expect(source.position.index).toBe(3)
  } finally {
    source.stop()
    jest.useRealTimers()
  }
})

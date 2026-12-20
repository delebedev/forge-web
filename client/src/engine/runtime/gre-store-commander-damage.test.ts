import { expect, test } from 'bun:test'
import {
  AnnotationType,
  GameStateType,
  GREMessageType,
  type AnnotationInfo,
  type GameStateMessage,
  type GREToClientMessage,
} from '@engine/generated/gre'
import { BrowserReplayCollector } from '@engine/replay/browser-replay-collector'
import type { GreFrameSink, GreFrameSource } from './gre-frame-source'

class Source implements GreFrameSource {
  readonly canSend = false
  readonly isOpen = true
  sink!: GreFrameSink
  start(sink: GreFrameSink): void {
    this.sink = sink
  }
  stop(): void {}
  send(): void {}
}

const KENRITH = 70_000
const commanderRows: AnnotationInfo[] = [1, 500].map((id) => ({
  id: id === 1 ? 70 : 71,
  type: [AnnotationType.Designation],
  affectorId: id === 1 ? 2 : 500,
  affectedIds: [id === 1 ? 2 : 500],
  details: [
    { key: 'DesignationType', valueInt32: [1] },
    { key: 'grpid', valueInt32: [KENRITH] },
  ],
}))

function message(turnNumber: number, gsm: GameStateMessage): GREToClientMessage {
  return {
    type: GREMessageType.GameStateMessage,
    gameStateId: gsm.gameStateId,
    gameStateMessage: {
      players: [
        { systemSeatNumber: 1, lifeTotal: 20 },
        { systemSeatNumber: 2, lifeTotal: 20 },
      ],
      turnInfo: { turnNumber, phase: 2, activePlayer: 2, priorityPlayer: 1 },
      ...gsm,
    },
  }
}

const hit: AnnotationInfo = {
  type: [AnnotationType.DamageDealt],
  affectorId: 500,
  affectedIds: [1],
  details: [
    { key: 'damage', valueInt32: [6] },
    { key: 'type', valueInt32: [1] },
  ],
}
const history = [
  message(1, { type: GameStateType.Full, gameStateId: 1, persistentAnnotations: commanderRows }),
  message(4, { type: GameStateType.Diff, gameStateId: 2, annotations: [hit] }),
]
const resync = (turnNumber: number) =>
  message(turnNumber, {
    type: GameStateType.Full,
    gameStateId: 3,
    persistentAnnotations: commanderRows,
  })

async function recover(saved?: GREToClientMessage[], turnNumber = 5, live?: GREToClientMessage) {
  Object.defineProperty(globalThis, 'location', {
    configurable: true,
    value: new URL('http://localhost'),
  })
  const { offlineGreStore } = await import('../testing/offline-match')
  const store = offlineGreStore()
  const config = {
    matchId: 'recovered-match',
    execution: 'browser' as const,
    frontendBuild: 'frontend-test',
    engineBuild: 'engine-test',
    fetchCardMeta: async () => new Map(),
  }
  const source = new Source()
  store.connectSource(source, config, {
    collector: new BrowserReplayCollector(config),
    batches: [{ byteLength: 0, messages: [resync(turnNumber)] }],
    request: resync(turnNumber),
    history: saved,
  })
  if (live) {
    source.sink.onBatch({ byteLength: 0, messages: [live] })
  }
  // The board draws `snapshot()`, the step the display cursor is on.
  return store.snapshot()
}

const commanderDamage = (snapshot: Awaited<ReturnType<typeof recover>>) =>
  snapshot.viewer?.markers?.find((marker) => marker.kind === 'commanderDamage')

test('a recovered match rebuilds commander damage from the saved stream', async () => {
  expect(commanderDamage(await recover(history))).toMatchObject({ value: 6, threshold: 21 })
})

test('a recovered match without the saved stream shows commander damage as unknown, never 0', async () => {
  expect(commanderDamage(await recover())).toMatchObject({ value: null, unknown: true })
})

test('a match recovered on its first turn without the saved stream shows it as unknown too', async () => {
  expect(commanderDamage(await recover(undefined, 1))).toMatchObject({ value: null, unknown: true })
})

test('an empty stream starts at zero only when the resync is on turn one', async () => {
  expect(commanderDamage(await recover([], 1))).toBeUndefined()
  expect(commanderDamage(await recover([], 5))).toMatchObject({ value: null, unknown: true })
})

test('the first live hit adds to the saved damage exactly once', async () => {
  const next = message(6, { type: GameStateType.Diff, gameStateId: 4, annotations: [hit] })
  const snapshot = await recover(history, 5, next)
  expect(commanderDamage(snapshot)).toMatchObject({ value: 12 })
  expect(snapshot.turnNumber).toBe(6)
})

test('a recovered match rebuilds its game log from the saved stream', async () => {
  // The turn 4 hit is in the log only when the replay hands its history over.
  expect((await recover(history)).gameLog!.map((entry) => entry.turn)).toContain(4)
  expect((await recover()).gameLog!.map((entry) => entry.turn)).not.toContain(4)
})

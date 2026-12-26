import { expect, it } from 'bun:test'
import { encodeMessage } from '@engine/wire/gre-proto'
import { BrowserDiagnostics } from './browser-diagnostics'
import { sanitizeBrowserFailureSnapshot } from '@shared/observability/browser-failure-snapshot'

it('active input correlation survives a saturated metadata command buffer', async () => {
  const history = new BrowserDiagnostics()
  history.command(1, 'send', 'enqueue')
  const payload = await encodeMessage('ClientToGREMessage', {
    type: 15,
    gameStateId: 91,
    respId: 99,
  })
  await history.input(1, await encodeMessage('ClientToMatchServiceMessage', { payload }))
  history.command(1, 'send', 'start')
  for (let id = 2; id < 100; id++) {
    history.command(id, 'metadata', 'enqueue')
  }
  const snapshot = history.snapshot()
  expect(snapshot.commands).toHaveLength(32)
  expect(snapshot.commands[0]).toMatchObject({ id: 1, type: 15, gameStateId: 91, respId: 99 })
  history.output([{ type: 12, gameStateId: 179, msgId: 188 }])
  expect(history.snapshot().lastOutput).toMatchObject({ type: 12, gameStateId: 179, msgId: 188 })
})

it('keeps initialization clocks separate, rejects stale attribution and resets cached marks', () => {
  const history = new BrowserDiagnostics()
  history.initialize(7, 3, 'test-release', 1)
  history.command(7, 'initialize', 'start')
  const mark = (stage: string, workerElapsedMs: number, commandId = 7, generation = 3) =>
    history.initializeMark(stage, { commandId, generation, workerElapsedMs })
  mark('initializing', 0, 6)
  mark('initializing', 0, 7, 2)
  expect(history.snapshot(undefined, true).initialization!.marks).toHaveLength(0)
  mark('initializing', 0)
  mark('facade-ready', 90000)
  mark('facade-ready', 90001)
  const snapshot = history.snapshot({ runtime: 'timed-out' }, true)
  expect(snapshot.initialization!.marks.map((m) => m.stage)).toEqual([
    'initializing',
    'facade-ready',
  ])
  expect(snapshot.initialization!.marks[1].hostElapsedMs).toBeLessThan(90000)
  expect(snapshot.initialization!.marks[1].workerElapsedMs).toBe(90000)
  expect(history.snapshot().initialization).toBeUndefined()
  expect(
    history.snapshot(
      { initializationResources: { commandId: 6, generation: 3, started: 999 } },
      true,
    ).initialization!.resources,
  ).toBeUndefined()
  history.reset()
  expect(history.snapshot(undefined, true).initialization).toBeUndefined()
  history.initialize(8, 4, 'next-release', 180000)
  mark('initializing', 0)
  expect(history.snapshot(undefined, true).initialization!.marks).toHaveLength(0)
  history.command(8, 'initialize', 'start')
  history.initializeMark('initializing', { commandId: 8, generation: 4, workerElapsedMs: 0 })
  history.command(8, 'initialize', 'reply')
  expect(history.snapshot(undefined, true).initialization).toBeUndefined()
})

it("keeps the Wasm worker's shorter mark sequence and its module path", () => {
  const history = new BrowserDiagnostics()
  history.initialize(7, 3, 'test-release', 60000)
  history.command(7, 'initialize', 'start')
  for (const [stage, workerElapsedMs] of [
    ['initializing', 0],
    ['facade-ready', 40],
    ['jars-ready', 50],
  ] as const) {
    history.initializeMark(stage, { commandId: 7, generation: 3, workerElapsedMs })
  }
  const snapshot = history.snapshot(
    {
      runtime: 'unavailable',
      initializationResources: {
        commandId: 7,
        generation: 3,
        started: 3,
        completed: 2,
        firstFailure: { path: '/wasm/engine-wasm.wasm.br', kind: 'decode', workerElapsedMs: 30 },
      },
    },
    true,
  )
  expect(snapshot.initialization!.marks.map((m) => m.stage)).toEqual([
    'initializing',
    'facade-ready',
  ])
  expect(sanitizeBrowserFailureSnapshot(snapshot)!.initialization!.resources!.firstFailure).toEqual(
    { path: '/wasm/engine-wasm.wasm.br', kind: 'decode', workerElapsedMs: 30 },
  )
})

import { expect, it } from 'bun:test'
import { sanitizeBrowserFailureSnapshot } from './browser-failure-snapshot'

it('keeps a failed recovery replay operation and kind through sanitization', () => {
  const snapshot = sanitizeBrowserFailureSnapshot({
    runtime: 'wasm',
    failureOperation: 'recovery',
    failureKind: 'replay-error',
    commands: [],
  })
  expect(snapshot).toMatchObject({ failureOperation: 'recovery', failureKind: 'replay-error' })
})

it('keeps a start refused as from an older page through sanitization', () => {
  const snapshot = sanitizeBrowserFailureSnapshot({
    runtime: 'wasm',
    failureOperation: 'initialize',
    failureKind: 'stale-page',
    commands: [],
  })
  expect(snapshot).toMatchObject({ failureKind: 'stale-page' })
})

it('keeps limited command names through sanitization', () => {
  for (const operation of ['draft', 'draft-pod', 'draft-complete', 'sealed']) {
    const snapshot = sanitizeBrowserFailureSnapshot({
      runtime: 'wasm',
      failureOperation: operation,
      commands: [{ id: 1, operation, event: 'error', atMs: 2 }],
    })!
    expect(snapshot.failureOperation).toBe(operation)
    expect(snapshot.commands[0]!.operation).toBe(operation)
  }
})

it('keeps only release asset paths in initialization resources, through repeated sanitization', () => {
  const resources = (firstFailure: Record<string, unknown>) =>
    sanitizeBrowserFailureSnapshot({
      runtime: 'unavailable',
      initialization: {
        commandId: 7,
        generation: 3,
        releaseId: 'test-release',
        budgetMs: 180000,
        marks: [],
        resources: {
          started: 5,
          completed: 4,
          firstFailure: { kind: 'http', status: 503, workerElapsedMs: 1, ...firstFailure },
          arbitrary: 'private payload',
        },
      },
    })!
  const stalled = sanitizeBrowserFailureSnapshot({
    runtime: 'unavailable',
    initialization: {
      commandId: 7,
      generation: 3,
      releaseId: 'test-release',
      budgetMs: 180000,
      marks: [],
      resources: {
        started: 5,
        completed: 4,
        retried: 2,
        firstFailure: {
          path: '/catalog/catalog.zip.br',
          kind: 'stall',
          received: 0,
          workerElapsedMs: 1,
        },
      },
    },
  })!
  expect(stalled.initialization!.resources).toEqual({
    started: 5,
    completed: 4,
    retried: 2,
    firstFailure: {
      path: '/catalog/catalog.zip.br',
      kind: 'stall',
      received: 0,
      workerElapsedMs: 1,
    },
  })
  const snapshot = resources({ path: '/catalog/catalog.zip.br' })
  expect(snapshot.initialization!.resources).toEqual({
    started: 5,
    completed: 4,
    firstFailure: {
      path: '/catalog/catalog.zip.br',
      kind: 'http',
      status: 503,
      workerElapsedMs: 1,
    },
  })
  expect(sanitizeBrowserFailureSnapshot(snapshot)).toEqual(snapshot)
  for (const path of [
    '/catalog/x.zip?token=secret',
    'https://user:secret@evil.invalid/catalog/x',
    '/catalog/../private',
    '/lib/test.jar',
  ]) {
    expect(resources({ path }).initialization!.resources!.firstFailure).toBeUndefined()
  }
})

it('keeps a bounded crash stack', () => {
  const crashStack = 'f@wasm-function[1]\n'.repeat(1_000)
  expect(sanitizeBrowserFailureSnapshot({ crashStack })!.crashStack).toBe(
    crashStack.slice(0, 6_000),
  )
  expect(sanitizeBrowserFailureSnapshot({ crashStack: 7 })!.crashStack).toBeUndefined()
})

import { PositionRejected } from '@engine/runtime/browser-launch'
import { expect, test } from 'bun:test'
import { BrowserEngineFailure } from '@engine/worker/browser-engine'
import { STALE_PAGE_REFUSAL } from '@engine/worker/engine-commands'
import { launchFailure } from './launch-failure'

test('a failed launch shows its first line, not the worker stack', () => {
  // A worker command error as Firefox words it: the error line, then frames without a header.
  const error = new Error(
    'Error: Release asset mismatch: wasm/engine-wasm.wasm.br. Refresh and retry.\n' +
      'loadReleaseAsset@https://forge.example/browser-engine/web/engine-wasm-worker.js:234:11',
  )
  expect(launchFailure(error, 'Could not start the match')).toEqual({
    message: 'Release asset mismatch: wasm/engine-wasm.wasm.br. Refresh and retry.',
    deckRejected: false,
    positionRejected: false,
    pageOutdated: false,
  })
  expect(launchFailure('down', 'Could not start the match').message).toBe(
    'Could not start the match',
  )
})

test('a launch the live engine refused as from an older page offers a reload', () => {
  const refusal = new BrowserEngineFailure(`Error: ${STALE_PAGE_REFUSAL}\n    at execute`, {
    category: 'runtime',
    operation: 'initialize',
    kind: 'stale-page',
    lastStage: 'worker-online',
  })
  expect(launchFailure(refusal, 'Could not start the match')).toEqual({
    message: STALE_PAGE_REFUSAL,
    deckRejected: false,
    positionRejected: false,
    pageOutdated: true,
  })
})

test('a rejected position needs another link', () => {
  expect(launchFailure(new PositionRejected('Unsupported'), 'Failed').positionRejected).toBe(true)
})

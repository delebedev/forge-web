import { expect, test } from 'bun:test'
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
  })
  expect(launchFailure('down', 'Could not start the match').message).toBe(
    'Could not start the match',
  )
})

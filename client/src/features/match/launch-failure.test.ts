import { PositionRejected } from '@engine/runtime/browser-launch'
import { expect, test } from 'bun:test'
import { BrowserEngineFailure } from '@engine/worker/browser-engine'
import { STALE_PAGE_REFUSAL } from '@engine/worker/engine-commands'
import { launchFailure } from './launch-failure'

test('a failed launch shows its first line, not the worker stack', () => {
  // A worker command error as Firefox words it: the error line, then frames without a header.
  const error = new Error(
    'Error: The engine stopped.\n' +
      'loadReleaseAsset@https://forge.example/browser-engine/web/engine-wasm-worker.js:234:11',
  )
  expect(launchFailure(error, 'Could not start the match')).toEqual({
    message: 'The engine stopped.',
    deckRejected: false,
    positionRejected: false,
    pageOutdated: false,
  })
  expect(launchFailure('down', 'Could not start the match').message).toBe(
    'Could not start the match',
  )
})

test('a failed download gives the player plain wording', () => {
  for (const [downloadStalled, message] of [
    [true, 'The game download didn’t finish.'],
    [false, 'Some game files couldn’t load.'],
  ] as const) {
    const failure = new BrowserEngineFailure('Error: catalog/cards.bin stalled after 50 seconds', {
      category: 'catalog',
      operation: 'initialize',
      kind: 'command-error',
      lastStage: 'catalog-download',
      downloadStalled,
      downloadFailed: true,
    })
    expect(launchFailure(failure, 'Could not start the match')).toMatchObject({
      message,
      downloadFailed: true,
    })
  }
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

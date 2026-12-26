import { expect, mock, test } from 'bun:test'
import { encodeMessage } from '@engine/wire/gre-proto'
import type { GreFrameBatch } from './gre-frame-source'
import { RemoteMatchSource } from './remote-match-source'

function openSource(consume = (_batch: GreFrameBatch) => {}) {
  const source = new RemoteMatchSource(() => {})
  const onBatch = mock(consume)
  const onError = mock()
  source.start({ onOpen() {}, onReset() {}, onClose() {}, onBatch, onError })
  return { source, onBatch, onError }
}

test('a malformed frame counts its bytes once and reports the decoder error', async () => {
  const { source, onBatch, onError } = openSource()
  source.receiveFrame(new Uint8Array([255]))
  await source.flush()
  expect(onBatch.mock.calls).toEqual([[{ byteLength: 1, messages: [] }]])
  expect(onError.mock.calls).toEqual([[expect.any(Error), 'decode']])
})

test('a failed consumer reports its cause without publishing a second batch', async () => {
  const cause = new Error('synthetic fold failed')
  const { source, onBatch, onError } = openSource(() => {
    throw cause
  })
  source.receiveFrame(await encodeMessage('MatchServiceToClientMessage', {}))
  await source.flush()
  expect(onError.mock.calls).toEqual([[cause, 'apply']])
  expect(onBatch).toHaveBeenCalledTimes(1)
})

test('stopping the source suppresses queued decoder failures and batches', async () => {
  const { source, onBatch, onError } = openSource()
  source.receiveFrame(new Uint8Array([255]))
  const pending = source.flush()
  source.stop()
  await pending
  expect(onError).not.toHaveBeenCalled()
  expect(onBatch).not.toHaveBeenCalled()
})

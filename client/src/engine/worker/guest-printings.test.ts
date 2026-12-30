import { expect, test } from 'bun:test'
import { encodeMessage } from '../wire/gre-proto'
import { GuestPrintings } from './guest-printings'

test('a guest only receives metadata for exposed printings and their linked faces', async () => {
  const first = new GuestPrintings()
  const second = new GuestPrintings()
  const front = 250_000_032
  const ids = [18, front, front + 1, front + 16]
  first.observe(
    await encodeMessage('MatchServiceToClientMessage', {
      greToClientEvent: {
        greToClientMessages: [{ gameStateMessage: { gameObjects: [{ grpId: front }] } }],
      },
    }),
  )
  expect(await first.visible(ids)).toEqual(ids.slice(0, 3))
  expect(await second.visible(ids)).toEqual([18])
})

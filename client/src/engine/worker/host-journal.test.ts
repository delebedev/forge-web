import { expect, test } from 'bun:test'
import { HostReplay } from './host-journal'

test('replays seat inputs and detach in order, preserving an unflushed answer', async () => {
  const replay = new HostReplay()
  const sends: number[] = []
  await replay.replay(
    [
      { seat: 2, bytes: Uint8Array.of(1) },
      { seat: 1, digest: 'host' },
      { random: 9 },
      { seat: 2 },
      { seat: 2, digest: 'private' },
      { seat: 2, bytes: Uint8Array.of(3) },
    ],
    async (op) => {
      sends.push(op.bytes?.[0] ?? -op.seat)
      if (op.bytes?.[0] === 1) {
        // Delivery to each seat is ordered. One seat can get ahead of another during recovery.
        replay.frame({ seat: 2, digest: 'private' })
        replay.frame({ seat: 1, digest: 'host' })
        return 9
      }
      if (op.bytes?.[0] === 3) {
        replay.frame({ seat: 1, digest: 'next' })
      }
      return undefined
    },
  )
  expect(sends).toEqual([1, -2, 3])
  expect(replay.tail()).toEqual([{ seat: 1, digest: 'next' }])
})

test('refuses a changed guest projection before submitting the next answer', async () => {
  const replay = new HostReplay()
  replay.frame({ seat: 1, digest: 'same' })
  replay.frame({ seat: 4, digest: 'different' })
  let answered = false
  expect(
    replay.replay(
      [
        { seat: 4, digest: 'original' },
        { seat: 1, digest: 'same' },
        { seat: 4, bytes: Uint8Array.of(4) },
      ],
      async () => {
        answered = true
        return undefined
      },
    ),
  ).rejects.toThrow('differs')
  expect(answered).toBe(false)
})

test('checks recorded random position even without any frames', async () => {
  expect(
    new HostReplay().replay([{ seat: 1, bytes: Uint8Array.of(8) }, { random: 8 }], async () => 0),
  ).rejects.toThrow('random stream')
})

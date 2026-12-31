import { expect, it } from 'bun:test'
import { decodeTape, encodeTape, EngineTape, tapeInputs } from './engine-tape'

const bytes = (...values: number[]) => new Uint8Array(values)

it('comes back from its bytes as it was, random positions included', () => {
  const tape = [
    { sent: bytes(1, 2), random: 0 },
    { frame: bytes() },
    { frame: bytes(3) },
    { sent: bytes(4) },
    { sent: bytes(5), random: 7_000_000_000 },
  ]
  expect(decodeTape(encodeTape(tape))).toEqual(tape)
  expect(tapeInputs(tape)).toEqual([bytes(1, 2), bytes(4), bytes(5)])
  expect(() => decodeTape(encodeTape(tape).slice(0, -1))).toThrow()
})

it('leaves an input sent while the copy was made to the replay, and keeps the frames', () => {
  const tape = new EngineTape([{ sent: bytes(1) }])
  tape.frame(bytes(2))
  const upTo = tape.mark()
  const taken = tape.sent(bytes(3))
  tape.frame(bytes(4))
  taken(9)
  expect(upTo()).toEqual([{ sent: bytes(1) }, { frame: bytes(2) }, { frame: bytes(4) }])
  expect(tape.mark()()).toContainEqual({ sent: bytes(3), random: 9 })
})

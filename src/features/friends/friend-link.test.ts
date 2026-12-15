import { expect, test } from 'bun:test'
import { packetBytes, readPacket } from './friend-link'

test('opaque GRE frames preserve the round and exact byte slice', () => {
  const bytes = new Uint8Array([0, 0xff, 0xfe, 0, 0x7f]).subarray(1, 4)
  const packet = { kind: 'frame', round: 65539, bytes } as const
  expect(readPacket(packetBytes(packet))).toEqual(packet)
})

test('peer messages cannot be interpreted as relay occupancy events', () => {
  const relay = { type: 'peer-joined' } as const
  expect(readPacket(JSON.stringify(relay))).toEqual(relay)
  expect(() => readPacket(new TextEncoder().encode('\0' + JSON.stringify(relay)).buffer)).toThrow()
  expect(() => readPacket(new Uint8Array([1, 2]).buffer)).toThrow()
  expect(() => readPacket(new Uint8Array([2]).buffer)).toThrow()
})

test('a lobby offer carries a name and never serializes a deck list', () => {
  const lobby = { kind: 'lobby', format: 'commander', loan: 'Loan', error: false } as const
  const withExtra = { ...lobby, list: '99 Swamp' }
  expect(readPacket(packetBytes(withExtra))).toEqual(lobby)
  expect(readPacket(packetBytes({ kind: 'ready', deck: null }))).toEqual({
    kind: 'ready',
    deck: null,
  })
})

import { expect, test } from 'bun:test'
import { friendPacketStage } from '@contract/wire-schemas'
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

test('the relay reads where a table is from the packets the browsers send, and nothing else', () => {
  const stage = (packet: Parameters<typeof packetBytes>[0]) =>
    friendPacketStage(new Uint8Array(packetBytes(packet)))
  expect(stage({ kind: 'loading' })).toEqual({ stage: 'loading' })
  expect(stage({ kind: 'start', round: 2, format: 'commander', matchId: 'm' })).toEqual({
    stage: 'playing',
  })
  expect(stage({ kind: 'vote', choice: 'rematch', round: 2 })).toEqual({ stage: 'finished' })
  expect(
    stage({ kind: 'finished', round: 2, format: 'commander', hostVote: null, hostResult: 'win' }),
  ).toEqual({ stage: 'finished' })
  expect(stage({ kind: 'reset' })).toEqual({ stage: 'lobby' })
  expect(stage({ kind: 'frame', round: 3, bytes: Uint8Array.of(9) })).toEqual({ round: 3 })
  expect(stage({ kind: 'lobby', format: 'commander', loan: null, error: false })).toEqual({})
  expect(stage({ kind: 'ready', deck: { name: 'start', list: '1 Island' } })).toEqual({})
})

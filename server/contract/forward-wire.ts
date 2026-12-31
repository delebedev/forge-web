/** A fresh WebSocket registers its role before exchanging binary packets. Route numbers last
 * for one host connection. They identify guest links, never seats or players. */
import { z } from 'zod'
import { TABLE_CLOSE } from './table-wire.ts'

export const FORWARD_SOCKET = '/api/friends/socket/forward/'
export const FORWARD_HOST = 0
export const FORWARD_CODE_LENGTH = 40
const HEADER = 4
const Guest = z.number().int().min(1).max(0xffffffff)
export const ForwardCodeSchema = z
  .string()
  .length(FORWARD_CODE_LENGTH)
  .regex(/^[0-9a-f]+$/)

export const ForwardRequestSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('host'),
    code: ForwardCodeSchema,
    secret: z.string().regex(/^[0-9a-f]{64}$/),
  }),
  z.object({ type: z.literal('join'), code: ForwardCodeSchema }),
  z.object({
    type: z.literal('drop'),
    peer: Guest,
    reason: z.enum(Object.keys(TABLE_CLOSE) as (keyof typeof TABLE_CLOSE)[]),
  }),
  z.object({ type: z.literal('ping') }),
])
export type ForwardRequest = z.infer<typeof ForwardRequestSchema>

export const ForwardEventSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('ready') }),
  z.object({ type: z.literal('joined'), peer: Guest }),
  z.object({ type: z.literal('left'), peer: Guest }),
  z.object({ type: z.literal('pong') }),
])
export type ForwardEvent = z.infer<typeof ForwardEventSchema>

/** On send the header is the destination. Only the relay writes the sender on delivery. */
export function forwardPacket(peer: number, data: Uint8Array): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(HEADER + data.length)
  stampPeer(bytes, peer)
  bytes.set(data, HEADER)
  return bytes
}

/** Rewrite only the route in the received frame, keeping the original payload. */
export function stampPeer(bytes: Uint8Array, peer: number) {
  new DataView(bytes.buffer, bytes.byteOffset, HEADER).setUint32(0, peer)
}

export function readForwardPacket<T extends ArrayBufferLike>(bytes: Uint8Array<T>) {
  if (bytes.length <= HEADER) {
    throw new Error('Missing packet')
  }
  const peer = new DataView(bytes.buffer, bytes.byteOffset, HEADER).getUint32(0)
  return { peer, data: bytes.subarray(HEADER) }
}

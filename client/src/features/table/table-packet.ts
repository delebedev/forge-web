import {
  TABLE_CONTROL,
  TABLE_FRAME,
  TABLE_FRAME_HEADER,
  TABLE_PACKET_HEADER,
  TablePeerSchema,
  type TableEvent,
  type TablePeer,
} from '@contract/table-wire'
import type { NearbyStatus, TableLinkEnd } from './session'

export type TablePacket = TablePeer | { kind: 'frame'; game: number; bytes: Uint8Array }

export function tablePacketBytes(seat: number, packet: TablePacket): Uint8Array<ArrayBuffer> {
  if (packet.kind === 'frame') {
    const data = new Uint8Array(TABLE_FRAME_HEADER + packet.bytes.length)
    data.set([seat, TABLE_FRAME])
    new DataView(data.buffer).setUint32(TABLE_PACKET_HEADER, packet.game)
    data.set(packet.bytes, TABLE_FRAME_HEADER)
    return data
  }
  const body = new TextEncoder().encode(JSON.stringify(packet))
  const data = new Uint8Array(TABLE_PACKET_HEADER + body.length)
  data.set([seat, TABLE_CONTROL])
  data.set(body, TABLE_PACKET_HEADER)
  return data
}

export function readTablePacket(data: ArrayBuffer): { seat: number; packet: TablePacket } {
  const bytes = new Uint8Array(data)
  const seat = bytes[0] ?? 0
  if (bytes[1] === TABLE_FRAME && bytes.length > TABLE_FRAME_HEADER) {
    const game = new DataView(data).getUint32(TABLE_PACKET_HEADER)
    return { seat, packet: { kind: 'frame', game, bytes: bytes.subarray(TABLE_FRAME_HEADER) } }
  }
  if (bytes[1] !== TABLE_CONTROL) {
    throw new Error('Unsupported table packet')
  }
  const body = new TextDecoder().decode(bytes.subarray(TABLE_PACKET_HEADER))
  return { seat, packet: TablePeerSchema.parse(JSON.parse(body)) }
}

export interface TableLinkHandlers {
  forwarding?: (available: boolean) => void
  nearby?: (status?: NearbyStatus) => void
  event: (event: TableEvent) => void
  packet: (seat: number, packet: TablePacket) => void
  retrying: (hostUnavailable?: boolean) => void
  over: (reason: TableLinkEnd) => void
}

export function newRelayPageId(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(8)), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('')
}

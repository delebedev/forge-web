import {
  TABLE_ANSWER,
  TABLE_ANSWER_HEADER,
  TABLE_CONTROL,
  TABLE_FRAME,
  TABLE_FRAME_HEADER,
  TABLE_PACKET_HEADER,
  TablePeerSchema,
  type TableEvent,
  type TablePeer,
} from '@contract/table-wire'
import type { NearbyStatus, TableLinkEnd } from './session'

export type TablePacket =
  TablePeer | { kind: 'frame'; game: number; bytes: Uint8Array; answer?: number }

export function tablePacketBytes(seat: number, packet: TablePacket): Uint8Array<ArrayBuffer> {
  if (packet.kind === 'frame') {
    const header = packet.answer === undefined ? TABLE_FRAME_HEADER : TABLE_ANSWER_HEADER
    const data = new Uint8Array(header + packet.bytes.length)
    data.set([seat, packet.answer === undefined ? TABLE_FRAME : TABLE_ANSWER])
    const view = new DataView(data.buffer)
    view.setUint32(TABLE_PACKET_HEADER, packet.game)
    if (packet.answer !== undefined) {
      view.setUint32(TABLE_FRAME_HEADER, packet.answer)
    }
    data.set(packet.bytes, header)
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
  const answerFrame = bytes[1] === TABLE_ANSWER
  const header = answerFrame ? TABLE_ANSWER_HEADER : TABLE_FRAME_HEADER
  if ((answerFrame || bytes[1] === TABLE_FRAME) && bytes.length > header) {
    const view = new DataView(data)
    const game = view.getUint32(TABLE_PACKET_HEADER)
    const answer = answerFrame ? view.getUint32(TABLE_FRAME_HEADER) : undefined
    if (answer === 0) {
      throw new Error('Missing table answer number')
    }
    return {
      seat,
      packet: { kind: 'frame', game, bytes: bytes.subarray(header), ...(answer && { answer }) },
    }
  }
  if (bytes[1] !== TABLE_CONTROL) {
    throw new Error('Unsupported table packet')
  }
  const body = new TextDecoder().decode(bytes.subarray(TABLE_PACKET_HEADER))
  return { seat, packet: TablePeerSchema.parse(JSON.parse(body)) }
}

export interface TableLinkHandlers {
  forwarding?: (available: boolean) => void
  handover?: () => void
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

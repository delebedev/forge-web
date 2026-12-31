import { afterEach, beforeEach, expect, test } from 'bun:test'
import { TableStateSchema, type TableCloseReason, type TableEvent } from '@contract/table-wire'
import { OwnedLobby, lobbyBytes, readLobby } from './owned-lobby'
import {
  confirmSeat,
  createHost,
  forgetHost,
  forgetSeat,
  guestTicket,
  hasSavedTable,
  localTableAccess,
  rememberGame,
  savedGuest,
  loadHost,
  ownedHostCode,
  storeHost,
} from './owned-save'
import { readTablePacket, tablePacketBytes, type TablePacket } from './table-packet'

const identity = { code: 'a'.repeat(40), secret: 'b'.repeat(64) }
const deck = { name: 'Test deck', list: '60 Forest' }
const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
beforeEach(() => {
  const items = new Map<string, string>()
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => items.set(key, value),
      removeItem: (key: string) => items.delete(key),
    },
  })
})
afterEach(() => {
  if (original) {
    Object.defineProperty(globalThis, 'localStorage', original)
  } else {
    Reflect.deleteProperty(globalThis, 'localStorage')
  }
})

function open() {
  const saved = loadHost()!
  const events: TableEvent[] = []
  const packets: { seat: number; packet: TablePacket }[] = []
  const dropped: { peer: number; reason: TableCloseReason }[] = []
  const sent: { peer: number; data: Uint8Array<ArrayBuffer> }[] = []
  let cleared = 0
  const room = new OwnedLobby(
    saved.lobby,
    {
      drop: (peer, reason) => {
        dropped.push({ peer, reason })
      },
      send: (peer, data) => {
        sent.push({ peer, data })
        return true
      },
    },
    {
      event: (event) => {
        events.push(event)
      },
      packet: (seat, packet) => {
        packets.push({ seat, packet })
      },
      save: () => storeHost(saved),
      forgetGame: () => {
        cleared++
      },
    },
  )
  room.ready()
  return {
    room,
    events,
    packets,
    dropped,
    sent,
    host: () => events.filter((e) => e.type === 'table').at(-1)!.table,
    guest: (route: number) =>
      TableStateSchema.parse(readLobby(sent.filter((p) => p.peer === route).at(-1)!.data)),
    cleared: () => cleared,
    join: (peer: number, credential: string, confirmed = false) => {
      room.joined(peer)
      room.receive(peer, lobbyBytes({ credential, confirmed }))
    },
  }
}

test('the host saves the seat map and deal while guests see no deck lists or return tickets', async () => {
  await createHost(identity, { name: 'Ann', format: 'commander' })
  const first = open()
  const ticket = await guestTicket(identity.code, 2)
  first.join(11, ticket.credential)
  confirmSeat(identity.code, 2, ticket)
  first.room.command({ type: 'deck', deck })
  first.room.receive(11, lobbyBytes({ type: 'deck', deck }))
  first.room.receive(11, lobbyBytes({ type: 'ready', ready: true }))
  const displayed = first.host().groupStart
  first.join(12, 'd'.repeat(32))
  first.room.command({ type: 'start', groupStart: displayed })
  expect(first.host()).toMatchObject({ startChanged: true, stage: 'lobby' })
  first.room.command({ type: 'remove', seat: 3 })
  first.room.command({ type: 'start', groupStart: first.host().groupStart })
  expect(first.events.at(-1)).toMatchObject({
    type: 'deal',
    game: 1,
    players: [
      { seat: 1, deck },
      { seat: 2, deck },
    ],
  })
  first.room.command({ type: 'started', game: 1 })
  expect(first.guest(11)).toMatchObject({ you: 2, game: 1, stage: 'playing' })
  rememberGame(identity.code, 2, first.guest(11))
  expect(savedGuest()).toEqual({
    code: identity.code,
    as: 2,
    seat: 2,
    game: 1,
    format: 'commander',
    host: 'Ann',
  })
  expect(hasSavedTable(identity.code, 2)).toBe(true)
  const other = 'd'.repeat(40)
  const playing = await guestTicket(other, 1)
  confirmSeat(other, 1, playing)
  rememberGame(other, 1, first.guest(11))
  // The guest missed the host ending the game and offering a new lobby seat.
  const fresh = await guestTicket(other, 1, true)
  expect(fresh.confirmed).toBe(false)
  expect(fresh.credential).not.toBe(playing.credential)
  expect(localTableAccess(other, 1)).toBe('return')
  expect(await guestTicket(other, 1)).toEqual(playing)
  confirmSeat(other, 1, fresh)
  rememberGame(other, 1, { ...first.guest(11), stage: 'lobby' })
  expect(await guestTicket(other, 1)).toEqual(fresh)
  expect(localTableAccess(other, 1)).toBe('reinvite')
  expect(localTableAccess(other, 2)).toBe(false)
  rememberGame(identity.code, 2, first.guest(11))
  expect(hasSavedTable(identity.code, 3)).toBe(false)
  expect(hasSavedTable('e'.repeat(40), 2)).toBe(false)
  rememberGame(identity.code, 2, { ...first.guest(11), stage: 'lobby' })
  expect(savedGuest()).toBeUndefined()
  rememberGame(identity.code, 2, first.guest(11))
  forgetSeat(identity.code, 3, ticket)
  expect(savedGuest()?.seat).toBe(2)
  for (const { data } of first.sent) {
    const text = new TextDecoder().decode(data)
    for (const hidden of [ticket.credential, identity.secret, deck.list]) {
      expect(text.includes(hidden)).toBe(false)
    }
  }
  expect(first.room.returningKey(2, 1)).toBeUndefined()
  first.room.left(11)
  expect(first.room.returningKey(2, 2)).toBeUndefined()
  expect(first.room.returningKey(2, 1)).toBe(ticket.credential)
  first.room.resume(14, ticket.credential)
  expect(first.guest(14)).toMatchObject({ you: 2, game: 1, stage: 'playing' })
  expect(first.room.returningKey(2, 1)).toBeUndefined()
  first.room.close(false)
  const next = open()
  expect(next.events.at(-1)).toMatchObject({ type: 'deal', game: 1, resume: true })
  expect(next.host().seats[1]?.connected).toBe(false)
  expect(next.room.returningKey(2, 1)).toBeUndefined()
  const returning = await guestTicket(identity.code, 2)
  expect(returning).toEqual({ ...ticket, confirmed: true })
  next.join(1, returning.credential, true)
  next.join(2, 'e'.repeat(32), true)
  next.join(3, 'f'.repeat(32))
  expect(next.sent).toHaveLength(0)
  next.room.command({ type: 'started', game: 1 })
  expect(next.guest(1)).toMatchObject({ you: 2, game: 1, stage: 'playing' })
  expect(next.dropped).toEqual([
    { peer: 2, reason: 'removed' },
    { peer: 3, reason: 'started' },
  ])
  next.room.command({ type: 'finished', game: 1, winner: 2 })
  expect(next.cleared()).toBe(1)
  expect(loadHost()!.lobby.stage).toBe('lobby')
  expect(next.guest(1).seats[1]?.ready).toBe(false)
  next.room.close(true)
  expect(next.dropped.at(-1)).toEqual({ peer: 1, reason: 'hostLeft' })
})

test('the attached connection owns the seat and async answers stay on that connection', async () => {
  await createHost(identity, { name: 'Ann', format: 'constructed' })
  const { room, guest, join, sent, dropped, packets } = open()
  join(27, 'a'.repeat(32))
  room.receive(27, lobbyBytes({ type: 'remove', seat: 2 }))
  expect(guest(27).you).toBe(2)
  room.receive(27, tablePacketBytes(4, { kind: 'check', id: 9, text: deck.list, importing: true }))
  const { seat, packet } = packets[0]!
  expect(seat).toBe(2)
  if (packet.kind !== 'check') {
    throw new Error('Expected a deck check')
  }
  join(41, 'a'.repeat(32), true)
  expect(dropped).toEqual([{ peer: 27, reason: 'elsewhere' }])
  sent.length = 0
  room.send(2, { kind: 'checked', id: packet.id, result: {} })
  expect(sent).toEqual([])
  room.receive(27, tablePacketBytes(2, { kind: 'frame', game: 1, bytes: new Uint8Array([4]) }))
  expect(packets).toHaveLength(1)
  room.receive(41, tablePacketBytes(1, { kind: 'check', id: 9, text: deck.list, importing: true }))
  const current = packets[1]!.packet
  if (current.kind !== 'check') {
    throw new Error('Expected another deck check')
  }
  room.send(2, { kind: 'checked', id: current.id, result: {} })
  expect(sent[0]?.peer).toBe(41)
  expect(readTablePacket(sent[0]!.data.buffer).packet).toMatchObject({ kind: 'checked', id: 9 })
  room.close(false)
})

test('one host save, independent seats per table and browser alias', async () => {
  const settings = { name: 'Ana', format: 'draft' } as const
  const other = { ...identity, code: 'f'.repeat(40) }
  await createHost(identity, settings)
  expect(await createHost(other, settings)).toEqual({ problem: 'busy', code: identity.code })
  const ticket = await guestTicket(identity.code, 2)
  expect((await guestTicket(identity.code, 3)).credential).not.toBe(ticket.credential)
  expect((await guestTicket(other.code, 2)).credential).not.toBe(ticket.credential)
  const { room, join, host } = open()
  join(2, ticket.credential)
  room.command({ type: 'computer', seat: 3, deck })
  expect(host().seats[2]?.kind).toBe('closed')
  room.command({ type: 'deck', deck })
  room.receive(2, lobbyBytes({ type: 'deck', deck }))
  room.receive(2, lobbyBytes({ type: 'ready', ready: true }))
  room.command({ type: 'start' })
  room.command({ type: 'started', game: 1 })
  room.close(false)
  const restored = open()
  expect(restored.events.filter((e) => e.type === 'deal')).toHaveLength(1)
  restored.join(1, ticket.credential, true)
  restored.room.command({ type: 'stop', game: 1 })
  expect(restored.guest(1)).toMatchObject({ stage: 'lobby', you: 2, last: { how: 'stopped' } })
  expect(restored.cleared()).toBe(1)
  restored.room.close(true)
  forgetSeat(identity.code, 2, ticket)
  expect((await guestTicket(identity.code, 2)).credential).not.toBe(ticket.credential)
  forgetHost(other.code)
  expect(ownedHostCode()).toBe(identity.code)
  forgetHost(identity.code)
  expect(ownedHostCode()).toBeUndefined()
})

test('nearby is a choice on this host page and only a seated lobby guest can connect', async () => {
  await createHost(identity, { name: 'Ann', format: 'constructed' })
  const { room, join, sent } = open()
  const ticket = 'c'.repeat(32)
  join(5, ticket)
  expect(room.canConnect(5)).toBe(false)
  expect(readLobby(sent.at(-1)!.data)).not.toHaveProperty('nearby')
  room.allowNearby()
  expect(readLobby(sent.at(-1)!.data)).toMatchObject({ nearby: true })
  expect(room.canConnect(5)).toBe(true)
  room.joined(6)
  expect(room.canConnect(6)).toBe(false)
  room.receive(6, lobbyBytes({ credential: ticket, confirmed: true }))
  expect(room.canConnect(5)).toBe(false)
  expect(room.canConnect(6)).toBe(true)
  room.command({ type: 'deck', deck })
  room.receive(6, lobbyBytes({ type: 'deck', deck }))
  room.receive(6, lobbyBytes({ type: 'ready', ready: true }))
  room.command({ type: 'start' })
  expect(room.canConnect(6)).toBe(false)
  room.command({ type: 'failed', game: 1, player: null })
  expect(room.canConnect(6)).toBe(true)
  room.close(false)
  const reopened = open()
  reopened.join(7, ticket, true)
  expect(reopened.room.canConnect(7)).toBe(false)
  reopened.room.close(false)
})

test('a fresh invite replaces a lobby ticket only after admission and cannot take a host seat', async () => {
  const first = await guestTicket(identity.code, 1)
  const ticket = await guestTicket(identity.code, 1, true)
  expect(ticket.confirmed).toBe(false)
  expect(ticket.credential).not.toBe(first.credential)
  confirmSeat(identity.code, 1, ticket)
  const replacement = await guestTicket(identity.code, 1, true)
  expect(replacement.confirmed).toBe(false)
  expect(replacement.credential).not.toBe(ticket.credential)
  expect(await guestTicket(identity.code, 1)).toEqual(ticket)
  confirmSeat(identity.code, 1, replacement)
  expect(await guestTicket(identity.code, 1)).toEqual(replacement)
  await createHost(identity, { name: 'Ann', format: 'commander' })
  expect(await guestTicket(identity.code, 2, true).catch(() => undefined)).toBeUndefined()
})

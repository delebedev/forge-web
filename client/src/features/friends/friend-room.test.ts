import { afterEach, beforeEach, expect, test } from 'bun:test'
import { FRIEND_HOST_CLOSE } from '@contract/wire-schemas'
import { FriendRoom } from './friend-room'

/** The page's half of the relay socket: what it closes with is what the relay logs. */
class RecordedSocket {
  static readonly OPEN = 1
  static opened: RecordedSocket[] = []
  readyState = RecordedSocket.OPEN
  binaryType = ''
  closes: [number?, string?][] = []
  constructor() {
    RecordedSocket.opened.push(this)
  }
  send() {}
  close(code?: number, reason?: string) {
    this.closes.push([code, reason])
  }
}

const globals = ['location', 'window', 'fetch', 'WebSocket'] as const
let previous: (PropertyDescriptor | undefined)[] = []

beforeEach(() => {
  previous = globals.map((key) => Object.getOwnPropertyDescriptor(globalThis, key))
  const values = {
    location: new URL('https://forge.test/play/friends'),
    window: globalThis,
    fetch: () =>
      Promise.resolve(Response.json({ code: 'a'.repeat(32), expiresAt: Date.now() + 60_000 })),
    WebSocket: RecordedSocket,
  }
  for (const key of globals) {
    Object.defineProperty(globalThis, key, { configurable: true, value: values[key] })
  }
  RecordedSocket.opened = []
})

afterEach(() => {
  globals.forEach((key, index) => {
    const descriptor = previous[index]
    if (descriptor) {
      Object.defineProperty(globalThis, key, descriptor)
    } else {
      Reflect.deleteProperty(globalThis, key)
    }
  })
})

async function hostedRoom() {
  const room = new FriendRoom(true)
  room.open()
  await room.host('constructed', { name: 'Mountains', list: '60 Mountain' })
  expect(room.snapshot().invite).toBeDefined()
  return { room, socket: RecordedSocket.opened[0]! }
}

test('a host who leaves before the first game tells the relay it left from the lobby', async () => {
  const { room, socket } = await hostedRoom()
  room.leave()
  expect(room.snapshot()).toMatchObject({ phase: 'closed', reason: 'left' })
  // The page unmounts after leaving; the relay hears one close, from before the table closed.
  room.dispose()
  expect(socket.closes).toEqual([[FRIEND_HOST_CLOSE, 'lobby left 0']])
})

test('a host whose page goes away tells the relay the page closed', async () => {
  const { room, socket } = await hostedRoom()
  room.dispose()
  expect(socket.closes).toEqual([[FRIEND_HOST_CLOSE, 'lobby close 0']])
})

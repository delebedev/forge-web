import { afterEach, beforeEach, expect, jest, mock, spyOn, test } from 'bun:test'
import { LOBBY_GRACE_MS } from '@contract/table-wire'
import { PodRoom } from '@features/pod/pod-room'
import { ForwardLink } from './forward-link'
import { TableLink } from './table-link'

const globals = ['document', 'location', 'WebSocket'] as const
let previous: (PropertyDescriptor | undefined)[]
let page: EventTarget & { visibilityState: string }
let sockets: Socket[]

class Socket {
  static readonly OPEN = 1
  readyState = Socket.OPEN
  sent: string[] = []
  onmessage?: (event: { data: string }) => void
  onclose?: (event: { code: number; reason?: string }) => void
  constructor() {
    sockets.push(this)
  }
  send(data: string) {
    this.sent.push(data)
  }
  close() {}
}

beforeEach(() => {
  jest.useFakeTimers()
  sockets = []
  page = Object.assign(new EventTarget(), { visibilityState: 'visible' })
  previous = globals.map((key) => Object.getOwnPropertyDescriptor(globalThis, key))
  const values = {
    document: page,
    location: new URL('https://forge.test/play/table'),
    WebSocket: Socket,
  }
  for (const key of globals) {
    Object.defineProperty(globalThis, key, { configurable: true, value: values[key] })
  }
})

afterEach(() => {
  jest.useRealTimers()
  globals.forEach((key, index) => {
    const descriptor = previous[index]
    if (descriptor) {
      Object.defineProperty(globalThis, key, descriptor)
    } else {
      Reflect.deleteProperty(globalThis, key)
    }
  })
})

function show(visibilityState: 'visible' | 'hidden') {
  page.visibilityState = visibilityState
  page.dispatchEvent(new Event('visibilitychange'))
}

function openTable() {
  const over = mock((_reason: string) => {})
  const nothing = () => {}
  const link = new TableLink('code', 0, () => 0, {
    event: nothing,
    packet: nothing,
    retrying: nothing,
    over,
  })
  link.open()
  const table = {
    format: 'constructed',
    stage: 'lobby',
    game: 0,
    you: 1,
    seats: [1, 2, 3, 4].map((seat) => ({
      seat,
      kind: seat === 1 ? 'person' : 'closed',
      name: seat === 1 ? 'Ana' : null,
      host: seat === 1,
      deck: null,
      ready: false,
      connected: seat === 1,
      link: 1,
      left: false,
      player: null,
    })),
    last: null,
  }
  return {
    answer: JSON.stringify({ type: 'table', table }),
    lost: () => over.mock.calls.some(([reason]) => reason === 'lost'),
    close: () => link.close(),
  }
}

function openPod() {
  const room = new PodRoom('code', undefined, () => new Socket() as unknown as WebSocket)
  room.open()
  const state = {
    revision: 1,
    you: 0,
    host: 0,
    people: [
      {
        seat: 0,
        name: 'Ana',
        connected: true,
        waiting: false,
        ready: false,
        playing: false,
        challenging: null,
      },
    ],
    packSets: null,
    view: null,
    submitted: false,
    deck: null,
    duel: null,
    recovery: null,
  }
  return {
    answer: JSON.stringify(state),
    lost: () => room.snapshot().end === 'lost',
    close: () => room.dispose(),
  }
}

const rooms = [
  ['table', openTable],
  ['pod', openPod],
] as const

test.each(rooms)('a %s page keeps trying for longer than its host is waited for', (_, open) => {
  const room = open()
  sockets.at(-1)!.onmessage!({ data: room.answer })
  let waited = 0
  while (!room.lost() && waited < 2 * LOBBY_GRACE_MS) {
    const tried = sockets.length
    sockets.at(-1)!.onclose!({ code: 1006 })
    while (!room.lost() && sockets.length === tried) {
      jest.advanceTimersByTime(100)
      waited += 100
    }
  }
  expect(room.lost()).toBe(true)
  expect(waited).toBeGreaterThan(LOBBY_GRACE_MS)
  room.close()
})

test.each(rooms)('a %s page asleep for an hour still tries when it wakes', (_, open) => {
  const room = open()
  sockets[0]!.onmessage!({ data: room.answer })
  sockets[0]!.onclose!({ code: 1006 })
  const woke = Date.now() + 3_600_000
  using _clock = spyOn(Date, 'now').mockImplementation(() => woke)
  jest.advanceTimersByTime(2000)
  expect(sockets).toHaveLength(2)
  sockets[1]!.onclose!({ code: 1006 })
  jest.advanceTimersByTime(2000)
  expect(sockets).toHaveLength(3)
  expect(room.lost()).toBe(false)
  room.close()
})

test.each(rooms)(
  'a %s page back in view replaces a connection that no longer answers',
  (_, open) => {
    const room = open()
    const first = sockets[0]!
    first.onmessage!({ data: room.answer })

    show('hidden')
    expect(first.sent).toEqual([])
    show('visible')
    expect(first.sent).toHaveLength(1)
    first.onmessage!({ data: room.answer })
    jest.advanceTimersByTime(60_000)
    expect(sockets).toHaveLength(1)

    show('hidden')
    show('visible')
    jest.advanceTimersByTime(15_000)
    expect(sockets).toHaveLength(2)
    sockets[1]!.onmessage!({ data: room.answer })
    jest.advanceTimersByTime(60_000)
    expect(sockets).toHaveLength(2)

    room.close()
    show('visible')
    expect(sockets[1]!.sent).toEqual([])
  },
)

test('a guest waits for an absent host, without blaming their network when retries run out', () => {
  const nothing = () => {}
  const retrying = mock((_hostUnavailable?: boolean) => {})
  const over = mock((_reason: string) => {})
  const link = new ForwardLink('a'.repeat(40), undefined, {
    ready: nothing,
    joined: nothing,
    left: nothing,
    packet: nothing,
    retrying,
    over,
  })
  link.open()
  try {
    sockets.at(-1)!.onclose!({ code: 1013, reason: 'Relay backpressure' })
    expect(retrying).toHaveBeenLastCalledWith(false)
    jest.advanceTimersByTime(3000)
    sockets.at(-1)!.onclose!({ code: 1013, reason: 'Host unavailable' })
    expect(retrying).toHaveBeenLastCalledWith(true)
    expect(over).not.toHaveBeenCalled()
    for (let i = 0; i < 300 && !over.mock.calls.length; i++) {
      jest.advanceTimersByTime(3000)
      sockets.at(-1)!.onclose!({ code: 1013, reason: 'Host unavailable' })
    }
    expect(over).toHaveBeenCalledWith('hostUnavailable')
  } finally {
    link.close()
  }
})

import { expect, mock, spyOn, test } from 'bun:test'
import type { PodCommand, PodState } from '@contract/pod-wire'
import { PodHost } from './pod-host'
import { createPod, PodRoom } from './pod-room'

test('only an accepted new draft pod counts, even when tracking fails', async () => {
  const track = mock<NonNullable<Window['umami']>['track']>(() =>
    Promise.reject(new Error('Offline')),
  )
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { umami: { track } } })
  const code = 'a'.repeat(32)
  const fetchStub = spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(Response.json({ code }, { status: 201 }))
    .mockResolvedValueOnce(Response.json({ code }, { status: 409 }))
    .mockResolvedValueOnce(Response.json({ code: 'invalid' }, { status: 201 }))
  try {
    expect(await createPod('Ann')).toEqual({ code })
    expect(await createPod('Ann')).toEqual({ code, problem: 'busy' })
    expect(await createPod('Ann')).toEqual({ problem: 'unavailable' })
    expect(track.mock.calls).toEqual([['table-created', { kind: 'pod' }]])
  } finally {
    fetchStub.mockRestore()
    if (previous) {
      Object.defineProperty(globalThis, 'window', previous)
    } else {
      Reflect.deleteProperty(globalThis, 'window')
    }
  }
})

function relay() {
  const sent: PodCommand[] = []
  const socket = {
    readyState: WebSocket.OPEN,
    send(data: string) {
      sent.push(JSON.parse(data))
    },
    close: mock(() => {}),
    onmessage: (_event: { data: string }) => {},
    onclose: (_event: { code: number }) => {},
  }
  return {
    connect: () => socket as unknown as WebSocket,
    say: (state: PodState) => socket.onmessage({ data: JSON.stringify(state) }),
    drop: () => socket.onclose({ code: 1006 }),
    sent,
  }
}

const seats = [0, 7]
const views = seats.map((seat) => ({
  seat,
  round: 0,
  pick: 0,
  turn: 0,
  packId: seat,
  pack: ['Forest'],
  pool: [],
  sidePicks: [],
  complete: false,
}))

function opening(): PodState {
  return {
    revision: 1,
    you: 0,
    host: 0,
    people: seats.map((seat) => ({
      seat,
      name: 'Seat ' + seat,
      connected: true,
      waiting: false,
      ready: false,
      playing: false,
      challenging: null,
    })),
    packSets: null,
    view: null,
    submitted: false,
    deck: null,
    duel: null,
    recovery: null,
  }
}

function roomFor(wire: ReturnType<typeof relay>) {
  const engine = {
    releaseId: 'release',
    catalogVersion: async () => 'catalog',
    limited: mock(async () => views),
    dispose: mock(() => {}),
  }
  const host = new PodHost(() => engine)
  const work = [spyOn(host, 'open'), spyOn(host, 'advance')]
  const room = new PodRoom('pod', host, wire.connect)
  room.open()
  /** Waits for the host's proposals, which hash on another thread, and for the room to act on them. */
  const settle = async () => {
    await Promise.allSettled(work.flatMap(({ mock }) => mock.results.map(({ value }) => value)))
    await new Promise<void>((resolve) => setImmediate(resolve))
  }
  return { room, engine, settle }
}

test('only the relay echo publishes a choice and the next arrival gets its own commit', async () => {
  const wire = relay()
  const { room, engine, settle } = roomFor(wire)
  const lobby = opening()
  wire.say(lobby)
  room.start(['FDN', 'FDN', 'FDN'])
  await settle()
  expect(room.snapshot().state?.view).toBeNull()
  const start = wire.sent[0]
  if (start?.type !== 'commit') {
    throw new Error('Expected opening commit')
  }
  const { checkpoint } = start
  const state = { ...lobby, revision: 2, view: views[0]!, packSets: checkpoint.packSets }
  const pending = seats.map((seat) => ({
    seat,
    turn: 0,
    packId: seat,
    slot: 0,
    card: 'Forest',
    sideboard: false,
  }))
  wire.say({ ...state, recovery: { checkpoint, pending: pending.slice(0, 1) } })
  wire.say({ ...state, recovery: { checkpoint, pending } })
  await settle()
  expect(engine.limited).toHaveBeenCalledTimes(2)
  expect(wire.sent[1]).toMatchObject({ revision: 2, checkpoint: { picks: pending.slice(0, 1) } })
  wire.say({
    ...state,
    revision: 3,
    recovery: {
      checkpoint: { ...checkpoint, picks: pending.slice(0, 1) },
      pending: pending.slice(1),
    },
  })
  await settle()
  expect(wire.sent[2]).toMatchObject({ revision: 3, checkpoint: { picks: pending } })
  room.dispose()
})

test('a replaced connection cannot commit work after the host drops', async () => {
  const wire = relay()
  const { room, settle } = roomFor(wire)
  wire.say(opening())
  room.start(['FDN', 'FDN', 'FDN'])
  wire.drop()
  await settle()
  expect(wire.sent).toEqual([])
  expect(room.snapshot().connected).toBe(false)
  room.dispose()
})

test('a host with a different engine ends a pending draft instead of offering a retry', async () => {
  const wire = relay()
  const { room, settle } = roomFor(wire)
  const lobby = opening()
  wire.say({
    ...lobby,
    view: views[0]!,
    recovery: {
      checkpoint: {
        releaseId: 'earlier',
        catalogVersion: 'catalog',
        packSets: ['FDN', 'FDN', 'FDN'],
        seed: 27,
        humans: seats,
        picks: [],
      },
      pending: [{ seat: 7, turn: 0, packId: 7, slot: 0, card: 'Forest', sideboard: false }],
    },
  })
  await settle()
  expect(wire.sent).toEqual([{ type: 'close', incompatible: true }])
  room.dispose()
})

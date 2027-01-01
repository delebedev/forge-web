import { afterEach, beforeEach, expect, jest, spyOn, test } from 'bun:test'
import {
  TABLE_CLOSE,
  type TableCommand,
  type TableDeck,
  type TableSeat,
  type TableState,
} from '@contract/table-wire'
import { decodeMessage } from '@engine/wire/gre-proto'
import { ClientMessageType, PlayerStatus } from '@engine/generated/gre'
import { RemoteMatchSource } from '@engine/runtime/remote-match-source'
import { greStore } from '@engine/runtime/gre-store'
import { retryCardMeta } from '@engine/runtime/gre-card-meta'
import * as reporting from '@engine/runtime/game-health'
import type { TableTraceMessage } from '@contract/game-health'
import { liveMatchMarkers } from '@engine/runtime/browser-match-marker'
import { attemptVisibility } from '@engine/runtime/page-visibility'
import { fullGameState } from '@engine/testing/gre-test-frames'
import * as analytics from '@shared/observability/analytics'
import { featureGates } from '@shared/release/feature-gates'
import { BrowserDeckRejected } from '@engine/worker/browser-engine'
import { HostJournal } from '@engine/worker/host-journal'
import { localStore, sessionStore } from '@shared/browser-storage'
import { createLobby } from '@contract/table-lobby'
import { loadHost, storeHost } from './owned-save'
import { OwnedLink } from './owned-link'
import { TableHost, type HostEngine } from './table-host'
import { HostRestoreTrace } from './host-restore-trace'
import { readTablePacket, tablePacketBytes, type TablePacket } from './table-link'
import { TableRoom } from './table-room'
import { BROWSER_MATCH_ID, UUID_PATTERN } from '../../../../server/replays/journal'

class RelaySocket {
  static readonly OPEN = 1
  static opened: RelaySocket[] = []
  readyState = RelaySocket.OPEN
  binaryType = ''
  onmessage?: (event: { data: unknown }) => void
  onclose?: (event: { code: number }) => void
  commands: TableCommand[] = []
  packets: { seat: number; packet: TablePacket }[] = []
  readonly url: URL
  constructor(url: URL) {
    this.url = new URL(url)
    RelaySocket.opened.push(this)
  }
  send(data: string | Uint8Array<ArrayBuffer>) {
    if (typeof data === 'string') {
      this.commands.push(JSON.parse(data) as TableCommand)
    } else {
      this.packets.push(readTablePacket(data.buffer))
    }
  }
  close() {}
  say(event: unknown) {
    this.onmessage?.({ data: JSON.stringify(event) })
  }
  pass(seat: number, packet: TablePacket) {
    this.onmessage?.({ data: tablePacketBytes(seat, packet).buffer })
  }
  drop(code = 1006) {
    this.onclose?.({ code })
  }
}

/** Records what the engine is asked, in order, and hands the test the guests' frame sink. */
class FakeEngine implements HostEngine {
  calls: string[] = []
  received: { player: number; bytes: Uint8Array }[] = []
  frame: (player: number, bytes: Uint8Array) => void = () => undefined
  people: number[] = []
  decks: string[] = []
  seed = 0
  releaseId = 'engine-build'
  refuse?: Error
  failCatalog = false
  /** Work the engine has not finished; a test settles it. */
  detaching = Promise.resolve()
  receiving = Promise.resolve()
  checkDecklist = () => Promise.resolve({ ok: true }) as never
  fetchCardMeta = () => Promise.resolve(new Map())
  dispose = () => undefined
  createFriendMatch: HostEngine['createFriendMatch'] = (
    decks,
    people,
    seed,
    _type,
    frame,
    matchId = '',
  ) => {
    if (this.refuse) {
      return Promise.reject(this.refuse)
    }
    this.people = people
    this.decks = decks
    this.seed = seed
    this.frame = frame
    return Promise.resolve({
      matchId,
      source: new RemoteMatchSource(() => undefined) as never,
      guestCardMeta: (player, ids) => {
        this.calls.push('catalog ' + player + ' ' + ids.join(','))
        return this.failCatalog
          ? Promise.reject(new Error('Lookup timed out'))
          : Promise.resolve(new Map())
      },
      receiveGuest: (player, bytes) => {
        this.calls.push(`receive ${player}`)
        this.received.push({ player, bytes })
        return this.receiving
      },
      detachGuest: (player) => {
        this.calls.push(`detach ${player}`)
        return this.detaching
      },
    })
  }
}

const deck = (seat: number): TableDeck => ({ name: 'Goblins', list: `deck of seat ${seat}` })
const person = (seat: number, patch: Partial<TableSeat> = {}): TableSeat => ({
  seat,
  kind: 'person',
  name: ['Ann', 'Ben', 'Cat', 'Dan'][seat - 1]!,
  host: seat === 1,
  deck: 'Goblins',
  ready: true,
  connected: true,
  link: 1,
  left: false,
  player: null,
  ...patch,
})
const closed = (seat: number): TableSeat =>
  person(seat, { kind: 'closed', name: null, deck: null, ready: false, connected: false })
const table = (you: number, patch: Partial<TableState> = {}): TableState => ({
  format: 'commander',
  stage: 'lobby',
  game: 0,
  you,
  seats: [person(1), closed(2), person(3), person(4)],
  last: null,
  ...patch,
})
/** Seat 2 is closed, so seats 3 and 4 are players 2 and 3. */
const playing = (you: number, third: Partial<TableSeat> = {}): TableState =>
  table(you, {
    stage: 'playing',
    game: 1,
    seats: [
      person(1, { player: 1 }),
      closed(2),
      person(3, { player: 2, ...third }),
      person(4, { player: 3 }),
    ],
  })
const settle = () => new Promise((resolve) => setTimeout(resolve, 5))

const globals = ['location', 'window', 'WebSocket'] as const
let previous: (PropertyDescriptor | undefined)[] = []
beforeEach(() => {
  previous = globals.map((key) => Object.getOwnPropertyDescriptor(globalThis, key))
  const values = {
    location: new URL('https://forge.test/play/table'),
    window: globalThis,
    WebSocket: RelaySocket,
  }
  for (const key of globals) {
    Object.defineProperty(globalThis, key, {
      configurable: true,
      writable: true,
      value: values[key],
    })
  }
  RelaySocket.opened = []
})
let room: TableRoom | undefined
afterEach(() => {
  room?.dispose()
  greStore.clearSession()
  globals.forEach((key, index) => {
    const descriptor = previous[index]
    if (descriptor) {
      Object.defineProperty(globalThis, key, descriptor)
    } else {
      Reflect.deleteProperty(globalThis, key)
    }
  })
})

async function hosting(
  engine = new FakeEngine(),
  state = playing(1),
  onMake: (crashed: () => void) => void = () => undefined,
) {
  room = new TableRoom('a'.repeat(32), 1, (crashed) => {
    onMake(crashed)
    return engine
  })
  room.open()
  const socket = RelaySocket.opened[0]!
  socket.say({ type: 'table', table: table(1) })
  socket.say({ type: 'table', table: { ...state, stage: 'starting' } })
  socket.say({
    type: 'deal',
    game: 1,
    format: 'commander',
    players: state.seats.flatMap(({ seat, kind, player }) =>
      player ? [{ seat, person: kind === 'person', deck: deck(seat) }] : [],
    ),
  })
  await settle()
  return { room, socket, engine }
}
const to = (socket: RelaySocket, seat: number) =>
  socket.packets.filter((sent) => sent.seat === seat).map(({ packet }) => packet)

test('start sends the Commander group the host saw with the command', () => {
  room = new TableRoom('a'.repeat(32))
  room.open()
  const socket = RelaySocket.opened[0]!
  socket.say({ type: 'table', table: table(1, { groupStart: 'b'.repeat(32) }) })
  const seen = room.snapshot().table?.groupStart
  expect(seen).toBe('b'.repeat(32))
  socket.say({ type: 'table', table: table(1, { groupStart: 'c'.repeat(32) }) })
  room.start(seen)
  expect(socket.commands.at(-1)).toEqual({ type: 'start', groupStart: 'b'.repeat(32) })

  socket.say({ type: 'table', table: table(1) })
  room.start()
  expect(socket.commands.at(-1)).toEqual({ type: 'start' })
})

test('the host deals to the seats people hold and invites each as their own player', async () => {
  const { room, socket, engine } = await hosting()
  expect(engine.people).toEqual([1, 2, 3])
  expect(engine.decks).toEqual(['deck of seat 1', 'deck of seat 3', 'deck of seat 4'])
  expect(socket.commands).toContainEqual({ type: 'started', game: 1 })
  expect(room.snapshot().screen).toBe('game')
  expect(to(socket, 3)).toMatchObject([{ kind: 'play', game: 1, player: 2 }])
  expect(to(socket, 4)).toMatchObject([{ kind: 'play', game: 1, player: 3 }])

  engine.frame(2, new Uint8Array([7]))
  expect(to(socket, 3)[1]).toEqual({ kind: 'frame', game: 1, bytes: new Uint8Array([7]) })
  expect(to(socket, 4)).toHaveLength(1)

  socket.pass(4, { kind: 'frame', game: 1, bytes: new Uint8Array([9]) })
  socket.pass(4, { kind: 'frame', game: 2, bytes: new Uint8Array([9]) })
  await settle()
  expect(engine.calls).toEqual(['receive 3'])
})

test.each([
  ['host', 'pagehide'],
  ['host', 'left'],
  ['guest', 'left'],
  ['pod guest', 'pagehide'],
  ['2HG guest', 'pagehide'],
] as const)('%s sends hidden and %s exits but does not save a solo resume', async (who, via) => {
  const events = spyOn(analytics, 'trackBrowserLifecycle').mockImplementation(() => {})
  let hide: (() => void) | undefined
  const onHidden = spyOn(attemptVisibility, 'onHidden').mockImplementation((listener) => {
    hide = listener
    return () => {
      hide = undefined
    }
  })
  Object.defineProperty(greStore, 'isBrowserBoardReady', { configurable: true, get: () => true })
  const info = spyOn(greStore, 'matchExitState').mockReturnValue({
    turn: 6,
    waitingOn: 'opponent',
    idleMs: 8_000,
    prompt: 'none',
    hadFirstAction: false,
  })
  const format = who === 'pod guest' ? 'draft' : who === '2HG guest' ? 'commander-2hg' : 'commander'
  const gameType = format === 'commander-2hg' ? 'commander' : format
  const role = who === 'host' ? 'host' : 'guest'
  let attempt: string | undefined
  try {
    if (who === 'host') {
      await hosting()
    } else {
      room =
        who === 'pod guest'
          ? TableRoom.forPod('b'.repeat(32), 'draft-test-page')
          : new TableRoom('b'.repeat(32), 2)
      room.open()
      const socket = RelaySocket.opened[0]!
      const state = { ...playing(3), format }
      if (format === 'draft') {
        state.seats[3] = closed(4)
      }
      socket.say({ type: 'table', table: state })
      socket.pass(1, { kind: 'play', game: 1, player: 2, format, matchId: 'match' })
    }
    const match = greStore.currentMatchId
    const marker = liveMatchMarkers.read().find(({ matchId }) => matchId === match)
    attempt = marker?.attemptId
    expect(marker).toMatchObject({
      gameType,
      format,
      tableRole: role,
      tableSize: format === 'draft' ? 2 : 3,
      note: { turn: 6, waitingOn: 'opponent' },
    })
    expect(sessionStore.getItem('forge:gre:lastMatchConfig')).toBeNull()

    hide?.()
    expect(events).toHaveBeenCalledWith(
      'page-exit',
      expect.objectContaining({ tableRole: role, gameType, format }),
      expect.objectContaining({ via: 'hidden', turn: 6, idleMs: 8_000 }),
    )
    const saved = () => liveMatchMarkers.read().find(({ attemptId }) => attemptId === attempt)
    if (via === 'left') {
      room!.leave()
      expect(events).toHaveBeenCalledWith(
        'left',
        expect.objectContaining({ tableRole: role }),
        expect.objectContaining({ turn: 6 }),
      )
      expect(saved()).toBeUndefined()
    } else {
      room!.dispose(true)
      expect(events).toHaveBeenCalledWith(
        'page-exit',
        expect.objectContaining({ tableRole: role, gameType, format }),
        expect.objectContaining({ via: 'pagehide', turn: 6, idleMs: 8_000 }),
      )
      expect(saved()).toMatchObject({ gone: true, note: { turn: 6 } })
    }
  } finally {
    if (attempt) {
      localStore.removeItem(`forge:gre:liveMatches:${attempt}`)
    }
    info.mockRestore()
    Reflect.deleteProperty(greStore, 'isBrowserBoardReady')
    onHidden.mockRestore()
    events.mockRestore()
  }
})

test("the host records the whole table's game without a name, and the guests' answers in order", async () => {
  const { socket, engine } = await hosting(
    new FakeEngine(),
    playing(1, { kind: 'computer', name: 'Krenko' }),
  )
  await greStore.concede()
  socket.pass(4, { kind: 'frame', game: 1, bytes: new Uint8Array([2]) })
  await settle()
  await greStore.concede()
  const journal = greStore.browserReplaySnapshot()!
  expect(journal.context).toMatchObject({
    matchId: expect.stringMatching(BROWSER_MATCH_ID),
    attemptId: expect.stringMatching(UUID_PATTERN),
    gameType: 'commander',
    seed: engine.seed,
    seat1Deck: 'deck of seat 1',
    seat2Deck: 'deck of seat 3',
    additionalAiDecks: ['deck of seat 4'],
    people: [1, 3],
    engineBuild: 'engine-build',
  })
  expect(
    journal
      .events!.filter(({ direction }) => direction === 'inbound')
      .map(({ seatId, message }) => [seatId, (message as { payload: string }).payload])
      .slice(-3),
  ).toEqual([
    [1, expect.any(String)],
    [3, 'Ag=='],
    [1, expect.any(String)],
  ])
  expect(JSON.stringify(journal)).not.toMatch(/Ann|Krenko|Dan/)
})

test('the host scopes a catalog request to the guest player even when the seat differs', async () => {
  const { socket, engine } = await hosting()
  socket.pass(3, { kind: 'catalog', id: 1, ids: [250_000_032] })
  await settle()
  expect(engine.calls).toEqual(['catalog 2 250000032'])
  expect(to(socket, 3).at(-1)).toEqual({ kind: 'cards', id: 1, cards: {} })
})

test('a failed guest lookup still returns a reply so the request can be retired', async () => {
  const { socket, engine } = await hosting()
  engine.failCatalog = true
  socket.pass(3, { kind: 'catalog', id: 1, ids: [250_000_032] })
  await settle()
  expect(to(socket, 3).at(-1)).toEqual({ kind: 'cards', id: 1, cards: {}, unavailable: true })
  engine.failCatalog = false
  socket.pass(3, { kind: 'catalog', id: 2, ids: [250_000_032] })
  await settle()
  expect(to(socket, 3).at(-1)).toEqual({ kind: 'cards', id: 2, cards: {} })
})

test('the guest keeps successful catalog pages and marks only the unavailable IDs for retry', async () => {
  const connected = spyOn(greStore, 'connectSource')
  jest.useFakeTimers()
  try {
    room = new TableRoom('g'.repeat(32))
    room.open()
    const socket = RelaySocket.opened[0]!
    socket.say({ type: 'table', table: playing(3) })
    socket.pass(1, {
      kind: 'play',
      game: 1,
      player: 2,
      format: 'commander',
      matchId: 'browser-game',
    })
    const { fetchCardMeta } = connected.mock.calls[0]![1]
    const ids = Array.from({ length: 81 }, (_, index) => 250_000_032 + index)
    const shown: Map<number, unknown>[] = []
    const partial = retryCardMeta(
      fetchCardMeta,
      ids,
      () => true,
      (cards) => shown.push(cards),
    )
    const first = socket.packets.at(-1)!.packet
    expect(first.kind).toBe('catalog')
    if (first.kind !== 'catalog') {
      throw new Error('No catalog request')
    }
    socket.pass(1, { kind: 'cards', id: first.id, cards: { [ids[0]!]: { name: 'First card' } } })
    await Promise.resolve()
    const missing = socket.packets.at(-1)!.packet
    if (missing.kind !== 'catalog') {
      throw new Error('No second catalog request')
    }
    expect(missing.ids).toEqual(ids.slice(80))
    socket.pass(1, { kind: 'cards', id: missing.id, cards: {}, unavailable: true })
    for (let turn = 0; turn < 6; turn++) {
      await Promise.resolve()
    }
    expect(shown[0]?.get(ids[0]!)).toMatchObject({ name: 'First card' })

    jest.advanceTimersByTime(1_000)
    await Promise.resolve()
    const last = socket.packets.at(-1)!.packet
    if (last.kind !== 'catalog') {
      throw new Error('No catalog request')
    }
    expect(last.id).not.toBe(missing.id)
    expect(last.ids).toEqual(ids.slice(80))
    socket.pass(1, { kind: 'cards', id: last.id, cards: { [ids[80]!]: { name: 'Last card' } } })
    await partial
    expect(shown).toHaveLength(2)
    expect(shown[1]?.get(ids[80]!)).toMatchObject({ name: 'Last card' })
  } finally {
    jest.useRealTimers()
    connected.mockRestore()
  }
})

test('the host confirms only current attached answers, before engine work', async () => {
  const { socket, engine } = await hosting()
  const bytes = new Uint8Array([7])
  socket.pass(3, { kind: 'frame', game: 2, answer: 1, bytes })
  expect(engine.received).toEqual([])
  expect(to(socket, 3).map(({ kind }) => kind)).toEqual(['play'])

  const send = socket.send.bind(socket)
  const checked = spyOn(socket, 'send').mockImplementation((data) => {
    expect(engine.received).toEqual([])
    send(data)
  })
  try {
    socket.pass(3, { kind: 'frame', game: 1, answer: 2, bytes })
    expect(to(socket, 3).at(-1)).toEqual({ kind: 'receipt', game: 1, answer: 2 })
    expect(engine.received).toEqual([{ player: 2, bytes }])
  } finally {
    checked.mockRestore()
  }
  socket.pass(3, { kind: 'frame', game: 1, bytes })
  expect(to(socket, 3).filter(({ kind }) => kind === 'receipt')).toHaveLength(1)
  expect(engine.received).toHaveLength(2)
})

test('a guest records nothing', async () => {
  room = new TableRoom('g'.repeat(32))
  room.open()
  const socket = RelaySocket.opened[0]!
  socket.say({ type: 'table', table: playing(3) })
  socket.pass(1, { kind: 'play', game: 1, player: 2, format: 'commander', matchId: 'browser-game' })
  await settle()
  expect(greStore.snapshot().currentMatchId).toBe('browser-game')
  expect(greStore.browserReplaySnapshot()).toBeNull()
})

test('a guest on a new connection is detached before being invited again', async () => {
  const { room, socket, engine } = await hosting()
  socket.say({ type: 'table', table: playing(1, { connected: false }) })
  expect([...room.snapshot().people.away]).toEqual([2])
  engine.frame(2, new Uint8Array([7]))
  expect(to(socket, 3)).toHaveLength(1)

  socket.say({ type: 'table', table: playing(1, { link: 2 }) })
  await settle()
  expect(engine.calls).toEqual(['detach 2'])
  expect(to(socket, 3).map(({ kind }) => kind)).toEqual(['play', 'play'])
  expect(room.snapshot().people.away.size).toBe(0)
})

test("the host's own new connection joins every guest again and repeats what the relay missed", async () => {
  const { room, socket, engine } = await hosting()
  socket.drop()
  // The engine is in this page, so the host plays on.
  expect(room.snapshot().rejoining).toBe(false)
  await new Promise((resolve) => setTimeout(resolve, 350))
  const again = RelaySocket.opened[1]!
  expect(again.url.searchParams.get('game')).toBe('1')
  const state = playing(1)
  state.stage = 'starting'
  state.seats[0]!.link = 2
  again.say({ type: 'table', table: state })
  await settle()
  expect(again.commands).toContainEqual({ type: 'started', game: 1 })
  expect(engine.calls.sort()).toEqual(['detach 2', 'detach 3'])
  expect(to(again, 3)).toMatchObject([{ kind: 'play', player: 2 }])
  expect(to(again, 4)).toMatchObject([{ kind: 'play', player: 3 }])
})

test('a game that ended while the host was cut off is still reported in full', async () => {
  const { room, socket } = await hosting()
  socket.drop()
  Object.assign(greStore['state'], {
    gameOver: true,
    outcome: { viewerResult: 'loss', winningTeamId: 2 },
  })
  room['watchGame']()
  room.backToTable()
  await new Promise((resolve) => setTimeout(resolve, 350))
  const again = RelaySocket.opened[1]!
  expect(again.url.searchParams.get('game')).toBe('1')
  again.say({ type: 'table', table: { ...playing(1), stage: 'starting' } })
  expect(again.commands).toEqual([
    { type: 'started', game: 1 },
    { type: 'finished', game: 1, winner: 2 },
  ])
})

test('a computer plays the deck of its seat, and a host beaten by nobody in particular lost to it', async () => {
  const { room, socket, engine } = await hosting(
    new FakeEngine(),
    playing(1, { kind: 'computer', name: 'Krenko' }),
  )
  expect(engine.people).toEqual([1, 3])
  expect(engine.decks).toEqual(['deck of seat 1', 'deck of seat 3', 'deck of seat 4'])
  expect(to(socket, 3)).toEqual([])
  expect(to(socket, 4)).toMatchObject([{ kind: 'play', player: 3 }])
  const { people } = room.snapshot()
  expect([...people.names]).toEqual([
    [1, 'Ann'],
    [2, 'Krenko'],
    [3, 'Dan'],
  ])
  expect([...people.computers]).toEqual([2])
  Object.assign(greStore['state'], {
    gameOver: true,
    outcome: { viewerResult: 'loss', winningTeamId: 0 },
  })
  room['watchGame']()
  expect(socket.commands).toContainEqual({ type: 'finished', game: 1, winner: 'computers' })
  const lobby = table(1, { game: 1, last: { how: 'computers', game: 1 } })
  socket.say({ type: 'table', table: lobby })
  expect(room.snapshot().screen).toBe('game')
})

test('the host concedes once for a guest who left', async () => {
  const { socket, engine } = await hosting()
  const left = { type: 'table', table: playing(1, { connected: false, left: true }) }
  socket.say(left)
  socket.say(left)
  await settle()
  expect(engine.calls).toEqual(['detach 2', 'receive 2', 'receive 2', 'receive 2'])
  const wrapper = await decodeMessage('ClientToMatchServiceMessage', engine.received.at(-1)!.bytes)
  const sent = await decodeMessage('ClientToGREMessage', wrapper.payload!)
  expect(sent).toMatchObject({ type: ClientMessageType.ConcedeReq, systemSeatId: 2 })
})

test('late work of a stopped game does not end the next one', async () => {
  const { room, socket, engine } = await hosting()
  let fail = (_: Error) => undefined as void
  engine.detaching = new Promise((_resolve, reject) => (fail = reject))
  socket.say({ type: 'table', table: playing(1, { connected: false, left: true }) })
  socket.say({ type: 'table', table: table(1, { game: 1, last: { how: 'stopped', game: 1 } }) })
  expect(engine.calls).toEqual(['detach 2'])
  expect(room.snapshot()).toMatchObject({ link: 'open', screen: 'lobby' })
  socket.say({
    type: 'deal',
    game: 2,
    format: 'commander',
    players: [1, 3].map((seat) => ({ seat, person: true, deck: deck(seat) })),
  })
  await settle()
  socket.say({ type: 'table', table: { ...playing(1), game: 2 } })
  fail(new Error('The match is closed'))
  await settle()
  expect(socket.commands.at(-1)).toEqual({ type: 'started', game: 2 })
  expect(room.snapshot()).toMatchObject({ link: 'open', screen: 'game' })
})

for (const fault of ['restore', 'running game', 'page exit', 'page closed during restore']) {
  test(`a saved table reports ${fault} and keeps the game`, async () => {
    const code = 'a'.repeat(40)
    const lobby = createLobby<string, number>({ name: 'Ann', format: 'constructed' }, null)
    lobby.game = 7
    lobby.stage = 'playing'
    Object.assign(lobby.seats[0]!, { player: 1, deck: deck(1) })
    Object.assign(lobby.seats[1]!, {
      kind: 'person',
      player: 2,
      name: 'Ben',
      deck: deck(2),
      owner: 'c'.repeat(32),
    })
    const stored = new Map<string, string>()
    const read = spyOn(localStore, 'getItem').mockImplementation((key) => stored.get(key) ?? null)
    const write = spyOn(localStore, 'setItem').mockImplementation((key, value) => {
      stored.set(key, value)
      return true
    })
    const locks = Object.getOwnPropertyDescriptor(navigator, 'locks')
    Object.defineProperty(navigator, 'locks', {
      configurable: true,
      value: {
        request: (_name: string, _options: unknown, hold: (lock: object) => Promise<void>) =>
          hold({}),
      },
    })
    const open = spyOn(HostJournal, 'open').mockImplementation(
      async (_code, setup, _resume, progress) => {
        const matchId = 'browser-01234567-89ab-4def-8123-456789abcdef'
        progress?.identify(matchId)
        return {
          setup: { ...setup, matchId },
          close: () => {},
          skipCopies: () => {},
        } as HostJournal
      },
    )
    const trace = spyOn(reporting, 'sendGameHealth').mockImplementation(() => {})
    const rows = () =>
      trace.mock.calls
        .map(([row]) => row as TableTraceMessage)
        .filter((row) => row.event === 'table.trace')
    const commands = spyOn(OwnedLink.prototype, 'command')
    const engine = new FakeEngine()
    const createMatch = engine.createFriendMatch
    const start = spyOn(engine, 'createFriendMatch')
    const held = Promise.withResolvers<void>()
    if (fault === 'page closed during restore') {
      start.mockImplementationOnce(async (...args) => {
        const result = await createMatch(...args)
        await held.promise
        return result
      })
    }
    let crash = () => undefined as void
    if (fault === 'restore') {
      engine.refuse = new Error('The worker could not restore the saved decision')
    }
    try {
      storeHost({ code, secret: 'b'.repeat(64), lobby })
      room = new TableRoom(code, 1, (crashed) => {
        crash = crashed
        return engine
      })
      room.open()
      RelaySocket.opened[0]!.say({ type: 'ready' })
      await settle()
      expect(open.mock.calls[0]?.[2]).toBe(true)
      expect(start).toHaveBeenCalledTimes(1)
      if (fault === 'page closed during restore') {
        const old = room
        expect(old.snapshot().recovery).toBe('restoring')
        old.dispose(true)
        expect(loadHost()?.lobby).toMatchObject({ stage: 'playing', game: 7 })
        room = new TableRoom(code, 1, () => engine)
        room.open()
        await settle()
        expect(room.snapshot().screen).toBe('game')
        held.resolve()
        await settle()
        expect(old.snapshot().screen).toBe('dealing')
        expect(room.snapshot().screen).toBe('game')
        expect(commands.mock.calls.filter(([cmd]) => cmd.type === 'started')).toHaveLength(1)
        const unfinished = rows().find((row) => row.stage === 'restore-unfinished')
        const resumed = rows().filter((row) => row.stage === 'restore-resumed')
        expect(unfinished).toMatchObject({ reason: 'page-left', game_ref: expect.any(String) })
        expect(resumed).toMatchObject([{ game_ref: unfinished?.game_ref }])
        expect(resumed[0]?.page_ref).not.toBe(unfinished?.page_ref)
        return
      }
      expect(
        rows()
          .filter((row) => row.stage.startsWith('restore-'))
          .map((row) => row.stage),
      ).toEqual([
        'restore-started',
        'restore-identified',
        fault === 'restore' ? 'restore-failed' : 'restore-resumed',
      ])
      if (fault === 'page exit') {
        greStore['applyBatch']({
          byteLength: 0,
          messages: [
            fullGameState(1, {
              turnInfo: { turnNumber: 5, priorityPlayer: 2, decisionPlayer: 2 },
            }),
          ],
        })
        RelaySocket.opened[0]!.drop(1012)
        room.dispose(true)
        await settle()
        const resume = rows().find((row) => row.stage === 'restore-resumed')
        expect(resume?.game_ref).toMatch(/^[a-f0-9]{32}$/)
        expect(rows()).toContainEqual(
          expect.objectContaining({
            stage: 'relay-handover',
            role: 'host',
            page_ref: resume?.page_ref,
            game_ref: resume?.game_ref,
          }),
        )
        expect(rows()).toContainEqual(
          expect.objectContaining({
            stage: 'pagehide',
            role: 'host',
            working_on: 'none',
            waiting_on: 'opponent',
            page_ref: resume?.page_ref,
          }),
        )
        expect(loadHost()?.lobby).toMatchObject({ stage: 'playing', game: 7 })
        return
      }
      if (fault === 'running game') {
        expect(room.snapshot().screen).toBe('game')
        crash()
      }
      expect(room.snapshot()).toMatchObject({ screen: 'dealing', recovery: 'failed' })
      expect(loadHost()?.lobby).toMatchObject({ stage: 'playing', game: 7 })
      expect(commands.mock.calls.some(([command]) => command.type === 'failed')).toBe(false)
      room.stopGame()
      expect(commands.mock.calls.filter(([command]) => command.type === 'stop')).toEqual([
        [{ type: 'stop', game: 7 }],
      ])
      expect(loadHost()?.lobby).toMatchObject({ stage: 'lobby', last: { how: 'stopped', game: 7 } })
      expect(room.snapshot().recovery).toBeUndefined()
    } finally {
      held.resolve()
      read.mockRestore()
      write.mockRestore()
      open.mockRestore()
      start.mockRestore()
      trace.mockRestore()
      commands.mockRestore()
      if (locks) {
        Object.defineProperty(navigator, 'locks', locks)
      } else {
        Reflect.deleteProperty(navigator, 'locks')
      }
    }
  })
}

test('an engine that breaks in a game ends that game alone, and the next one gets a new engine', async () => {
  const engine = new FakeEngine()
  const deal = engine.createFriendMatch
  let broken = () => undefined as void
  let engines = 0
  engine.createFriendMatch = (...args) => {
    broken()
    return deal(...args)
  }
  engine.refuse = new Error('The engine did not load')
  const { room, socket } = await hosting(engine, playing(1), (crashed) => {
    engines++
    broken = crashed
  })
  expect(socket.commands).toEqual([{ type: 'failed', game: 1, player: null }])
  expect(room.snapshot().link).toBe('open')

  engine.refuse = undefined
  engine.createFriendMatch = deal
  socket.say({
    type: 'deal',
    game: 2,
    format: 'commander',
    players: [1, 3].map((seat) => ({ seat, person: true, deck: deck(seat) })),
  })
  await settle()
  socket.say({ type: 'table', table: { ...playing(1), game: 2 } })
  const made = engines
  broken()
  broken()
  const failed = { type: 'failed', game: 2, player: null } as const
  expect(socket.commands.slice(-2)).toEqual([{ type: 'started', game: 2 }, failed])

  // The relay hears it even when the connection dropped before the game's start reached it.
  socket.drop()
  await new Promise((resolve) => setTimeout(resolve, 350))
  const again = RelaySocket.opened[1]!
  expect(again.url.searchParams.get('game')).toBe('2')
  again.say({ type: 'table', table: { ...playing(1), stage: 'starting', game: 2 } })
  expect(again.commands).toEqual([{ type: 'started', game: 2 }, failed])
  const last = { how: 'failed', game: 2, begun: true, refused: null } as const
  again.say({ type: 'table', table: table(1, { game: 2, last }) })
  expect(room.snapshot()).toMatchObject({ link: 'open', screen: 'lobby', table: { last } })

  void room.checkDeck('60 Forest', undefined, true)
  expect(engines).toBe(made + 1)
})

test('the host reports the first processed answer, not its earlier receipt or a missing seat', async () => {
  const trace = spyOn(reporting, 'sendGameHealth').mockImplementation(() => {})
  const sent: TablePacket[] = []
  const engine = new FakeEngine()
  const host = new TableHost(
    (_seat, packet) => sent.push(packet),
    () => {},
    () => engine,
  )
  const table = playing(1)
  const matchId = 'browser-01234567-89ab-4def-8123-456789abcdef'
  const restore = new HostRestoreTrace('commander', table, 'reload')
  restore.progress.identify(matchId)
  try {
    expect(
      await host.start(
        {
          type: 'deal',
          game: 1,
          resume: true,
          format: 'commander',
          players: [1, 3, 4].map((seat) => ({ seat, person: true, deck: deck(seat) })),
        },
        matchId,
        'new-attempt',
        restore,
      ),
    ).toBe('started')
    restore.finish('resumed')
    await host.follow(
      table.seats.map((seat) => (seat.seat === 4 ? { ...seat, connected: false } : seat)),
    )
    const ref = restore.boardTrace!.pageRef
    expect(sent).toEqual([
      {
        kind: 'play',
        game: 1,
        player: 2,
        format: 'commander',
        matchId,
        receipts: true,
        hostRestoreRef: ref,
      },
    ])
    const pending = Promise.withResolvers<void>()
    engine.receiving = pending.promise
    const answer = (id: number) =>
      host.receive(3, {
        kind: 'frame',
        game: 1,
        answer: id,
        bytes: Uint8Array.of(id),
      })
    const processed = () =>
      trace.mock.calls
        .map(([row]) => row as { stage: string })
        .filter((row) => row.stage === 'answer-processed')
    const first = answer(1)
    expect(sent.at(-1)).toEqual({ kind: 'receipt', game: 1, answer: 1 })
    await settle()
    expect(processed()).toHaveLength(0)
    pending.resolve()
    await first
    await answer(2)
    await settle()
    expect(processed()).toMatchObject([
      {
        page_ref: ref,
        seat: 1,
        answer_seat: 2,
        duration_ms: expect.any(Number),
      },
    ])
    expect(engine.received.map(({ player, bytes }) => [player, bytes[0]])).toEqual([
      [2, 1],
      [2, 2],
    ])
  } finally {
    restore.finish('unfinished', 'stopped')
    host.dispose()
    trace.mockRestore()
  }
})

test('only the page that runs a game warns before it closes', async () => {
  const { room: host, socket } = await hosting()
  socket.say({ type: 'table', table: playing(1) })
  expect(host.runsGame).toBe(true)
  socket.drop(TABLE_CLOSE.hostLeft)
  expect(host.runsGame).toBe(false)
  host.dispose()

  room = new TableRoom('d'.repeat(32))
  room.open()
  RelaySocket.opened.at(-1)!.say({ type: 'table', table: playing(3) })
  expect(room.runsGame).toBe(false)
})

test('leaving without a connection reaches the table once it is back', async () => {
  room = new TableRoom('e'.repeat(32))
  room.open()
  const socket = RelaySocket.opened[0]!
  socket.say({ type: 'table', table: table(3) })
  socket.drop()
  room.leave()
  expect(room.snapshot()).toMatchObject({ link: 'over', end: 'leaving' })
  await new Promise((resolve) => setTimeout(resolve, 350))
  const again = RelaySocket.opened[1]!
  again.say({ type: 'table', table: table(3) })
  expect(again.commands).toEqual([{ type: 'leave' }])
  expect(room.snapshot()).toMatchObject({ link: 'over', end: 'left' })
})

test('a deck check that cannot reach the host ends at once', async () => {
  room = new TableRoom('f'.repeat(32))
  room.open()
  const socket = RelaySocket.opened[0]!
  const say = (host: Partial<TableSeat>) =>
    socket.say({
      type: 'table',
      table: table(3, { seats: [person(1, host), closed(2), person(3), closed(4)] }),
    })
  say({})
  const asked = room.checkDeck('60 Forest', undefined, true)
  expect(to(socket, 1)).toMatchObject([{ kind: 'check', text: '60 Forest' }])
  say({ connected: false })
  expect(await asked).toBeNull()
  expect(await room.checkDeck('60 Forest', undefined, true)).toBeNull()

  say({ link: 2 })
  const second = room.checkDeck('60 Forest', undefined, true)
  socket.drop()
  expect(await second).toBeNull()
})

test('a refused deck names its player and sends everybody back to the lobby', async () => {
  const engine = new FakeEngine()
  engine.refuse = new BrowserDeckRejected(3, 'invalid', '')
  const { room, socket } = await hosting(engine)
  expect(socket.commands).toContainEqual({ type: 'failed', game: 1, player: 3 })
  socket.drop()
  await new Promise((resolve) => setTimeout(resolve, 350))
  const again = RelaySocket.opened[1]!
  expect(again.url.searchParams.get('game')).toBe('1')
  again.say({ type: 'table', table: { ...playing(1), stage: 'starting' } })
  expect(again.commands).toEqual([{ type: 'failed', game: 1, player: 3 }])
  again.say({
    type: 'table',
    table: table(1, {
      game: 1,
      last: { how: 'failed', game: 1, refused: { name: 'Dan', deck: 'Goblins' } },
    }),
  })
  expect(room.snapshot().screen).toBe('lobby')
})

test('a guest joins as the player the host names, and again after a dropped connection', async () => {
  room = new TableRoom('b'.repeat(32), 2)
  room.open()
  const socket = RelaySocket.opened[0]!
  expect(socket.url.searchParams.get('as')).toBe('2')
  socket.say({ type: 'table', table: { ...playing(3), stage: 'starting' } })
  expect(room.snapshot().screen).toBe('dealing')
  const play = { kind: 'play', game: 1, player: 2, format: 'commander', matchId: 'match' } as const
  socket.pass(1, play)
  await settle()
  const first = room.snapshot()
  expect(first).toMatchObject({ screen: 'game', link: 'open' })
  expect(to(socket, 1).some(({ kind }) => kind === 'frame')).toBe(true)

  socket.drop()
  expect(room.snapshot().link).toBe('retrying')
  await new Promise((resolve) => setTimeout(resolve, 350))
  const again = RelaySocket.opened[1]!
  expect(again.url.searchParams.get('page')).toBe(socket.url.searchParams.get('page'))
  again.say({ type: 'table', table: playing(3, { link: 2 }) })
  again.pass(1, play)
  expect(room.snapshot().link).toBe('open')
  expect(room.snapshot().gameKey).not.toBe(first.gameKey)
  expect(liveMatchMarkers.read().find(({ matchId }) => matchId === 'match')).toMatchObject({
    tableRole: 'guest',
    reclaimedAt: expect.any(Number),
  })

  // The table ends under the board, which stays until this person closes it.
  again.drop(TABLE_CLOSE.hostLeft)
  expect(room.snapshot()).toMatchObject({ screen: 'game', link: 'over', end: 'hostLeft' })
  expect(liveMatchMarkers.read().find(({ matchId }) => matchId === 'match')).toBeUndefined()
  expect(greStore['matchId']).toBe('match')
  room.backToTable()
  expect(room.snapshot()).toMatchObject({ screen: 'lobby', link: 'over', end: 'hostLeft' })
})

test('a guest who is out has no unfinished page note but can still receive card details', async () => {
  room = new TableRoom('b'.repeat(32), 2)
  room.open()
  const socket = RelaySocket.opened[0]!
  socket.say({ type: 'table', table: playing(3) })
  socket.pass(1, { kind: 'play', game: 1, player: 2, format: 'commander', matchId: 'guest-out' })
  const guestNote = () => liveMatchMarkers.read().find(({ matchId }) => matchId === 'guest-out')
  expect(guestNote()).toBeDefined()
  const details = room['guest']['ask']((id) => ({ kind: 'catalog', id, ids: [1] }), 1_000)
  greStore['applyBatch']({
    byteLength: 0,
    messages: [
      fullGameState(1, {
        players: [{ systemSeatNumber: 2, status: PlayerStatus.Removed }],
      }),
    ],
  })
  expect(greStore.gameOver).toBe(false)
  expect(guestNote()).toBeUndefined()
  socket.pass(1, { kind: 'cards', id: 1, cards: { '1': { name: 'Forest' } } })
  expect(await details).toEqual({ '1': { name: 'Forest' } })
})

test("a guest's page asks for stopped features in the lobby and drops them as a game begins", async () => {
  const check = spyOn(featureGates, 'check')
  const stops = spyOn(featureGates, 'applyStops')
  try {
    room = new TableRoom('b'.repeat(32), 2)
    room.open()
    const socket = RelaySocket.opened[0]!
    socket.say({ type: 'table', table: { ...playing(3), stage: 'lobby' } })
    expect(check).toHaveBeenCalledTimes(1)
    expect(stops).not.toHaveBeenCalled()
    socket.say({ type: 'table', table: { ...playing(3), stage: 'starting' } })
    socket.pass(1, { kind: 'play', game: 1, player: 2, format: 'commander', matchId: 'match' })
    await settle()
    expect(check).toHaveBeenCalledTimes(1)
    expect(stops).toHaveBeenCalledTimes(1)
  } finally {
    check.mockRestore()
    stops.mockRestore()
  }
})

test("a guest's board is held from the drop until the host deals it back in", async () => {
  room = new TableRoom('b'.repeat(32), 2)
  room.open()
  const socket = RelaySocket.opened[0]!
  const play = { kind: 'play', game: 1, player: 2, format: 'commander', matchId: 'match' } as const
  const seen = () => {
    const { link, rejoining = false } = room!.snapshot()
    return { link, rejoining }
  }
  const held = { link: 'open', rejoining: true } as const
  const free = { link: 'open', rejoining: false } as const
  socket.say({ type: 'table', table: playing(3) })
  socket.pass(1, play)
  expect(seen()).toEqual(free)

  socket.drop()
  expect(seen()).toEqual({ link: 'retrying', rejoining: true })
  await new Promise((resolve) => setTimeout(resolve, 350))
  const again = RelaySocket.opened[1]!
  again.say({ type: 'table', table: playing(3, { link: 2 }) })
  expect(seen()).toEqual(held)
  again.pass(1, play)
  expect(seen()).toEqual(free)

  // The host's connection drops while this page keeps its own.
  const hosted = (host: Partial<TableSeat>) => {
    const table = playing(3, { link: 2 })
    Object.assign(table.seats[0]!, host)
    again.say({ type: 'table', table })
  }
  hosted({ connected: false })
  expect(seen()).toEqual(held)
  hosted({ link: 2 })
  expect(seen()).toEqual(held)
  again.pass(1, play)
  expect(seen()).toEqual(free)
  hosted({ link: 2 })
  expect(seen()).toEqual(free)
})

test('a relay reason ends the table for good; a page that left does not reconnect', () => {
  room = new TableRoom('c'.repeat(32))
  room.open()
  RelaySocket.opened[0]!.drop(TABLE_CLOSE.full)
  expect(room.snapshot()).toMatchObject({ link: 'over', end: 'full' })
  expect(RelaySocket.opened).toHaveLength(1)
})

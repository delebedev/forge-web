import { afterEach, beforeEach, expect, jest, mock, spyOn, test } from 'bun:test'
import { GameHealthInputSchema, type TableTraceMessage } from '@contract/game-health'
import {
  TABLE_CLOSE,
  teamTable,
  type TableCloseReason,
  type TableSeat,
  type TableState,
} from '@contract/table-wire'
import * as reporting from '@engine/runtime/game-health'
import { gameHealth } from '@engine/runtime/game-health'
import { greStore } from '@engine/runtime/gre-store'
import { RemoteMatchSource } from '@engine/runtime/remote-match-source'
import {
  ActionType,
  GREMessageType,
  MatchScope,
  PlayerStatus,
  ResultType,
  type GREToClientMessage,
  ZoneType,
} from '@engine/generated/gre'
import { availableActions, fullGameState } from '@engine/testing/gre-test-frames'
import { BrowserDeckRejected, BrowserEngineFailure } from '@engine/worker/browser-engine'
import { track } from '@shared/observability/analytics'
import * as privatePath from '@shared/observability/private-path'
import { featureGates } from '@shared/release/feature-gates'
import { TableHealth } from './table-health'
import type { HostEngine } from './table-host'
import { tablePacketBytes } from './table-link'
import { TableRoom } from './table-room'

const HOST: number = 1
const GUEST: number = 2

class Socket {
  static readonly OPEN = 1
  static last: Socket
  readyState = Socket.OPEN
  onmessage?: (event: { data: unknown }) => void
  onclose?: (event: { code: number }) => void
  constructor() {
    Socket.last = this
  }
  send() {}
  close() {}
  say(table: TableState) {
    this.onmessage?.({ data: JSON.stringify({ type: 'table', table }) })
  }
  deal(game: number, format: TableState['format'] = 'constructed', people = [HOST, GUEST]) {
    const seats = format === 'commander' || teamTable(format) ? [HOST, GUEST, 3, 4] : [HOST, GUEST]
    const players = seats.map((seat) => ({
      seat,
      person: people.includes(seat),
      deck: { name: 'Goblins', list: '60 Mountain' },
    }))
    this.onmessage?.({
      data: JSON.stringify({ type: 'deal', game, format, players }),
    })
  }
  /** The host deals this guest in. */
  play(
    game: number,
    matchId = 'browser-01234567-89ab-4def-8123-456789abcdef',
    format: TableState['format'] = 'constructed',
    receipts?: true,
    hostRestoreRef?: string,
  ) {
    const packet = {
      kind: 'play',
      game,
      player: 2,
      format,
      matchId,
      receipts,
      hostRestoreRef,
    } as const
    this.onmessage?.({ data: tablePacketBytes(HOST, packet).buffer })
  }
  drop(reason?: TableCloseReason) {
    this.onclose?.({ code: reason ? TABLE_CLOSE[reason] : 1012 })
  }
}

const seat = (number: number, patch: Partial<TableSeat> = {}): TableSeat => ({
  seat: number,
  kind: 'person',
  name: `Seat ${number}`,
  host: number === HOST,
  deck: 'Goblins',
  ready: true,
  connected: true,
  link: 1,
  left: false,
  player: number,
  ...patch,
})
const empty = (number: number) =>
  seat(number, { kind: 'closed', name: null, deck: null, connected: false, player: null })
const table = (
  you: number,
  stage: TableState['stage'],
  game = 1,
  patch: Partial<TableState> = {},
): TableState => ({
  format: 'constructed',
  stage,
  game,
  you,
  seats: [seat(HOST), seat(GUEST), empty(3), empty(4)],
  last: null,
  ...patch,
})
const lobby = (you: number, last: TableState['last'] = null) =>
  table(you, 'lobby', last?.game ?? 0, { last })
const hostAway = (you = GUEST) =>
  table(you, 'playing', 1, {
    seats: [seat(HOST, { connected: false }), seat(GUEST), empty(3), empty(4)],
  })

let sent: Record<string, unknown>[]
let room: TableRoom
let clock: { mockRestore(): void; mockReturnValue(now: number): unknown } | undefined
let send: { mockRestore(): void }
const globals = ['location', 'window', 'WebSocket'] as const
let previous: (PropertyDescriptor | undefined)[]

beforeEach(() => {
  previous = globals.map((key) => Object.getOwnPropertyDescriptor(globalThis, key))
  const values = {
    location: new URL('https://forge.test/play/table'),
    window: globalThis,
    WebSocket: Socket,
  }
  for (const key of globals) {
    Object.defineProperty(globalThis, key, { configurable: true, value: values[key] })
  }
  sent = []
  send = spyOn(gameHealth, 'send').mockImplementation((message) => void sent.push({ ...message }))
})

afterEach(() => {
  room.dispose()
  clock?.mockRestore()
  clock = undefined
  send.mockRestore()
  globals.forEach((key, index) => {
    const descriptor = previous[index]
    if (descriptor) {
      Object.defineProperty(globalThis, key, descriptor)
    } else {
      Reflect.deleteProperty(globalThis, key)
    }
  })
  for (const message of sent) {
    const checked = GameHealthInputSchema.safeParse({ ...message, page_release: 'abcdef1' })
    expect(checked.error?.issues).toBeUndefined()
  }
})

const outcomes = () =>
  sent.map(({ event, phase, reason, saved }) =>
    event === 'game.failed' ? [event, phase, reason, saved] : event,
  )
const failed = (phase: string, reason: string) => ['game.failed', phase, reason, false]
const settle = () => new Promise((resolve) => setTimeout(resolve, 5))
const later = () => new Promise((resolve) => setTimeout(resolve, 350))

function open(makeHost?: ConstructorParameters<typeof TableRoom>[2]) {
  room = new TableRoom('a'.repeat(32), 1, makeHost)
  room.open()
}

/** The board this page shows, from the messages its engine or its host sends. */
const fold = (...messages: GREToClientMessage[]) =>
  (greStore as unknown as { applyBatch(batch: object): void }).applyBatch({
    byteLength: 0,
    messages,
  })
const hand = (viewer: number, status: PlayerStatus = PlayerStatus.InGame) =>
  fold(
    fullGameState(1, {
      players: [HOST, GUEST].map((systemSeatNumber) => ({
        systemSeatNumber,
        status: systemSeatNumber === viewer ? status : PlayerStatus.InGame,
      })),
      zones: [{ zoneId: 31, type: ZoneType.Hand, ownerSeatId: viewer, objectInstanceIds: [100] }],
      gameObjects: [{ instanceId: 100, grpId: 1, ownerSeatId: viewer, controllerSeatId: viewer }],
    }),
  )
const finish = () =>
  (greStore as unknown as { events: { emit(...event: unknown[]): void } }).events.emit(
    'gameEnded',
    null,
    7,
  )

/** A guest at a table whose game 1 has been dealt to them. */
function guestPlaying() {
  open()
  Socket.last.say(lobby(GUEST))
  Socket.last.say(table(GUEST, 'starting'))
  Socket.last.play(1)
  Socket.last.say(table(GUEST, 'playing'))
  hand(GUEST)
}

async function hostPlaying(
  refuse?: Error,
  tableSetup: Partial<TableState> = {},
  people?: number[],
) {
  let broken: (error?: unknown) => void = () => undefined
  open((crashed) => {
    broken = crashed
    return {
      releaseId: 'engine',
      checkDecklist: () => Promise.resolve(null),
      fetchCardMeta: () => Promise.resolve(new Map()),
      dispose: () => undefined,
      createFriendMatch: (
        ...[, , , , , matchId = '']: Parameters<HostEngine['createFriendMatch']>
      ) =>
        refuse
          ? Promise.reject(refuse)
          : Promise.resolve({
              matchId,
              source: new RemoteMatchSource(() => undefined),
              receiveGuest: () => Promise.resolve(),
              detachGuest: () => Promise.resolve(),
            }),
    } as unknown as HostEngine
  })
  Socket.last.say(lobby(HOST))
  Socket.last.say(table(HOST, 'starting', 1, tableSetup))
  Socket.last.deal(1, tableSetup.format, people)
  await settle()
  return (error?: unknown) => broken(error)
}
const engineDeath = new BrowserEngineFailure('The engine stopped', {
  category: 'heartbeat',
  operation: 'send',
  kind: 'command-error',
  lastStage: 'match-started',
})

test("the host's page and a guest's page each send ready and ended for their own game", async () => {
  await hostPlaying()
  Socket.last.say(table(HOST, 'playing'))
  expect(sent).toEqual([])
  hand(HOST)
  finish()
  Socket.last.say(lobby(HOST, { how: 'won', game: 1, name: 'Seat 1' }))
  expect(outcomes()).toEqual(['game.ready', 'game.ended'])
  // Only the host's page runs an engine.
  expect(sent[0]).toMatchObject({ engine: 'running' })
  room.dispose()

  sent = []
  guestPlaying()
  finish()
  Socket.last.say(lobby(GUEST, { how: 'won', game: 1, name: 'Seat 1' }))
  expect(outcomes()).toEqual(['game.ready', 'game.ended'])
  expect(sent[0]).not.toHaveProperty('engine')
  expect(sent[1]).toMatchObject({ game_type: 'constructed', turn: 7 })

  // The next game at the same table is another one.
  Socket.last.say(table(GUEST, 'starting', 2))
  Socket.last.play(2)
  hand(GUEST)
  expect(outcomes()).toEqual(['game.ready', 'game.ended', 'game.ready'])
})

test('a dropped connection or a restarting server that comes back is no failure and no new start', async () => {
  guestPlaying()
  Socket.last.drop()
  await later()
  Socket.last.say(table(GUEST, 'playing'))
  Socket.last.play(1)
  hand(GUEST)
  finish()
  expect(outcomes()).toEqual(['game.ready', 'game.ended'])
})

test('a page that comes back to a running game rejoins it, and can still lose it', () => {
  open()
  Socket.last.say(table(GUEST, 'playing'))
  Socket.last.play(1)
  hand(GUEST)
  expect(sent).toEqual([])
  Socket.last.drop('restart')
  expect(outcomes()).toEqual([failed('play', 'connection')])
})

test("a host's engine that breaks is a failure on every page", async () => {
  const crash = await hostPlaying()
  Socket.last.say(table(HOST, 'playing'))
  hand(HOST)
  crash(engineDeath)
  crash(engineDeath)
  const last = { how: 'failed', game: 1, begun: true, refused: null } as const
  Socket.last.say(lobby(HOST, last))
  expect(outcomes()).toEqual(['game.ready', failed('play', 'heartbeat')])
  expect(sent[1]!['match_id']).toMatch(/^browser-/)
  room.dispose()

  sent = []
  guestPlaying()
  Socket.last.say(lobby(GUEST, last))
  expect(outcomes()).toEqual(['game.ready', failed('play', 'host')])
})

test('a game that never began is a failed start, and a refused deck is named as one', async () => {
  await hostPlaying(engineDeath)
  Socket.last.say(lobby(HOST, { how: 'failed', game: 1, refused: null }))
  expect(outcomes()).toEqual([failed('start', 'heartbeat')])
  room.dispose()

  sent = []
  await hostPlaying(new BrowserDeckRejected(2, 'invalid', ''))
  expect(outcomes()).toEqual([failed('start', 'deck-rejected')])
  room.dispose()

  for (const [refused, reason] of [
    [null, 'host'],
    [{ name: 'Seat 2', deck: 'Goblins' }, 'deck-rejected'],
  ] as const) {
    sent = []
    open()
    Socket.last.say(table(GUEST, 'starting'))
    Socket.last.say(lobby(GUEST, { how: 'failed', game: 1, refused }))
    expect(outcomes()).toEqual([failed('start', reason)])
    // The host's page had not said which game this is.
    expect(sent[0]).not.toHaveProperty('match_id')
    room.dispose()
  }
})

test('the host reports the runtime command and a safe exception for a failed deal', async () => {
  await hostPlaying(
    new BrowserEngineFailure('RuntimeError: null pointer dereference\nprivate stack', {
      category: 'runtime',
      operation: 'start',
      kind: 'command-error',
      lastStage: 'catalog-ready',
    }),
  )
  Socket.last.say(lobby(HOST, { how: 'failed', game: 1, refused: null }))
  expect(outcomes()).toEqual([failed('start', 'runtime')])
  expect(sent[0]).toMatchObject({
    error_class: 'RuntimeError',
    error_message: 'null pointer dereference',
    runtime_operation: 'start',
  })
  expect(JSON.stringify(sent)).not.toContain('private stack')
})

test('an engine error that contains free text names its class without sending the text', async () => {
  await hostPlaying(
    new BrowserEngineFailure('java.lang.IllegalArgumentException: a private deck list', {
      category: 'runtime',
      operation: 'start',
      kind: 'command-error',
      lastStage: 'catalog-ready',
    }),
  )
  expect(sent[0]).toMatchObject({
    reason: 'runtime',
    error_class: 'IllegalArgumentException',
    runtime_operation: 'start',
  })
  expect(sent[0]).not.toHaveProperty('error_message')
  expect(JSON.stringify(sent)).not.toContain('a private deck list')
})

test('a running table reports the known trap but not its Safari expression', async () => {
  const crash = await hostPlaying()
  Socket.last.say(table(HOST, 'playing'))
  hand(HOST)
  const trap = new BrowserEngineFailure("RuntimeError: ref.cast failed (evaluating 'e(t,n)')", {
    category: 'runtime',
    operation: 'match',
    kind: 'engine-error',
    lastStage: 'match-started',
  })
  crash(trap)
  expect(outcomes()).toEqual(['game.ready', failed('play', 'runtime')])
  expect(sent[1]).toMatchObject({
    runtime_operation: 'match',
    error_class: 'RuntimeError',
    error_message: 'ref.cast failed',
  })
  expect(JSON.stringify(sent)).not.toContain('e(t,n)')
})

test('a table that dies under a player is a failure; one that is closed or stopped is not', () => {
  const fates: [() => void, unknown[]][] = [
    [() => Socket.last.drop('restart'), [failed('play', 'connection')]],
    [() => Socket.last.drop('gone'), [failed('play', 'connection')]],
    [() => Socket.last.drop('hostLeft'), []],
    [() => (Socket.last.say(hostAway()), Socket.last.drop('hostLeft')), [failed('play', 'host')]],
    [() => (Socket.last.say(hostAway()), room.leave()), [failed('play', 'host')]],
    [() => (Socket.last.drop(), room.leave()), [failed('play', 'connection')]],
    [
      () => Socket.last.say(lobby(GUEST, { how: 'host-reloaded', game: 1 })),
      [failed('play', 'host')],
    ],
    [() => Socket.last.say(lobby(GUEST, { how: 'stopped', game: 1 })), []],
    [() => room.leave(), []],
    [() => room.dispose(), []],
    [() => Socket.last.drop('removed'), []],
    [() => Socket.last.drop('elsewhere'), []],
    // Over for this player already.
    [() => (finish(), Socket.last.drop('restart')), ['game.ended']],
  ]
  for (const [fate, expected] of fates) {
    sent = []
    guestPlaying()
    fate()
    expect(outcomes()).toEqual(['game.ready', ...expected])
    room.dispose()
  }
})

test('a duel called off while it is dealt is no failure', () => {
  open()
  Socket.last.say(table(GUEST, 'starting'))
  Socket.last.say(lobby(GUEST, { how: 'stopped', game: 1 }))
  Socket.last.drop('gone')
  expect(sent).toEqual([])
})

test('a deal tried again under the same number is a new start', () => {
  open()
  const health = new TableHealth()
  for (let deal = 0; deal < 2; deal++) {
    health.open(1, 'constructed', true)
    health.failed('host')
    health.close()
  }
  expect(outcomes()).toEqual([failed('start', 'host'), failed('start', 'host')])
})

test('two friends and a computer are three players, two of them people, to the end of the game', () => {
  open()
  const seats = [seat(HOST), seat(GUEST), seat(3, { kind: 'computer' }), empty(4)]
  Socket.last.say(lobby(GUEST))
  Socket.last.say(table(GUEST, 'starting', 1, { seats }))
  Socket.last.play(1)
  hand(GUEST)
  // Somebody new took the free seat meanwhile.
  Socket.last.say(
    table(GUEST, 'playing', 1, { seats: [...seats.slice(0, 3), seat(4, { player: null })] }),
  )
  finish()
  expect(outcomes()).toEqual(['game.ready', 'game.ended'])
  expect(sent).toMatchObject([
    { seats: 3, people: 2 },
    { seats: 3, people: 2 },
  ])
})

test('a table that never answers is a failed start; an old invite or a full table is not', () => {
  jest.useFakeTimers()
  try {
    open()
    for (let tries = 0; tries < 1000 && sent.length === 0; tries++) {
      Socket.last.drop()
      jest.advanceTimersByTime(2000)
    }
  } finally {
    jest.useRealTimers()
  }
  expect(outcomes()).toEqual([failed('start', 'connection')])
  expect(sent[0]).toMatchObject({ game_type: 'unknown' })
  expect(sent[0]).not.toHaveProperty('seats')

  sent = []
  for (const reason of ['gone', 'full', 'started', 'hosting'] as const) {
    open()
    Socket.last.drop(reason)
    room.dispose()
  }
  // Nor does a lobby lose a game.
  open()
  Socket.last.say(lobby(GUEST))
  Socket.last.drop('restart')
  expect(sent).toEqual([])
})

test('a player who is out has ended their game, while the others play on', () => {
  guestPlaying()
  hand(GUEST, PlayerStatus.Removed)
  expect(outcomes()).toEqual(['game.ready', 'game.ended'])
  expect(sent[1]).toMatchObject({ result: 'loss' })
  Socket.last.play(1)
  hand(GUEST, PlayerStatus.Removed)
  finish()
  Socket.last.drop('restart')
  expect(sent).toHaveLength(2)
  room.dispose()

  // Reopened, the page finds them out: that game's end was told already.
  sent = []
  open()
  Socket.last.say(table(GUEST, 'playing'))
  Socket.last.play(1)
  hand(GUEST, PlayerStatus.Removed)
  finish()
  Socket.last.drop('restart')
  expect(sent).toEqual([])
  room.dispose()

  // Out while the connection was gone: this page has not told it yet.
  guestPlaying()
  Socket.last.play(1)
  hand(GUEST, PlayerStatus.Removed)
  expect(outcomes()).toEqual(['game.ready', 'game.ended'])
  expect(sent[1]).toMatchObject({ result: 'loss' })
})

test('a player who concedes while the others play on has conceded', async () => {
  guestPlaying()
  await greStore.concede()
  hand(GUEST, PlayerStatus.Removed)
  expect(sent[1]).toMatchObject({ event: 'game.ended', result: 'conceded' })
  room.dispose()

  // The connection drops before the board shows it.
  sent = []
  guestPlaying()
  await greStore.concede()
  Socket.last.play(1)
  hand(GUEST, PlayerStatus.Removed)
  expect(sent[1]).toMatchObject({ event: 'game.ended', result: 'conceded' })
})

test('a concession that never arrived does not count once the player plays on', async () => {
  guestPlaying()
  await greStore.concede()
  Socket.last.play(1)
  hand(GUEST)
  const { events } = greStore as unknown as { events: { emit(...event: unknown[]): void } }
  events.emit('responseSent', {})
  hand(GUEST, PlayerStatus.Removed)
  expect(sent[1]).toMatchObject({ event: 'game.ended', result: 'loss' })
})

test('a game that takes everybody out at once is a draw', () => {
  guestPlaying()
  fold(
    fullGameState(2, {
      players: [HOST, GUEST].map((systemSeatNumber) => ({
        systemSeatNumber,
        status: PlayerStatus.Removed,
      })),
    }),
    {
      type: GREMessageType.IntermissionReq,
      intermissionReq: { result: { scope: MatchScope.Match, result: ResultType.Draw } },
    },
  )
  expect(outcomes()).toEqual(['game.ready', 'game.ended'])
  expect(sent[1]).toMatchObject({ result: 'draw' })
})

test("a wait at a table ends with the game's next message, and lasts over a rejoin", () => {
  clock = spyOn(performance, 'now')
  const answer = () =>
    (greStore as unknown as { events: { emit(event: string): void } }).events.emit('responseSent')
  clock.mockReturnValue(500)
  guestPlaying()
  clock.mockReturnValue(1000)
  answer()
  clock.mockReturnValue(3000)
  hand(GUEST)
  // Another person thinks for a minute.
  clock.mockReturnValue(63_000)
  hand(GUEST)
  Socket.last.play(1)
  hand(GUEST)
  finish()
  expect(sent.at(-1)).toMatchObject({ event: 'game.ended', max_wait_ms: 2000 })
})

test('a guest’s game counts in statistics at its first board, not again after a reload', () => {
  const connect = spyOn(greStore, 'connectSource').mockImplementation(() => {})
  const role = () => connect.mock.calls.at(-1)![1].tableRole
  const game = 'browser-11111111-89ab-4def-8123-456789abcdef'
  try {
    open()
    Socket.last.say(table(GUEST, 'starting'))
    room.dispose()

    // Reloaded during the deal, or opened again in another tab: this page never saw the start.
    open()
    Socket.last.say(table(GUEST, 'playing'))
    Socket.last.play(1, game)
    expect(role()).toBe('guest')
    room.dispose()

    open()
    Socket.last.say(table(GUEST, 'playing'))
    Socket.last.play(1, game)
    expect(role()).toBeUndefined()

    Socket.last.play(2, 'browser-22222222-89ab-4def-8123-456789abcdef')
    expect(role()).toBe('guest')
  } finally {
    connect.mockRestore()
  }
})

test.each([
  ['constructed', 'constructed'],
  ['commander-2hg', 'commander'],
  ['commander-archenemy', 'commander'],
] as const)(
  'a %s table page sends each player’s own game, observations and ordinary usage',
  async (format, gameType) => {
    const path = { ...privatePath }
    const page = globalThis as { umami?: unknown }
    const events: [string, Record<string, unknown>][] = []
    const tableSetup = {
      format,
      ...(teamTable(format)
        ? {
            seats: [
              seat(HOST),
              seat(GUEST),
              seat(3, { kind: 'computer' }),
              seat(4, { kind: 'computer' }),
            ],
          }
        : {}),
    }
    const playThrough = (viewer: number) => {
      fold(
        fullGameState(1, {
          turnInfo: { turnNumber: 10, priorityPlayer: viewer, decisionPlayer: viewer },
        }),
        availableActions(1, 2, [{ actionType: ActionType.Pass }]),
      )
      const { events } = greStore as unknown as { events: { emit(...event: unknown[]): void } }
      events.emit('actionSent', ActionType.Cast)
      finish()
      track('deck-paste')
    }
    await mock.module('@shared/observability/private-path', () => ({
      ...path,
      tableDocument: true,
    }))
    page.umami = {
      track: (name: string, data: Record<string, unknown>) => void events.push([name, data]),
      identify: () => undefined,
    }
    const trace = spyOn(reporting, 'sendGameHealth').mockImplementation(() => {})
    try {
      await hostPlaying(undefined, tableSetup)
      playThrough(HOST)
      await settle()
      room.dispose()
      open()
      Socket.last.say(table(GUEST, 'starting', 1, tableSetup))
      Socket.last.play(1, `browser-${crypto.randomUUID()}`, format)
      playThrough(GUEST)
      await settle()
      const boards = trace.mock.calls
        .map(([line]) => GameHealthInputSchema.parse({ ...line, page_release: 'abcdef1' }))
        .filter((line) => line.event === 'table.trace' && line.stage === 'board')
      expect(boards).toMatchObject([
        { role: 'host', game_type: format, people: 2, seats: teamTable(format) ? 4 : 2 },
        { role: 'guest', game_type: format, people: 2, seats: teamTable(format) ? 4 : 2 },
      ])
    } finally {
      trace.mockRestore()
      delete page.umami
      await mock.module('@shared/observability/private-path', () => path)
    }
    expect(events.map(([name, data]) => [name, data['table_role']])).toEqual(
      ['host', 'guest'].flatMap((role) => [
        ['game-start', role],
        ['turn-10', undefined],
        ['game-first-action', role],
        ['game-complete', role],
        ['deck-paste', undefined],
      ]),
    )
    for (const [name, data] of events) {
      if (name.startsWith('game-')) {
        expect(data).toMatchObject({ gameType, format })
      }
    }
    const [host, guest] = [events[0]![1], events[5]![1]]
    expect([host['table_size'], guest['table_size']]).toEqual([
      teamTable(format) ? 4 : 2,
      undefined,
    ])
    expect(events[6]![1]).toEqual({ attempt_id: guest['attempt_id'] })
    expect(guest['match_id']).not.toBe(host['match_id'])
    expect(JSON.stringify(events)).not.toContain('browser-')
    expect(outcomes()).toEqual(['game.ready', 'game.ended', 'game.ready', 'game.ended'])
    expect(sent.map(({ game_type }) => game_type)).toEqual([format, format, format, format])
  },
)

test('both real board sources share just the diagnostic game reference and a rematch rotates it', async () => {
  const trace = spyOn(reporting, 'sendGameHealth').mockImplementation(() => {})
  try {
    await hostPlaying()
    Socket.last.say(table(HOST, 'playing'))
    hand(HOST)
    const id = greStore.currentMatchId!
    await settle()
    room.dispose()
    open()
    Socket.last.say(table(GUEST, 'playing'))
    Socket.last.play(1, id, 'constructed', true)
    await settle()
    const boards = () =>
      trace.mock.calls
        .map(([line]) => line as Record<string, unknown>)
        .filter((line) => line['stage'] === 'board')
    expect(boards()).toHaveLength(1)
    hand(GUEST)
    await settle()
    const [host, guest] = boards()
    expect(host).toMatchObject({ role: 'host', seat: 1, people: 2, seq: 1 })
    expect(guest).toMatchObject({
      role: 'guest',
      play: 'friends',
      seat: 2,
      people: 2,
      seq: 1,
      game_ref: host!['game_ref'],
    })
    expect(guest!['page_ref']).not.toBe(host!['page_ref'])
    expect(JSON.stringify(trace.mock.calls)).not.toContain(id)
    await greStore.concede()
    Socket.last.drop()
    await later()
    Socket.last.say(table(GUEST, 'playing'))
    Socket.last.play(1, id)
    await settle()
    const stages = () =>
      trace.mock.calls.map(([line]) => (line as Record<string, unknown>)['stage'])
    expect(stages()).toEqual(['board', 'stopped', 'board', 'relay-handover', 'interrupted'])
    hand(GUEST)
    await settle()
    expect(trace.mock.calls.at(-1)?.[0]).toMatchObject({
      stage: 'returned',
      page_ref: guest!['page_ref'],
      seq: 4,
      answer_issue: 'unconfirmed',
    })
    expect((trace.mock.calls.at(-1)?.[0] as Record<string, unknown>)['answer_wait_ms']).toBeNumber()
    expect((trace.mock.calls.at(-1)?.[0] as Record<string, unknown>)['recovery_ms']).toBeNumber()
    Socket.last.play(1, id)
    hand(GUEST)
    await settle()
    expect(boards()).toHaveLength(2)
    Socket.last.say(lobby(GUEST, { how: 'won', game: 1, name: 'Seat 1' }))
    Socket.last.say(table(GUEST, 'starting', 2))
    Socket.last.play(2)
    hand(GUEST)
    await settle()
    expect(boards()).toHaveLength(3)
    expect(boards()[2]!['game_ref']).not.toBe(guest!['game_ref'])
    for (const [line] of trace.mock.calls) {
      expect(
        GameHealthInputSchema.safeParse({ ...line, page_release: 'abcdef1' }).error,
      ).toBeUndefined()
    }
  } finally {
    trace.mockRestore()
  }
})

test('a returning guest records its usable board once per page and host restore', async () => {
  const trace = spyOn(reporting, 'sendGameHealth').mockImplementation(() => {})
  try {
    open()
    const matchId = `browser-${crypto.randomUUID()}`
    const interruptedBeforeBoard = crypto.randomUUID()
    const first = crypto.randomUUID()
    const next = crypto.randomUUID()
    const rows = () =>
      trace.mock.calls.map(([line]) =>
        GameHealthInputSchema.parse({ ...line, page_release: 'abcdef1' }),
      )
    const receipts = () =>
      rows().filter(
        (line): line is TableTraceMessage =>
          line.event === 'table.trace' && line.host_restore_ref !== undefined,
      )
    const hostBack = () =>
      Socket.last.say(
        table(GUEST, 'playing', 1, {
          seats: [seat(HOST, { link: 2 }), seat(GUEST), empty(3), empty(4)],
        }),
      )
    const midgame = (priorityPlayer: number) =>
      fold(
        fullGameState(1, {
          turnInfo: { turnNumber: 5, priorityPlayer, decisionPlayer: priorityPlayer },
        }),
      )
    const offerPass = () => fold(availableActions(1, 2, [{ actionType: ActionType.Pass }]))
    Socket.last.say(table(GUEST, 'playing'))
    Socket.last.play(1, matchId, 'constructed', true, interruptedBeforeBoard)
    Socket.last.say(hostAway())
    midgame(GUEST)
    offerPass() // Late publication after the first connection dropped.
    await settle()
    expect(receipts()).toHaveLength(0)
    hostBack()
    Socket.last.play(1, matchId, 'constructed', true, first)
    midgame(GUEST)
    expect(greStore.isBrowserBoardReady).toBe(true)
    expect(greStore.canPass).toBe(false)
    await settle()
    expect(receipts()).toHaveLength(0)
    offerPass()
    expect(greStore.canPass).toBe(true)
    await settle()
    expect(receipts()).toMatchObject([
      {
        stage: 'board',
        host_restore_ref: first,
        guest_return: 'fresh-page',
        guest_board_ms: expect.any(Number),
      },
    ])
    Socket.last.say(hostAway())
    hostBack()
    Socket.last.play(1, matchId, 'constructed', true, next)
    Socket.last.say(hostAway())
    midgame(HOST) // The replacement connection already dropped too.
    await settle()
    expect(receipts()).toHaveLength(1)
    hostBack()
    Socket.last.play(1, matchId, 'constructed', true, next)
    midgame(GUEST)
    await settle()
    expect(receipts()).toHaveLength(1)
    midgame(HOST) // Same turn, but now the board can show a real wait for another seat.
    await settle()
    expect(receipts()).toMatchObject([
      { host_restore_ref: first },
      {
        stage: 'returned',
        host_restore_ref: next,
        guest_return: 'same-page',
        recovery_ms: expect.any(Number),
      },
    ])
    expect(
      rows().filter((row) => row.event === 'table.trace' && row.stage === 'interrupted'),
    ).toHaveLength(1)
    Socket.last.say(hostAway())
    hostBack()
    Socket.last.play(1, matchId, 'constructed', true, next)
    hand(GUEST)
    await settle()
    expect(receipts()).toHaveLength(2)
    room.dispose()
    open()
    hostBack()
    Socket.last.play(1, matchId, 'constructed', true, next)
    hand(GUEST)
    await settle()
    const secondPage = receipts().at(-1)
    expect(receipts()).toHaveLength(3)
    expect(secondPage).toMatchObject({ host_restore_ref: next, guest_return: 'fresh-page' })
    expect(secondPage?.page_ref).not.toEqual(receipts()[1]?.page_ref)
  } finally {
    trace.mockRestore()
  }
})

test('a guest already in the lobby is not a fresh page when it misses the original deal', async () => {
  const trace = spyOn(reporting, 'sendGameHealth').mockImplementation(() => {})
  try {
    open()
    Socket.last.say(lobby(GUEST))
    Socket.last.say(hostAway())
    Socket.last.say(table(GUEST, 'playing'))
    const ref = crypto.randomUUID()
    Socket.last.play(1, `browser-${crypto.randomUUID()}`, 'constructed', true, ref)
    hand(GUEST)
    await settle()
    expect(trace.mock.calls.at(-1)?.[0]).toMatchObject({
      stage: 'board',
      host_restore_ref: ref,
      guest_return: 'same-page',
      guest_board_ms: undefined,
    })
  } finally {
    trace.mockRestore()
  }
})

test('a knocked-out host losing the engine while others play reports a stop', async () => {
  const trace = spyOn(reporting, 'sendGameHealth').mockImplementation(() => {})
  try {
    const crash = await hostPlaying()
    Socket.last.say(table(HOST, 'playing'))
    hand(HOST)
    hand(HOST, PlayerStatus.Removed)
    expect(greStore.viewerOut).toBe(true)
    expect(greStore.gameOver).toBe(false)
    crash()
    await settle()
    expect(trace.mock.calls.at(-1)?.[0]).toMatchObject({ role: 'host', stage: 'stopped' })
  } finally {
    trace.mockRestore()
  }
})

test('a Friends host with three bots is not sampled as a solo match', async () => {
  const trace = spyOn(reporting, 'sendGameHealth').mockImplementation(() => {})
  const audience = spyOn(reporting, 'gameHealthAudience').mockReturnValue(true)
  const share = spyOn(featureGates, 'observationShare').mockReturnValue(10)
  try {
    const seats = [seat(HOST), ...[2, 3, 4].map((i) => seat(i, { kind: 'computer' }))]
    await hostPlaying(undefined, { seats, format: 'commander' }, [HOST])
    hand(HOST)
    await settle()
    expect(trace.mock.calls.map(([line]) => line)).toEqual([
      expect.objectContaining({
        role: 'host',
        play: 'friends',
        people: 1,
        seats: 4,
        stage: 'board',
      }),
    ])
  } finally {
    share.mockRestore()
    audience.mockRestore()
    trace.mockRestore()
  }
})

test('one delayed frame is reported, while a pending sample is cancelled on exit', async () => {
  const trace = spyOn(reporting, 'sendGameHealth').mockImplementation(() => {})
  const raf = ['requestAnimationFrame', 'cancelAnimationFrame'] as const
  const before = raf.map((key) => Object.getOwnPropertyDescriptor(globalThis, key))
  const callbacks = new Map<number, FrameRequestCallback>()
  const frame = mock((f: FrameRequestCallback) => {
    callbacks.set(1, f)
    return 1
  })
  Object.assign(globalThis, {
    requestAnimationFrame: frame,
    cancelAnimationFrame: (id: number) => callbacks.delete(id),
  })
  clock = spyOn(performance, 'now')
  clock.mockReturnValue(1_000)
  try {
    guestPlaying()
    expect(callbacks.size).toBe(1)
    clock.mockReturnValue(1_850)
    callbacks.get(1)!(1850)
    callbacks.clear()
    fold(fullGameState(2, { turnInfo: { turnNumber: 2 } }))
    clock.mockReturnValue(2_850)
    callbacks.get(1)!(2850)
    callbacks.clear()
    fold(fullGameState(3, { turnInfo: { turnNumber: 3 } }))
    expect(callbacks.size).toBe(1)
    room.dispose()
    await settle()
    const lines = trace.mock.calls.map(([line]) => line)
    expect(lines).toHaveLength(3)
    expect(lines[1]).toMatchObject({ stage: 'stall', samples: 1, frame_delay_ms: 850 })
    expect(lines[2]).toMatchObject({ stage: 'stopped', samples: 2, frame_delay_ms: 1000 })
    expect(callbacks.size).toBe(0)
  } finally {
    raf.forEach((key, i) => {
      const descriptor = before[i]
      if (descriptor) {
        Object.defineProperty(globalThis, key, descriptor)
      } else {
        Reflect.deleteProperty(globalThis, key)
      }
    })
    trace.mockRestore()
  }
})

/** Shared lobby rules for host and relay tables. Only the caller talks to a connection. */
import {
  archenemySeat,
  computerName,
  playingSeats,
  seatsFor,
  startProblem,
  TABLE_SEATS,
  teamTable,
  TableNameSchema,
  type CreateTable,
  type LastGame,
  type TableCloseReason,
  type TableCommand,
  type TableDeck,
  type TableEvent,
  type TableFormat,
  type TableSeat,
  type TableState,
} from './table-wire.ts'

export const HOST_SEAT = 1

export interface LobbySeat<Owner = unknown, Socket = unknown> {
  readonly number: number
  kind: TableSeat['kind']
  /** Who may take this seat back. Null once they left, so nobody can. */
  owner: Owner | null
  /** The page load that connected last. */
  page: string
  name: string | null
  deck: TableDeck | null
  ready: boolean
  link: number
  left: boolean
  player: number | null
  socket: Socket | null
}

export interface Lobby<S extends LobbySeat = LobbySeat> {
  format: TableFormat
  stage: TableState['stage']
  game: number
  last: LastGame | null
  seats: S[]
  graceMs?: number
  groupStart?: string
}
export function blank(kind: LobbySeat['kind']) {
  return {
    kind,
    owner: null,
    page: '',
    name: null,
    deck: null,
    ready: false,
    link: 0,
    left: false,
    player: null,
    socket: null,
  }
}

export function lobbyView(table: Lobby, you: LobbySeat, startChanged = false): TableState {
  return {
    format: table.format,
    stage: table.stage,
    game: table.game,
    you: you.number,
    seats: publicSeats(table),
    last: table.last,
    hostGraceMs: table.graceMs,
    groupStart: table.groupStart,
    ...(startChanged && { startChanged: true }),
  }
}

function publicSeats(table: Lobby): TableSeat[] {
  return table.seats.map((seat) => ({
    seat: seat.number,
    kind: seat.kind,
    name: seat.name,
    host: seat.number === HOST_SEAT,
    deck: seat.deck?.name ?? null,
    ready: seat.number === HOST_SEAT || seat.kind === 'computer' ? seat.deck !== null : seat.ready,
    connected: seat.socket !== null,
    link: seat.link,
    left: seat.left,
    player: seat.player,
  }))
}

/** `wanted`, or with the first free number behind it when somebody else here has that name. */
export function uniqueName(table: Lobby, seat: LobbySeat, wanted: string): string {
  const taken = new Set(
    table.seats.flatMap(({ number, name }) =>
      number !== seat.number && name !== null ? [name.toLowerCase()] : [],
    ),
  )
  return uniquePlayerName(taken, wanted)
}

export function uniquePlayerName(taken: ReadonlySet<string>, wanted: string): string {
  let name = wanted
  for (let number = 2; taken.has(name.toLowerCase()); number++) {
    const suffix = ` ${number}`
    name = wanted.slice(0, TableNameSchema.maxLength! - suffix.length).trimEnd() + suffix
  }
  return name
}

export function toLobby(table: Lobby, last: LastGame) {
  table.stage = 'lobby'
  table.last = last
  for (const seat of table.seats) {
    if (seat.left) {
      Object.assign(seat, blank('open'))
    }
    seat.ready = false
    seat.player = null
  }
}

type HangUp<S extends LobbySeat> = (seat: S, reason: TableCloseReason) => void

/** Off the table for good. During a game the seat stays marked until the game ends. */
function vacate<S extends LobbySeat>(
  table: Lobby<S>,
  seat: S,
  reason: 'left' | 'removed',
  hangUp: HangUp<S>,
) {
  hangUp(seat, reason)
  if (table.stage === 'lobby') {
    Object.assign(seat, blank('open'))
  } else {
    seat.left = true
    seat.owner = null
  }
}

export function createLobby<Owner, Socket>(
  { format, name }: CreateTable,
  owner: Owner | null,
): Lobby<LobbySeat<Owner, Socket>> {
  const seats = Array.from({ length: TABLE_SEATS }, (_, index): LobbySeat<Owner, Socket> => {
    const number = index + 1
    if (archenemySeat(format, number)) {
      const title = uniquePlayerName(new Set([name.toLowerCase()]), 'Archenemy')
      return { number, ...blank('computer'), name: title }
    }
    return { number, ...blank(number > seatsFor(format) ? 'closed' : 'open') }
  })
  Object.assign(seats[0]!, blank('person'), { owner, name })
  return { format, stage: 'lobby', game: 0, last: null, seats }
}

/** Numbers the players in seat order, so a closed seat leaves no gap. */
function start(table: Lobby) {
  table.stage = 'starting'
  table.game++
  let player = 0
  for (const seat of playingSeats(table.seats)) {
    seat.player = ++player
  }
}

/** Tells the page that runs the game whom to deal in. Nobody else ever gets a list. */
export function lobbyDeal(table: Lobby): Extract<TableEvent, { type: 'deal' }> {
  return {
    type: 'deal',
    game: table.game,
    format: table.format,
    players: table.seats.flatMap(({ number, kind, player, deck }) =>
      player === null || deck === null ? [] : [{ seat: number, person: kind === 'person', deck }],
    ),
  }
}

/** The transport handles `close`, which tears down the whole table. */
type SeatCommand = Exclude<TableCommand, { type: 'close' }>

/** Whether the table changed. False for a command that does not fit the stage or the seat. */
export function applyLobby<S extends LobbySeat>(
  table: Lobby<S>,
  seat: S,
  command: SeatCommand,
  hangUp: HangUp<S>,
): boolean {
  const lobby = table.stage === 'lobby'
  switch (command.type) {
    case 'name':
      seat.name = uniqueName(table, seat, command.name)
      return true
    case 'deck':
      if (lobby) {
        seat.deck = command.deck
        seat.ready = false
      }
      return lobby
    case 'ready':
      if (!lobby || seat.number === HOST_SEAT || seat.deck === null) {
        return false
      }
      seat.ready = command.ready
      return true
    case 'leave':
      if (seat.number === HOST_SEAT) {
        return false
      }
      vacate(table, seat, 'left', hangUp)
      return true
    default:
      return seat.number === HOST_SEAT && applyHost(table, command, hangUp)
  }
}

function applyHost<S extends LobbySeat>(
  table: Lobby<S>,
  command: Exclude<SeatCommand, { type: 'name' | 'deck' | 'ready' | 'leave' }>,
  hangUp: HangUp<S>,
): boolean {
  const lobby = table.stage === 'lobby'
  switch (command.type) {
    case 'seat':
    case 'computer': {
      const seat = table.seats[command.seat - 1]!
      if (
        !lobby ||
        seat.kind === 'person' ||
        (command.type === 'seat' &&
          (archenemySeat(table.format, command.seat) ||
            (teamTable(table.format) && command.to === 'closed'))) ||
        seat.number > seatsFor(table.format) ||
        (table.format === 'draft' && command.type === 'computer')
      ) {
        return false
      }
      if (command.type === 'seat') {
        Object.assign(seat, blank(command.to))
      } else {
        const name = uniqueName(table, seat, computerName(command.deck.name))
        Object.assign(seat, blank('computer'), { name, deck: command.deck })
      }
      return true
    }
    case 'remove': {
      const seat = table.seats[command.seat - 1]!
      if (seat.number === HOST_SEAT || seat.owner === null || (!lobby && seat.socket !== null)) {
        return false
      }
      vacate(table, seat, 'removed', hangUp)
      return true
    }
    case 'start': {
      const withGroup = command.groupStart !== undefined
      if (
        !lobby ||
        (teamTable(table.format) &&
          table.seats.some((s) => s.kind === 'closed' || s.kind === 'open')) ||
        (withGroup && command.groupStart !== table.groupStart) ||
        startProblem(publicSeats(table), withGroup) !== null
      ) {
        return false
      }
      start(table)
      return true
    }
    case 'started':
      if (table.stage !== 'starting' || command.game !== table.game) {
        return false
      }
      table.stage = 'playing'
      return true
    case 'failed': {
      if (lobby || command.game !== table.game) {
        return false
      }
      if (table.stage === 'playing') {
        toLobby(table, { how: 'failed', game: table.game, begun: true, refused: null })
        return true
      }
      const seat = table.seats.find(({ player }) => player !== null && player === command.player)
      const refused = seat?.deck ? { name: seat.name ?? '', deck: seat.deck.name } : null
      toLobby(table, { how: 'failed', game: table.game, refused })
      return true
    }
    case 'finished': {
      const { game, winner } = command
      const seat = table.seats.find(({ player }) => player !== null && player === winner)
      if (table.stage !== 'playing' || game !== table.game) {
        return false
      }
      if (winner === null || winner === 'computers') {
        toLobby(table, { how: winner ?? 'draw', game })
      } else if (teamTable(table.format)) {
        if (winner !== 1 && winner !== 2) {
          return false
        }
        const split = table.format === 'commander-archenemy' ? 3 : 2
        const names = table.seats.slice(winner === 1 ? 0 : split, winner === 1 ? split : undefined)
        toLobby(table, { how: 'won', game, name: names.map((s) => s.name).join(' and ') })
      } else if (seat) {
        toLobby(table, { how: 'won', game, name: seat.name ?? '' })
      } else {
        return false
      }
      return true
    }
    case 'stop':
      if (lobby || command.game !== table.game) {
        return false
      }
      toLobby(table, { how: 'stopped', game: table.game })
      return true
  }
}

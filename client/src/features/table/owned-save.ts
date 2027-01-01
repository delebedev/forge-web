/** Only the host keeps the table. Each guest keeps a private ticket for one seat. */
import { z } from 'zod'
import { localStore, lockStorage } from '@shared/browser-storage'
import { ForwardCodeSchema } from '@contract/forward-wire'
import { createLobby, type Lobby, type LobbySeat } from '@contract/table-lobby'
import {
  LastGameSchema,
  TABLE_SEATS,
  TableDeckSchema,
  TableFormatSchema,
  TableNameSchema,
  TableSeatSchema,
  TableStateSchema,
  type TableState,
  type CreateTable,
} from '@contract/table-wire'

const LAST_GUEST = 'forge-table-last-guest'
const GuestReturn = z.object({
  code: ForwardCodeSchema,
  as: z.number().int().min(1).max(9),
  host: TableNameSchema,
  seat: TableStateSchema.shape.you,
  game: TableStateSchema.shape.game,
  format: TableFormatSchema,
})
export type GuestReturn = z.infer<typeof GuestReturn>

const HOST = 'forge-table-host-v1'
const HOST_LOCK = 'forge-table-host:'
export const ownedHostLock = (code: string) => HOST_LOCK + code

/** Only one owned table can be saved here. Read its existing lock without taking a new one. */
export async function noLocalTableHost(): Promise<boolean> {
  const state = await navigator.locks?.query().catch(() => undefined)
  return state?.held?.every(({ name }) => !name?.startsWith(HOST_LOCK)) ?? false
}

const ticketKey = (code: string, as: number) => `forge-table-seat-v1:${code}:${as}`
const Credential = z.string().regex(/^[0-9a-f]{32}$/)
export const Ticket = z.object({ credential: Credential, confirmed: z.boolean() })
export type GuestTicket = z.infer<typeof Ticket>
export type Seat = LobbySeat<string, number>
export interface OwnedTable {
  code: string
  secret: string
  lobby: Lobby<Seat>
}

const HostRecord = z.object({
  code: ForwardCodeSchema,
  secret: z.string().regex(/^[0-9a-f]{64}$/),
  lobby: z.object({
    format: TableFormatSchema,
    stage: z.enum(['lobby', 'starting', 'playing']),
    game: z.number().int().min(0),
    last: LastGameSchema.nullable(),
    seats: z
      .array(
        TableSeatSchema.pick({
          kind: true,
          ready: true,
          left: true,
          player: true,
          link: true,
        }).extend({
          number: TableSeatSchema.shape.seat,
          name: TableNameSchema.nullable(),
          owner: Credential.nullable(),
          deck: TableDeckSchema.nullable(),
        }),
      )
      .length(TABLE_SEATS),
  }),
})

function read(key: string): unknown {
  try {
    return JSON.parse(localStore.getItem(key) ?? 'null')
  } catch {
    return null
  }
}

export function loadHost(): OwnedTable | undefined {
  const saved = HostRecord.safeParse(read(HOST)).data
  if (!saved || !saved.lobby.seats.every((seat, i) => seat.number === i + 1)) {
    return undefined
  }
  // A new browser document cannot inherit the previous page's connections.
  return {
    ...saved,
    lobby: {
      ...saved.lobby,
      seats: saved.lobby.seats.map((seat) => ({ ...seat, page: '', socket: null })),
    },
  }
}

export function ownedHostCode(): string | undefined {
  return loadHost()?.code
}

export function storeHost(table: OwnedTable): boolean {
  return localStore.setItem(HOST, JSON.stringify(table))
}

export function forgetHost(code: string): void {
  if (ownedHostCode() === code) {
    localStore.removeItem(HOST)
  }
}

export function createHost(identity: { code: string; secret: string }, settings: CreateTable) {
  return lockStorage(HOST, () => {
    const existing = ownedHostCode()
    if (existing) {
      return { problem: 'busy', code: existing } as const
    }
    const table = { ...identity, lobby: createLobby<string, number>(settings, null) }
    if (!storeHost(table)) {
      localStore.removeItem(HOST)
      return { problem: 'cookies' } as const
    }
    return { code: identity.code }
  })
}

export function guestTicket(code: string, as: number, fresh = false): Promise<GuestTicket> {
  const key = ticketKey(code, as)
  return lockStorage(key, () => {
    const saved = Ticket.safeParse(read(key)).data
    // A public address scanned from a new device cannot authenticate an old seat.
    // Never send it a previously issued ticket.
    if (fresh && ownedHostCode() === code) {
      throw new Error('Use the saved table')
    }
    if (saved && !fresh) {
      return saved
    }
    const ticket = { credential: crypto.randomUUID().replaceAll('-', ''), confirmed: false }
    // The host may have ended a game while this guest was away. A new scan
    // can start, but an abandoned one must leave the previous ticket intact.
    // confirmSeat replaces it only once the host admits this guest.
    if (fresh && saved?.confirmed) {
      return ticket
    }
    if (!localStore.setItem(key, JSON.stringify(ticket))) {
      localStore.removeItem(key)
      throw new Error('Could not save the seat.')
    }
    return ticket
  })
}

export function confirmSeat(code: string, as: number, ticket: GuestTicket) {
  if (ticket.confirmed) {
    return
  }
  ticket.confirmed = true
  localStore.setItem(ticketKey(code, as), JSON.stringify(ticket))
}

function hasGuestTicket(code: string, as: number) {
  return Ticket.safeParse(read(ticketKey(code, as))).data?.confirmed === true
}

/** Only the most recently seen game gets a shortcut. Tickets remain scoped to each table.
 * The host sends a fresh view when the player returns. */
export function savedGuest(): GuestReturn | undefined {
  const saved = GuestReturn.safeParse(read(LAST_GUEST)).data
  if (!saved || !hasGuestTicket(saved.code, saved.as)) {
    return undefined
  }
  return saved
}

export function hasSavedTable(code?: string, as = 1) {
  const host = ownedHostCode()
  const guest = savedGuest()
  if (code === undefined) {
    return !!host || !!guest
  }
  return (as === 1 && host === code) || (guest?.code === code && guest.as === as)
}

export function localTableAccess(code: string | undefined, as: number) {
  if (hasSavedTable(code, as)) {
    return 'return'
  }
  return code && as === 1 && hasGuestTicket(code, as) ? 'reinvite' : false
}

export function rememberGame(code: string, as: number, table: TableState) {
  const me = table.seats[table.you - 1]
  if (table.stage === 'playing' && me?.player && !me.left) {
    const marker: GuestReturn = {
      code,
      as,
      seat: table.you,
      game: table.game,
      format: table.format,
      host: table.seats[0]?.name ?? 'Host',
    }
    localStore.setItem(LAST_GUEST, JSON.stringify(marker))
  } else {
    forgetGameShortcut(code, as)
  }
}

function forgetGameShortcut(code: string, as: number) {
  const saved = GuestReturn.safeParse(read(LAST_GUEST)).data
  if (saved?.code === code && saved.as === as) {
    localStore.removeItem(LAST_GUEST)
  }
}

export function forgetSeat(code: string, as: number, ticket: GuestTicket) {
  const key = ticketKey(code, as)
  if (Ticket.safeParse(read(key)).data?.credential === ticket.credential) {
    localStore.removeItem(key)
    forgetGameShortcut(code, as)
  }
}

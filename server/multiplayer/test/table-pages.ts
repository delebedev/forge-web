/** Private tables for tests: a relay, and pages that talk to it over real sockets. */
import { expect } from 'bun:test'
import {
  TABLE_SOCKET,
  TableCodeSchema,
  tableCloseReason,
  TableEventSchema,
  type CreateTable,
  type TableCommand,
  type TableEvent,
  type TableState,
} from '../../contract/table-wire.ts'
import { Multiplayer } from '../index.ts'
import type { RelayClock } from './relay-clock.ts'
import { testServer } from '../../test/test-support.ts'

const ORIGIN = 'http://127.0.0.1:5173'
export let server: ReturnType<typeof testServer>
export let relay: Multiplayer

/** With `tablesFile`, a relay that keeps its tables over a restart. */
export function start(tablesFile?: string) {
  relay = new Multiplayer(ORIGIN, tablesFile)
  server = testServer({}, { multiplayer: relay })
}

export async function browser() {
  const response = await server.request('/api/friends/status', { headers: { Origin: ORIGIN } })
  return response.headers.get('Set-Cookie')!.split(';')[0]!
}

export const post = (cookie: string | null, body: unknown, origin = ORIGIN) =>
  server.post('/api/friends/tables', body, { Origin: origin, ...(cookie && { Cookie: cookie }) })

export async function create(cookie: string, format: CreateTable['format'] = 'commander') {
  const response = await post(cookie, { format, name: 'Ann' })
  expect(response.status).toBe(201)
  expect(response.headers.get('Cache-Control')).toBe('no-store')
  return TableCodeSchema.parse(await response.json()).code
}

let pages = 0
export const newPage = () => (++pages).toString(16).padStart(16, '0')

/** One connection of a page. `sync` returns once the relay handled everything sent before it. */
export function connect(
  code: string,
  cookie: string | null,
  query: Record<string, string | number> = {},
  base = server.base,
) {
  const asked = new URLSearchParams({ v: '1', page: newPage() })
  for (const [name, value] of Object.entries(query)) {
    asked.set(name, String(value))
  }
  const ClientWebSocket = WebSocket as unknown as {
    new (url: string, options: Bun.WebSocketOptions): WebSocket & { ping: () => void }
  }
  const ws = new ClientWebSocket(`${base.replace('http:', 'ws:')}${TABLE_SOCKET}${code}?${asked}`, {
    headers: { Origin: ORIGIN, ...(cookie && { Cookie: cookie }) },
  })
  ws.binaryType = 'arraybuffer'
  /** Every text message as it came, before the schema drops what it does not know. */
  const texts: string[] = []
  const events: TableEvent[] = []
  const packets: number[][] = []
  ws.addEventListener('message', ({ data }) => {
    if (typeof data === 'string') {
      texts.push(data)
      events.push(TableEventSchema.parse(JSON.parse(data)))
    } else {
      packets.push([...new Uint8Array(data as ArrayBuffer)])
    }
  })
  const closed = new Promise<CloseEvent>((resolve) => ws.addEventListener('close', resolve))
  const opened = new Promise((resolve) => ws.addEventListener('open', resolve))
  const page = {
    ws,
    texts,
    events,
    packets,
    closed,
    /** The relay's reason, or the bare code of a lost connection. */
    ended: async () => {
      const { code: why } = await closed
      return tableCloseReason(why) ?? why
    },
    sync: async (): Promise<TableState> => {
      await opened
      const answered = new Promise((resolve) =>
        ws.addEventListener('pong' as 'message', resolve, { once: true }),
      )
      ws.ping()
      const lost = closed.then(({ code: why }) => {
        throw new Error(`The connection closed with ${why}`)
      })
      await Promise.race([answered, lost])
      const tables = events.flatMap((event) => (event.type === 'table' ? [event.table] : []))
      return tables.at(-1)!
    },
    say: async (...commands: TableCommand[]) => {
      await opened
      for (const command of commands) {
        ws.send(JSON.stringify(command))
      }
      return page.sync()
    },
    packet: async (...bytes: number[]) => {
      await opened
      ws.send(Uint8Array.from(bytes))
      return page.sync()
    },
    seat: async (number: number) => (await page.sync()).seats[number - 1]!,
  }
  return page
}
export type Page = ReturnType<typeof connect>

/** A lost connection, once the relay has noticed it. */
export async function drop(page: Page, seat: number, watcher: Page) {
  page.ws.close()
  await page.closed
  await until(async () => !(await watcher.seat(seat)).connected)
}

export async function until(done: () => boolean | Promise<boolean>) {
  for (let attempt = 0; attempt < 500; attempt++) {
    if (await done()) {
      return
    }
    await new Promise((resolve) => setImmediate(resolve))
  }
  throw new Error('The relay never got there')
}

export const LEAVE = JSON.stringify({ type: 'leave' })
export const CLOSE = JSON.stringify({ type: 'close' })

/**
 * Lets time pass while these pages answer the relay's pings. One `sync` does not wait for such an answer, so the
 * steps are much shorter than the time between two pings.
 */
export async function pass(
  clock: RelayClock,
  ms: number,
  ...pages: { sync: () => Promise<unknown> }[]
) {
  for (let left = ms; left > 0; left -= 10_000) {
    clock.advance(Math.min(left, 10_000))
    await Promise.all(pages.map((page) => page.sync()))
  }
}

export const deck = (name: string) => ({ name, list: `1 Secret of ${name}` })
export const kinds = ({ seats }: TableState) => seats.map(({ kind }) => kind)

/** Ann hosts; the others sit down in order, everybody ready, the seats left over closed. */
export async function seated(guests: number) {
  const cookies = await Promise.all(Array.from({ length: guests + 1 }, browser))
  const code = await create(cookies[0]!)
  const hostPage = newPage()
  const host = connect(code, cookies[0]!, { page: hostPage })
  await host.say({ type: 'deck', deck: deck('Host') })
  const people: Page[] = []
  for (const cookie of cookies.slice(1)) {
    const guest = connect(code, cookie)
    await guest.say(
      { type: 'deck', deck: deck(`Guest ${people.length + 2}`) },
      { type: 'ready', ready: true },
    )
    people.push(guest)
  }
  for (let seat = guests + 2; seat <= 4; seat++) {
    await host.say({ type: 'seat', seat, to: 'closed' })
  }
  return { cookies, code, host, hostPage, guests: people }
}

export async function playing(guests: number) {
  const table = await seated(guests)
  const state = await table.host.say({ type: 'start' }, { type: 'started', game: 1 })
  expect(state).toMatchObject({ stage: 'playing', game: 1 })
  return table
}

export function stop() {
  relay.stop()
  void server.stop()
}

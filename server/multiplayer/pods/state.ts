import type { ServerWebSocket } from 'bun'
import type { PodState } from '../../contract/pod-wire.ts'
import type { Device, TableDeck } from '../../contract/table-wire.ts'
import { sendOrClose, type SocketUse } from '../access.ts'
import type { Draft } from './draft.ts'
import type { ReservedDuel } from '../tables/relay.ts'

export type PodSocket = ServerWebSocket<PodSocketData>

export interface Person {
  browserId: string
  seat: number
  name: string
  socket: PodSocket | null
  deck: TableDeck | null
  challenging: number | null
  duel: Duel | null
}

export interface Duel {
  table: ReservedDuel
  host: Person
  guest: Person
}

export function personAt(browserId: string, name: string, seat: number): Person {
  return { browserId, name, seat, socket: null, deck: null, challenging: null, duel: null }
}

export interface Pod {
  code: string
  host: Person
  people: Map<string, Person>
  revision: number
  draft: Draft | null
  duels: Set<Duel>
  createdAt: number
  /** Times somebody took a seat who did not have one, and the most seated at once. */
  guests: number
  peak: number
  /** For the log. Guests in the order they took a seat. */
  hostDevice: Device
  guestDevices: Device[]
  /** Games dealt between two of its players. */
  games: number
  grace?: ReturnType<typeof setTimeout>
}

export interface PodSocketData extends SocketUse {
  pod: true
  code: string
  browserId: string
  page: string | null
  device: Device
  place: { pod: Pod; person: Person } | null
}

export function send(pod: Pod, person: Person) {
  if (person.socket === null) {
    return
  }
  const { draft } = pod
  const pending = new Set(draft?.pending.map(({ seat }) => seat))
  const people = [...pod.people.values()]
    .sort((a, b) => a.seat - b.seat)
    .map(({ seat, name, socket, deck, challenging, duel }) => {
      const view = draft?.views.get(seat)
      return {
        seat,
        name,
        connected: socket !== null,
        waiting:
          pending.has(seat) ||
          (draft !== null &&
            view !== undefined &&
            !view.complete &&
            draft.checkpoint.picks.some((pick) => pick.seat === seat && pick.turn === view.turn)),
        ready: deck !== null,
        challenging,
        playing: duel !== null,
      }
    })
  const state: PodState = {
    revision: pod.revision,
    you: person.seat,
    host: pod.host.seat,
    people,
    packSets: draft?.checkpoint.packSets ?? null,
    view: draft?.views.get(person.seat) ?? null,
    submitted: pending.has(person.seat),
    deck: person.deck,
    duel:
      person.duel === null
        ? null
        : { code: person.duel.table.code, host: person.duel.host === person },
    recovery:
      draft !== null && person === pod.host
        ? { checkpoint: draft.checkpoint, pending: draft.pending }
        : null,
  }
  sendOrClose(person.socket, JSON.stringify(state))
}

export function publish(pod: Pod) {
  for (const person of pod.people.values()) {
    send(pod, person)
  }
}

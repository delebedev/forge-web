import type { Server, ServerWebSocket } from 'bun'
import { randomBytes } from 'node:crypto'
import {
  CreatePodSchema,
  POD_SIZE,
  POD_SOCKET,
  POD_VERSION,
  PodCommandSchema,
  type PodCommand,
  type PodState,
} from './contract/pod-wire.ts'
import {
  HOST_GRACE_MS,
  TABLE_CLOSE,
  type TableCloseReason,
  type TableCode,
} from './contract/table-wire.ts'
import {
  acceptFrame,
  NO_STORE,
  parseRelayJson,
  ping,
  PING_MS,
  sendOrClose,
  socketUse,
  uniquePlayerName,
  type FriendAccess,
  type SocketUse,
} from './friend-access.ts'
import { empty, json, readBounded, type Routes } from './platform/http.ts'
import { acceptCheckpoint, recordPick, type Draft } from './pod-draft.ts'

const MAX_PODS = 64
const MAX_CREATE_BYTES = 4096

type PodSocket = ServerWebSocket<PodSocketData>

interface Person {
  browserId: string
  seat: number
  name: string
  socket: PodSocket | null
}

interface Pod {
  code: string
  host: Person
  people: Map<string, Person>
  revision: number
  draft: Draft | null
  grace?: ReturnType<typeof setTimeout>
}

export interface PodSocketData extends SocketUse {
  pod: true
  code: string
  browserId: string
  compatible: boolean
  place: { pod: Pod; person: Person } | null
}

function nameFor(pod: Pod, browserId: string, wanted: string): string {
  const taken = new Set(
    [...pod.people.values()]
      .filter((person) => person.browserId !== browserId)
      .map(({ name }) => name.toLowerCase()),
  )
  return uniquePlayerName(taken, wanted)
}

function refuse(socket: PodSocket, reason: TableCloseReason) {
  socket.data.place = null
  socket.close(TABLE_CLOSE[reason], reason)
}

function hangUp(person: Person, reason: TableCloseReason) {
  const { socket } = person
  if (socket !== null) {
    person.socket = null
    refuse(socket, reason)
  }
}

function send(pod: Pod, person: Person) {
  if (person.socket === null) {
    return
  }
  const { draft } = pod
  const pending = new Set(draft?.pending.map(({ seat }) => seat))
  const people = [...pod.people.values()]
    .sort((a, b) => a.seat - b.seat)
    .map(({ seat, name, socket }) => {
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
        ready: false,
        challenging: null,
        playing: false,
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
    deck: null,
    duel: null,
    recovery:
      draft !== null && person === pod.host
        ? { checkpoint: draft.checkpoint, pending: draft.pending }
        : null,
  }
  sendOrClose(person.socket, JSON.stringify(state))
}

function publish(pod: Pod) {
  for (const person of pod.people.values()) {
    send(pod, person)
  }
}

export class PodRelay {
  private readonly pods = new Map<string, Pod>()
  private timer?: ReturnType<typeof setInterval>

  private readonly access: FriendAccess

  constructor(access: FriendAccess) {
    this.access = access
  }

  routes(): Routes {
    return {
      '/api/friends/pods': {
        POST: async ({ req, ip }) => {
          const browserId = this.access.creator(req, ip)
          if (typeof browserId === 'number') {
            return empty(browserId, NO_STORE)
          }
          const body = await readBounded(req, MAX_CREATE_BYTES)
          const wanted = body && parseRelayJson(CreatePodSchema, new TextDecoder().decode(body))
          if (wanted === null) {
            return empty(400, NO_STORE)
          }
          for (const pod of this.pods.values()) {
            if (pod.host.browserId === browserId) {
              return json({ code: pod.code } satisfies TableCode, 409, NO_STORE)
            }
          }
          if (this.pods.size >= MAX_PODS) {
            return empty(503, NO_STORE)
          }
          const code = randomBytes(16).toString('hex')
          const host: Person = { browserId, name: wanted.name, seat: 0, socket: null }
          const pod: Pod = {
            code,
            host,
            people: new Map([[browserId, host]]),
            revision: 0,
            draft: null,
          }
          this.pods.set(code, pod)
          this.awaitHost(pod)
          this.timer ??= setInterval(() => this.pingAll(), PING_MS).unref()
          return json({ code } satisfies TableCode, 201, NO_STORE)
        },
      },
    }
  }

  matches(url: URL): boolean {
    return url.pathname.startsWith(POD_SOCKET)
  }

  upgrade(req: Request, url: URL, server: Server<PodSocketData>, ip: string): Response | undefined {
    const browserId = this.access.connector(req, ip)
    if (browserId === null) {
      return empty(404, NO_STORE)
    }
    const data: PodSocketData = {
      pod: true,
      code: url.pathname.slice(POD_SOCKET.length),
      browserId,
      compatible: url.searchParams.get('v') === String(POD_VERSION),
      place: null,
      ...socketUse(Date.now()),
    }
    return server.upgrade(req, { headers: NO_STORE, data }) ? undefined : empty(404, NO_STORE)
  }

  open(socket: PodSocket) {
    const { code, browserId, compatible } = socket.data
    if (!compatible) {
      return refuse(socket, 'protocol')
    }
    const pod = this.pods.get(code)
    if (pod === undefined) {
      return refuse(socket, 'gone')
    }
    let person = pod.people.get(browserId)
    if (person === undefined) {
      if (pod.draft !== null) {
        return refuse(socket, 'started')
      }
      const taken = new Set([...pod.people.values()].map(({ seat }) => seat))
      let seat = 0
      while (taken.has(seat)) {
        seat++
      }
      if (seat === POD_SIZE) {
        return refuse(socket, 'full')
      }
      person = {
        browserId,
        seat,
        name: nameFor(pod, browserId, `Player ${seat + 1}`),
        socket: null,
      }
      pod.people.set(browserId, person)
    }
    if (person === pod.host) {
      clearTimeout(pod.grace)
    }
    if (person.socket === null && pod.draft === null) {
      pod.revision++
    }
    hangUp(person, 'elsewhere')
    person.socket = socket
    socket.data.place = { pod, person }
    publish(pod)
  }

  message(socket: PodSocket, data: string | Buffer) {
    const { place } = socket.data
    if (place === null) {
      return
    }
    if (!acceptFrame(socket.data, Buffer.byteLength(data), Date.now())) {
      this.close(socket)
      socket.close(1008, 'Frame rate exceeded')
      return
    }
    const command = typeof data === 'string' ? parseRelayJson(PodCommandSchema, data) : null
    if (command === null) {
      this.close(socket)
      refuse(socket, 'protocol')
      return
    }
    if (this.apply(place.pod, place.person, command)) {
      publish(place.pod)
    } else {
      send(place.pod, place.person)
    }
  }

  close(socket: PodSocket) {
    const { place } = socket.data
    if (place === null) {
      return
    }
    socket.data.place = null
    const { pod, person } = place
    person.socket = null
    if (pod.draft === null) {
      pod.revision++
    }
    if (person === pod.host) {
      this.awaitHost(pod)
    }
    publish(pod)
  }

  stop() {
    for (const pod of this.pods.values()) {
      this.end(pod, 'restart')
    }
  }

  private apply(pod: Pod, person: Person, command: PodCommand): boolean {
    switch (command.type) {
      case 'pick':
        return pod.draft !== null && recordPick(pod.draft, person.seat, command.pick)
      case 'commit': {
        if (person !== pod.host || command.revision !== pod.revision) {
          return false
        }
        const people = [...pod.people.values()]
        if (pod.draft === null && people.some(({ socket }) => socket === null)) {
          return false
        }
        const seats = people.map(({ seat }) => seat).sort((a, b) => a - b)
        const draft = acceptCheckpoint(command, seats, pod.draft)
        if (draft === null) {
          return false
        }
        pod.draft = draft
        break
      }
      case 'name': {
        if (pod.draft !== null) {
          return false
        }
        const name = nameFor(pod, person.browserId, command.name)
        if (person.name === name) {
          return false
        }
        person.name = name
        break
      }
      case 'swap': {
        if (pod.draft !== null || person !== pod.host || command.from === command.to) {
          return false
        }
        const people = [...pod.people.values()]
        const from = people.find(({ seat }) => seat === command.from)
        const to = people.find(({ seat }) => seat === command.to)
        if (from === undefined && to === undefined) {
          return false
        }
        if (from !== undefined) {
          from.seat = command.to
        }
        if (to !== undefined) {
          to.seat = command.from
        }
        break
      }
      case 'remove': {
        const removed = [...pod.people.values()].find(({ seat }) => seat === command.seat)
        if (
          pod.draft !== null ||
          person !== pod.host ||
          removed === undefined ||
          removed === pod.host
        ) {
          return false
        }
        this.vacate(pod, removed, 'removed')
        break
      }
      case 'leave':
        if (pod.draft !== null || person === pod.host) {
          return false
        }
        this.vacate(pod, person, 'left')
        break
      case 'close':
        if (person !== pod.host) {
          return false
        }
        hangUp(person, 'left')
        this.end(pod, 'hostLeft')
        return true
      default:
        return false
    }
    pod.revision++
    return true
  }

  private vacate(pod: Pod, person: Person, why: 'left' | 'removed') {
    pod.people.delete(person.browserId)
    hangUp(person, why)
  }

  private awaitHost(pod: Pod) {
    clearTimeout(pod.grace)
    pod.grace = setTimeout(() => this.end(pod, 'hostLeft'), HOST_GRACE_MS).unref()
  }

  private pingAll() {
    const now = Date.now()
    for (const { people } of this.pods.values()) {
      for (const { socket } of people.values()) {
        if (socket !== null) {
          ping(socket, now)
        }
      }
    }
  }

  private end(pod: Pod, reason: TableCloseReason) {
    this.pods.delete(pod.code)
    clearTimeout(pod.grace)
    for (const person of pod.people.values()) {
      hangUp(person, reason)
    }
    if (this.pods.size === 0) {
      clearInterval(this.timer)
      this.timer = undefined
    }
  }
}

import type { Server } from 'bun'
import { randomBytes } from 'node:crypto'
import { readPodDeck } from '../../contract/limited-deck.ts'
import {
  CreatePodSchema,
  POD_SIZE,
  POD_SOCKET,
  POD_VERSION,
  PodCommandSchema,
  type PodCommand,
} from '../../contract/pod-wire.ts'
import {
  DeviceSchema,
  HOST_GRACE_MS,
  LOBBY_GRACE_MS,
  RelayPageSchema,
  TABLE_CLOSE,
  type TableCloseReason,
  type TableCode,
} from '../../contract/table-wire.ts'
import {
  acceptFrame,
  browserLogId,
  NO_STORE,
  parseRelayJson,
  ping,
  PING_MS,
  secondsSince,
  socketUse,
  uniquePlayerName,
  type FriendAccess,
} from '../access.ts'
import { pauseSocket, RESTART_GRACE_MS, type Handover } from '../handover.ts'
import { empty, json, readBounded, type Routes } from '../../platform/http.ts'
import { Logger } from '../../platform/log.ts'
import { acceptCheckpoint, recordPick } from './draft.ts'
import {
  personAt,
  publish,
  send,
  type Duel,
  type Person,
  type Pod,
  type PodSocket,
  type PodSocketData,
} from './state.ts'
import type { ReservedDuel, TableRelay } from '../tables/relay.ts'

const MAX_PODS = 64
const MAX_CREATE_BYTES = 4096

type EndReason = 'host-closed' | 'host-gone' | 'incompatible' | 'shutdown'

/**
 * One line per pod when it ends. `host` is a one-way hash of the host's relay cookie. Lines never carry codes, names,
 * lists, cards, cookies or addresses.
 */
const log = new Logger('forge.web.server.friends.PodRelay')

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

function hangUp(person: Person, reason: TableCloseReason | 'paused') {
  const { socket } = person
  if (socket !== null) {
    person.socket = null
    if (reason === 'paused') {
      socket.data.place = null
      pauseSocket(socket)
    } else {
      refuse(socket, reason)
    }
  }
}

type Stage = 'lobby' | 'drafting' | 'building' | 'playing'

function stageOf({ draft, duels }: Pod): Stage {
  if (draft === null) {
    return 'lobby'
  }
  if ([...draft.views.values()].some(({ complete }) => !complete)) {
    return 'drafting'
  }
  return [...duels].some(({ table }) => table.playing()) ? 'playing' : 'building'
}

/** Before the draft, and after it while no pair plays, a pod waits for its host like a table's lobby. */
function graceFor(pod: Pod): number {
  const stage = stageOf(pod)
  return stage === 'lobby' || stage === 'building' ? LOBBY_GRACE_MS : HOST_GRACE_MS
}

export class PodRelay {
  private readonly pods = new Map<string, Pod>()
  private timer?: ReturnType<typeof setInterval>

  private readonly access: FriendAccess
  private readonly tables: TableRelay
  private readonly handover: Handover

  constructor(access: FriendAccess, tables: TableRelay, handover: Handover) {
    this.access = access
    this.tables = tables
    this.handover = handover
  }

  restore(saved: readonly Pod[]) {
    for (const pod of saved) {
      this.add(pod, Math.max(RESTART_GRACE_MS, graceFor(pod)))
    }
    log.info('Pods restored', { restored: saved.length, open: this.pods.size })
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
          if (this.handover.stopping) {
            return empty(503, NO_STORE)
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
          const host = personAt(browserId, wanted.name, 0)
          const pod: Pod = {
            code,
            host,
            people: new Map([[browserId, host]]),
            revision: 0,
            draft: null,
            duels: new Set(),
            createdAt: Date.now(),
            guests: 0,
            hostDevice: 'unknown',
            guestDevices: [],
            peak: 1,
            games: 0,
          }
          this.add(pod)
          return json({ code } satisfies TableCode, 201, NO_STORE)
        },
      },
    }
  }

  upgrade(req: Request, url: URL, server: Server<PodSocketData>, ip: string): Response | undefined {
    const code = url.pathname.slice(POD_SOCKET.length)
    if (this.handover.refuses(this.pods.has(code))) {
      return empty(503, NO_STORE)
    }
    const browserId = this.access.connector(req, ip)
    if (browserId === null) {
      return empty(404, NO_STORE)
    }
    const page = RelayPageSchema.safeParse(url.searchParams.get('page'))
    const data: PodSocketData = {
      pod: true,
      code,
      browserId,
      page: page.success && url.searchParams.get('v') === String(POD_VERSION) ? page.data : null,
      device: DeviceSchema.parse(url.searchParams.get('device')),
      place: null,
      ...socketUse(Date.now()),
    }
    return server.upgrade(req, { headers: NO_STORE, data }) ? undefined : empty(404, NO_STORE)
  }

  open(socket: PodSocket) {
    const { code, browserId, page, device } = socket.data
    if (page === null) {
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
      person = personAt(browserId, nameFor(pod, browserId, `Player ${seat + 1}`), seat)
      pod.people.set(browserId, person)
      pod.guests++
      pod.guestDevices.push(device)
      pod.peak = Math.max(pod.peak, pod.people.size)
    }
    // Both links belong to the page running the worker. Losing either is not a reload.
    const hostPage =
      person.duel?.host === person ? person.duel.table.hostPage(person.socket !== null) : null
    if (hostPage !== null && hostPage !== page) {
      return refuse(socket, 'hosting')
    }
    if (person === pod.host) {
      if (pod.hostDevice === 'unknown') {
        pod.hostDevice = device
      }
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
    this.clearChallenges(pod, person)
    if (pod.draft === null) {
      pod.revision++
    }
    if (person === pod.host) {
      this.awaitHost(pod, graceFor(pod))
    }
    publish(pod)
  }

  /** Where each pod is now. Read before the tables stop, which ends the running games. */
  stages(): Map<Pod, Stage> {
    return new Map([...this.pods.values()].map((pod) => [pod, stageOf(pod)]))
  }

  kept(): Pod[] {
    return [...this.pods.values()]
  }

  /** Lets the pages of saved pods wait for the next server, or ends every pod. */
  stop(saved: boolean, stages: ReadonlyMap<Pod, Stage>) {
    if (saved) {
      log.info('Pods saved', { saved: this.pods.size })
    }
    for (const pod of this.pods.values()) {
      if (saved) {
        this.remove(pod, 'paused')
      } else {
        this.end(pod, 'shutdown', 'restart', stages.get(pod))
      }
    }
  }

  private add(pod: Pod, grace = HOST_GRACE_MS) {
    this.pods.set(pod.code, pod)
    this.awaitHost(pod, grace)
    this.timer ??= setInterval(() => this.pingAll(), PING_MS).unref()
  }

  private apply(pod: Pod, person: Person, command: PodCommand): boolean {
    switch (command.type) {
      case 'deck': {
        const view = pod.draft?.views.get(person.seat)
        if (
          !view?.complete ||
          person.duel !== null ||
          (command.deck && !readPodDeck(command.deck.list, view.pool))
        ) {
          return false
        }
        if (person.deck?.name === command.deck?.name && person.deck?.list === command.deck?.list) {
          return false
        }
        person.deck = command.deck
        this.clearChallenges(pod, person)
        return true
      }
      case 'challenge':
        return this.challenge(pod, person, command.seat)
      case 'return': {
        const duel = person.duel
        if (duel === null || duel.table.code !== command.code || duel.table.playing()) {
          return false
        }
        person.duel = null
        if (!duel.table.played() || (duel.host.duel !== duel && duel.guest.duel !== duel)) {
          duel.table.close()
        }
        return true
      }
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
        if (command.incompatible) {
          this.end(pod, 'incompatible', 'protocol')
        } else {
          hangUp(person, 'left')
          this.end(pod, 'host-closed', 'hostLeft')
        }
        return true
    }
    pod.revision++
    return true
  }

  private clearChallenges(pod: Pod, person: Person) {
    person.challenging = null
    for (const other of pod.people.values()) {
      if (other.challenging === person.seat) {
        other.challenging = null
      }
    }
  }

  private challenge(pod: Pod, person: Person, seat: number | null): boolean {
    if (person.deck === null || person.duel !== null) {
      return false
    }
    if (seat === null) {
      person.challenging = null
      return true
    }
    const other = [...pod.people.values()].find((candidate) => candidate.seat === seat)
    if (
      other === undefined ||
      other === person ||
      other.deck === null ||
      other.socket === null ||
      other.duel !== null
    ) {
      return false
    }
    if (other.challenging !== person.seat) {
      person.challenging = seat
      return true
    }

    const [host, guest] = person.seat < other.seat ? [person, other] : [other, person]
    const table: ReservedDuel | null = this.tables.reserveDraftDuel(
      { browserId: host.browserId, name: host.name, deck: host.deck! },
      { browserId: guest.browserId, name: guest.name, deck: guest.deck! },
      { dealt: () => pod.games++, ended: () => this.endDuel(pod, duel) },
    )
    if (table === null) {
      person.challenging = null
      return true
    }
    const duel: Duel = { table, host, guest }
    pod.duels.add(duel)
    host.duel = duel
    guest.duel = duel
    this.clearChallenges(pod, host)
    this.clearChallenges(pod, guest)
    return true
  }

  private endDuel(pod: Pod, duel: Duel) {
    pod.duels.delete(duel)
    if (duel.host.duel === duel) {
      duel.host.duel = null
    }
    if (duel.guest.duel === duel) {
      duel.guest.duel = null
    }
    if (this.pods.has(pod.code)) {
      publish(pod)
    }
  }

  private vacate(pod: Pod, person: Person, why: 'left' | 'removed') {
    pod.people.delete(person.browserId)
    hangUp(person, why)
  }

  private awaitHost(pod: Pod, grace: number, waited = 0) {
    clearTimeout(pod.grace)
    pod.grace = setTimeout(() => {
      // Another pair's game may have ended while the host was away.
      if (pod.draft !== null && graceFor(pod) > grace) {
        this.awaitHost(pod, graceFor(pod), grace)
      } else {
        this.end(pod, 'host-gone', 'hostLeft')
      }
    }, grace - waited).unref()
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

  private end(pod: Pod, why: EndReason, reason: TableCloseReason, stage = stageOf(pod)) {
    if (!this.pods.has(pod.code)) {
      return
    }
    this.remove(pod, reason)
    log.info('Pod closed', {
      reason: why,
      host: browserLogId(pod.host.browserId),
      stage,
      guests: pod.guests,
      hostDevice: pod.hostDevice,
      guestDevices: pod.guestDevices.join(),
      peak: pod.peak,
      computers: pod.draft === null ? undefined : POD_SIZE - pod.draft.checkpoint.humans.length,
      picks: pod.draft?.checkpoint.picks.length ?? 0,
      games: pod.games,
      durationS: secondsSince(pod.createdAt),
      open: this.pods.size,
    })
  }

  /** Forgets the pod here. Only `end` ends it for good. */
  private remove(pod: Pod, reason: TableCloseReason | 'paused') {
    this.pods.delete(pod.code)
    clearTimeout(pod.grace)
    for (const duel of pod.duels) {
      duel.table.releasePod()
    }
    for (const person of pod.people.values()) {
      hangUp(person, reason)
    }
    if (this.pods.size === 0) {
      clearInterval(this.timer)
      this.timer = undefined
    }
  }
}

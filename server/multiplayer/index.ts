import type { Server, WebSocketHandler } from 'bun'
import { FORWARD_SOCKET } from '../contract/forward-wire.ts'
import { POD_SOCKET } from '../contract/pod-wire.ts'
import { TABLE_SOCKET } from '../contract/table-wire.ts'
import {
  clientIp,
  empty,
  json,
  serveRoutes,
  type HttpOptions,
  type Routes,
} from '../platform/http.ts'
import { FriendAccess, NO_STORE, SOCKET_LIMITS } from './access.ts'
import { Forwarder, type ForwardSocket } from './forwarder.ts'
import { HANDOVER_MS, Handover } from './handover.ts'
import { PodRelay } from './pods/relay.ts'
import type { PodSocket } from './pods/state.ts'
import type { TableSocket } from './tables/lobby.ts'
import { TableRelay } from './tables/relay.ts'

type RelaySocket = TableSocket | PodSocket | ForwardSocket
type RelaySocketData = RelaySocket['data']

function forwarding(socket: RelaySocket): socket is ForwardSocket {
  return 'forward' in socket.data
}

function atPod(socket: RelaySocket): socket is PodSocket {
  return 'pod' in socket.data
}

export class Multiplayer {
  private readonly relay?: {
    access: FriendAccess
    handover: Handover
    tables: TableRelay
    pods: PodRelay
    forwarder: Forwarder
  }

  constructor(origin = '', tablesFile: string | null = null) {
    if (!origin) {
      return
    }
    const access = new FriendAccess(origin)
    const handover = new Handover(tablesFile)
    const tables = new TableRelay(access, handover)
    const pods = new PodRelay(access, tables, handover)
    this.relay = { access, handover, tables, pods, forwarder: new Forwarder(access) }
    handover.start((kept) => {
      tables.restore(kept.tables)
      pods.restore(kept.pods)
    })
  }

  /** Product routes with friends discovery and, when enabled, private connections. */
  serveOptions(product: Routes, options: HttpOptions) {
    const { relay } = this
    const http = serveRoutes<RelaySocketData>(
      {
        ...product,
        '/api/friends/availability': {
          GET: ({ req, url }) =>
            json({ enabled: relay?.access.available(req, url) ?? false }, 200, NO_STORE),
        },
        ...(relay && {
          '/api/friends/status': {
            GET: ({ req, url }) => {
              if (!relay.access.available(req, url)) {
                return empty(404, NO_STORE)
              }
              const headers = new Headers(NO_STORE)
              if (relay.access.browserId(req) === null) {
                headers.set('Set-Cookie', relay.access.newSessionCookie())
              }
              return json({ enabled: true }, 200, headers)
            },
          },
          ...relay.tables.routes(options.playerOf),
          ...relay.pods.routes(),
        }),
      },
      options,
    )
    if (!relay) {
      return http
    }

    const { tables, pods, forwarder } = relay
    const websocket: WebSocketHandler<RelaySocketData> = {
      ...SOCKET_LIMITS,
      open: (socket: RelaySocket) =>
        forwarding(socket)
          ? forwarder.open(socket)
          : atPod(socket)
            ? pods.open(socket)
            : tables.open(socket),
      message: (socket: RelaySocket, data) =>
        forwarding(socket)
          ? forwarder.message(socket, data)
          : atPod(socket)
            ? pods.message(socket, data)
            : tables.message(socket, data),
      pong: (socket) => {
        socket.data.lastPong = Date.now()
      },
      close: (socket: RelaySocket) =>
        forwarding(socket)
          ? forwarder.close(socket)
          : atPod(socket)
            ? pods.close(socket)
            : tables.close(socket),
    }
    return {
      routes: http.routes,
      fetch: (req: Request, server: Server<RelaySocketData>) => {
        const url = new URL(req.url)
        const ip = () => clientIp(req, server, options.trustProxyHeaders)
        // The upgrade handlers return undefined on success, which Bun uses to consume the request.
        if (url.pathname === FORWARD_SOCKET) {
          if (relay.handover.stopping) {
            return empty(503, NO_STORE)
          }
          return forwarder.upgrade(req, server, ip())
        }
        if (url.pathname.startsWith(POD_SOCKET)) {
          return pods.upgrade(req, url, server, ip())
        }
        if (url.pathname.startsWith(TABLE_SOCKET)) {
          return tables.upgrade(req, url, server, ip())
        }
        return http.fetch(req, server)
      },
      websocket,
    }
  }

  health() {
    return this.relay ? { draftGames: this.relay.tables.draftGames() } : {}
  }

  /** Wait until the previous server has written its last replays, or the handover window expires. */
  waitForHandover(): Promise<void> {
    return this.relay?.handover.over ?? Bun.sleep(HANDOVER_MS)
  }

  stop() {
    const relay = this.relay
    if (!relay || relay.handover.stopping) {
      return
    }
    const { handover, tables, pods } = relay
    const saved = handover.save(() => ({ tables: tables.kept(), pods: pods.kept() }))
    const stages = pods.stages()
    relay.forwarder.stop()
    // A game of a pod ends first, so that its players see their pod again before that pauses.
    tables.stop(saved)
    pods.stop(saved, stages)
  }
}

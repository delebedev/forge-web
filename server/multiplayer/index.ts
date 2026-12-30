import { FriendAccess, NO_STORE } from './access.ts'
import { Handover } from './handover.ts'
import { empty, json, type Routes } from '../platform/http.ts'
import { PodRelay } from './pods/relay.ts'
import { TableRelay } from './tables/relay.ts'

/** The signed-in account behind a request, if any. */
export type PlayerOf = (req: Request) => string | null

export class FriendRelay {
  readonly tables: TableRelay
  readonly pods: PodRelay
  readonly handover: Handover
  private readonly access: FriendAccess

  constructor(origin: string, tablesFile: string | null = null) {
    this.access = new FriendAccess(origin)
    this.handover = new Handover(tablesFile)
    this.tables = new TableRelay(this.access, this.handover)
    this.pods = new PodRelay(this.access, this.tables, this.handover)
    this.handover.start(({ tables, pods }) => {
      this.tables.restore(tables)
      this.pods.restore(pods)
    })
  }

  available(req: Request, url: URL): boolean {
    return this.access.available(req, url)
  }

  routes(playerOf: PlayerOf = () => null): Routes {
    return {
      '/api/friends/status': {
        GET: ({ req, url }) => {
          if (!this.available(req, url)) {
            return empty(404, NO_STORE)
          }
          const headers = new Headers(NO_STORE)
          if (this.access.browserId(req) === null) {
            headers.set('Set-Cookie', this.access.newSessionCookie())
          }
          return json({ enabled: true }, 200, headers)
        },
      },
      ...this.tables.routes(playerOf),
      ...this.pods.routes(),
    }
  }

  stop() {
    if (this.handover.stopping) {
      return
    }
    const saved = this.handover.save(() => ({ tables: this.tables.kept(), pods: this.pods.kept() }))
    const stages = this.pods.stages()
    // A game of a pod ends first, so that its players see their pod again before that pauses.
    this.tables.stop(saved)
    this.pods.stop(saved, stages)
  }
}

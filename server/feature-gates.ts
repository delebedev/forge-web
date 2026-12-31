import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { isOperator } from './auth/routes.ts'
import {
  GateNameSchema,
  GateSharesSchema,
  SetGateRequestSchema,
  type GateShares,
} from './contract/wire-schemas.ts'
import {
  MalformedBody,
  empty,
  json,
  readJson,
  requireRequest,
  type Context,
  type Handler,
  type Routes,
} from './platform/http.ts'
import { Logger } from './platform/log.ts'

const log = new Logger('forge.web.server.FeatureGates')
/** How soon a server hears of a change that another one took. */
const REREAD_MS = 1000

/**
 * The share of browsers that has each gated feature (docs/feature-gates.md). It is a file in the state
 * folder, so a release, a restart and going back keep it.
 *
 * During a release two servers share that folder, and either may take a change. So a change starts from
 * the file, never from memory, and both read the file again every second.
 */
export class GateStore {
  private shares: GateShares = {}
  private body = ''
  private etag = ''
  private unreadable = false
  /** The shares in memory are the file's, or there was no file. */
  private known = false
  private readonly path: string
  private readonly timer: ReturnType<typeof setInterval>

  constructor(path: string) {
    this.path = path
    this.hold({})
    this.reread()
    this.timer = setInterval(() => this.reread(), REREAD_MS)
    this.timer.unref()
  }

  all(): GateShares {
    return this.shares
  }

  /** The public answer. It comes from memory alone: every page load asks. */
  response(known: string | null): Response {
    const headers = { ETag: this.etag, 'Content-Type': 'application/json' }
    // A proxy that compresses the answer marks the tag as weak.
    return known?.replace(/^W\//, '') === this.etag
      ? new Response(null, { status: 304, headers })
      : new Response(this.body, { headers })
  }

  /** Changes one gate and leaves the others; null takes it out. */
  set(name: string, share: number | null): GateShares {
    this.reread()
    if (!this.known) {
      // Writing now would drop every stop the file may hold.
      throw new Error('The feature gates file cannot be read: repair or remove it first')
    }
    const { [name]: before, ...others } = this.shares
    const next = share === null ? others : { ...others, [name]: share }
    const staged = `${this.path}.next`
    writeFileSync(staged, JSON.stringify(next))
    renameSync(staged, this.path)
    this.hold(next)
    log.info('Feature gate changed', { gate: name, old: before ?? 'none', new: share ?? 'none' })
    return next
  }

  close(): void {
    clearInterval(this.timer)
  }

  /** A file that cannot be read leaves the last shares in force, so a fault there turns nothing on or off. */
  private reread(): void {
    try {
      const text = readFileSync(this.path, 'utf8')
      if (text !== this.body) {
        this.hold(GateSharesSchema.parse(JSON.parse(text)))
      }
      this.unreadable = false
      this.known = true
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code === 'ENOENT') {
        this.known = true
      } else if (!this.unreadable) {
        this.unreadable = true
        log.error('Feature gates cannot be read', {}, cause)
      }
    }
  }

  private hold(shares: GateShares): void {
    this.shares = shares
    this.body = JSON.stringify(shares)
    this.etag = `"${Bun.hash(this.body).toString(36)}"`
  }
}

export function gateRoutes(gates: GateStore, operatorToken: string): Routes {
  const operator =
    (handler: Handler): Handler =>
    (ctx) => {
      ctx.headers.set('Cache-Control', 'no-store')
      return isOperator(ctx, operatorToken) ? handler(ctx) : empty(404)
    }
  /** Any well-formed name: a gate must also stop for pages that are older or newer than this server. */
  const gate = (ctx: Context) => {
    const name = GateNameSchema.safeParse(ctx.params['name'])
    requireRequest(name.success, 'Invalid gate name')
    return name.data
  }
  return {
    '/api/gates': {
      GET: (ctx) => {
        ctx.headers.set('Cache-Control', 'no-cache')
        return gates.response(ctx.req.headers.get('If-None-Match'))
      },
    },
    '/api/operator/gates': {
      GET: operator(() => json(gates.all())),
    },
    '/api/operator/gates/:name': {
      PUT: operator(async (ctx) => {
        const name = gate(ctx)
        try {
          const { share } = await readJson(ctx, SetGateRequestSchema)
          return json(gates.set(name, share))
        } catch (error) {
          requireRequest(!(error instanceof MalformedBody), 'Needs { "share": <0 to 100> }')
          throw error
        }
      }),
      DELETE: operator((ctx) => json(gates.set(gate(ctx), null))),
    },
  }
}

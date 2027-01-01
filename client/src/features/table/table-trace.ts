import { MAX_HEALTH_MS, MAX_HEALTH_TURN, type TableTraceMessage } from '@contract/game-health'
import { browserFields, sendGameHealth, type GuestRoute } from '@engine/runtime/game-health'
import { greStore } from '@engine/runtime/gre-store'
import { attemptVisibility } from '@engine/runtime/page-visibility'

type Context = Pick<TableTraceMessage, 'role' | 'game_type' | 'seat' | 'people' | 'seats'> & {
  matchId: string
  route: () => GuestRoute | undefined
}

const ms = (value: number) => Math.min(MAX_HEALTH_MS, Math.max(0, Math.round(value)))

/** Every board knows the same random match ID, including after restore. Keep it off these lines. */
async function reference(id: string) {
  const data = new TextEncoder().encode('forge-table:' + id)
  const hash = await crypto.subtle.digest('SHA-256', data)
  return Array.from(new Uint8Array(hash, 0, 16), (b) => b.toString(16).padStart(2, '0')).join('')
}

/** A trace lasts for one page's seat in one deal. No extra calls into the engine or transport. */
export class TableTrace {
  private readonly context: Context
  private readonly send = sendGameHealth
  private readonly started = performance.now()
  private readonly ids: Promise<{ game_ref: string; page_ref: string } | undefined>
  private seq = 0
  private state: 'waiting' | 'playing' | 'offline' | 'rejoining' = 'waiting'
  private disconnected?: number
  private hiddenOnce = false
  private samples = 0
  private longest = 0
  private frame?: number
  private stalled = false

  constructor(context: Context) {
    this.context = context
    this.ids = reference(context.matchId)
      .then((game_ref) => ({ game_ref, page_ref: crypto.randomUUID() }))
      .catch(() => undefined)
  }

  interrupted() {
    if (this.state !== 'playing' || this.context.role !== 'guest') {
      return
    }
    this.cancel()
    this.state = 'offline'
    this.disconnected = performance.now()
    this.tell('interrupted')
  }

  rejoining() {
    if (this.state === 'offline') {
      this.state = 'rejoining'
    }
  }

  observe() {
    if (
      this.state === 'offline' ||
      !greStore.isBrowserBoardReady ||
      greStore.currentMatchId !== this.context.matchId ||
      greStore.gameOver
    ) {
      return
    }
    if (this.state !== 'playing') {
      this.state = 'playing'
      if (this.disconnected !== undefined) {
        this.tell('returned', ms(performance.now() - this.disconnected))
        this.disconnected = undefined
      } else {
        this.tell('board')
      }
    }
    // Coalesce changes before the next paint opportunity. A hidden page cancels the sample.
    if (
      this.frame !== undefined ||
      typeof requestAnimationFrame === 'undefined' ||
      globalThis.document?.hidden
    ) {
      return
    }
    const start = performance.now()
    this.frame = requestAnimationFrame(() => {
      this.frame = undefined
      if (!globalThis.document?.hidden) {
        this.samples++
        this.longest = Math.max(this.longest, ms(performance.now() - start))
        if (this.longest >= 500 && !this.stalled) {
          this.stalled = true
          this.tell('stall')
        }
      }
    })
  }

  private cancel() {
    if (this.frame !== undefined) {
      cancelAnimationFrame(this.frame)
      this.frame = undefined
    }
  }

  hidden() {
    this.cancel()
    if (this.state !== 'waiting' && !this.hiddenOnce) {
      this.hiddenOnce = true
      this.tell('hidden')
    }
  }

  stop(via?: 'left' | 'pagehide') {
    this.cancel()
    if (this.state !== 'waiting') {
      const ended = greStore.gameOver || (this.context.role === 'guest' && greStore.viewerOut)
      this.tell(via ?? (ended ? 'ended' : 'stopped'))
    }
  }

  private tell(stage: TableTraceMessage['stage'], recovery_ms?: number) {
    const { role, game_type, seat, people, seats, route } = this.context
    const board = greStore.matchBoardWeight
    const sample = {
      role,
      game_type,
      seat,
      people,
      seats,
      route: route(),
      stage,
      seq: ++this.seq,
      elapsed_ms: ms(performance.now() - this.started),
      hidden: attemptVisibility.snapshot().hidden,
      turn: Math.min(MAX_HEALTH_TURN, Math.max(0, greStore.turnNumber)),
      peak_permanents: board?.peakPermanents,
      peak_tokens: board?.peakTokens,
      max_wait_ms: ms(greStore.matchWaits.longestMs),
      samples: Math.min(100000, this.samples),
      frame_delay_ms: this.samples ? this.longest : undefined,
      recovery_ms,
    }
    void this.ids
      .then((ids) => {
        if (ids && typeof window !== 'undefined') {
          this.send({ event: 'table.trace', ...browserFields(), ...ids, ...sample })
        }
      })
      .catch(() => {})
  }
}

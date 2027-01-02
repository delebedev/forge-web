import { MAX_HEALTH_MS, MAX_HEALTH_TURN, type TableTraceMessage } from '@contract/game-health'
import { browserFields, sendGameHealth, type GuestRoute } from './game-health'
import type { GreStore } from './gre-store'
import { attemptVisibility } from './page-visibility'

type Context = Pick<
  TableTraceMessage,
  'role' | 'game_type' | 'seat' | 'people' | 'seats' | 'play' | 'sample_share'
> & {
  matchId?: string
  route?: () => GuestRoute | undefined
  usableBoard?: () => boolean
}

type Board = Pick<
  GreStore,
  | 'isBrowserBoardReady'
  | 'currentMatchId'
  | 'gameOver'
  | 'viewerOut'
  | 'matchBoardWeight'
  | 'turnNumber'
  | 'matchWaits'
>

const STALL_MS = 500
const ms = (value: number) => Math.min(MAX_HEALTH_MS, Math.max(0, Math.round(value)))

/** Keep the random identity that survives restore off the log lines. */
async function reference(id: string) {
  const data = new TextEncoder().encode('forge-table:' + id)
  const hash = await crypto.subtle.digest('SHA-256', data)
  return Array.from(new Uint8Array(hash, 0, 16), (b) => b.toString(16).padStart(2, '0')).join('')
}

/** A trace lasts for one page's seat in one deal. No extra calls into the engine or transport. */
export class GameTrace {
  private readonly context: Context
  private readonly board: Board
  private matchId?: string
  private readonly send = sendGameHealth
  private readonly started = performance.now()
  readonly pageRef = crypto.randomUUID()
  private ref?: Promise<string | undefined>
  private seq = 0
  private state: 'waiting' | 'playing' | 'offline' | 'rejoining' | 'stopped' = 'waiting'
  private observedBoard = false
  private disconnected?: number
  private wasHidden = false
  private samples = 0
  private longest = 0
  private frame?: number
  private stalled = false
  private answer?: Pick<TableTraceMessage, 'answer_issue' | 'answer_wait_ms'>
  private guestReturn?: { ref: string; freshFrom?: number; pending: boolean }

  constructor(context: Context, board: Board, identity = context.matchId) {
    this.context = context
    this.board = board
    this.matchId = context.matchId
    this.ref = identity ? reference(identity).catch(() => undefined) : undefined
  }

  /** A restore can begin before storage identifies the game. Keep the same receipt stream. */
  associate(matchId: string) {
    this.matchId = matchId
    this.ref = reference(matchId).catch(() => undefined)
  }

  interrupted() {
    if (this.state === 'offline' || this.state === 'stopped') {
      return
    }
    const playing = this.state === 'playing'
    this.cancel()
    this.state = 'offline'
    // No new interruption milestone until the previous connection has shown a usable board.
    if (playing) {
      this.disconnected = performance.now()
      this.tell('interrupted')
    }
  }

  answerIssue(issue: NonNullable<TableTraceMessage['answer_issue']>, waitMs?: number) {
    this.answer = {
      answer_issue: issue,
      answer_wait_ms: waitMs === undefined ? undefined : ms(waitMs),
    }
  }

  rejoining(matchId = this.matchId) {
    this.matchId = matchId
    if (this.state === 'offline') {
      this.state = 'rejoining'
    }
  }

  returningToHost(ref?: string, freshFrom?: number) {
    if (!ref) {
      this.guestReturn = undefined
    } else if (this.guestReturn?.ref !== ref) {
      this.guestReturn = {
        ref,
        freshFrom: this.observedBoard ? undefined : freshFrom,
        pending: true,
      }
      if (this.state === 'playing') {
        // A replacement host may reach us before the old socket signals loss.
        this.cancel()
        this.state = 'rejoining'
      }
    }
  }

  private guestBoardRecovery(): Partial<TableTraceMessage> | undefined {
    const recovery = this.guestReturn
    if (recovery?.pending) {
      recovery.pending = false
      return {
        host_restore_ref: recovery.ref,
        guest_return: recovery.freshFrom === undefined ? 'same-page' : 'fresh-page',
        guest_board_ms:
          recovery.freshFrom === undefined ? undefined : ms(performance.now() - recovery.freshFrom),
      }
    }
    return undefined
  }

  observe() {
    if (
      this.state === 'offline' ||
      this.state === 'stopped' ||
      !this.board.isBrowserBoardReady ||
      this.board.currentMatchId !== this.matchId ||
      this.board.gameOver ||
      (this.context.role === 'guest' && this.board.viewerOut)
    ) {
      return false
    }
    if (this.state !== 'playing') {
      if (this.context.usableBoard && !this.context.usableBoard()) {
        return false
      }
      this.state = 'playing'
      this.observedBoard = true
      const guest = this.guestBoardRecovery()
      if (this.disconnected !== undefined) {
        this.tell('returned', ms(performance.now() - this.disconnected), guest)
        this.disconnected = undefined
      } else {
        this.tell('board', undefined, guest)
      }
    }
    // Coalesce changes before the next paint opportunity. A hidden page cancels the sample.
    if (
      this.frame !== undefined ||
      typeof requestAnimationFrame === 'undefined' ||
      globalThis.document?.hidden
    ) {
      return true
    }
    const start = performance.now()
    this.frame = requestAnimationFrame(() => {
      this.frame = undefined
      if (!globalThis.document?.hidden) {
        this.samples++
        this.longest = Math.max(this.longest, ms(performance.now() - start))
        if (this.longest >= STALL_MS && !this.stalled) {
          this.stalled = true
          this.tell('stall')
        }
      }
    })
    return true
  }

  private cancel() {
    if (this.frame !== undefined) {
      cancelAnimationFrame(this.frame)
      this.frame = undefined
    }
  }

  hidden() {
    this.cancel()
    this.wasHidden = true
  }

  stop(
    via?: 'left' | 'pagehide' | 'ended',
    fields?: Pick<TableTraceMessage, 'working_on' | 'waiting_on'>,
  ) {
    this.cancel()
    if (this.observedBoard && this.state !== 'stopped') {
      const ended = this.board.gameOver || (this.context.role === 'guest' && this.board.viewerOut)
      this.tell(via ?? (ended ? 'ended' : 'stopped'), undefined, fields)
    }
    this.state = 'stopped'
  }

  restore(
    stage: Extract<TableTraceMessage['stage'], `restore-${string}`>,
    fields: Partial<TableTraceMessage>,
  ) {
    this.tell(stage, undefined, fields)
  }

  handover(via?: TableTraceMessage['via']) {
    if (this.state !== 'stopped') {
      this.tell('relay-handover', undefined, { via })
    }
  }

  firstProcessed(player: number, duration: number) {
    this.tell('answer-processed', undefined, { answer_seat: player, duration_ms: ms(duration) })
  }

  private tell(
    stage: TableTraceMessage['stage'],
    recovery_ms?: number,
    fields?: Partial<TableTraceMessage>,
  ) {
    const { matchId: _id, route, usableBoard: _usableBoard, ...context } = this.context
    const current = this.matchId !== undefined && this.board.currentMatchId === this.matchId
    const board = current ? this.board.matchBoardWeight : undefined
    const { hidden } = attemptVisibility.snapshot()
    this.wasHidden ||= hidden
    const sample = {
      ...context,
      route: route?.(),
      stage,
      seq: ++this.seq,
      elapsed_ms: ms(performance.now() - this.started),
      hidden,
      was_hidden: this.wasHidden,
      turn: current ? Math.min(MAX_HEALTH_TURN, Math.max(0, this.board.turnNumber)) : 0,
      peak_permanents: board?.peakPermanents,
      peak_tokens: board?.peakTokens,
      max_wait_ms: current ? ms(this.board.matchWaits.longestMs) : 0,
      samples: Math.min(100000, this.samples),
      frame_delay_ms: this.samples ? this.longest : undefined,
      recovery_ms,
      ...this.answer,
      ...fields,
    }
    const ref = this.ref
    void (ref ?? Promise.resolve(undefined))
      .then((game_ref) => {
        if (game_ref || !ref) {
          this.send({
            event: 'table.trace',
            ...browserFields(),
            game_ref,
            page_ref: this.pageRef,
            ...sample,
          })
        }
      })
      .catch(() => {})
  }
}

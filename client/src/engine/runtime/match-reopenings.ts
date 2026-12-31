import type { GateAnswer } from '@contract/feature-gates'
import { localStore } from '@shared/browser-storage'
import type { ReopeningStep } from '@shared/observability/analytics'
import type { SavedMatch } from './saved-match'

/**
 * How often the saved match was reopened, and how far the running reopening got, in localStorage:
 * a page the browser kills says nothing itself, so the next page load reads it here. Written only
 * while a match is being rebuilt, never while one is played.
 */
const STORAGE_KEY = 'forge:gre:reopenings'
/** Failed or unfinished reopenings in a row after which a page load leaves the next to the player. */
const FAILED_LIMIT = 2
/** Replayed moves can come many a second; the step reached is written at most this often. */
const WRITE_MS = 1000

type Via = 'reload' | 'offer' | 'crash'
type Running = {
  attemptId: string
  via: Via
  step: ReopeningStep
  inputsDone: number
  /** The page fired `pagehide`: closed, reloaded or navigated away, not killed. */
  left?: boolean
  /** What its page was given: the page that finds this may answer otherwise. */
  gate?: Record<string, GateAnswer>
}
type Reopenings = {
  matchId: string
  times: number
  /** Failed or unfinished in a row. */
  failed: number
  running?: Running | undefined
}
type PageEvents = { addEventListener?: (type: string, listener: () => void) => void }

function stored(matchId: string): Reopenings {
  try {
    const value = JSON.parse(localStore.getItem(STORAGE_KEY) ?? 'null') as Reopenings | null
    if (value?.matchId === matchId && value.times >= 0 && value.failed >= 0) {
      return value
    }
  } catch {
    // An unreadable count starts again; it never prevents a reopening.
  }
  return { matchId, times: 0, failed: 0 }
}

function write(value: Reopenings): void {
  localStore.setItem(STORAGE_KEY, JSON.stringify(value))
}

/** The reopenings of one page. */
export class MatchReopenings {
  private current: (Reopenings & { running: Running }) | null = null
  private writtenAt = -Infinity

  constructor(page: PageEvents = globalThis as PageEvents) {
    page.addEventListener?.('pagehide', () => this.leave(true))
    // Back from the back/forward cache, the rebuild goes on.
    page.addEventListener?.('pageshow', () => this.leave(false))
  }

  private leave(left: boolean): void {
    if (this.current) {
      this.current.running.left = left
      write(this.current)
    }
  }

  /**
   * The reopening an earlier page did not finish, told once. One whose page died counts as failed;
   * one the player closed or reloaded does not.
   */
  takeUnfinished(matchId: string): Running | null {
    const { running, ...rest } = stored(matchId)
    if (!running || this.current?.matchId === matchId) {
      return null
    }
    write({ ...rest, failed: rest.failed + (running.left ? 0 : 1) })
    return running
  }

  times(matchId: string): number {
    return stored(matchId).times
  }

  /** The last ones failed, so the next waits for the player. */
  stopped(matchId: string): boolean {
    return stored(matchId).failed >= FAILED_LIMIT
  }

  /** The last one failed, or its page died. */
  failed(matchId: string): boolean {
    return stored(matchId).failed > 0
  }

  /** The player asked for one more, which also holds if the page first reloads for a new release. */
  allowOne(matchId: string): void {
    const value = stored(matchId)
    // One whose page died is counted only once it is taken.
    const uncounted = value.running && !value.running.left ? 1 : 0
    write({ ...value, failed: Math.min(value.failed, FAILED_LIMIT - 1 - uncounted) })
  }

  /** Starts one; the returned function ends it and says how far it got. */
  start(
    matchId: string,
    attemptId: string,
    via: Via,
    gate: Record<string, GateAnswer> = {},
  ): (outcome: 'resumed' | 'failed' | 'left') => Pick<Running, 'step' | 'inputsDone'> {
    const { times, failed } = stored(matchId)
    const run = {
      matchId,
      times: times + 1,
      failed,
      running: { attemptId, via, step: 'start' as const, inputsDone: 0, gate },
    }
    this.current = run
    write(run)
    return (outcome) => {
      const { step, inputsDone } = run.running
      // A newer reopening owns the count by now.
      if (this.current === run) {
        this.current = null
        write({
          matchId,
          times: run.times,
          failed: outcome === 'resumed' ? 0 : failed + (outcome === 'failed' ? 1 : 0),
        })
      }
      return { step, inputsDone }
    }
  }

  /** The running reopening got this far. */
  reached(step: ReopeningStep, inputsDone?: number): void {
    const running = this.current?.running
    if (!running) {
      return
    }
    const moved = running.step !== step
    running.step = step
    running.inputsDone = inputsDone ?? running.inputsDone
    const now = performance.now()
    if (moved || now - this.writtenAt >= WRITE_MS) {
      // A new step does not hold back its first moves.
      this.writtenAt = moved ? -Infinity : now
      write(this.current!)
    }
  }
}

/** How big the saved match is; players and board only once the save holds a checked board. */
export function savedMatchSize(saved: SavedMatch): {
  inputs: number
  turn: number
  players?: number
  boardObjects?: number
} {
  const size = { inputs: saved.inputs.length, turn: saved.turn }
  try {
    const { board } = JSON.parse(saved.checkpoint?.fingerprint ?? '{}') as {
      board?: {
        players?: unknown[]
        battlefield?: unknown[]
        opponentBattlefield?: unknown[]
        seatBoards?: { battlefield: unknown[] }[]
      }
    }
    // Only a game of more than two players has a board per seat.
    const sides =
      board?.seatBoards?.map((seat) => seat.battlefield) ??
      [board?.battlefield, board?.opponentBattlefield].filter((side) => side != null)
    return {
      ...size,
      ...(board?.players ? { players: board.players.length } : {}),
      ...(sides.length > 0
        ? { boardObjects: sides.reduce((sum, side) => sum + side.length, 0) }
        : {}),
    }
  } catch {
    return size
  }
}

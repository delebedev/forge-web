import type { HostRestoreReason, TableTraceMessage } from '@contract/game-health'
import type { TableFormat, TableState } from '@contract/table-wire'
import { GameTrace } from '@engine/runtime/game-trace'
import { greStore } from '@engine/runtime/gre-store'
import { attemptVisibility } from '@engine/runtime/page-visibility'
import { HostRestoreProgress } from '@engine/worker/host-restore-progress'

/** One rebuild, even when another attempt starts for the same saved game. */
export class HostRestoreTrace {
  readonly progress: HostRestoreProgress
  private readonly trace: GameTrace
  private readonly started = performance.now()
  private processedSeats = 0
  private identified = false
  private outcome?: 'resumed' | 'failed' | 'unfinished'
  private readonly invitees?: number
  private readonly via: NonNullable<TableTraceMessage['via']>
  private readonly stopHidden: () => void

  constructor(
    format: TableFormat,
    table: TableState | null,
    via: NonNullable<TableTraceMessage['via']>,
  ) {
    const people = table?.seats.filter(({ player, kind }) => player && kind === 'person') ?? []
    this.invitees = table
      ? people.reduce(
          (mask, { host, left, player }) =>
            !host && !left && player ? mask | (1 << (player - 1)) : mask,
          0,
        )
      : undefined
    this.via = via
    this.trace = new GameTrace(
      {
        role: 'host',
        game_type: format,
        play: 'friends',
        seat: 1,
        people: people.length || undefined,
        seats: table?.seats.filter(({ player }) => player !== null).length || undefined,
      },
      greStore,
    )
    this.progress = new HostRestoreProgress((id) => {
      if (!this.outcome && !this.identified) {
        this.identified = true
        this.trace.associate(id)
        this.tell('restore-identified', { restore_step: 'save' })
      }
    })
    this.stopHidden = attemptVisibility.onHidden(() => this.trace.hidden())
    this.tell('restore-started', { restore_step: 'save' })
  }

  finish(outcome: NonNullable<HostRestoreTrace['outcome']>, reason?: HostRestoreReason) {
    if (this.outcome) {
      return
    }
    this.outcome = outcome
    this.stopHidden()
    if (outcome === 'resumed' && !this.identified) {
      return
    }
    this.tell(`restore-${outcome}`, { ...this.progress.snapshot(), reason })
  }

  handover() {
    this.trace.handover(this.via)
  }

  private tell(...[stage, fields]: Parameters<GameTrace['restore']>) {
    try {
      this.trace.restore(stage, {
        ...fields,
        guest_join: true,
        via: this.via,
        expected_guests: this.invitees,
      })
    } catch {
      // Dropping an observation never means dropping the game.
    }
  }

  get boardTrace() {
    return this.outcome === 'resumed' && this.identified ? this.trace : undefined
  }

  processed(player: number) {
    const bit = 1 << (player - 1)
    if (this.boardTrace && ((this.invitees ?? 0) & bit) && !(this.processedSeats & bit)) {
      this.processedSeats |= bit
      this.trace.firstProcessed(player, performance.now() - this.started)
    }
  }
}

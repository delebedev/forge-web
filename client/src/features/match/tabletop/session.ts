import type { BoardViewSnapshot } from '@features/match/board/board-view'
import type { BoardSnapshot } from '@engine/runtime/snapshot'
import type { PromptBinding } from '@engine/runtime/prompts/family'
import type { LegalAction } from '@engine/state/gre-view-types'

export type TableBoard = BoardSnapshot & { passing?: boolean }
export type Presentation = {
  observe(board: BoardSnapshot): void
  reset(): void
}

// A read-only table never receives commands. The match host binds controls to
// its rendered snapshot. A gesture cannot look up a newer interaction.
export type Commands = {
  binding: PromptBinding | null
  play(action: LegalAction): void
  pass(): void
  resolveAll(): void
  endTurn(): void
}
export type TableFrame = {
  board: BoardSnapshot
  commands?: Commands
  onHistory?: (turn: number, id: number, stateId: number) => void
  // Cancelling a yield changes a session setting even while the stack is playing back.
  onStopPassing?: () => void
  replay?: boolean
  spectator?: boolean
  friend?: boolean
  /** What to call the other players at a private table; absent everywhere else. */
  names?: ReadonlyMap<number, string>
  view: BoardViewSnapshot
}

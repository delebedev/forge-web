import type { BoardProjection } from '@engine/state/gre-projection'
import type { PromptView } from '@engine/state/gre-prompt-types'
import type { MessageTypeEntry, TrafficStats } from '@engine/state/gre-view-types'
import type { GameOutcome, SeatLossReasons } from '@engine/state/gre-outcome'
import type { GreGameType } from './start'
import type { GreConnectionClose } from './gre-frame-source'
import type { Payment, PresentationHint, PresentationMove } from '@engine/state/presentation-policy'
import type { GameLogEntry } from '@engine/state/game-log'
import type { CombatContact } from '@engine/state/presentation-queue'

export type BoardPresentation = {
  seq: number
  /** The board is behind the live decision, including an ability held at the latest step. */
  lagging: boolean
  turnHandoff?: boolean
  contact?: CombatContact
  newStackAbility?: boolean
  payments?: Payment[]
  hints: PresentationHint[]
  /** Damage and rolls can be skipped by the presentation cursor when a decision arrives. */
  openingBatch?: boolean
  lastingSteps?: { seq: number; hints: PresentationHint[] }[]
  moves: PresentationMove[]
}

/** Fields fixtures and tests may omit, so they stay optional on the snapshot. */
type OptionalBoardFields =
  | 'commandZone'
  | 'opponentCommandZone'
  | 'commanderGame'
  | 'emblems'
  | 'opponentEmblems'
  | 'pendingEffects'
  | 'dungeon'
  | 'dungeonCard'
  | 'opponentDungeon'
  | 'opponentDungeonCard'
  | 'libraryTop'
  | 'opponentLibraryTop'
  | 'inspectableCards'
  | 'freeCastOffers'

/**
 * The board read-model plus what the store owns around it: connection, turn, outcome, prompt,
 * the game log and chrome diagnostics.
 */
export type BoardSnapshot = Omit<BoardProjection, 'players' | OptionalBoardFields> &
  Partial<Pick<BoardProjection, OptionalBoardFields>> & {
    gameLog?: GameLogEntry[]
    /** Why the player's last action did not happen, when the engine says so. */
    actionNotice?: string | null
    /** Objects to mark as mana sources while `actionNotice` asks the player to tap them. */
    manaSourceHints?: number[]
    connected: boolean
    status: string
    connectionClose: GreConnectionClose | null
    /** The first decision, spectator position or private opening hand has arrived. */
    boardReady?: boolean
    gameStateId: number
    phaseName: string
    stepName: string
    /** The step the engine says follows the one shown, or a main phase. */
    nextStepName?: string | undefined
    turnNumber: number
    activeSeatId: number
    prioritySeatId: number
    decisionSeatId: number
    gameOver: boolean
    outcome: GameOutcome | null
    lossReasons?: SeatLossReasons
    prompt: PromptView | null
    // Chrome fields (connection/session diagnostics) — not read by the board itself,
    // but part of the same GreStore signal set and needed by TopBar/ConnectionPopup.
    viewerSeatId: number
    currentMatchId: string
    currentGameType: GreGameType | null
    messageTypeFeed: MessageTypeEntry[]
    lastMessage: string
    trafficStats: TrafficStats
    logs: string[]
    errorCount: number
    /** Semantic motion for the step currently drawn by the board. */
    motionGeneration?: number
    silentNavigation?: boolean
    presentation?: BoardPresentation
  }

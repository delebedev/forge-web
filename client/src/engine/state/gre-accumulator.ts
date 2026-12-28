/**
 * GSM state accumulator — folds Full and Diff GameStateMessage payloads (and
 * ActionsAvailableReq) into a materialized GameState. Pure: every step takes a
 * state and a message and returns a new state.
 *
 * - Full frames replace the tables + persistent annotations wholesale; Diff
 *   frames merge onto the previous state. See `applyGsmToTables` (gre-tables.ts)
 *   for the proto3 whole-object-replace merge itself.
 * - Annotations are ephemeral (this frame's values only); persistent
 *   annotations accumulate across frames, keyed by id.
 * - `outcome` uses `??=` semantics: the first result wins.
 */
import { stackAbilityChange } from './gre-zone-queries'
import { EMPTY_ID_CHAIN, processIdChanges, type IdChain } from './gre-id-chain'
import { foldCommanderDamage, type CommanderDamage } from './commander-damage'
import { outcomeFromResults, type GameOutcome } from './gre-outcome'
import { phaseLabel, stepLabel } from './gre-labels'
import { isLiveTargetSpec } from './target-spec'
import { annotationDetailInt, annotationHasType, annotationVisibleToViewer } from './gre-records'
import { visibleCopyDefinitions } from './gre-copy-definitions'
import { applyGsmToTables, objectZoneType, type GreTables } from './gre-tables'
import type { TurnView } from './gre-view-types'
import {
  AnnotationType,
  GameStage,
  GameStateType,
  type AnnotationInfo,
  ZoneType,
  type GameStateMessage,
  type GREToClientMessage,
  type Action,
} from '../generated/gre'

export type GameState = {
  gameStateId: number
  tables: GreTables
  turn: TurnView
  /** This frame's annotations only — replaced wholesale on every fold. */
  annotations: AnnotationInfo[]
  /** Wire identity changes since the last Full frame. */
  idChain: IdChain
  /** Accumulated across frames; pruned by explicit row or layered-effect retirement. */
  persistentAnnotations: Map<number, AnnotationInfo>
  /** Trigger rows that arrived after their cause left the battlefield, as a dies trigger does. */
  departedCauseRows: ReadonlySet<number>
  /**
   * Combat damage each commander has dealt each player, folded from every frame's `DamageDealt`
   * rows. No frame restates it, so a Full frame keeps it and only a new game clears it. Null when
   * the stream joined the game after its first turn: the damage dealt before is not known.
   */
  commanderDamage: readonly CommanderDamage[] | null
  actions: Action[]
  /** Display-only pricing. Never included in the legal action list. */
  inactiveActions?: Action[]
  pendingActionsMsgId: number
  /** A response repeats its request's state id, even after later state updates. */
  pendingActionsGameStateId: number
  /** The question the actions request asks, such as a free cast offered while an effect resolves. */
  actionsPromptId: number
  gameOver: boolean
  outcome: GameOutcome | null
  viewerSeatId: number
}

/**
 * The commander damage of a state no frame has reached. Its first frame shows whether the stream
 * began with the game (totals start at none) or joined it later (totals unknown). A recovery that
 * seeds the totals replaces it, so its resync does not read as a late join.
 */
const NO_FRAME_YET: readonly CommanderDamage[] = Object.freeze([])

export const EMPTY_GAME_STATE: GameState = {
  gameStateId: 0,
  tables: { objects: new Map(), zones: new Map(), players: new Map() },
  turn: {
    phase: '',
    step: '',
    next: '-',
    turnNumber: 0,
    activeSeatId: 0,
    prioritySeatId: 0,
    decisionSeatId: 0,
  },
  annotations: [],
  idChain: EMPTY_ID_CHAIN,
  persistentAnnotations: new Map(),
  departedCauseRows: new Set(),
  commanderDamage: NO_FRAME_YET,
  actions: [],
  pendingActionsMsgId: 0,
  pendingActionsGameStateId: 0,
  actionsPromptId: 0,
  gameOver: false,
  outcome: null,
  viewerSeatId: 1,
}

const EMPTY_TABLES: GreTables = { objects: new Map(), zones: new Map(), players: new Map() }

/**
 * Whether this frame replaces accumulated state rather than merging onto it.
 *
 * Numeric on purpose: `gre-proto.ts` decodes with `enums: Number`, so a string
 * test against 'Full' would never match and every frame would silently merge.
 * `gameStateId === 0` covers "no prior state" without relying on reference
 * equality against the exported EMPTY_GAME_STATE singleton.
 *
 * Exported so callers that need to react to a Full frame (resetting the id
 * chain, say) ask the same question one way instead of re-deriving it.
 */
export function isFullFrame(state: GameState, gsm: GameStateMessage): boolean {
  return gsm.type === GameStateType.Full || state.gameStateId === 0
}

/** Fold step for GSM payloads (message types 1 and 51). */
export function applyGsm(state: GameState, gsm: GameStateMessage): GameState {
  const isFull = isFullFrame(state, gsm)

  const tables = applyGsmToTables(isFull ? EMPTY_TABLES : state.tables, gsm)
  const persistentAnnotations = mergePersistentAnnotations(
    state.persistentAnnotations,
    gsm,
    isFull,
    tables,
  )
  const copies = visibleCopyDefinitions(tables, persistentAnnotations.values(), state.viewerSeatId)
  const turn = mergeTurn(state.turn, gsm)
  const annotations = gsm.annotations ?? []
  const joinedLate = state.commanderDamage === NO_FRAME_YET && (gsm.turnInfo?.turnNumber ?? 0) > 1
  const commanderDamage = foldCommanderDamage(
    joinedLate ? null : state.commanderDamage === NO_FRAME_YET ? [] : state.commanderDamage,
    annotations,
    [...state.persistentAnnotations.values(), ...persistentAnnotations.values()],
    [state.tables, tables],
  )
  const gameStateId = gsm.gameStateId || state.gameStateId

  const gameInfo = gsm.gameInfo
  const gameOverNow = gameInfo?.stage === GameStage.GameOver
  const outcome =
    state.outcome ??
    (gameOverNow
      ? outcomeFromResults(
          gameInfo.results,
          viewerTeamId(tables, state.viewerSeatId),
          tables.players.get(state.viewerSeatId)?.status,
        )
      : null)

  return {
    ...state,
    gameStateId,
    tables: copies ? { ...tables, copyDefinitions: copies } : tables,
    turn,
    annotations,
    idChain: processIdChanges(
      isFull ? EMPTY_ID_CHAIN : state.idChain,
      annotations.filter((annotation) => annotationVisibleToViewer(annotation, state.viewerSeatId)),
    ),
    persistentAnnotations,
    departedCauseRows: departedCauseRows(
      isFull ? EMPTY_GAME_STATE : state,
      persistentAnnotations,
      tables,
    ),
    commanderDamage,
    gameOver: state.gameOver || gameOverNow,
    outcome,
  }
}

/** Fold step for ActionsAvailableReq (message type 2). */
export function applyActions(state: GameState, message: GREToClientMessage): GameState {
  return {
    ...state,
    actions: message.actionsAvailableReq?.actions ?? [],
    inactiveActions: message.actionsAvailableReq?.inactiveActions,
    pendingActionsMsgId: message.msgId ?? 0,
    pendingActionsGameStateId: message.gameStateId || state.gameStateId,
    actionsPromptId: message.prompt?.promptId ?? 0,
  }
}

export function viewerTeamId(tables: GreTables, viewerSeatId: number): number {
  return tables.players.get(viewerSeatId)?.teamId ?? viewerSeatId
}

function mergeTurn(current: TurnView, gsm: GameStateMessage): TurnView {
  const turnInfo = gsm.turnInfo
  if (!turnInfo) {
    return current
  }
  return {
    phase: String(turnInfo.phase ?? ''),
    step: String(turnInfo.step ?? ''),
    next: turnInfo.nextStep ? stepLabel(turnInfo.nextStep) : phaseLabel(turnInfo.nextPhase ?? ''),
    turnNumber: turnInfo.turnNumber ?? 0,
    activeSeatId: turnInfo.activePlayer ?? 0,
    prioritySeatId: turnInfo.priorityPlayer ?? 0,
    decisionSeatId: turnInfo.decisionPlayer ?? 0,
  }
}

/**
 * A Full frame's persistent-annotation list is treated as authoritative, the
 * same way its object list is: whatever it omits is considered gone, because a
 * dead object's absence already implies its annotations ended.
 *
 * Known narrow exception, accepted deliberately. That reasoning holds only when
 * the omitted annotation's subject really has ended. An annotation describing a
 * relationship that is still live when the Full lands — targeting information
 * for a spell still on the stack is the observed case — is dropped with nothing
 * to restore it. It is rare, and no rendering path consumes persistent
 * annotations yet, so a narrower "carry forward while the affector is still
 * present" rule would be speculative complexity today. Revisit when persistent
 * annotations actually drive rendering; the targeting-arrow case is the one to
 * test first.
 */
function mergePersistentAnnotations(
  current: Map<number, AnnotationInfo>,
  gsm: GameStateMessage,
  isFull: boolean,
  tables: GreTables,
): Map<number, AnnotationInfo> {
  const next = isFull ? new Map<number, AnnotationInfo>() : new Map(current)
  if (!isFull) {
    for (const id of gsm.diffDeletedPersistentAnnotationIds ?? []) {
      if (id > 0) {
        next.delete(id)
      }
    }
    const destroyedEffects = new Set(
      (gsm.annotations ?? [])
        .filter((annotation) =>
          annotationHasType(annotation, AnnotationType.LayeredEffectDestroyed),
        )
        .flatMap((annotation) => (annotation.affectedIds ?? []).filter((id) => id > 0)),
    )
    if (destroyedEffects.size > 0) {
      for (const [id, annotation] of next) {
        const effectIds = (annotation.details ?? [])
          .filter((detail) => detail.key === 'effect_id')
          .flatMap((detail) => [...(detail.valueInt32 ?? []), ...(detail.valueUint32 ?? [])])
        if (effectIds.some((effectId) => destroyedEffects.has(effectId))) {
          next.delete(id)
        }
      }
    }
  }
  for (const annotation of gsm.persistentAnnotations ?? []) {
    const id = annotation.id ?? 0
    if (id > 0) {
      next.set(id, annotation)
    }
  }
  if (isFull) {
    for (const [id, annotation] of current) {
      if (!next.has(id) && isLiveTargetSpec(annotation, tables)) {
        next.set(id, annotation)
      }
    }
  }
  return next
}

/** Decided when a row arrives. A cause that leaves later does not make its trigger a dies trigger. */
function departedCauseRows(
  previous: GameState,
  rows: Map<number, AnnotationInfo>,
  tables: GreTables,
): ReadonlySet<number> {
  const departed = new Set<number>()
  for (const [id, row] of rows) {
    if (!annotationHasType(row, AnnotationType.TriggeringObject)) {
      continue
    }
    const from = tables.zones.get(annotationDetailInt(row, 'source_zone'))
    const left = previous.persistentAnnotations.has(id)
      ? previous.departedCauseRows.has(id)
      : from?.type === ZoneType.Battlefield &&
        row.affectedIds?.some((cause) => {
          const zone = objectZoneType(cause, tables)
          return !zone || zone === ZoneType.Limbo
        })
    if (left) {
      departed.add(id)
    }
  }
  return departed
}

// --- Step ring ---
// A bounded history of folded GSM states. The live projection may use the
// newest state while the presentation cursor consumes these steps at its own
// pace, so a fold does not need to know anything about animation timing.

export type Step = {
  stackAbility?: 'entered' | 'promoted'
  seq: number
  state: GameState
  annotations: AnnotationInfo[]
  /** The folded turn/phase/step changed from the previous presentation step. */
  turnChanged?: boolean
  /**
   * The frame's record-fidelity tier. `SendHiFi` (3) marks the settle frames
   * between decision points and is where the vast majority of intermediate
   * state lands, so it is the tier worth holding on screen.
   */
  updateType: number
  /**
   * Whether the frame arrived with a decision attached. Never hold one of these:
   * somebody is waiting on an answer.
   *
   * Read from the frame rather than inferred from `updateType`. On Arena traffic
   * the two agree — a SendHiFi frame never carries a pending count — but our own
   * engine does emit that combination, so inferring it would be right against
   * one stream and wrong against the other.
   */
  decisionPending: boolean
  /**
   * Whether this frame replaced the state instead of advancing it. There is no
   * transition to show into a snapshot, so these are never held.
   */
  full: boolean
}

export type StepFacts = Pick<Step, 'updateType' | 'decisionPending' | 'full'>

/** The presentation-relevant facts of a GSM payload, which the fold discards. */
export function stepFacts(gsm: GameStateMessage, full: boolean): StepFacts {
  return {
    updateType: gsm.update ?? 0,
    decisionPending: (gsm.pendingMessageCount ?? 0) > 0,
    full,
  }
}

export const STEP_RING_CAPACITY = 32

export class StepRing {
  private steps: Step[] = []
  private nextSeq = 0

  /** Append one step per applied GSM. Evicts the oldest step past capacity. */
  push(state: GameState, annotations: AnnotationInfo[], facts: StepFacts): Step {
    const previous = this.steps[this.steps.length - 1]
    const turnChanged =
      previous != null &&
      (previous.state.turn.turnNumber !== state.turn.turnNumber ||
        previous.state.turn.phase !== state.turn.phase ||
        previous.state.turn.step !== state.turn.step)
    const step: Step = { seq: this.nextSeq++, state, annotations, turnChanged, ...facts }
    if (previous && !step.full) {
      step.stackAbility = stackAbilityChange(previous.state.tables, state.tables)
    }
    this.steps.push(step)
    if (this.steps.length > STEP_RING_CAPACITY) {
      this.steps.shift()
    }
    return step
  }

  get live(): Step | null {
    return this.steps.length > 0 ? this.steps[this.steps.length - 1]! : null
  }

  /**
   * The step to show after `seq`, or the oldest still held when that one has
   * already been evicted. Null once `seq` is the newest.
   */
  after(seq: number | null): Step | null {
    if (this.steps.length === 0) {
      return null
    }
    if (seq == null) {
      return this.steps[0]!
    }
    const live = this.steps[this.steps.length - 1]!
    if (seq >= live.seq) {
      return null
    }
    return this.steps.find((step) => step.seq > seq) ?? live
  }

  /** How many steps sit between `seq` and the newest. */
  backlogFrom(seq: number | null): number {
    const live = this.live
    if (!live) {
      return 0
    }
    return seq == null ? this.steps.length : Math.max(0, live.seq - seq)
  }

  get all(): readonly Step[] {
    return this.steps
  }

  get size(): number {
    return this.steps.length
  }

  reset(): void {
    this.steps = []
    this.nextSeq = 0
  }
}

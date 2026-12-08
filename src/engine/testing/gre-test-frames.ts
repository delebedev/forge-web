/**
 * Semantic GRE frame vocabulary for engine tests.
 *
 * A test driving `GreStore` through a `GreFrameSink` names an event — a full
 * state, a diff, an action offer — but repeats the wire envelope each time.
 * These constructors carry only the payload fields the caller passes, so the
 * fixture keeps the exact shape the test intends. Type values are the numeric
 * ones `gre-proto.ts` decodes, not protobuf enum names.
 */
import type { Action } from '@engine/state/gre-tables'
import {
  GameStateType,
  GREMessageType,
  type GameStateMessage,
  type GREToClientMessage,
} from '@engine/generated/gre'

export type GameStateFrameFields = Omit<GameStateMessage, 'type' | 'gameStateId'>

export type GreGameStateFrame<F extends GameStateFrameFields = GameStateFrameFields> = {
  type: typeof GREMessageType.GameStateMessage
  gameStateId: number
  gameStateMessage: { type: GameStateType; gameStateId: number } & F
}

function gameStateFrame<F extends GameStateFrameFields>(
  gameStateId: number,
  gameStateType: GameStateType,
  fields: F,
): GreGameStateFrame<F> {
  return {
    type: GREMessageType.GameStateMessage,
    gameStateId,
    gameStateMessage: { type: gameStateType, gameStateId, ...fields },
  }
}

/** A full state replaces the accumulated tables instead of merging onto them. */
export function fullGameState<F extends GameStateFrameFields>(
  gameStateId: number,
  fields: F,
): GreGameStateFrame<F> {
  return gameStateFrame(gameStateId, GameStateType.Full, fields)
}

/** A diff state merges onto the accumulated tables. */
export function diffGameState<F extends GameStateFrameFields>(
  gameStateId: number,
  fields: F,
): GreGameStateFrame<F> {
  return gameStateFrame(gameStateId, GameStateType.Diff, fields)
}

export function availableActions(
  gameStateId: number,
  msgId: number,
  actions: Action[],
): GREToClientMessage {
  return {
    type: GREMessageType.ActionsAvailableReq,
    gameStateId,
    msgId,
    actionsAvailableReq: { actions },
  }
}

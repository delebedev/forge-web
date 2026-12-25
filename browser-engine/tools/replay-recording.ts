// Turns the frames of a watched game into the file the replay player reads: cut to a stretch, and counted turn by
// turn so that a good stretch can be found. `record-game.ts` is the command.
import protobuf from 'protobufjs'

import messagesDescriptor from '@engine/generated/messages.json' with { type: 'json' }
import {
  AnnotationType,
  type CardType,
  GameObjectType,
  GameStateType,
  GREMessageType,
  KeyValuePairValueType,
  ZoneType,
  type AnnotationInfo,
  type GameStateMessage,
  type GREToClientMessage,
} from '@engine/generated/gre'
import { DESIGNATION_TYPE_COMMANDER } from '@engine/state/gre-constants'
import { annotationDetailInt, annotationHasType } from '@engine/state/gre-records'
import { applyGsm, EMPTY_GAME_STATE, type GameState } from '@engine/state/gre-accumulator'
import type { TranscriptBundle } from '@engine/replay/gre-transcript'

const PACKAGE = 'wotc.mtgo.gre.external.messaging'
const root = protobuf.Root.fromJSON(messagesDescriptor as protobuf.INamespace)
const serviceMessage = root.lookupType(`${PACKAGE}.MatchServiceToClientMessage`)
const greMessage = root.lookupType(`${PACKAGE}.GREToClientMessage`)
const CARD_TYPE_LAND = root.lookupEnum(`${PACKAGE}.CardType`).values['Land_a80b'] as CardType

/** The messages that change the board. The rest are prompts, timers and room news, which a viewer never sees. */
const BOARD_MESSAGES = new Set<number>([
  GREMessageType.GameStateMessage,
  GREMessageType.QueuedGameStateMessage,
])

/** The game's board messages, one batch per arrival. */
export function boardBatches(frames: string[]): GREToClientMessage[][] {
  return frames
    .map((frame) => {
      const message = serviceMessage.toObject(serviceMessage.decode(Buffer.from(frame, 'base64')), {
        longs: Number,
        bytes: Array,
      }) as { greToClientEvent?: { greToClientMessages?: GREToClientMessage[] } }
      return (message.greToClientEvent?.greToClientMessages ?? []).filter((gre) =>
        BOARD_MESSAGES.has(gre.type ?? 0),
      )
    })
    .filter((batch) => batch.length > 0)
}

export type Stretch = {
  /** The first turn to show; its board opens the file. The whole game when absent. */
  from?: number
  /** The last turn to show; the game's end when absent. */
  to?: number
}

/**
 * The batches of a stretch. The first holds the whole board as it stood when the turn began, because everything
 * after it only says what changed.
 */
export function cutStretch(
  batches: GREToClientMessage[][],
  { from = 0, to = Infinity }: Stretch,
): GREToClientMessage[][] {
  const kept: GREToClientMessage[][] = []
  let state: GameState = EMPTY_GAME_STATE
  let latest: GameStateMessage = {}
  for (const batch of batches) {
    const rest: GREToClientMessage[] = []
    for (const message of batch) {
      const gsm = message.gameStateMessage ?? {}
      const turn = gsm.turnInfo?.turnNumber ?? state.turn.turnNumber
      if (turn > to) {
        return rest.length > 0 ? [...kept, rest] : kept
      }
      if (kept.length === 0 && rest.length === 0 && from > 0) {
        if (turn < from) {
          latest = mergeLatest(latest, gsm)
          state = applyGsm(state, gsm)
          continue
        }
        kept.push(openingBoard(state, latest, message))
      }
      const seen = withoutHidden(message)
      if (seen) {
        rest.push(seen)
      }
      state = applyGsm(state, gsm)
    }
    if (rest.length > 0) {
      kept.push(rest)
    }
  }
  return kept
}

/** What the fold drops and a whole board needs: teams, zone visibility and the game's own facts. */
function mergeLatest(latest: GameStateMessage, gsm: GameStateMessage): GameStateMessage {
  const zones = new Map((latest.zones ?? []).map((zone) => [zone.zoneId, zone]))
  for (const zone of gsm.zones ?? []) {
    zones.set(zone.zoneId, zone)
  }
  return {
    zones: [...zones.values()],
    teams: gsm.teams?.length ? gsm.teams : latest.teams,
    gameInfo: gsm.gameInfo ?? latest.gameInfo,
    turnInfo: gsm.turnInfo ?? latest.turnInfo,
  }
}

/**
 * Two messages: the table with the commander damage so far, one hit for each total, then the cards and the turn. A
 * board that opens in a later turn tells the reader that the damage before it is unknown, so the first names none.
 * Playback starts on the second, which is the first with cards.
 */
function openingBoard(
  state: GameState,
  latest: GameStateMessage,
  next: GREToClientMessage,
): GREToClientMessage[] {
  const envelope = {
    type: GREMessageType.GameStateMessage,
    systemSeatIds: next.systemSeatIds,
    msgId: Math.max(1, (next.msgId ?? 1) - 1),
    gameStateId: state.gameStateId,
  }
  const table: GameStateMessage = {
    type: GameStateType.Full,
    gameStateId: state.gameStateId,
    gameInfo: latest.gameInfo,
    teams: latest.teams,
    players: [...state.tables.players.values()],
    zones: (latest.zones ?? []).map((zone) => ({
      ...zone,
      objectInstanceIds: state.tables.zones.get(zone.zoneId ?? 0)?.objectInstanceIds ?? [],
    })),
    annotations: commanderDamageSoFar(state),
    persistentAnnotations: [...state.persistentAnnotations.values()],
  }
  const cards: GameStateMessage = {
    type: GameStateType.Diff,
    gameStateId: state.gameStateId,
    turnInfo: latest.turnInfo,
    gameObjects: [...state.tables.objects.values()],
  }
  return [table, cards].map((gameStateMessage) => ({ ...envelope, gameStateMessage }))
}

function commanderDamageSoFar(state: GameState): AnnotationInfo[] {
  const seats = new Set(state.tables.players.keys())
  const commanders = [...state.persistentAnnotations.values()].filter(
    (row) =>
      annotationHasType(row, AnnotationType.Designation) &&
      annotationDetailInt(row, 'DesignationType') === DESIGNATION_TYPE_COMMANDER,
  )
  return (state.commanderDamage ?? []).flatMap((total, index) => {
    const commander = commanders
      .filter((row) => annotationDetailInt(row, 'grpid') === total.grpId)
      .flatMap((row) => row.affectedIds ?? [])
      .find(
        (id) =>
          !seats.has(id) && state.tables.objects.get(id)?.ownerSeatId === total.commanderSeatId,
      )
    const detail = (key: string, value: number) => ({
      key,
      type: KeyValuePairValueType.Int32,
      valueInt32: [value],
    })
    return commander === undefined
      ? []
      : {
          id: index + 1,
          type: [AnnotationType.DamageDealt],
          affectorId: commander,
          affectedIds: [total.recipientSeatId],
          details: [detail('damage', total.damage), detail('type', 1)],
        }
  })
}

/**
 * The moves a player could make and the clocks are for a player, and most of a message's size. A message that holds
 * nothing else is left out: the player would wait a step on it and show nothing new.
 */
function withoutHidden(message: GREToClientMessage): GREToClientMessage | null {
  const { actions: _actions, timers: _timers, ...gsm } = message.gameStateMessage ?? {}
  const changes = Object.entries(gsm).some(
    ([field, value]) => !BOOKKEEPING.has(field) && (!Array.isArray(value) || value.length > 0),
  )
  return changes ? { ...message, gameStateMessage: gsm } : null
}

const BOOKKEEPING = new Set([
  'type',
  'gameStateId',
  'prevGameStateId',
  'update',
  'pendingMessageCount',
])

/** The cards whose names and pictures the board asks for. */
export function shownCards(batches: GREToClientMessage[][]): number[] {
  const ids = new Set<number>()
  for (const message of batches.flat()) {
    for (const object of message.gameStateMessage?.gameObjects ?? []) {
      ids.add(object.grpId ?? 0)
      ids.add(object.objectSourceGrpId ?? 0)
    }
  }
  ids.delete(0)
  return [...ids]
}

type EngineCard = NonNullable<TranscriptBundle['cards']>[string] & { isToken?: boolean }

/** The engine's own answer about each card, with the picture the browser would add (`engine-worker.ts`). */
export function picturedCards(
  cards: Record<string, EngineCard>,
  images: Record<string, string[]>,
): NonNullable<TranscriptBundle['cards']> {
  return Object.fromEntries(
    Object.entries(cards).map(([id, { isToken, ...card }]) => {
      const token = isToken && card.types !== 'Dungeon' ? 1 : 0
      const name = (card.name ?? '')
        .replace(/ Token$/, '')
        .trim()
        .toLowerCase()
      return [id, { ...card, imageUrl: images[`${token}:${name}`]?.[0] ?? null }]
    }),
  )
}

export function replayBundle(
  batches: GREToClientMessage[][],
  cards: TranscriptBundle['cards'],
  label: string,
): TranscriptBundle {
  return {
    version: 2,
    label,
    source: 'Authored Forge game',
    viewerSeatId: 1,
    batches: batches.map((batch) => ({
      messages: batch.map((message) =>
        greMessage.toObject(greMessage.fromObject(message), { enums: String, longs: Number }),
      ),
    })),
    cards,
    status: { complete: true, reason: 'completed', truncated: false },
  }
}

export type TurnCount = {
  turn: number
  activeSeat: number
  batches: number
  /** Per seat, as the turn ends: life, permanents that are not lands, and commanders on the battlefield. */
  life: number[]
  permanents: number[]
  commanders: number
  /** Things that happened during the turn. */
  spells: number
  attackers: number
  hits: number
}

/** What each turn of a game shows, to choose a stretch by. */
export function countTurns(batches: GREToClientMessage[][]): TurnCount[] {
  const turns = new Map<number, TurnCount>()
  let state: GameState = EMPTY_GAME_STATE
  let attacking = new Set<number>()
  for (const batch of batches) {
    for (const { gameStateMessage: gsm } of batch) {
      if (!gsm) {
        continue
      }
      const before = state
      state = applyGsm(state, gsm)
      const { tables, turn } = state
      const seats = [...tables.players.keys()].sort()
      const objects = [...tables.objects.values()]
      const field = new Set(
        [...tables.zones.values()]
          .filter((zone) => zone.type === ZoneType.Battlefield)
          .flatMap((zone) => zone.objectInstanceIds),
      )
      const commanderIds = new Set(
        [...state.persistentAnnotations.values()]
          .filter((row) => annotationHasType(row, AnnotationType.Designation))
          .flatMap((row) => row.affectedIds ?? []),
      )
      const previous = turns.get(turn.turnNumber)
      const nowAttacking = new Set(
        objects.filter((object) => object.attackState).map((object) => object.instanceId),
      )
      const stacked = (tableState: GameState) =>
        [...tableState.tables.zones.values()]
          .filter((zone) => zone.type === ZoneType.Stack)
          .flatMap((zone) => zone.objectInstanceIds)
      const earlierStack = new Set(stacked(before))
      turns.set(turn.turnNumber, {
        turn: turn.turnNumber,
        activeSeat: turn.activeSeatId,
        batches: (previous?.batches ?? 0) + (batch[0]?.gameStateMessage === gsm ? 1 : 0),
        life: seats.map((seat) => tables.players.get(seat)?.lifeTotal ?? 0),
        permanents: seats.map(
          (seat) =>
            objects.filter(
              (object) =>
                field.has(object.instanceId) &&
                object.controllerSeatId === seat &&
                object.type !== GameObjectType.Ability &&
                !(object.cardTypes ?? []).includes(CARD_TYPE_LAND),
            ).length,
        ),
        commanders: [...commanderIds].filter((id) => field.has(id)).length,
        spells:
          (previous?.spells ?? 0) +
          stacked(state).filter(
            (id) =>
              !earlierStack.has(id) && tables.objects.get(id)?.type !== GameObjectType.Ability,
          ).length,
        attackers:
          (previous?.attackers ?? 0) + [...nowAttacking].filter((id) => !attacking.has(id)).length,
        hits:
          (previous?.hits ?? 0) +
          (gsm.annotations ?? []).filter((row) =>
            annotationHasType(row, AnnotationType.DamageDealt),
          ).length,
      })
      attacking = nowAttacking
    }
  }
  return [...turns.values()]
}

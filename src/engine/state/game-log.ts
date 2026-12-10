import { annotationDetail, annotationHasType } from './gre-records'
import type { CardMeta } from './gre-view-types'
import {
  ActionType,
  AnnotationType,
  GameObjectType,
  Visibility,
  ZoneType,
  type AnnotationInfo,
} from '../generated/gre'
import type { GameState } from './gre-accumulator'
import { EMPTY_ID_CHAIN, resolveId, type IdChain } from './gre-id-chain'

export const GAME_LOG_LIMIT = 100

export type GameLogEntry = { id: number; turn: number; text: string }
type CardReference = { grpId: number }
type LogPart = string | CardReference
type StoredEntry = { id: number; stateId: number; turn: number; parts: LogPart[] }

const CAST_ACTIONS = new Set<number>([
  ActionType.Cast,
  ActionType.CastLeft,
  ActionType.CastRight,
  ActionType.CastAdventure,
  ActionType.CastMdfc,
  ActionType.CastPrototype,
  ActionType.CastLeftRoom,
  ActionType.CastRightRoom,
  ActionType.CastOmen,
])
const PLAY_ACTIONS = new Set<number>([ActionType.Play, ActionType.PlayMdfc])

/** The player's verb for an action: every cast mode is a cast, every play a play. */
export function actionVerb(actionType: number): 'Cast' | 'Play' | 'Activate' | null {
  return CAST_ACTIONS.has(actionType)
    ? 'Cast'
    : PLAY_ACTIONS.has(actionType)
      ? 'Play'
      : actionType === ActionType.Activate
        ? 'Activate'
        : null
}

const TRANSFER_TEXT: Readonly<Record<string, string>> = {
  Resolve: ' resolves.',
  Destroy: ' is destroyed.',
  Sacrifice: ' is sacrificed.',
  Countered: ' is countered.',
  Discard: ' is discarded.',
  Mill: ' is milled.',
  Exile: ' is exiled.',
  Foretell: ' is foretold.',
  Warp: ' is exiled.',
  SBA_Damage: ' dies after damage.',
  SBA_Deathtouch: ' dies after damage.',
  SBA_LegendRule: ' goes to the graveyard under the legend rule.',
  SBA_UnattachedAura: ' goes to the graveyard.',
}

function detail(annotation: AnnotationInfo, key: string): string | number | undefined {
  const row = annotationDetail(annotation, key)
  return row?.valueString?.[0] ?? row?.valueInt32?.[0] ?? row?.valueUint32?.[0]
}

function detailNumber(annotation: AnnotationInfo, key: string): number {
  const value = detail(annotation, key)
  return typeof value === 'number' ? value : 0
}

function playerLabel(seat: number, viewer: number): string {
  return seat === viewer ? 'You' : 'Opponent'
}

/** Resolve identity only from an object the viewer may inspect in this frame. */
function visibleCard(state: GameState, id: number): CardReference | null {
  const object = state.tables.objects.get(id)
  if (!object || object.isFacedown === true) {
    return null
  }
  const visible =
    object.visibility === Visibility.Public ||
    (object.visibility === Visibility.Private && object.viewers?.includes(state.viewerSeatId))
  if (!visible) {
    return null
  }
  if (object.type === GameObjectType.Ability) {
    const parent = state.tables.objects.get(object.parentId ?? 0)
    return parent?.type === GameObjectType.Ability ? null : visibleCard(state, object.parentId ?? 0)
  }
  return (object.grpId ?? 0) > 0 ? { grpId: object.grpId! } : null
}

/** Match-local history folded at the same authoritative boundary as the board. */
export class GameLog {
  private entries: StoredEntry[] = []
  private latestStateId = 0
  private nextId = 0

  reset(): void {
    this.entries = []
    this.latestStateId = 0
    this.nextId = 0
  }

  append(
    previous: GameState,
    state: GameState,
    full: boolean,
    ids: IdChain = EMPTY_ID_CHAIN,
  ): void {
    // A recovered boundary may roll back later decisions. Discard their events.
    if (full) {
      this.entries = this.entries.filter((entry) => entry.stateId <= state.gameStateId)
      this.latestStateId = state.gameStateId
      return
    }
    if (state.gameStateId <= this.latestStateId) {
      return
    }
    this.latestStateId = state.gameStateId
    const add = (parts: LogPart[]) => {
      this.entries.push({
        id: this.nextId++,
        stateId: state.gameStateId,
        turn: state.turn.turnNumber,
        parts,
      })
    }
    const seen = new Set<string>()
    const card = (id: number) => visibleCard(state, resolveId(ids, id))
    for (const annotation of state.annotations) {
      const key = JSON.stringify(annotation)
      if (seen.has(key)) {
        continue
      }
      seen.add(key)
      const affected = annotation.affectedIds ?? []
      const actor = annotation.affectorId ?? 0
      if (annotationHasType(annotation, AnnotationType.UserActionTaken)) {
        const action = detailNumber(annotation, 'actionType')
        const self = actor === state.viewerSeatId
        const verb = CAST_ACTIONS.has(action)
          ? self
            ? ' cast '
            : ' casts '
          : PLAY_ACTIONS.has(action)
            ? self
              ? ' play '
              : ' plays '
            : action === ActionType.Activate
              ? self
                ? ' activate an ability of '
                : ' activates an ability of '
              : null
        if (verb) {
          add([
            playerLabel(actor, state.viewerSeatId),
            verb,
            card(affected[0] ?? 0) ?? 'a card',
            '.',
          ])
        }
      } else if (annotationHasType(annotation, AnnotationType.DamageDealt)) {
        const amount = detailNumber(annotation, 'damage')
        const source = card(actor) ?? visibleCard(previous, actor)
        if (amount > 0) {
          for (const id of affected) {
            const target = state.tables.players.has(id)
              ? id === state.viewerSeatId
                ? 'you'
                : 'opponent'
              : (card(id) ?? 'a card')
            add(
              source
                ? [source, ` deals ${amount} damage to `, target, '.']
                : [`${amount} damage to `, target, '.'],
            )
          }
        }
      } else if (annotationHasType(annotation, AnnotationType.ZoneTransfer)) {
        const category = detail(annotation, 'category')
        const destination = state.tables.zones.get(detailNumber(annotation, 'zone_dest'))
        const suffix =
          category === 'Bounce' || category === 'Return'
            ? destination?.type === ZoneType.Hand
              ? ' returns to hand.'
              : destination?.type === ZoneType.Library
                ? ' returns to the library.'
                : ' returns.'
            : typeof category === 'string'
              ? TRANSFER_TEXT[category]
              : undefined
        if (suffix) {
          for (const id of affected) {
            add([card(id) ?? 'A card', suffix])
          }
        }
      }
    }
    for (const [seat, player] of state.tables.players) {
      const before = previous.tables.players.get(seat)?.lifeTotal
      const after = player.lifeTotal
      if (before != null && after != null && before !== after) {
        const change = after - before
        const subject = playerLabel(seat, state.viewerSeatId)
        const verb =
          change > 0
            ? seat === state.viewerSeatId
              ? 'gain'
              : 'gains'
            : seat === state.viewerSeatId
              ? 'lose'
              : 'loses'
        add([`${subject} ${verb} ${Math.abs(change)} life (${before} → ${after}).`])
      }
    }
    this.entries = this.entries.slice(-GAME_LOG_LIMIT)
  }

  snapshot(meta: ReadonlyMap<number, CardMeta>): GameLogEntry[] {
    return this.entries.map(({ id, turn, parts }) => ({
      id,
      turn,
      text: parts
        .map((part) => (typeof part === 'string' ? part : (meta.get(part.grpId)?.name ?? 'a card')))
        .join(''),
    }))
  }
}

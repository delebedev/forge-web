import {
  AnnotationType,
  GREMessageType,
  ZoneType,
  type GREToClientMessage,
} from '../../client/src/engine/generated/gre'
import {
  transcriptCardMeta,
  transcriptFrames,
  type TranscriptBundle,
} from '../../client/src/engine/replay/gre-transcript'
import { viewerAnnotations } from '../../client/src/engine/state/game-events'
import {
  applyGsm,
  EMPTY_GAME_STATE,
  type GameState,
} from '../../client/src/engine/state/gre-accumulator'
import { EMPTY_ID_CHAIN, processIdChanges } from '../../client/src/engine/state/gre-id-chain'
import {
  buildBoardProjection,
  type BoardProjection,
} from '../../client/src/engine/state/gre-projection'
import {
  annotationDetail,
  annotationDetailInt,
  annotationHasType,
} from '../../client/src/engine/state/gre-records'
import { stackEntryCount, visibleHandCards } from '../../client/src/engine/state/gre-zone-queries'
import { countNamedCards } from './gre-acceptance-zone-count'
import type { Condition } from './gre-acceptance'

const zones = {
  ours: {
    hand: 'hand',
    battlefield: 'battlefield',
    graveyard: 'graveyard',
    exile: 'exile',
    sideboard: 'sideboard',
  },
  opponent: {
    battlefield: 'opponentBattlefield',
    graveyard: 'opponentGraveyard',
    exile: 'opponentExile',
  },
} as const

type CardZone =
  | (typeof zones.ours)[keyof typeof zones.ours]
  | (typeof zones.opponent)[keyof typeof zones.opponent]

/** Corroborate one hand absence at resolution when the named card was visibly drawn again. */
export function historicalStackResult(checks: Condition[]) {
  if (!checks.some((check) => check['stack_empty'] === true)) {
    return null
  }
  const matches = Array<(board: BoardProjection) => boolean>()
  let handAbsence: { check: Condition; name: string } | undefined
  for (const check of checks) {
    const entries = Object.entries(check)
    if (entries.length !== 1) {
      return null
    }
    const [kind, raw] = entries[0]
    if (kind === 'stack_empty' && raw === true) {
      continue
    }
    if (kind !== 'zone_contains' && kind !== 'zone_not_contains') {
      return null
    }
    const spec = raw as { side?: unknown; zone?: unknown; card?: unknown } | null
    if (
      !spec ||
      Object.keys(spec).length !== 3 ||
      (spec.side !== 'ours' && spec.side !== 'opponent') ||
      typeof spec.zone !== 'string' ||
      typeof spec.card !== 'string' ||
      !spec.card.trim()
    ) {
      return null
    }
    const names: Record<string, CardZone> = zones[spec.side]
    const zone = Object.hasOwn(names, spec.zone) ? names[spec.zone] : undefined
    if (!zone) {
      return null
    }
    const name = spec.card
    if (kind === 'zone_not_contains') {
      if (zone !== 'hand') {
        continue
      }
      if (handAbsence) {
        return null
      }
      handAbsence = { check, name }
    }
    matches.push((board) => {
      const count = countNamedCards(board[zone], name)
      return count !== null && (kind === 'zone_contains' ? count > 0 : count === 0)
    })
  }

  if (!handAbsence) {
    return null
  }
  const { check: absence, name } = handAbsence

  return {
    absence,
    observed(journal: TranscriptBundle, afterStateId: number, throughStateId: number): boolean {
      if (journal.status?.truncated) {
        return false
      }
      const cards = transcriptCardMeta(journal)
      let state = { ...EMPTY_GAME_STATE, viewerSeatId: journal.viewerSeatId }
      let resolved = false
      const drawn = new Set<number>()
      for (const { message: entry } of transcriptFrames(journal)) {
        // The browser journal stores the exact decoded numerics consumed by GreStore.
        const message = entry as GREToClientMessage
        if (
          !message.gameStateMessage ||
          (message.type !== GREMessageType.GameStateMessage &&
            message.type !== GREMessageType.QueuedGameStateMessage)
        ) {
          continue
        }
        const previous = state
        state = applyGsm(previous, message.gameStateMessage)
        if (state.gameStateId > throughStateId) {
          return false
        }
        if (resolved) {
          const hand = visibleHandCards(
            state.tables,
            state.viewerSeatId,
            state.viewerSeatId,
            cards,
            state.persistentAnnotations.values(),
          )
          const named = new Set(
            hand.filter((card) => card.name === name).map((card) => card.instanceId),
          )
          for (const id of drawn) {
            if (!named.has(id)) {
              drawn.delete(id)
            }
          }
          for (const id of drawnIntoHand(previous, state)) {
            if (named.has(id)) {
              drawn.add(id)
            }
          }
          if (state.gameStateId === throughStateId) {
            return named.size > 0 && drawn.size === named.size
          }
        } else if (
          state.gameStateId > afterStateId &&
          stackEntryCount(previous.tables) > 0 &&
          stackEntryCount(state.tables) === 0
        ) {
          const board = buildBoardProjection(state, cards, true)
          if (!matches.every((match) => match(board))) {
            return false
          }
          resolved = true
        }
      }
      return false
    },
  }
}

/** The draw must move a library member to the hand under the reported new identity. */
function* drawnIntoHand(previous: GameState, state: GameState): Generator<number> {
  const annotations = viewerAnnotations(state)
  const drawAnnotations = annotations.filter(
    (annotation) =>
      annotationHasType(annotation, AnnotationType.ZoneTransfer) &&
      annotationDetail(annotation, 'category')?.valueString?.[0] === 'Draw',
  )
  if (drawAnnotations.length === 0) {
    return
  }
  const ids = processIdChanges(EMPTY_ID_CHAIN, annotations)
  for (const annotation of drawAnnotations) {
    const [id] = annotation.affectedIds ?? []
    if (!id || annotation.affectedIds?.length !== 1) {
      continue
    }
    const source = previous.tables.zones.get(annotationDetailInt(annotation, 'zone_src'))
    const destination = state.tables.zones.get(annotationDetailInt(annotation, 'zone_dest'))
    if (
      source?.type !== ZoneType.Library ||
      source.ownerSeatId !== state.viewerSeatId ||
      destination?.type !== ZoneType.Hand ||
      destination.ownerSeatId !== state.viewerSeatId ||
      !destination.objectInstanceIds.includes(id) ||
      previous.tables.zones.get(destination.zoneId)?.objectInstanceIds.includes(id)
    ) {
      continue
    }
    const oldId = ids.backward.get(id) ?? id
    const library = state.tables.zones.get(source.zoneId)
    if (
      source.objectInstanceIds.includes(oldId) &&
      library &&
      !library.objectInstanceIds.includes(oldId)
    ) {
      yield id
    }
  }
}

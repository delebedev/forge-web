import { GREMessageType, type GREToClientMessage } from '../../src/engine/generated/gre'
import {
  transcriptCardMeta,
  transcriptFrames,
  type TranscriptBundle,
} from '../../src/engine/replay/gre-transcript'
import { applyGsm, EMPTY_GAME_STATE } from '../../src/engine/state/gre-accumulator'
import { buildBoardProjection, type BoardProjection } from '../../src/engine/state/gre-projection'
import { stackEntryCount } from '../../src/engine/state/gre-zone-queries'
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

/** Only board assertions at the point the stack empties are meaningful in the journal. */
export function historicalStackResult(checks: Condition[]) {
  if (
    !checks.some((check) => check['stack_empty'] === true) ||
    !checks.some((check) => 'zone_not_contains' in check)
  ) {
    return null
  }
  const matches = Array<(board: BoardProjection) => boolean>()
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
    matches.push((board) => {
      const count = countNamedCards(board[zone], name)
      return count !== null && (kind === 'zone_contains' ? count > 0 : count === 0)
    })
  }

  return (journal: TranscriptBundle, afterStateId: number, throughStateId: number): boolean => {
    if (journal.status?.truncated) {
      return false
    }
    const cards = transcriptCardMeta(journal)
    let state = { ...EMPTY_GAME_STATE, viewerSeatId: journal.viewerSeatId }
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
      const hadStack = stackEntryCount(state.tables) > 0
      state = applyGsm(state, message.gameStateMessage)
      if (state.gameStateId > throughStateId) {
        return false
      }
      if (state.gameStateId > afterStateId && hadStack && stackEntryCount(state.tables) === 0) {
        const board = buildBoardProjection(state, cards, true)
        return matches.every((match) => match(board))
      }
    }
    return false
  }
}

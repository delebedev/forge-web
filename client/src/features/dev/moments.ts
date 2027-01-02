import type { TranscriptBundle } from '@engine/replay/gre-transcript'
import type { BoardSnapshot } from '@engine/runtime/snapshot'
import { positionOf } from '@shell/chrome-derive'
import { localStore } from '@shared/browser-storage'

const indexKey = 'forge:board-review:moments'
export type Moment = TranscriptBundle & {
  review: {
    fullGame?: boolean
    turn: number
    step: string
    state: number
    prompt?: string
    puzzle?: string
    seed?: number
    viewport: number[]
    revision: string
  }
}

type Entry = { id: string; label: string; time: number }
export function recentMoments(): Entry[] {
  try {
    const entries = JSON.parse(localStore.getItem(indexKey) ?? '[]')
    return Array.isArray(entries) ? entries : []
  } catch {
    return []
  }
}

export function momentPath(id: string) {
  return '/dev/board?moment=' + encodeURIComponent(id)
}

// The journal may already contain the next decision. Keep the requests for the
// displayed state, and detach the prefix before the player starts writing.
export function freezeMoment(
  journal: TranscriptBundle | null,
  board: Pick<
    BoardSnapshot,
    | 'gameStateId'
    | 'turnNumber'
    | 'stepName'
    | 'phaseName'
    | 'prompt'
    | 'currentMatchId'
    | 'presentation'
  >,
  viewport: number[],
  revision: string,
  puzzle?: string,
): Moment | null {
  if (
    board.presentation?.lagging ||
    !journal ||
    journal.matchId !== board.currentMatchId ||
    journal.status?.truncated
  ) {
    return null
  }
  const batches: TranscriptBundle['batches'] = []
  let seen = false
  for (const batch of journal.batches) {
    const messages = []
    for (const message of batch.messages) {
      const frame = message as {
        gameStateMessage?: { gameStateId?: number }
        gameStateId?: number
        connectResp?: { settings?: unknown }
      }
      const state = frame.gameStateMessage?.gameStateId ?? frame.gameStateId
      if (state && state > board.gameStateId) {
        break
      }
      if (state === board.gameStateId) {
        seen = true
      }
      // The initial handshake also carries the deck list. Playback needs only its settings.
      messages.push(
        frame.connectResp
          ? { ...frame, connectResp: { settings: frame.connectResp.settings } }
          : message,
      )
    }
    if (messages.length) {
      batches.push({ messages })
    }
    if (messages.length < batch.messages.length) {
      break
    }
  }
  if (!seen) {
    return null
  }
  const { step, label } = positionOf(board)
  return structuredClone({
    version: journal.version,
    source: 'board-review',
    viewerSeatId: journal.viewerSeatId,
    label,
    batches,
    cards: journal.cards,
    review: {
      turn: board.turnNumber,
      step,
      state: board.gameStateId,
      prompt: board.prompt?.kind,
      puzzle,
      seed: journal.context?.seed,
      viewport,
      revision,
    },
  })
}

export async function saveMoment(moment: Moment, note: string) {
  const label = note.trim() || moment.label
  const response = await fetch('/dev/moments', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...moment, label }),
  })
  if (!response.ok) {
    throw new Error('Save failed')
  }
  const { id } = await response.json()
  localStore.setItem(
    indexKey,
    JSON.stringify([{ id, label, time: Date.now() }, ...recentMoments()].slice(0, 12)),
  )
  return momentPath(id)
}

import { useSyncExternalStore, type ReactNode } from 'react'
import type { BoardSnapshot } from '@engine/runtime/snapshot'
import { fullControlOf } from '@engine/priority/priority-policy'
import { offlineGreStore } from '@engine/testing/offline-match'
import {
  openSavedMessages,
  type SavedMessages,
  type SavedMessagesOptions,
} from '@engine/testing/saved-messages'
import { createExternalStore } from '@shared/react/create-external-store'
import { BoardStory } from './BoardStory'

/** A match of its own at the prompt `saved` ends with; `answers()` tells what the board has sent. */
export function openSavedMatch(saved: SavedMessages, options?: SavedMessagesOptions) {
  const store = offlineGreStore()
  const { answers, reply } = openSavedMessages(store, saved, options)
  return { store, answers, reply, board: createExternalStore(store) }
}

/** The live board of a saved match, bound to its store as a live match binds it (GrePlay.tsx). */
export function SavedMatchBoard({
  match,
  visitor,
}: {
  match: ReturnType<typeof openSavedMatch>
  visitor?: (board: BoardSnapshot) => ReactNode
}) {
  const board = useSyncExternalStore(match.board.subscribe, match.board.getSnapshot)
  return (
    <BoardStory
      board={board}
      promptBinding={match.store.bindPrompt(board.prompt)}
      fullControl={fullControlOf(match.store.prioritySettings)}
      onLegalAction={(action) => void match.store.performLegalAction(action)}
      onPass={() => void match.store.passPriority()}
      visitor={visitor?.(board)}
    />
  )
}

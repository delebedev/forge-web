import type { PriorityController } from '@engine/priority/priority'
import { StaleActionError } from '@engine/runtime/action-notice'
import type { GreStore } from '@engine/runtime/gre-store'
import type { BoardSnapshot } from '@engine/runtime/snapshot'
import type { Commands } from './tabletop/session'

/** Practice and the original game each bind only their own prompt and priority controls. */
export function boardCommands(
  store: GreStore,
  priority: PriorityController,
  prompt: BoardSnapshot['prompt'],
): Commands {
  return {
    binding: store.bindPrompt(prompt),
    play: (action) =>
      void store.performLegalAction(action).catch((error: unknown) => {
        // The board already explains a play the engine stopped offering.
        if (!(error instanceof StaleActionError)) {
          throw error
        }
      }),
    pass: () => void store.passPriority(),
    resolveAll: () => void priority.resolveAll(),
    endTurn: () => void priority.passToEndOfTurn(),
  }
}

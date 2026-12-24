import type { SettingsMessage } from '@engine/generated/gre'
import { fullControlOf } from '@engine/priority/priority-policy'
import type { PromptView } from '@engine/state/gre-prompt-types'
import { manualTriggerOrder } from '@shared/gameplay-settings'
import type { GreDispatch } from './gre-dispatch'

/** Use the selection family's own "Let the game order them" control once per
 * request. GreDispatch still owns delivery, cancellation and failure recovery. */
export class TriggerOrder {
  private lastRequest = ''
  private automaticInteraction?: number

  visible(prompt: PromptView | null) {
    return prompt?.waiting && prompt.interactionKey === this.automaticInteraction ? null : prompt
  }

  offer(dispatch: GreDispatch, source: number, settings: SettingsMessage) {
    const prompt = dispatch.prompt
    if (
      prompt?.kind !== 'selectN' ||
      !prompt.automaticAction ||
      fullControlOf(settings) ||
      manualTriggerOrder.snapshot()
    ) {
      return
    }
    const horizon = dispatch.decisionHorizon
    if (!horizon) {
      return
    }
    const key = source + '/' + horizon.promptKey
    if (this.lastRequest === key) {
      return
    }
    const binding = dispatch.bindPrompt(prompt)
    if (binding?.kind !== 'selectN' || !binding.controls?.automatic) {
      return
    }
    this.lastRequest = key
    this.automaticInteraction = prompt.interactionKey
    return binding.controls.automatic()
  }
}

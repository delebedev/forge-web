import { targetsOnlyPlayers } from '@engine/runtime/prompts/targeting'
import type { TargetPromptView } from '@engine/state/gre-prompt-types'
import type { CardView } from '@engine/state/gre-view-types'
export function unofferedTargetNotice(prompt: TargetPromptView, card: Pick<CardView, 'name'>) {
  return targetsOnlyPlayers(prompt)
    ? `${card.name} can't be targeted. Choose a player.`
    : `${card.name} isn't one of the targets you can choose.`
}

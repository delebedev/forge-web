import { groupInstruction } from '@engine/runtime/prompts/group'
import type { BoardSnapshot } from '@engine/runtime/snapshot'
import type { GroupPromptView } from '@engine/state/gre-prompt-types'
import { SubZoneType, ZoneType } from '@engine/generated/gre'
import { openingHandBoard } from './fixtures'

/** Kept after one mulligan: seven cards in hand, one of them still to go to the bottom of the library. */
export function mulliganBottomBoard(): BoardSnapshot {
  const opening = openingHandBoard()
  const view: GroupPromptView = {
    interactionKey: 2,
    kind: 'group',
    message: 'Put 1 card on the bottom',
    canSubmit: false,
    waiting: false,
    groupCandidates: opening.hand.map((card) => ({
      instanceId: card.instanceId,
      grpId: card.grpId,
      name: card.name,
      selectedGroup: 0,
    })),
    groupSpecs: [
      {
        index: 0,
        label: 'Keep',
        zoneType: ZoneType.Hand,
        subZoneType: SubZoneType.Top,
        lowerBound: 6,
        upperBound: 6,
        count: 7,
      },
      {
        index: 1,
        label: 'Bottom of library',
        zoneType: ZoneType.Library,
        subZoneType: SubZoneType.Bottom,
        lowerBound: 1,
        upperBound: 1,
        count: 0,
      },
    ],
    mulliganBottom: 1,
  }
  return { ...opening, prompt: { ...view, instruction: groupInstruction(view) } }
}

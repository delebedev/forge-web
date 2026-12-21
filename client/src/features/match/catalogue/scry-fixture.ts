import { groupInstruction } from '@engine/runtime/prompts/group'
import type { BoardSnapshot } from '@engine/runtime/snapshot'
import type { GroupPromptView } from '@engine/state/gre-prompt-types'
import { SubZoneType, ZoneType } from '@engine/generated/gre'
import { createFixture } from './fixture-builder'

/** Scry 1 after Wall of Runes: the looked-at card sits in the library, in no board zone. */
export function scryBoard(): BoardSnapshot {
  const { board, card } = createFixture(4500)
  const wall = card('Wall of Runes', {
    mana: '{U}',
    type: 'Creature — Wall',
    pt: '0/4',
    rules: 'Defender\nWhen Wall of Runes enters, scry 1.',
  })
  const bears = card('Grizzly Bears', {
    grpId: 4601,
    mana: '{1}{G}',
    type: 'Creature — Bear',
    pt: '2/2',
  })
  const destination = (index: number, label: string) => ({
    index,
    label,
    zoneType: ZoneType.Library,
    subZoneType: index === 0 ? SubZoneType.Top : SubZoneType.Bottom,
    lowerBound: 0,
    upperBound: 1,
    count: index === 0 ? 1 : 0,
  })
  const view: GroupPromptView = {
    interactionKey: 1,
    kind: 'group',
    message: 'Scry 1',
    canSubmit: true,
    groupCandidates: [
      { instanceId: bears.instanceId, grpId: bears.grpId, name: bears.name, selectedGroup: 0 },
    ],
    groupSpecs: [destination(0, 'Library / Top'), destination(1, 'Library / Bottom')],
  }
  return {
    ...board({ battlefield: [wall] }),
    inspectableCards: [wall, bears],
    prompt: { ...view, instruction: groupInstruction(view) },
  }
}

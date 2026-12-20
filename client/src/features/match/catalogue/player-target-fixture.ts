import { targetingInstruction } from '@engine/runtime/prompts/targeting'
import type { BoardSnapshot } from '@engine/runtime/snapshot'
import type { TargetPromptView } from '@engine/state/gre-prompt-types'
import { createFixture } from './fixture-builder'

/** An enter trigger whose only legal target is the opponent, with creatures on the table that cannot be chosen. */
export function playerTargetBoard(): BoardSnapshot {
  const { board, card } = createFixture(7000)
  const source = card('Assimilation Assessor', {
    pt: '2/2',
    mana: '{2}{B}',
    type: 'Artifact Creature — Cyborg',
    rules: "When Assimilation Assessor enters, exile target opponent's graveyard.",
  })
  const bears = card('Grizzly Bears', { pt: '2/2', mana: '{1}{G}', type: 'Creature — Bear' })
  const elves = card('Llanowar Elves', { pt: '1/1', mana: '{G}', type: 'Creature — Elf Druid' })
  const view: TargetPromptView = {
    interactionKey: 1,
    kind: 'targets',
    message: 'Select target (1)',
    source: { instanceId: source.instanceId, name: source.name },
    targetGroups: [{ index: 1, min: 1, max: 1, selected: 0 }],
    candidates: [
      {
        targetInstanceId: 2,
        isPlayer: true,
        targetIdx: 1,
        legalAction: 1,
        name: 'Opponent',
        grpId: 0,
        selected: false,
      },
    ],
    canSubmit: false,
    waiting: false,
  }
  return {
    ...board({ battlefield: [source, bears, elves] }),
    prompt: { ...view, instruction: targetingInstruction(view) },
  }
}

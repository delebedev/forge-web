import { expect, test } from 'bun:test'
import type { TargetPromptView } from '@engine/state/gre-prompt-types'
import { unofferedTargetNotice } from './target-notice'
const targetPrompt: TargetPromptView = {
  interactionKey: 1,
  kind: 'targets',
  message: 'Select a target',
  candidates: [
    {
      targetInstanceId: 202,
      targetIdx: 0,
      legalAction: 1,
      name: 'Target',
      grpId: 2,
      selected: false,
    },
  ],
}
test('a click on a card the target prompt does not offer says why', () => {
  const player = (targetInstanceId: number, name: string) => ({
    targetInstanceId,
    isPlayer: true,
    targetIdx: 1,
    legalAction: 1,
    name,
    grpId: 0,
    selected: false,
  })
  const bears = { name: 'Grizzly Bears' }
  expect(
    unofferedTargetNotice(
      { ...targetPrompt, candidates: [player(1, 'You'), player(2, 'Opponent')] },
      bears,
    ),
  ).toBe("Grizzly Bears can't be targeted. Choose a player.")
  expect(
    unofferedTargetNotice(
      { ...targetPrompt, candidates: [...targetPrompt.candidates!, player(2, 'Opponent')] },
      bears,
    ),
  ).toBe("Grizzly Bears isn't one of the targets you can choose.")
})

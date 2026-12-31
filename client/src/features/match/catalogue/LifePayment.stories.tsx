import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, within } from 'storybook/test'
import {
  AnnotationType,
  CardType,
  GameObjectType,
  ParameterType,
  Visibility,
} from '@engine/generated/gre'
import { PROMPT_IDS } from '@engine/generated/prompt-catalog'
import type { OptionalActionPromptView } from '@engine/state/gre-prompt-types'
import { optionalActionPresentation } from '@engine/state/gre-view'
import { BoardStory } from './BoardStory'
import { createFixture } from './fixture-builder'

const fixture = createFixture()
const handFace = fixture.card('Sink into Stupor', { grpId: 301, mana: '{1}{U}{U}' })
const landFace = fixture.card('Soporific Springs', { grpId: 302, type: 'Land' })
const entryRequest = {
  optionalActionMessage: { sourceId: 7001 },
  prompt: {
    promptId: PROMPT_IDS.OPTIONAL_PAY_3_LIFE,
    parameters: [
      { parameterName: 'CardId', type: ParameterType.Number, numberValue: landFace.instanceId },
    ],
  },
}
const board = fixture.board({
  turnNumber: 3,
  hand: [
    handFace,
    fixture.card('Silvergill Adept', {
      type: 'Creature — Merfolk Wizard',
      mana: '{1}{U}',
      pt: '2/1',
    }),
    fixture.land('Island'),
  ],
  battlefield: [
    fixture.land('Island', { tapped: true }),
    fixture.card('Tide Shaper', { type: 'Creature — Merfolk Wizard', pt: '1/1' }),
  ],
  opponentBattlefield: [fixture.land('Mountain', { owner: 'opponent', tapped: true })],
})

function renderEntry(linked: boolean, respond: (accept: boolean) => Promise<boolean>) {
  const { title, detail, choiceLabels } = optionalActionPresentation(
    entryRequest,
    {
      players: new Map(),
      zones: new Map(),
      objects: new Map([
        [
          landFace.instanceId,
          {
            instanceId: landFace.instanceId,
            grpId: landFace.grpId,
            type: GameObjectType.Card,
            visibility: Visibility.Public,
            cardTypes: [CardType.Land],
          },
        ],
      ]),
    },
    new Map([[landFace.grpId, { grpId: landFace.grpId, name: landFace.name }]]),
    1,
    linked
      ? [
          {
            affectorId: entryRequest.optionalActionMessage.sourceId,
            affectedIds: [landFace.instanceId],
            type: [AnnotationType.ReplacementEffect],
            details: [{ key: 'ReplacementSourceZcid', valueInt32: [handFace.instanceId] }],
          },
        ]
      : [],
  )
  const view: OptionalActionPromptView = {
    kind: 'optionalAction',
    interactionKey: 1,
    message: title,
    result: detail,
    instruction: detail,
    choiceLabels,
    canSubmit: true,
  }
  return (
    <BoardStory
      board={{ ...board, prompt: view }}
      onLegalAction={() => {}}
      promptBinding={{ kind: 'optionalAction', view, controls: { respond } }}
    />
  )
}

type Args = { respond: (accept: boolean) => Promise<boolean> }

export default {
  title: 'Gameplay/Life Payment',
  id: 'life-payment',
  parameters: { layout: 'fullscreen' },
} satisfies Meta<Args>

export const WithoutLandContext: StoryObj<Args> = {
  args: { respond: fn(async () => true) },
  render: ({ respond }) => renderEntry(false, respond),
}

export const EnteringLand: StoryObj<Args> = {
  args: { respond: fn(async () => true) },
  render: ({ respond }) => renderEntry(true, respond),
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByText('Soporific Springs')).toBeVisible()
    await expect(canvas.getByText('Enters tapped unless you pay 3 life.')).toBeVisible()
    await userEvent.click(canvas.getByRole('button', { name: 'Enter tapped' }))
    await expect(args.respond).toHaveBeenCalledWith(false)
    await userEvent.click(canvas.getByRole('button', { name: 'Pay 3 life' }))
    await expect(args.respond).toHaveBeenCalledWith(true)
  },
}

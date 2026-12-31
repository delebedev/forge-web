import type { Meta, StoryObj } from '@storybook/react-vite'
import { useState } from 'react'
import { ActionType, GameObjectType, ManaColor, ZoneType } from '@engine/generated/gre'
import { PROMPT_IDS } from '@engine/generated/prompt-catalog'
import { optionalActionPresentation } from '@engine/state/gre-view'
import { TurnStrip } from '../TurnStrip'
import { BoardStory, FixtureControls } from './BoardStory'
import { createFixture } from './fixture-builder'
import { tableBoard, tableTargetBoard } from './table-fixtures'
import { midgameBoard } from './fixtures'

export default {
  title: 'Gameplay/Touch actions',
  id: 'touch-actions',
  parameters: { layout: 'fullscreen' },
} satisfies Meta

function PriorityBoard({ handMana = false }: { handMana?: boolean }) {
  const [actions, record] = useState<string[]>([])
  const [board] = useState(() => {
    const board = midgameBoard()
    const { land, card, action } = createFixture(500)
    const mountain = land('Mountain')
    const inHand = handMana
      ? card('Simian Spirit Guide', {
          type: 'Creature — Ape Spirit',
          rules: 'Exile Simian Spirit Guide from your hand: Add {R}.',
          mana: '{2}{R}',
          pt: '2/2',
        })
      : card('Raugrin Triome', {
          type: 'Land — Island Mountain Plains',
          rules: 'Raugrin Triome enters tapped.\nCycling {3}',
        })
    const ability = handMana ? 'Exile Simian Spirit Guide from your hand: Add {R}.' : 'Cycling {3}'
    board.hand = [...board.hand, inHand]
    board.battlefield = [mountain]
    board.viewer = {
      ...board.viewer,
      manaPool: [
        { key: 'green', color: ManaColor.Green, count: 1, persistent: false, restricted: false },
      ],
    }
    board.legalActions = [
      ...board.legalActions,
      action(`${inHand.name} — ${ability}`, {
        card: inHand,
        actionType: handMana ? ActionType.ActivateMana : ActionType.Activate,
        zoneType: ZoneType.Hand,
        abilityText: ability,
      }),
      action('Use Mountain', {
        card: mountain,
        actionType: ActionType.ActivateMana,
        zoneType: ZoneType.Battlefield,
        abilityText: 'Add {R}.',
      }),
      action('Take special action'),
    ]
    return board
  })
  return (
    <>
      <BoardStory
        board={board}
        onLegalAction={(a) => record((previous) => [...previous, a.label])}
      />
      <output aria-label="Submitted actions">{actions.join(', ')}</output>
    </>
  )
}
export const Priority: StoryObj = { render: () => <PriorityBoard /> }
export const HandMana: StoryObj = { render: () => <PriorityBoard handMana /> }

const fixture = createFixture(600)
const krenko = fixture.card('Krenko, Mob Boss', {
  grpId: 200016125,
  type: 'Legendary Creature — Goblin Warrior',
  mana: '{2}{R}{R}',
  pt: '3/3',
  art: 'https://cards.scryfall.io/normal/front/8/2/824b2d73-2151-4e5e-9f05-8f63e2bdcaa9.jpg?1783909065',
  rules:
    '{T}: Create X 1/1 red Goblin creature tokens, where X is the number of Goblins you control.',
})
const otawara = fixture.card('Otawara, Soaring City', {
  type: 'Legendary Land',
  activatable: true,
  art: 'https://cards.scryfall.io/normal/front/4/8/486d7edc-d983-41f0-8b78-c99aecd72996.jpg?1783923816',
  rules:
    "{T}: Add {U}.\nChannel — {3}{U}, Discard Otawara, Soaring City: Return target artifact, creature, enchantment, or planeswalker to its owner's hand. This ability costs {1} less to activate for each legendary creature you control.",
})
const channel = fixture.action(
  `Otawara, Soaring City — Return target permanent to its owner's hand`,
  {
    card: otawara,
    actionType: ActionType.Activate,
    abilityText:
      "Return target artifact, creature, enchantment, or planeswalker to its owner's hand. This ability costs {1} less to activate for each legendary creature you control.",
  },
)
const cast = fixture.action('Cast Krenko, Mob Boss from command zone', {
  card: krenko,
  zoneType: ZoneType.Command,
})
const progenitus = fixture.card('Progenitus', {
  type: 'Legendary Creature — Hydra Avatar',
  mana: '{W}{W}{U}{U}{B}{B}{R}{R}{G}{G}',
  pt: '10/10',
})

type OfferVariant =
  'discount' | 'commander tax' | 'missing cost' | 'channel' | 'channel with keyword' | 'ten pips'

function inspectionBoard(variant: OfferVariant) {
  if (variant === 'ten pips') {
    const action = fixture.action('Cast Progenitus', { card: progenitus })
    return fixture.board({
      hand: [progenitus],
      legalActions: [{ ...action, manaCost: progenitus.manaCost }],
    })
  }
  if (variant === 'channel' || variant === 'channel with keyword') {
    return fixture.board({
      hand: [otawara],
      activeSeat: 'opponent',
      priority: 'self',
      battlefield: [fixture.land('Island'), fixture.land('Island'), fixture.land('Island')],
      legalActions: [
        {
          ...channel,
          manaCost: '{2}{U}',
          ...(variant === 'channel with keyword' ? { activationKeyword: 'Channel' } : {}),
        },
      ],
    })
  }
  const manaCost =
    variant === 'discount' ? '{1}{R}{R}' : variant === 'commander tax' ? '{4}{R}{R}' : undefined
  const action = { ...cast, manaCost }
  return fixture.board({
    battlefield: [fixture.land('Mountain'), fixture.land('Mountain'), fixture.land('Mountain')],
    legalActions: [action],
    nonHandActionCards: [{ action, card: krenko }],
  })
}

export const InspectionPrices: StoryObj<{ price: OfferVariant }> = {
  args: { price: 'discount' },
  argTypes: {
    price: {
      options: [
        'discount',
        'commander tax',
        'missing cost',
        'channel',
        'channel with keyword',
        'ten pips',
      ],
      control: 'radio',
    },
  },
  render: ({ price }) => <BoardStory board={inspectionBoard(price)} onLegalAction={() => {}} />,
}

export const CommanderReturn: StoryObj = {
  render: () => {
    const { title, detail, choiceLabels } = optionalActionPresentation(
      {
        prompt: { promptId: PROMPT_IDS.COMMANDER_RETURN_TO_COMMAND },
        optionalActionMessage: { recipientIds: [krenko.instanceId] },
      },
      {
        players: new Map(),
        objects: new Map([
          [krenko.instanceId, { instanceId: krenko.instanceId, grpId: krenko.grpId }],
        ]),
        zones: new Map([
          [
            1,
            {
              zoneId: 1,
              ownerSeatId: 1,
              type: ZoneType.Graveyard,
              objectInstanceIds: [krenko.instanceId],
            },
          ],
        ]),
      },
      new Map([[krenko.grpId, { grpId: krenko.grpId, name: krenko.name }]]),
    )
    const view = {
      kind: 'optionalAction' as const,
      interactionKey: 1,
      message: title,
      instruction: detail,
      result: detail,
      choiceLabels,
      canSubmit: true,
    }
    return (
      <BoardStory
        board={{ ...midgameBoard(), graveyard: [krenko], prompt: view }}
        onLegalAction={() => {}}
        promptBinding={{ kind: 'optionalAction', view, controls: { respond: async () => true } }}
      />
    )
  },
}

function PodStack() {
  const [resolved, setResolved] = useState(0)
  const { card } = createFixture(3000)
  const city = card('City of Brass', { type: 'Land', owner: 'opponent' })
  const stack = [
    {
      ...card(city.name, {
        owner: 'opponent',
        rules: 'Whenever City of Brass becomes tapped, it deals 1 damage to you.',
      }),
      objectType: GameObjectType.Ability,
      sourceCard: city,
    },
    card('Ingenious Prodigy', {
      type: 'Creature — Human Wizard',
      mana: '{X}{U}',
      owner: 'opponent',
    }),
  ].slice(resolved)
  const hand = [
    card('Angel of Indemnity', { type: 'Creature — Angel Warrior', mana: '{5}{W}' }),
    card('Luminarch Ascension', { type: 'Enchantment', mana: '{1}{W}' }),
    card('Archangel of Tithes', { type: 'Creature — Angel', mana: '{1}{W}{W}{W}' }),
    card('Giada, Font of Hope', { type: 'Legendary Creature — Angel', mana: '{1}{W}' }),
  ]
  return (
    <BoardStory
      timeline={
        <TurnStrip last={12} selected={12} choose={() => {}} preview={async () => undefined} />
      }
      board={{
        ...tableBoard({ active: 1 }),
        turnNumber: 12,
        hand,
        stack,
        stackCount: stack.length,
        canPass: true,
      }}
      onPass={() => setResolved(resolved + 1)}
      onResolveAll={() => setResolved(2)}
      onLegalAction={() => {}}
    />
  )
}

function StackTarget() {
  const [target, setTarget] = useState<'spell' | 'creature'>()
  const [chosen, setChosen] = useState('')
  const { stack, stackCount, prompt } = tableTargetBoard(target)
  const view = target && prompt?.kind === 'targets' ? prompt : null
  return (
    <>
      <BoardStory
        board={{ ...tableBoard({ active: 1 }), stack, stackCount, canPass: !view, prompt: view }}
        promptBinding={
          view && {
            kind: 'targets',
            view,
            controls: {
              choose: async () => {
                setChosen(view.candidates[0]!.name)
                return true
              },
              submit: async () => true,
              cancel: async () => true,
            },
          }
        }
        onLegalAction={() => {}}
      />
      <FixtureControls>
        <button onClick={() => setTarget('spell')}>Target spell</button>
        <button onClick={() => setTarget('creature')}>Target creature</button>
        <output>{chosen}</output>
      </FixtureControls>
    </>
  )
}

export const FourPlayers: StoryObj<{ trigger: boolean; targeting: boolean }> = {
  args: { trigger: false, targeting: false },
  render: ({ trigger, targeting }) => {
    if (targeting) {
      return <StackTarget />
    }
    if (trigger) {
      return <PodStack />
    }
    const { stack, stackCount } = tableTargetBoard()
    return (
      <BoardStory
        board={{ ...tableBoard({ active: 1 }), stack, stackCount, canPass: true }}
        onLegalAction={() => {}}
      />
    )
  },
}

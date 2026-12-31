import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import type { PromptBinding } from '@engine/runtime/prompts/family'
import { BoardStory } from './BoardStory'
import { createFixture } from './fixture-builder'
import { ART, combatBoard } from './fixtures'

const landscape = { viewport: { width: 874, height: 402 } }
const meta = {
  title: 'Gameplay/Landscape board',
  id: 'landscape-board',
  parameters: { layout: 'fullscreen', controls: { disable: true }, modes: { landscape } },
  component: BoardStory,
  args: { onLegalAction: fn() },
} satisfies Meta<typeof BoardStory>

export default meta
type Story = StoryObj<typeof meta>

const { board, card, land } = createFixture(9000)
const goblins = Array.from({ length: 10 }, () =>
  card('Goblin', {
    art: 'https://cards.scryfall.io/normal/back/2/f/2f7f5455-6d35-4e65-93fd-489d878c74f4.jpg?1783926320',
    type: 'Token Creature — Goblin',
    pt: '1/1',
  }),
)
const general = card('General Kreat, the Boltbringer', {
  art: 'https://cards.scryfall.io/normal/front/2/2/226fc101-abcc-4ed4-8c0b-3677dc8d8f0a.jpg?1783908856',
  type: 'Legendary Creature — Goblin',
  pt: '2/2',
})
const base = board({
  battlefield: [general, ...goblins, ...Array.from({ length: 7 }, () => land('Mountain'))],
  opponentBattlefield: [
    card('Llanowar Elves', { art: ART.llanowarElves, pt: '1/1', owner: 'opponent' }),
    card('Atraxa, Praetors’ Voice', {
      art: 'https://cards.scryfall.io/normal/front/6/8/689a4424-9188-46b7-9fb4-7a799d3a26e0.jpg?1783917305',
      pt: '4/4',
      owner: 'opponent',
    }),
    card('Fellwar Stone', {
      art: 'https://cards.scryfall.io/normal/front/b/c/bc99f300-29c0-44e7-9560-7bbd1dda7556.jpg?1789599840',
      type: 'Artifact',
      owner: 'opponent',
    }),
    ...Array.from({ length: 6 }, () => land('Forest', { owner: 'opponent' })),
  ],
  hand: [
    card('Goblin Chieftain', {
      type: 'Creature — Goblin',
      pt: '2/2',
      mana: '{1}{R}{R}',
      art: 'https://cards.scryfall.io/normal/front/8/9/89fcc35b-76fa-4408-8620-a1e11b2caf1f.jpg?1783930390',
    }),
    card('Goblin Ringleader', {
      type: 'Creature — Goblin',
      pt: '2/2',
      mana: '{3}{R}',
      art: 'https://cards.scryfall.io/normal/front/6/9/6911af4e-4abd-4cf9-8a86-ae5d680c6f12.jpg?1783932976',
    }),
    card('Goblin Warchief', {
      type: 'Creature — Goblin',
      pt: '2/2',
      mana: '{1}{R}{R}',
      art: 'https://cards.scryfall.io/normal/front/5/b/5bac033c-dc4e-40a0-b103-4892e4b50249.jpg?1783934992',
    }),
    card('Lightning Bolt', { mana: '{R}', art: ART.lightningBolt }),
  ],
  life: [33, 42],
  turnNumber: 12,
})

const attack = combatBoard().prompt!
if (attack.kind !== 'attackers') {
  throw Error('Expected attackers')
}
const combatView = {
  ...attack,
  attackers: [general, ...goblins].map((creature, index) => ({
    ...attack.attackers[0]!,
    attackerInstanceId: creature.instanceId,
    name: creature.name,
    grpId: creature.grpId,
    selected: index > 0 && index < 6,
  })),
}
const attackChoice = fn(async () => true)
const combatBinding: PromptBinding = {
  kind: 'attackers',
  view: combatView,
  controls: {
    choose: attackChoice,
    all: fn(async () => true),
    submit: fn(async () => true),
  },
}

export const CrowdedCombat: Story = {
  args: {
    board: { ...base, stepName: 'DeclareAttack', phaseName: 'Combat', prompt: combatView },
    promptBinding: combatBinding,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const lane = canvasElement.querySelector('#blockers')!
    const cards = () => lane.querySelectorAll<HTMLElement>('[data-piece]')
    const group = await canvas.findByRole('button', { name: /Group tokens.*Your creatures/ })
    await waitFor(() => expect(cards()).toHaveLength(11))
    if (matchMedia('(orientation: landscape) and (max-height:589px)').matches) {
      const field = canvasElement.querySelector('#field')!.getBoundingClientRect()
      const button = group.getBoundingClientRect()
      await expect(button.right).toBeLessThanOrEqual(field.right)
      if (!lane.hasAttribute('data-scroll')) {
        await expect(button.left).toBeGreaterThanOrEqual(cards()[10]!.getBoundingClientRect().right)
      }
    }
    await userEvent.click(group)
    await waitFor(() => expect(cards().length).toBeLessThan(11))
    await userEvent.click(canvas.getByRole('button', { name: /Split tokens.*Your creatures/ }))
    await waitFor(() => expect(cards()).toHaveLength(11))

    attackChoice.mockClear()
    const selected = lane.querySelector<HTMLButtonElement>('[aria-pressed="true"]')!
    selected.focus()
    await userEvent.keyboard('{Enter}')
    await expect(attackChoice).toHaveBeenCalledWith(
      expect.objectContaining({ attackerInstanceId: Number(selected.dataset['id']) }),
    )
  },
}

import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import type { PromptBinding } from '@engine/runtime/prompts/family'
import { BoardStory } from './BoardStory'
import { createFixture } from './fixture-builder'
import { combatBoard } from './fixtures'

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
  card('Goblin', { type: 'Token Creature — Goblin', pt: '1/1' }),
)
const general = card('General Kreat, the Boltbringer', {
  type: 'Legendary Creature — Goblin',
  pt: '2/2',
})
const base = board({
  battlefield: [general, ...goblins, ...Array.from({ length: 7 }, () => land('Mountain'))],
  opponentBattlefield: [
    card('Llanowar Elves', { pt: '1/1', owner: 'opponent' }),
    card('Atraxa, Praetors’ Voice', { pt: '4/4', owner: 'opponent' }),
    card('Fellwar Stone', { type: 'Artifact', owner: 'opponent' }),
    ...Array.from({ length: 6 }, () => land('Forest', { owner: 'opponent' })),
  ],
  hand: ['Goblin Chieftain', 'Goblin Ringleader', 'Goblin Warchief', 'Lightning Bolt'].map((name) =>
    card(name, { mana: '{R}' }),
  ),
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

import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import { MotionBoardStory } from './BoardStory'
import { createFixture } from './fixture-builder'
import { motionBoards } from './fixtures'

const meta = {
  title: 'Gameplay/Motion',
  id: 'motion',
  component: MotionBoardStory,
  parameters: { layout: 'fullscreen', controls: { disable: true } },
  args: { onLegalAction: fn() },
} satisfies Meta<typeof MotionBoardStory>

export default meta
type Story = StoryObj<typeof meta>

export const CardTravel: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const controls = within(canvas.getByLabelText('Fixture controls'))
    await userEvent.click(controls.getByRole('button', { name: 'Step' }))
    await expect(controls.getByText('2 of 3')).toBeVisible()
    const bolt = await canvas.findByRole('button', { name: /Lightning Bolt.*Resolves next/ })
    await expect(canvasElement.querySelector('#hand [data-piece]')).toBeNull()
    await expect(bolt.getAnimations().length > 0).toBe(
      !matchMedia('(prefers-reduced-motion: reduce)').matches,
    )
    await userEvent.click(controls.getByRole('button', { name: 'Step' }))
    await expect(controls.getByText('3 of 3')).toBeVisible()
    await waitFor(() => expect(canvasElement.querySelector('#enemy-life')).toHaveTextContent('17'))
    await waitFor(() => expect(canvasElement.querySelector('#stack')).not.toBeVisible(), {
      timeout: 2200,
    })
    await expect(controls.getByRole('button', { name: 'Step' })).toBeDisabled()
    await userEvent.click(controls.getByRole('button', { name: 'Reset' }))
    await expect(controls.getByText('1 of 3')).toBeVisible()
    await expect(controls.getByRole('button', { name: 'Reset' })).toBeDisabled()
  },
  name: 'Card travel',
  args: { boards: motionBoards() },
  parameters: {
    docs: {
      description: {
        story:
          'Does one card travel from hand to stack to graveyard while the board stays mounted and life feedback remains continuous? Press Step twice, Reset, then inspect reduced motion.',
      },
    },
  },
}

export const ReducedMotion: Story = {
  ...CardTravel,
  tags: ['check-render'],
  name: 'Reduced motion',
  parameters: {
    ...CardTravel.parameters,
    modes: { 'reduced motion': { prefersReducedMotion: 'reduce' } },
  },
}

function recapBoards() {
  const { board, card, land } = createFixture()
  const main = { turnNumber: 4, activeSeat: 'opponent', phase: 'Main2' } as const
  const battlefield = [land('Island')]
  const hand = [card('Opt', { mana: '{U}' })]
  const before = board({ ...main, battlefield, hand, priority: 'self' })
  const spell = card('Rattleclaw Mystic', {
    owner: 'opponent',
    mana: '{1}{G}',
    type: 'Creature — Human Shaman',
    pt: '2/1',
  })
  const cast = board({ ...main, battlefield, hand, stack: [spell] })
  const live = board({
    turnNumber: 5,
    phase: 'Main1',
    battlefield,
    hand: [...hand, land('Forest')],
    opponentBattlefield: [spell],
  })
  return [before, { ...cast, gameStateId: 2, canPass: false }, { ...live, gameStateId: 3 }]
}

export const RecapAcrossTurns: Story = {
  args: { boards: recapBoards() },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const controls = within(canvas.getByLabelText('Fixture controls'))
    const step = controls.getByRole('button', { name: 'Step' })
    await userEvent.click(step)
    await waitFor(() =>
      expect(canvasElement.querySelector('#stack')).toHaveTextContent('Rattleclaw Mystic'),
    )
    await userEvent.click(step)
    const status = canvas.getByRole('status', { name: 'Match status' })
    await expect(status).toHaveTextContent('Turn 5')
    await userEvent.click(canvas.getByRole('button', { name: 'Board options' }))
    const options = within(canvas.getByRole('group', { name: 'Board options' }))
    await userEvent.click(options.getByRole('button', { name: 'Replay resolution' }))
    await expect(status).toHaveTextContent('Replay · Turn 4')
    await expect(status).toHaveTextContent('Opponent’s turn')
    const rail = within(canvas.getByRole('navigation', { name: 'Turn phases' }))
    await expect(rail.getByText('Main 2')).toHaveAttribute('aria-current', 'step')
    await expect(rail.getByText('Main 2')).not.toHaveAttribute('title')
    await userEvent.click(canvas.getByRole('button', { name: 'Stop replay' }))
    await expect(status).toHaveTextContent('Turn 5')
    await expect(status).toHaveTextContent('Your turn')
    await expect(status).not.toHaveTextContent('Replay')
    await expect(rail.getByText('Main 1', { selector: 'summary' })).toHaveAttribute(
      'aria-current',
      'step',
    )
  },
}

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

/** Observe the actual stack entrance, even if it finishes before the click returns. */
async function stepIntoStack(root: HTMLElement, step: HTMLElement) {
  const { animate } = Element.prototype
  const entered: Element[] = []
  Element.prototype.animate = function (keyframes, options) {
    const animation = animate.call(this, keyframes, options)
    const from = Array.isArray(keyframes) && keyframes[0]?.['transform']
    if (
      root.contains(this) &&
      this.matches('#stack > button[data-card="Lightning Bolt"]') &&
      Array.isArray(keyframes) &&
      typeof from === 'string' &&
      from.startsWith('translate(') &&
      keyframes.at(-1)?.['transform'] === 'none'
    ) {
      entered.push(this)
    }
    return animation
  }
  try {
    await userEvent.click(step)
    const bolt = await within(root).findByRole('button', {
      name: /Lightning Bolt.*Resolves next/,
    })
    await expect(entered).toEqual(
      matchMedia('(prefers-reduced-motion: reduce)').matches ? [] : [bolt],
    )
  } finally {
    Element.prototype.animate = animate
  }
}

export const CardTravel: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const controls = within(canvas.getByLabelText('Fixture controls'))
    await stepIntoStack(canvasElement, controls.getByRole('button', { name: 'Step' }))
    await expect(controls.getByText('2 of 3')).toBeVisible()
    await expect(canvasElement.querySelector('#hand [data-piece]')).toBeNull()
    await userEvent.click(controls.getByRole('button', { name: 'Step' }))
    await expect(controls.getByText('3 of 3')).toBeVisible()
    await waitFor(() => expect(canvasElement.querySelector('#enemy-life')).toHaveTextContent('17'))
    await waitFor(() => expect(canvasElement.querySelector('#stack')).not.toBeVisible(), {
      timeout: 2200,
    })
    await expect(controls.getByRole('button', { name: 'Step' })).toBeDisabled()
    await userEvent.click(controls.getByRole('button', { name: 'Reset' }))
    await expect(controls.getByText('1 of 3')).toBeVisible()
    await expect(
      canvasElement.querySelector('#hand [data-piece][data-card="Lightning Bolt"]'),
    ).not.toBeNull()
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
    await waitFor(() => expect(status).toHaveTextContent('Turn 5'))
    await expect(status).toHaveTextContent('Your turn')
    const rail = within(canvas.getByRole('navigation', { name: 'Turn phases' }))
    await expect(rail.getByText('Main 1')).toHaveAttribute('aria-current', 'step')
    await userEvent.click(canvas.getByRole('button', { name: 'Game menu' }))
    const options = within(canvas.getByRole('group', { name: 'Game menu' }))
    await expect(options.getByRole('button', { name: 'Replay resolution' })).toBeEnabled()
  },
}

import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, within } from 'storybook/test'
import type { Chance } from '@engine/state/game-events'
import { MotionBoardStory } from './BoardStory'
import { chanceBoards } from './fixtures'

const meta = {
  title: 'Gameplay/Dice and coins',
  id: 'dice-and-coins',
  // The story factory supplies the play function.
  tags: ['check-render'],
  component: MotionBoardStory,
  parameters: {
    layout: 'fullscreen',
    controls: { disable: true },
    docs: {
      description: {
        component:
          'A die or coin result shows for a moment where the spell or ability that asked for it was, as the outcome appears. Press Step to resolve.',
      },
    },
  },
  args: { onLegalAction: fn() },
} satisfies Meta<typeof MotionBoardStory>

export default meta
type Story = StoryObj<typeof meta>

function story(name: string, shown: string[], ...chances: ChanceResult[]): Story {
  return {
    name,
    args: { boards: chanceBoards(chances) },
    play: async ({ canvasElement }) => {
      await userEvent.click(within(canvasElement).getByRole('button', { name: 'Step' }))
      const results = [...canvasElement.querySelectorAll('.chance-result')]
      await expect(results.map((el) => el.textContent)).toEqual(shown)
    },
  }
}

type ChanceResult<C = Chance> = C extends Chance
  ? Omit<C, 'sourceId' | 'seatId'> & { seatId?: number }
  : never
const die = (natural: number, result = natural, ignored = false) => ({
  sides: 20,
  natural,
  result,
  ignored,
})

export const Die = story('One die', ['14d20'], die(14))
export const ModifiedDie = story('Changed by a modifier', ['16d20 · 14 + 2'], die(14, 16))
export const IgnoredDie = story(
  'One of two ignored',
  ['14d20', '3d20 · ignored'],
  die(14),
  die(3, 3, true),
)
export const CoinWon = story('Coin flip won', ['Woncoin flip'], { won: true })
export const CoinLost = story('Coin flip lost', ['Lostcoin flip'], { won: false })
export const EachPlayer = story(
  'Each player flips a coin',
  ['WonYou · coin flip', 'LostOpponent · coin flip'],
  { won: true },
  { won: false, seatId: 2 },
)

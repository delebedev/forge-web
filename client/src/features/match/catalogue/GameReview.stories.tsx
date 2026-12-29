import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, within } from 'storybook/test'
import { diffGameState, fullGameState } from '@engine/testing/gre-test-frames'
import { BrowserReplayCollector } from '@engine/replay/browser-replay-collector'
import GameReview from '@features/match/GameReview'

function twoTurns() {
  const journal = new BrowserReplayCollector({ matchId: 'review', execution: 'browser' })
  journal.incoming([
    fullGameState(1, {
      turnInfo: { turnNumber: 1, activePlayer: 1 },
      players: [
        { systemSeatNumber: 1, lifeTotal: 20 },
        { systemSeatNumber: 2, lifeTotal: 20 },
      ],
    }),
    diffGameState(2, { players: [{ systemSeatNumber: 2, lifeTotal: 18 }] }),
    diffGameState(3, { players: [{ systemSeatNumber: 2, lifeTotal: 15 }] }),
    diffGameState(4, {
      turnInfo: { turnNumber: 2, activePlayer: 2 },
      players: [{ systemSeatNumber: 1, lifeTotal: 17 }],
    }),
  ])
  return journal.snapshot('review')
}

const meta = {
  title: 'Gameplay/Replay/Game review',
  id: 'game-review',
  component: GameReview,
  parameters: { layout: 'fullscreen', controls: { disable: true } },
  args: { journal: twoTurns(), config: {}, finished: true, close: fn(), onReportBug: fn() },
} satisfies Meta<typeof GameReview>

export default meta
type Story = StoryObj<typeof meta>

// The browser can drop focus when the previous turn's step buttons unmount.
export const StepNavigation: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const history = within(await canvas.findByRole('group', { name: 'Turn history' }))
    const current = () => history.getByRole('button', { current: 'step' })
    await expect(current()).toHaveFocus()
    await userEvent.keyboard('{ArrowRight}')
    await expect(current()).toHaveTextContent('18 → 15')
    await expect(current()).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    await expect(current()).toHaveTextContent('18 → 15')
    await userEvent.keyboard('{ArrowRight}')
    await expect(current()).toHaveTextContent('20 → 17')
    await expect(current()).toHaveFocus()
    await userEvent.keyboard('{ArrowLeft}')
    await expect(current()).toHaveTextContent('18 → 15')
    await expect(current()).toHaveFocus()
    await userEvent.tab()
    const exit = canvas.getByRole('button', { name: 'Back to result' })
    await expect(exit).toHaveFocus()
    await userEvent.keyboard('{ArrowRight}')
    await expect(current()).toHaveTextContent('20 → 17')
    await expect(exit).toHaveFocus()
  },
}

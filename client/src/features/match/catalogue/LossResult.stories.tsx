import '@shell/public-theme.css'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, within } from 'storybook/test'
import { LossReason } from '@engine/state/gre-outcome'
import { Board } from '@features/match/tabletop/Board'
import { TurnStrip } from '@features/match/TurnStrip'
import { outcomeBoard } from './fixtures'
import styles from './BoardStory.module.css'

function LossResult({ emptyDraw }: { emptyDraw: boolean }) {
  const board = outcomeBoard()
  const outcome = board.outcome!
  if (emptyDraw) {
    board.viewer = { ...board.viewer, libraryCount: 0 }
    board.outcome = {
      ...outcome,
      winningTeamId: board.opponentSeatId,
      viewerResult: 'loss',
      title: 'Defeat',
    }
    board.lossReasons = { [board.viewerSeatId]: LossReason.DrawFromEmptyLibrary }
  } else {
    board.lossReasons = { [board.opponentSeatId]: LossReason.Poison }
  }
  return (
    <main className={styles.canvas}>
      <div className={styles.frame}>
        <Board
          board={board}
          interactive
          winHoldMs={0}
          onBackToPlay={() => {}}
          onPlayAgain={() => {}}
          onHistory={() => {}}
          timeline={
            <TurnStrip
              last={board.turnNumber}
              selected={board.turnNumber}
              live={false}
              choose={() => {}}
              preview={async () => undefined}
            />
          }
        />
      </div>
    </main>
  )
}

const meta = {
  title: 'Gameplay/Session/Loss reason',
  id: 'loss-result',
  component: LossResult,
  tags: ['check-render'],
  parameters: { layout: 'fullscreen', controls: { disable: true } },
} satisfies Meta<typeof LossResult>

export default meta
type Story = StoryObj<typeof meta>

function checkResult(title: string, cause: string): Story['play'] {
  return async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const result = await canvas.findByRole('dialog', { name: title })
    await expect(result).toHaveAccessibleDescription(cause)
    await userEvent.click(within(result).getByRole('button', { name: 'Review game' }))
    const review = await canvas.findByRole('region', { name: 'Final position' })
    await expect(review).toHaveTextContent(cause)
    await userEvent.click(within(review).getByRole('button', { name: 'Back to result' }))
    await expect(await canvas.findByRole('dialog', { name: title })).toHaveAccessibleDescription(
      cause,
    )
  }
}

export const PoisonVictory: Story = {
  args: { emptyDraw: false },
  play: checkResult('Victory', 'Your opponent lost to poison.'),
}

export const EmptyDrawDefeat: Story = {
  args: { emptyDraw: true },
  play: checkResult('Defeat', 'You lost after trying to draw from an empty library.'),
}

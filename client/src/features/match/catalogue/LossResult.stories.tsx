import '@shell/public-theme.css'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { LossReason } from '@engine/state/gre-outcome'
import { Board } from '@features/match/tabletop/Board'
import { leftOutcome } from '@features/match/tabletop/result-summary'
import { TurnStrip } from '@features/match/TurnStrip'
import { outcomeBoard } from './fixtures'
import { tableResultBoard } from './table-fixtures'
import styles from './BoardStory.module.css'

function LossResult({ result }: { result: 'poison' | 'empty-draw' | 'mixed' | 'left' }) {
  const board = result === 'mixed' ? tableResultBoard(true) : outcomeBoard()
  const outcome = board.outcome!
  if (result === 'empty-draw') {
    board.viewer = { ...board.viewer, libraryCount: 0 }
    board.outcome = {
      ...outcome,
      winningTeamId: board.opponentSeatId,
      viewerResult: 'loss',
      title: 'Defeat',
    }
    board.lossReasons = { [board.viewerSeatId]: LossReason.DrawFromEmptyLibrary }
  } else if (result === 'poison') {
    board.lossReasons = { [board.opponentSeatId]: LossReason.Poison }
  } else if (result === 'left') {
    board.outcome = leftOutcome
  } else {
    board.lossReasons = {
      2: LossReason.Poison,
      3: LossReason.DrawFromEmptyLibrary,
      4: LossReason.Poison,
    }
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
          onReportBug={result === 'left' ? () => {} : undefined}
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
  args: { result: 'poison' },
  play: checkResult('Victory', 'Your opponent lost to poison.'),
}

export const EmptyDrawDefeat: Story = {
  args: { result: 'empty-draw' },
  play: checkResult('Defeat', 'You lost after trying to draw from an empty library.'),
}

export const LeftMatch: Story = {
  args: { result: 'left' },
  parameters: { modes: { phone: { viewport: { width: 390, height: 844 } } } },
  play: async ({ canvasElement }) => {
    const result = await within(canvasElement).findByRole('dialog', { name: 'Defeat' })
    await expect(result).toHaveAccessibleDescription('You conceded.')
    await expect(within(result).getByRole('button', { name: 'Give feedback' })).toBeVisible()
  },
}

export const MixedVictory: Story = {
  args: { result: 'mixed' },
  parameters: { modes: { narrow: { viewport: { width: 1024, height: 640 } } } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const result = await canvas.findByRole('dialog', { name: 'Victory' })
    await userEvent.click(within(result).getByRole('button', { name: 'Review game' }))
    const review = await canvas.findByRole('region', { name: 'Final position' })
    await expect(review).toHaveTextContent('Kraum lost to poison.')
    await expect(review).toHaveTextContent(
      'Muldrotha lost after trying to draw from an empty library.',
    )
    await expect(review).toHaveTextContent('Tymna the Weaver lost to poison.')
    const history = canvasElement.querySelector('#plays')!
    await expect(history).toBeVisible()
    await waitFor(() =>
      expect(history.getBoundingClientRect().bottom).toBeLessThanOrEqual(
        review.getBoundingClientRect().top,
      ),
    )
    await userEvent.click(within(review).getByRole('button', { name: 'Back to result' }))
    await expect(await canvas.findByRole('dialog', { name: 'Victory' })).toBeVisible()
  },
}

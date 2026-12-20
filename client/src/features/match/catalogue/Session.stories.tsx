import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import { useState } from 'react'
import type { BoardSnapshot } from '@engine/runtime/snapshot'
import type { LegalAction } from '@engine/state/gre-view-types'
import { THINKING_LABEL, THINKING_SHOW_AFTER_MS } from '@features/match/board/opponent-thinking'
import { BoardStory } from './BoardStory'
import { interruptedBoard, midgameBoard, opponentDecidingBoard, outcomeBoard } from './fixtures'
import styles from './BoardStory.module.css'

const meta = {
  title: 'Gameplay/Session',
  id: 'session',
  component: BoardStory,
  parameters: { layout: 'fullscreen', controls: { disable: true } },
  args: { onLegalAction: fn() },
} satisfies Meta<typeof BoardStory>

export default meta
type Story = StoryObj<typeof meta>

export const Interrupted: Story = {
  args: { board: interruptedBoard() },
  parameters: {
    docs: {
      description: {
        story:
          'Are connection loss, retained board context, and recovery diagnostics clear without pretending that input is available?',
      },
    },
  },
}

export const MatchOutcome: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const dialog = within(canvas.getByRole('dialog'))
    await waitFor(() => expect(dialog.getByRole('button', { name: 'Back to Play' })).toHaveFocus())
    await userEvent.tab()
    await waitFor(() => expect(dialog.getByRole('button', { name: 'Play Again' })).toHaveFocus())
  },
  name: 'Match outcome',
  args: { board: outcomeBoard() },
  parameters: {
    docs: {
      description: {
        story:
          'Does the terminal result take focus, stay readable over the board, and keep both next actions inside the modal focus loop?',
      },
    },
  },
}

type ThinkingStage = 'deciding' | 'acting' | 'your priority'

function thinkingStageBoard(stage: ThinkingStage, deciding: BoardSnapshot): BoardSnapshot {
  switch (stage) {
    case 'deciding':
      return deciding
    case 'acting':
      return {
        ...deciding,
        gameStateId: deciding.gameStateId + 1,
        presentation: { seq: 2, lagging: true, newStackAbility: false, hints: [], moves: [] },
      }
    case 'your priority':
      return { ...midgameBoard(), gameStateId: deciding.gameStateId + 2 }
  }
}

function OpponentThinkingFixture({
  onLegalAction,
}: {
  onLegalAction: (action: LegalAction) => void
}) {
  const [stage, setStage] = useState<ThinkingStage>('deciding')
  const [deciding] = useState(opponentDecidingBoard)
  return (
    <>
      <BoardStory board={thinkingStageBoard(stage, deciding)} onLegalAction={onLegalAction} />
      <div className={styles.fixtureControls} aria-label="Fixture controls">
        <button type="button" onClick={() => setStage('acting')} disabled={stage === 'acting'}>
          Opponent acts
        </button>
        <button type="button" onClick={() => setStage('deciding')} disabled={stage === 'deciding'}>
          Opponent decides
        </button>
        <button
          type="button"
          onClick={() => setStage('your priority')}
          disabled={stage === 'your priority'}
        >
          Give priority
        </button>
      </div>
    </>
  )
}

export const OpponentThinking: Story = {
  name: 'Opponent thinking',
  args: { board: opponentDecidingBoard() },
  render: ({ onLegalAction }) => <OpponentThinkingFixture onLegalAction={onLegalAction} />,
  parameters: {
    docs: {
      description: {
        story:
          'Does a long opponent decision read as thinking rather than a hang, without flashing on fast replies, blinking while the opponent acts, or covering a control? It appears after a short quiet delay and changes to a reassuring wording after several seconds.',
      },
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await canvas.findByText(THINKING_LABEL, undefined, { timeout: 4000 })
    await userEvent.click(canvas.getByRole('button', { name: 'Give priority' }))
    await waitFor(() => expect(canvas.queryByText(THINKING_LABEL)).toBeNull())
    await expect(canvas.getByText('Your priority')).toBeVisible()

    const started = performance.now()
    await userEvent.click(canvas.getByRole('button', { name: 'Opponent decides' }))
    await expect(canvas.queryByText(THINKING_LABEL)).toBeNull()
    const indicator = await canvas.findByText(THINKING_LABEL, undefined, { timeout: 4000 })
    await expect(performance.now() - started).toBeGreaterThanOrEqual(THINKING_SHOW_AFTER_MS - 50)
    const status = indicator.closest('[role="status"]')
    await expect(status).not.toBeNull()
    await expect(status!.contains(document.activeElement)).toBe(false)

    await userEvent.click(canvas.getByRole('button', { name: 'Opponent acts' }))
    await expect(canvas.getByText(THINKING_LABEL)).toBeVisible()
    await expect(canvas.queryByText('Catching up…')).toBeNull()
    await userEvent.click(canvas.getByRole('button', { name: 'Opponent decides' }))
    await expect(canvas.getByText(THINKING_LABEL)).toBeVisible()
  },
}

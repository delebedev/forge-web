import { commanderFinishBoard } from './table-fixtures'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import { useState } from 'react'
import type { BoardSnapshot } from '@engine/runtime/snapshot'
import type { LegalAction } from '@engine/state/gre-view-types'
import type { PromptBinding } from '@engine/runtime/prompts/family'
import { THINKING_LABEL, THINKING_SHOW_AFTER_MS } from '@features/match/board/opponent-thinking'
import { keptOpeningIn } from '@features/match/board/FriendOpeningWait'
import { TablePeopleContext } from '@features/match/people'
import { Board } from '@features/match/tabletop/Board'
import { PuzzleActions } from '@features/challenges/PuzzleResult'
import { BoardStory, FixtureControls } from './BoardStory'
import {
  interruptedBoard,
  midgameBoard,
  openingHandBoard,
  opponentDecidingBoard,
  outcomeBoard,
} from './fixtures'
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

function Passing({ board }: { board: BoardSnapshot }) {
  const [passing, setPassing] = useState(true)
  return (
    <main className={styles.canvas}>
      <div className={styles.frame}>
        <Board
          board={board}
          interactive
          onStopPassing={passing ? () => setPassing(false) : undefined}
        />
      </div>
    </main>
  )
}

// The stack presentation can hold the command binding while yields are live.
export const StopPassing: Story = {
  args: { board: midgameBoard() },
  render: ({ board }) => <Passing board={board} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const stop = await canvas.findByRole('button', { name: 'Stop passing' })
    await userEvent.click(stop)
    await waitFor(() => expect(stop).not.toBeVisible())
    await expect(canvas.queryByRole('button', { name: 'Pass turn' })).toBeNull()
  },
}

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
    const dialog = within(await canvas.findByRole('dialog', undefined, { timeout: 10_000 }))
    await waitFor(() => expect(dialog.getByRole('heading', { name: 'Victory' })).toHaveFocus())
    await userEvent.tab()
    await expect(dialog.getByRole('button', { name: 'Back to Play' })).toHaveFocus()
    await userEvent.tab()
    await waitFor(() =>
      expect(dialog.getByRole('button', { name: 'View battlefield' })).toHaveFocus(),
    )
    await userEvent.tab()
    await waitFor(() => expect(dialog.getByRole('button', { name: 'Play Again' })).toHaveFocus())
  },
  name: 'Match outcome',
  args: { board: outcomeBoard() },
  parameters: {
    modes: { iphone: { deviceProfile: 'iphone', viewport: { width: 874, height: 402 } } },
    docs: {
      description: {
        story:
          'Does the terminal result take focus, stay readable over the board, and keep both next actions inside the modal focus loop?',
      },
    },
  },
}

export const PuzzleOutcome: Story = {
  args: {
    board: outcomeBoard(),
    puzzleResult: {
      label: 'Puzzle',
      detail: 'You won this turn.',
      actions: (
        <PuzzleActions
          solved
          next={{ name: 'Open Mana' }}
          home="/puzzles"
          onNavigate={fn()}
          onNext={fn()}
          onRetry={fn()}
        />
      ),
    },
  },
  play: async ({ canvasElement }) => {
    const result = within(await within(canvasElement).findByRole('dialog', { name: 'Solved' }))
    await waitFor(() => expect(result.getByRole('heading', { name: 'Solved' })).toHaveFocus())
    await userEvent.tab()
    await expect(result.getByRole('link', { name: 'Puzzles' })).toHaveFocus()
  },
}

export const FriendResult: Story = {
  args: { board: outcomeBoard(), privateTable: {} },
  play: async ({ canvasElement }) => {
    const dialog = await within(canvasElement).findByRole('dialog', undefined, { timeout: 10_000 })
    await expect(dialog).toHaveTextContent('Victory')
    await expect(dialog).not.toHaveTextContent('You won the game.')
    await expect(within(dialog).queryByRole('button', { name: 'View battlefield' })).toBeNull()
    await waitFor(() => expect(dialog).toBeVisible())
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
    await expect(await canvas.findByRole('button', { name: 'Resolve' })).toBeEnabled()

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

type OpeningStage = 'friend first' | 'your hand' | 'game started'

/** The first turn of play, the other player's. */
function friendTurn(gameStateId: number): BoardSnapshot {
  const board = midgameBoard()
  return { ...board, gameStateId, activeSeatId: board.opponentSeatId }
}

/** A friend table before the first turn: the friend decides, then the viewer, then the game starts. */
function FriendOpeningFixture({ friend }: { friend: boolean }) {
  const [stage, setStage] = useState<OpeningStage>('friend first')
  const [opening] = useState(() => {
    // A keep stored by an earlier story run would otherwise show at once.
    sessionStorage.clear()
    return openingHandBoard()
  })
  const [mount, setMount] = useState(0)
  const [match, setMatch] = useState(opening.currentMatchId)
  const waiting: BoardSnapshot = { ...opening, prompt: null, gameStateId: opening.gameStateId + 1 }
  const staged =
    stage === 'your hand'
      ? opening
      : stage === 'game started'
        ? friendTurn(opening.gameStateId + 3)
        : waiting
  const board = { ...staged, currentMatchId: match }
  const view = opening.prompt
  const binding: PromptBinding | null =
    stage === 'your hand' && view?.kind === 'mulligan'
      ? {
          kind: 'mulligan',
          view,
          controls: {
            keep: async () => {
              setStage('friend first')
              return true
            },
            mulligan: async () => true,
          },
        }
      : null
  return (
    <>
      <TablePeopleContext.Provider
        value={
          friend
            ? {
                names: new Map([[board.opponentSeatId, 'Ada']]),
                computers: new Set(),
                away: new Set(),
              }
            : null
        }
      >
        <BoardStory
          key={mount}
          board={board}
          promptBinding={binding}
          onLegalAction={() => {}}
          privateTable={friend ? {} : undefined}
        />
      </TablePeopleContext.Provider>
      <FixtureControls>
        <button type="button" onClick={() => setStage('your hand')}>
          Friend decides
        </button>
        <button type="button" onClick={() => setStage('game started')}>
          Friend keeps
        </button>
        <button type="button" onClick={() => setMount((n) => n + 1)}>
          Remount board
        </button>
        <button type="button" onClick={() => setMatch(`${opening.currentMatchId}-next`)}>
          Next match
        </button>
        <button type="button" onClick={() => setMatch(opening.currentMatchId)}>
          First match
        </button>
      </FixtureControls>
    </>
  )
}

const FRIEND_OPENING_HEADING = 'Ada is choosing their opening hand'

export const FriendOpeningWait: Story = {
  name: 'Friend opening wait',
  args: { board: openingHandBoard() },
  render: () => <FriendOpeningFixture friend />,
  parameters: {
    docs: {
      description: {
        story:
          'While a friend decides on their opening hand, does the waiting player see it where their own opening hand is asked, with time visibly passing, and after keeping, that the keep was taken?',
      },
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    // The panel fades in.
    const heading = await canvas.findByRole('heading', { name: FRIEND_OPENING_HEADING })
    await waitFor(() => expect(heading).toBeVisible())
    await expect(canvas.getByText('You choose yours next.')).toBeVisible()
    await canvas.findByText('0:01', undefined, { timeout: 2500 })
    // A second of quiet is past the thinking line's delay: the panel replaces it.
    await expect(canvas.queryByText(THINKING_LABEL)).toBeNull()
    await expect(canvas.queryByText('Ada is thinking')).toBeNull()

    await userEvent.click(canvas.getByRole('button', { name: 'Friend decides' }))
    await expect(canvas.queryByRole('heading', { name: FRIEND_OPENING_HEADING })).toBeNull()
    await userEvent.click(canvas.getByRole('button', { name: 'Keep hand' }))
    await canvas.findByRole('heading', { name: FRIEND_OPENING_HEADING })
    await waitFor(() => expect(canvas.getByText('Hand kept')).toBeVisible())
    await expect(canvas.getByText('0:00')).toBeVisible()

    // The keep outlives a remount (or a reload), and belongs to this match only.
    await userEvent.click(canvas.getByRole('button', { name: 'Remount board' }))
    await waitFor(() => expect(canvas.getByText('Hand kept')).toBeVisible())
    await userEvent.click(canvas.getByRole('button', { name: 'Next match' }))
    await waitFor(() => expect(canvas.getByText('You choose yours next.')).toBeVisible())
    await expect(canvas.queryByText('Hand kept')).toBeNull()
    await userEvent.click(canvas.getByRole('button', { name: 'First match' }))
    await waitFor(() => expect(canvas.getByText('Hand kept')).toBeVisible())

    await userEvent.click(canvas.getByRole('button', { name: 'Friend keeps' }))
    await waitFor(() =>
      expect(canvas.queryByRole('heading', { name: FRIEND_OPENING_HEADING })).toBeNull(),
    )
    await expect(canvas.getByLabelText('Match status')).toHaveTextContent('Ada’s turn')
    await expect(canvas.queryByText('Opponent’s turn')).toBeNull()
    // Play started: the stored keep is gone, so a later remount cannot claim it.
    await expect(keptOpeningIn()).toBeNull()
  },
}

export const OpeningWaitAgainstAi: Story = {
  name: 'Opening wait against the AI',
  args: { board: openingHandBoard() },
  render: () => <FriendOpeningFixture friend={false} />,
  parameters: {
    docs: {
      description: {
        story: 'Against the AI the board before the first turn keeps its plain status line.',
      },
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await canvas.findByText(THINKING_LABEL, undefined, { timeout: 4000 })
    await expect(canvas.queryByRole('heading', { name: FRIEND_OPENING_HEADING })).toBeNull()
    await userEvent.click(canvas.getByRole('button', { name: 'Friend keeps' }))
    await expect(canvas.getByLabelText('Match status')).toHaveTextContent('Opponent’s turn')
  },
}

export const CommanderFinish: Story = {
  args: { board: commanderFinishBoard() },
  play: async ({ canvasElement }) => {
    const result = await within(canvasElement).findByRole(
      'dialog',
      { name: 'Victory' },
      { timeout: 10_000 },
    )
    await expect(result).toHaveTextContent(
      'Atraxa dealt at least 21 commander damage to each opponent.',
    )
    await expect(within(result).getAllByRole('definition')).toHaveLength(3)
  },
}

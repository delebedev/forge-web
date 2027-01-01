import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import { useState } from 'react'
import { legalActionKey } from '@engine/state/gre-view-types'
import { BoardStory } from './BoardStory'
import { midgameBoard, outsideHandBoard } from './fixtures'
import styles from './BoardStory.module.css'

const meta = {
  title: 'Gameplay/Actions',
  id: 'actions',
  component: BoardStory,
  parameters: { layout: 'fullscreen', controls: { disable: true } },
  args: { onLegalAction: fn() },
} satisfies Meta<typeof BoardStory>

export default meta
type Story = StoryObj<typeof meta>

export const OutsideTheHand: Story = {
  name: 'Outside the hand',
  args: { board: outsideHandBoard() },
  parameters: {
    docs: {
      description: {
        story:
          'Does a long legal-only rail remain reachable without covering the hand or pass action? Open both faces of the same Adventure card and inspect the exact callback payloads in Storybook.',
      },
    },
  },
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement)
    const source = await canvas.findByRole('button', {
      name: 'Choose an action for Bramble Familiar',
    })
    await expect(canvasElement.querySelectorAll('[data-non-hand-action]')).toHaveLength(10)
    // Two casts of Bramble Familiar, then one of Fetch Quest.
    for (const index of [1, 2, 4]) {
      const action = args.board.legalActions[index]!
      source.focus()
      await userEvent.keyboard('{Enter}')
      const dialog = await canvas.findByRole('dialog')
      const version = dialog.querySelector<HTMLElement>(
        `[data-action-key="${legalActionKey(action)}"]`,
      )!
      await expect(version).toHaveAccessibleName(`Cast ${action.cardName} (Adventure) from exile`)
      if (action.cardName === 'Fetch Quest') {
        await expect(version).toHaveTextContent('Fetch Quest')
      }
      await userEvent.click(version)
      await expect(args.onLegalAction).toHaveBeenLastCalledWith(action)
      await waitFor(() => expect(dialog).not.toBeInTheDocument())
    }
  },
}

function ChangingAvailability({
  onLegalAction,
}: {
  onLegalAction: typeof meta.args.onLegalAction
}) {
  const [available, setAvailable] = useState(true)
  const [board] = useState(outsideHandBoard)
  const displayed = available
    ? board
    : {
        ...board,
        canPass: false,
        prioritySeatId: board.opponentSeatId,
        legalActions: [],
        nonHandActionCards: [],
        preparedSpells: [],
        playableHeldCards: [],
      }
  return (
    <>
      <BoardStory board={displayed} onLegalAction={onLegalAction} />
      <div className={styles.fixtureControls}>
        <button onClick={() => setAvailable(!available)}>
          {available ? 'Opponent priority' : 'Your priority'}
        </button>
      </div>
    </>
  )
}

export const ChangingPriority: Story = {
  args: { board: outsideHandBoard() },
  render: ({ onLegalAction }) => <ChangingAvailability onLegalAction={onLegalAction} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const hand = () => canvas.getByRole('region', { name: 'Your hand: 2 cards' })
    const cards = () => [...hand().querySelectorAll<HTMLElement>('[data-instance-id]')]
    const ids = () => cards().map((el) => el.dataset['instanceId'])
    const initial = ids()
    const first = cards()[0]!.getBoundingClientRect()
    await userEvent.click(canvas.getByRole('button', { name: 'Opponent priority' }))
    await waitFor(() =>
      expect(canvas.queryByRole('region', { name: 'Cards outside your hand' })).toBeNull(),
    )
    await expect(ids()).toEqual(initial)
    await expect(cards()[0]!.getBoundingClientRect().width).toBeGreaterThan(0)
    await userEvent.click(canvas.getByRole('button', { name: 'Your priority' }))
    await expect(
      await canvas.findByRole('region', { name: 'Cards outside your hand' }),
    ).toBeVisible()
    await expect(ids()).toEqual(initial)
    await expect(cards()[0]!.getBoundingClientRect().x).toBeCloseTo(first.x, 1)
    const card = cards()[0]!
    card.focus()
    await expect(card).toHaveFocus()
    await userEvent.click(canvas.getByRole('button', { name: 'Game menu' }))
    await userEvent.click(canvas.getByRole('button', { name: 'Turn stops' }))
    const dialog = await within(canvasElement.ownerDocument.body).findByRole('dialog', {
      name: 'Turn stops',
    })
    const upkeep = within(dialog).getByRole('button', { name: 'Upkeep' })
    await expect(upkeep).toBeVisible()
    await userEvent.click(upkeep)
    await expect(upkeep).toHaveAttribute('aria-pressed', 'true')
  },
  parameters: {
    docs: {
      description: {
        story:
          'Do the cards in hand keep their order and recover their positions as play permissions change?',
      },
    },
  },
}

export const PassTheTurn: Story = {
  name: 'Pass the turn',
  args: { board: midgameBoard(), onResolveAll: fn(), onEndTurn: fn() },
  // With a spell on the stack and without one, Pass turn has a control of its own.
  play: async ({ args, canvasElement, mount }) => {
    const canvas = within(canvasElement)
    let passed = 0
    for (const stack of [args.board.stack, []]) {
      await mount(<BoardStory {...args} key={stack.length} board={{ ...args.board, stack }} />)
      await userEvent.click(await canvas.findByRole('button', { name: 'Pass turn' }))
      await expect(args.onEndTurn).toHaveBeenCalledTimes(++passed)
    }
    await expect(args.onResolveAll).not.toHaveBeenCalled()
  },
}

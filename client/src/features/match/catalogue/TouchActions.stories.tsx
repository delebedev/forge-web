import type { Meta, StoryObj } from '@storybook/react-vite'
import { useState } from 'react'
import { ActionType, ManaColor } from '@engine/generated/gre'
import { BoardStory } from './BoardStory'
import { createFixture } from './fixture-builder'
import { tableBoard, tableTargetBoard } from './table-fixtures'
import { midgameBoard } from './fixtures'

export default {
  title: 'Gameplay/Touch actions',
  id: 'touch-actions',
  parameters: { layout: 'fullscreen' },
} satisfies Meta

function PriorityBoard() {
  const [actions, record] = useState<string[]>([])
  const [board] = useState(() => {
    const board = midgameBoard()
    const { land, action } = createFixture(500)
    const mountain = land('Mountain')
    board.battlefield = [mountain]
    board.viewer = {
      ...board.viewer,
      manaPool: [
        { key: 'green', color: ManaColor.Green, count: 1, persistent: false, restricted: false },
      ],
    }
    board.legalActions = [
      ...board.legalActions,
      action('Use Mountain', {
        card: mountain,
        actionType: ActionType.ActivateMana,
        abilityText: 'Add {R}.',
      }),
      action('Take special action'),
    ]
    return board
  })
  return (
    <>
      <BoardStory
        board={board}
        onLegalAction={(a) => record((previous) => [...previous, a.label])}
      />
      <output aria-label="Submitted actions">{actions.join(', ')}</output>
    </>
  )
}
export const Priority: StoryObj = { render: () => <PriorityBoard /> }

export const FourPlayers: StoryObj = {
  render: () => {
    const { stack, stackCount } = tableTargetBoard()
    return (
      <BoardStory
        board={{ ...tableBoard({ active: 1 }), stack, stackCount, canPass: true }}
        onLegalAction={() => {}}
      />
    )
  },
}

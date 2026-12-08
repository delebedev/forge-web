import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, screen, within } from 'storybook/test'
import { applyGsm, EMPTY_GAME_STATE } from '@engine/state/gre-accumulator'
import { buildBoardProjection } from '@engine/state/gre-projection'
import { GameStateType, type AnnotationInfo, type GameStateMessage } from '@engine/generated/gre'
import { createFixture } from './fixture-builder'
import { BoardStory } from './BoardStory'

type Stage = 'count' | 'designation' | 'neither'
type SeatDesignationsArgs = { stage: Stage; onLegalAction: ReturnType<typeof fn> }

function countRow(
  id: number,
  seat: number,
  word: string,
  value: number,
  threshold: number,
): AnnotationInfo {
  return {
    id,
    type: [39],
    affectorId: seat,
    affectedIds: [200 + id],
    details: [
      { key: 'AbilityWordName', valueString: [word] },
      { key: 'threshold', valueInt32: [threshold] },
      { key: 'value', valueInt32: [value] },
    ],
  }
}

function designationRow(
  id: number,
  seat: number,
  designationType: number,
  prompt: number,
): AnnotationInfo {
  return {
    id,
    type: [45],
    affectorId: seat,
    affectedIds: [seat],
    details: [
      { key: 'DesignationType', valueInt32: [designationType] },
      { key: 'PromptMessage', valueInt32: [prompt] },
    ],
  }
}

/** You count toward the enduring story (Storied, 3); the opponent toward the city's blessing (Ascend, 10).
 *  `designation` gains both, then drops the count rows as the keyword permanents leave. */
function seatDesignationBoard(stage: Stage) {
  const base: GameStateMessage = {
    type: GameStateType.Full,
    gameStateId: 20,
    players: [
      { systemSeatNumber: 1, lifeTotal: 20 },
      { systemSeatNumber: 2, lifeTotal: 20 },
    ],
    turnInfo: { turnNumber: 6, phase: 2, activePlayer: 1, priorityPlayer: 1 },
  }
  const counting = applyGsm(EMPTY_GAME_STATE, {
    ...base,
    persistentAnnotations:
      stage === 'neither' ? [] : [countRow(1, 1, 'Storied', 2, 3), countRow(2, 2, 'Ascend', 9, 10)],
  })
  const state =
    stage === 'designation'
      ? applyGsm(
          applyGsm(counting, {
            ...base,
            type: GameStateType.Diff,
            gameStateId: 21,
            persistentAnnotations: [
              countRow(1, 1, 'Storied', 3, 3),
              designationRow(3, 1, 25, 186),
              countRow(2, 2, 'Ascend', 10, 10),
              designationRow(4, 2, 6, 126),
            ],
          }),
          {
            ...base,
            type: GameStateType.Diff,
            gameStateId: 22,
            diffDeletedPersistentAnnotationIds: [1, 2],
          },
        )
      : counting
  return { ...createFixture().board(), ...buildBoardProjection(state, new Map(), false) }
}

const meta = {
  title: 'Gameplay/Objects/Seat designations',
  id: 'objects-seat-designations',
  parameters: { layout: 'fullscreen' },
  args: { stage: 'count', onLegalAction: fn() },
  argTypes: {
    stage: { control: { type: 'inline-radio' }, options: ['count', 'designation', 'neither'] },
    onLegalAction: { table: { disable: true } },
  },
  render: (args) => (
    <BoardStory board={seatDesignationBoard(args.stage)} onLegalAction={args.onLegalAction} />
  ),
} satisfies Meta<SeatDesignationsArgs>

export default meta
type Story = StoryObj<typeof meta>

export const Count: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(
      canvas.getByRole('group', { name: 'Your designation progress' }),
    ).toHaveTextContent('Storied 2/3')
    await expect(
      canvas.getByRole('group', { name: "Opponent's designation progress" }),
    ).toHaveTextContent('Ascend 9/10')
    await expect(canvas.queryByRole('button', { name: /designation:/ })).not.toBeInTheDocument()
  },
}

export const Designation: Story = {
  args: { stage: 'designation' },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(
      canvas.queryByRole('group', { name: /designation progress/ }),
    ).not.toBeInTheDocument()
    await expect(canvas.getByRole('group', { name: 'Your designation tiles' })).toBeInTheDocument()
    canvas.getByRole('button', { name: 'Your designation: Enduring story' }).focus()
    const story = await screen.findByRole('complementary', { name: 'Enduring story inspection' })
    await expect(story).toHaveTextContent('enduring story for the rest of the game')
    canvas.getByRole('button', { name: "Opponent's designation: City's blessing" }).focus()
    await screen.findByRole('complementary', { name: "City's blessing inspection" })
    canvas.getByRole('button', { name: 'Board options' }).focus()
  },
}

export const Neither: Story = {
  args: { stage: 'neither' },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(
      canvas.queryByRole('group', { name: /designation progress/ }),
    ).not.toBeInTheDocument()
    await expect(canvas.queryByRole('group', { name: /tiles/ })).not.toBeInTheDocument()
  },
}

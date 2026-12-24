import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, screen, userEvent, within } from 'storybook/test'
import { applyGsm, EMPTY_GAME_STATE } from '@engine/state/gre-accumulator'
import { buildBoardProjection } from '@engine/state/gre-projection'
import type { CardMeta } from '@engine/state/gre-view-types'
import { GameObjectType, GameStateType, ZoneType, type GameObjectInfo } from '@engine/generated/gre'
import { createFixture } from './fixture-builder'
import { BoardStory } from './BoardStory'

type EmblemsArgs = { stage: 'persistent' | 'trigger' | 'pod'; onLegalAction: ReturnType<typeof fn> }

function emblemBoard(stage: EmblemsArgs['stage']) {
  const sourceId = 1000
  const abilityId = 9000
  const metadata = new Map<number, CardMeta>([
    [
      sourceId,
      {
        grpId: sourceId,
        name: 'Sephiroth, One-Winged Angel',
        imageUrl:
          'https://api.scryfall.com/cards/named?exact=Sephiroth%2C+Fabled+SOLDIER&format=image&version=normal&face=back',
        types: 'Creature',
        power: '5',
        toughness: '5',
        manaCost: '{3}{B}',
        abilities: {
          [abilityId]: {
            text: 'Whenever a creature dies, target opponent loses 1 life and you gain 1 life.',
          },
        },
      },
    ],
  ])
  const emblems: GameObjectInfo[] = [
    {
      instanceId: 131,
      type: GameObjectType.Emblem,
      grpId: 2,
      objectSourceGrpId: sourceId,
      parentId: 103,
      ownerSeatId: 1,
      controllerSeatId: 1,
      visibility: 1,
      zoneId: 26,
      uniqueAbilities: [{ id: 50, grpId: abilityId }],
    },
    {
      instanceId: 132,
      type: GameObjectType.Emblem,
      grpId: 2,
      objectSourceGrpId: sourceId,
      parentId: 104,
      ownerSeatId: 1,
      controllerSeatId: 1,
      visibility: 1,
      zoneId: 26,
      uniqueAbilities: [{ id: 50, grpId: abilityId }],
    },
    {
      instanceId: 133,
      type: GameObjectType.Emblem,
      grpId: 2,
      objectSourceGrpId: sourceId,
      parentId: 105,
      ownerSeatId: 2,
      controllerSeatId: 2,
      visibility: 1,
      zoneId: 26,
      uniqueAbilities: [{ id: 50, grpId: abilityId }],
    },
  ]
  const state = applyGsm(EMPTY_GAME_STATE, {
    type: GameStateType.Full,
    gameStateId: 12,
    players: [
      { systemSeatNumber: 1, lifeTotal: 25 },
      { systemSeatNumber: 2, lifeTotal: 1 },
      ...(stage === 'pod'
        ? [
            { systemSeatNumber: 3, lifeTotal: 40 },
            { systemSeatNumber: 4, lifeTotal: 40 },
          ]
        : []),
    ],
    turnInfo: { turnNumber: 1, phase: 5, activePlayer: 1, priorityPlayer: 1 },
    zones: [
      {
        zoneId: 26,
        type: ZoneType.Command,
        ownerSeatId: 0,
        objectInstanceIds: emblems.map((object) => object.instanceId ?? 0),
      },
      { zoneId: 27, type: ZoneType.Stack, objectInstanceIds: stage === 'trigger' ? [144] : [] },
    ],
    gameObjects: [
      ...emblems,
      ...(stage === 'trigger'
        ? [
            {
              instanceId: 144,
              type: GameObjectType.Ability,
              grpId: abilityId,
              objectSourceGrpId: 2,
              parentId: 131,
              zoneId: 27,
              ownerSeatId: 1,
              controllerSeatId: 1,
            },
          ]
        : []),
    ],
  })
  return { ...createFixture().board(), ...buildBoardProjection(state, metadata, false) }
}

const meta = {
  title: 'Gameplay/Objects/Emblems',
  id: 'objects-emblems',
  parameters: { layout: 'fullscreen' },
  args: { stage: 'persistent', onLegalAction: fn() },
  argTypes: {
    stage: { control: { type: 'inline-radio' }, options: ['persistent', 'trigger', 'pod'] },
    onLegalAction: { table: { disable: true } },
  },
  render: (args) => (
    <BoardStory board={emblemBoard(args.stage)} onLegalAction={args.onLegalAction} />
  ),
} satisfies Meta<EmblemsArgs>

export default meta
type Story = StoryObj<typeof meta>
export const Persistent: Story = {}
export const Pod: Story = {
  args: { stage: 'pod' },
  play: async ({ canvasElement }) => {
    const seat = canvasElement.querySelector<HTMLElement>('#opponent-2-piles')!
    const pin = await within(seat).findByRole('button', { name: /emblem: Sephiroth/ })
    await userEvent.hover(pin)
    await expect(
      await screen.findByRole('complementary', {
        name: 'Sephiroth, One-Winged Angel inspection',
      }),
    ).toHaveTextContent('Whenever a creature dies')
    await userEvent.unhover(pin)
  },
}
export const Trigger: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const buttons = await canvas.findAllByRole('button', { name: /^Your emblem: Sephiroth/ })
    await expect(buttons).toHaveLength(2)
    const [button] = buttons
    await expect(button.closest('#own-piles')).not.toBeNull()
    button.focus()
    const inspection = await screen.findByRole('complementary', {
      name: 'Sephiroth, One-Winged Angel inspection',
    })
    await expect(inspection).toHaveTextContent('Whenever a creature dies')
    await expect(inspection.querySelector('[data-pt]')).not.toBeInTheDocument()
    await userEvent.click(button)
    const dialog = await canvas.findByRole('dialog')
    await expect(dialog).toHaveTextContent('Whenever a creature dies')
    // Open the next card before the browser delivers the first dialog's close event.
    const closed = new Promise<void>((resolve) => {
      dialog.addEventListener('close', () => resolve(), { once: true })
    })
    within(dialog).getByRole('button', { name: 'Return to table' }).click()
    canvas.getByRole('button', { name: /^Opponent's emblem:/ }).click()
    await closed
    const other = await canvas.findByRole('dialog')
    await expect(other).toHaveTextContent('Whenever a creature dies')
    await userEvent.click(within(other).getByRole('button', { name: 'Return to table' }))
    await expect(canvas.queryByRole('dialog')).not.toBeInTheDocument()
    canvas.getByRole('button', { name: 'Board options' }).focus()
  },
  args: { stage: 'trigger' },
}

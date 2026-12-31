import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, waitFor } from 'storybook/test'
import { ZoneType } from '@engine/generated/gre'
import { selectionInstruction } from '@engine/runtime/prompts/selection'
import type { SelectionPromptView } from '@engine/state/gre-prompt-types'
import { BoardStory } from './BoardStory'
import { createFixture } from './fixture-builder'

const { board, card } = createFixture()
const source = card('Stock Up', { type: 'Sorcery', mana: '{2}{U}' })
const revealed = ['Lightning Bolt', 'Counterspell', 'Negate', 'Brainstorm', 'Ponder'].map((name) =>
  card(name),
)
const selection: SelectionPromptView = {
  kind: 'selectN',
  interactionKey: 1,
  message: 'Choose options',
  source: { instanceId: source.instanceId, name: source.name },
  minSelect: 2,
  maxSelect: 2,
  canSubmit: false,
  selectNCandidates: revealed.map(({ instanceId, grpId, name }) => ({
    interactionKey: 1,
    instanceId,
    grpId,
    name,
    zoneType: ZoneType.Library,
    selected: false,
    staticChoice: false,
  })),
}
const view = { ...selection, instruction: selectionInstruction(selection) }

const meta = {
  title: 'Gameplay/Decisions/Selection row',
  id: 'selection-row',
  component: BoardStory,
  parameters: { layout: 'fullscreen', controls: { disable: true } },
  args: {
    board: { ...board({ stack: [source] }), inspectableCards: revealed, prompt: view },
    onLegalAction: fn(),
    promptBinding: {
      kind: 'selectN',
      view,
      controls: {
        toggle: fn(() => true),
        submit: fn(async () => true),
        cancel: fn(async () => true),
      },
    },
  },
} satisfies Meta<typeof BoardStory>

export default meta
type Story = StoryObj<typeof meta>

export const FiveLibraryCards: Story = {
  parameters: { modes: { 'short landscape': { viewport: { width: 852, height: 320 } } } },
  play: async ({ canvasElement }) => {
    await waitFor(async () => {
      const tray = canvasElement.querySelector('dialog.casting[data-prompt="selectN"][open]')
      const rail = tray?.querySelector('.pick-scroll')
      await expect(rail).toBeVisible()
      const choices = [...rail!.querySelectorAll('.pick')].map((choice) =>
        choice.getBoundingClientRect(),
      )
      await expect(choices).toHaveLength(5)
      await expect(new Set(choices.map(({ top }) => top)).size).toBe(1)
      const bounds = rail!.getBoundingClientRect()
      const clipped = choices.filter(
        ({ width, left, right }) => width < 110 || left < bounds.left || right > bounds.right,
      )
      await expect(clipped).toEqual([])
    })
  },
}

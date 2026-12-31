import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import { ZoneType } from '@engine/generated/gre'
import { selectionInstruction } from '@engine/runtime/prompts/selection'
import type { SearchPromptView, SelectionPromptView } from '@engine/state/gre-prompt-types'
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
const teachings = card('Mystical Teachings', { type: 'Instant', mana: '{3}{U}' })
const forest = card('Forest', { type: 'Basic Land — Forest' })
const searchable = [...revealed, forest]
const search: SearchPromptView = {
  kind: 'search',
  interactionKey: 1,
  message: 'Search your library',
  source: { instanceId: teachings.instanceId, name: teachings.name },
  canFail: true,
  minSelect: 0,
  maxSelect: 1,
  searchGroups: [],
  searchCandidates: searchable.map(({ instanceId, grpId, name }) => ({
    instanceId,
    grpId,
    name,
    zoneType: ZoneType.Library,
    sought: instanceId !== forest.instanceId,
    selected: false,
  })),
}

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

const landscape = { viewport: { width: 852, height: 320 } }

async function expectOneRow(canvasElement: HTMLElement, count: number) {
  await waitFor(async () => {
    const rail = canvasElement.querySelector('dialog.casting[open] .pick-scroll')
    await expect(rail).toBeVisible()
    const choices = [...rail!.querySelectorAll('.pick')].map((choice) =>
      choice.getBoundingClientRect(),
    )
    await expect(choices).toHaveLength(count)
    await expect(new Set(choices.map(({ top }) => top)).size).toBe(1)
    const bounds = rail!.getBoundingClientRect()
    const clipped = choices.filter(
      ({ width, left, right }) => width < 110 || left < bounds.left || right > bounds.right,
    )
    await expect(clipped).toEqual([])
  })
}

export const FiveLibraryCards: Story = {
  parameters: { modes: { 'short landscape': landscape } },
  play: async ({ canvasElement }) => expectOneRow(canvasElement, 5),
}

export const FlatSearch: Story = {
  parameters: { modes: { 'short landscape': landscape } },
  render: (args) => (
    <BoardStory
      {...args}
      board={{ ...board({ stack: [teachings] }), inspectableCards: searchable, prompt: search }}
      promptBinding={{
        kind: 'search',
        view: search,
        controls: {
          toggle: fn(() => true),
          submit: fn(async () => true),
          fail: fn(async () => true),
        },
      }}
    />
  ),
  play: async ({ canvasElement }) => {
    await expectOneRow(canvasElement, 5)
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Show all' }))
    await expectOneRow(canvasElement, 6)
  },
}

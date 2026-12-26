import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, screen, userEvent, waitFor, within } from 'storybook/test'
import { LimitedStoryFrame, deckPool } from './Limited.stories.fixtures'
import { LimitedDeckBuilder } from './LimitedDeckBuilder'

const meta = {
  title: 'Gameplay/Draft/Deck build',
  id: 'gameplay-draft-deck-build',
  component: LimitedDeckBuilder,
  parameters: {
    layout: 'fullscreen',
    controls: { include: ['submitting', 'error'] },
  },
  args: {
    pool: deckPool,
    initialSide: 'mainboard',
    poolLabel: 'Sideboard',
    error: null,
    submitting: false,
    onSubmit: fn(),
  },
  render: (args) => (
    <LimitedStoryFrame>
      <LimitedDeckBuilder {...args} />
    </LimitedStoryFrame>
  ),
} satisfies Meta<typeof LimitedDeckBuilder>

export default meta
type Story = StoryObj<typeof meta>

export const FortyCardDeck: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    const start = canvas.getByRole('button', { name: 'Start Game' })
    await expect(start).toBeEnabled()
    await userEvent.click(start)
    await expect(args.onSubmit).toHaveBeenCalledOnce()
  },
}

/** The card that takes the place of one just moved shows its own preview. */
export const MovesOneCardAfterAnother: Story = {
  play: async ({ canvasElement }) => {
    const pile = canvasElement.querySelector('section[aria-label] ul')!
    const [first, second] = [...pile.children]
    await userEvent.hover(first!)
    await userEvent.click(first!.querySelector('button')!)
    await waitFor(() => expect(first).not.toBeInTheDocument())
    await expect(pile.children[0]).toBe(second)
    await userEvent.hover(second!)
    await expect(screen.getByRole('complementary', { name: / inspection$/ })).toBeVisible()
    await userEvent.unhover(second!)
    // By keyboard the focus goes on to the next card, and its preview with it.
    const third = pile.children[1]!
    await userEvent.tab()
    second!.querySelector('button')!.focus()
    await userEvent.keyboard('{Enter}')
    await expect(second).not.toBeInTheDocument()
    await expect(third.querySelector('button')).toHaveFocus()
    await expect(screen.getByRole('complementary', { name: / inspection$/ })).toBeVisible()
  },
}

const suggestedPoolCards = deckPool.slice(20).map(({ name }) => name)
const suggestedDeck = [...suggestedPoolCards, ...Array<string>(20).fill('Forest')]

export const ApplyForgeSuggestion: Story = {
  args: { suggestedDeck, onSubmit: fn() },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    await userEvent.click(canvas.getByRole('button', { name: 'Auto-build deck' }))
    await userEvent.click(canvas.getByRole('button', { name: 'Start Game' }))
    await expect(args.onSubmit).toHaveBeenCalledOnce()
    const [mainboard, sideboard] = (args.onSubmit as ReturnType<typeof fn>).mock.calls[0]!
    await expect([...mainboard].sort()).toEqual([...suggestedDeck].sort())
    await expect([...sideboard].sort()).toEqual(
      deckPool
        .slice(0, 20)
        .map(({ name }) => name)
        .sort(),
    )
  },
}

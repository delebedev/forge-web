import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, screen, userEvent, waitFor } from 'storybook/test'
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
  play: async ({ args }) => {
    const start = screen.getByRole('button', { name: 'Play' })
    await expect(start).toBeEnabled()
    await userEvent.click(start)
    await expect(args.onSubmit).toHaveBeenCalledOnce()
  },
}

/** The card that takes the place of one just moved shows its own preview. */
export const MovesOneCardAfterAnother: Story = {
  // One of each card, so that taking one out removes its row.
  args: { pool: [...new Map(deckPool.map((card) => [card.name, card])).values()] },
  play: async () => {
    const pile = [...document.querySelectorAll('[data-deck-screen] section[aria-label] ul')].find(
      (list) => list.children.length > 2,
    )!
    const [first, second] = [...pile.children]
    await userEvent.hover(first!.querySelector('button')!)
    await userEvent.click(first!.querySelector('button')!)
    await waitFor(() => expect(first).not.toBeInTheDocument())
    await expect(pile.children[0]).toBe(second)
    // The pointer comes back to the row from elsewhere: its card left from under it.
    await userEvent.hover(document.querySelector('[data-deck-screen] h3')!)
    await userEvent.hover(second!.querySelector('button')!)
    await expect(screen.getByRole('complementary', { name: / inspection$/ })).toBeVisible()
    await userEvent.unhover(second!.querySelector('button')!)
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
  play: async ({ args }) => {
    await userEvent.click(screen.getByRole('button', { name: 'Auto-build' }))
    await userEvent.click(screen.getByRole('button', { name: 'Play' }))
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

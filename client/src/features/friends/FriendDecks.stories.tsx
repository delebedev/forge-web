import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { installCardIndexForTest } from '@shared/cards/card-index'
import { testCardIndex } from '@shared/cards/card-index-test-fixtures'
import { RouterProvider } from '@shared/router'
import { FriendDecks } from './FriendDecks'
import styles from './Friends.module.css'

const room = {
  checkDeck: async () => ({}),
  host: async () => {},
  join: () => {},
} satisfies Parameters<typeof FriendDecks>[0]['room']

function TableSetup({ host }: { host: boolean }) {
  return (
    <RouterProvider>
      <main className={'public-theme ' + styles.page}>
        <div className={styles.panel}>
          <FriendDecks
            room={room}
            state={{ host, format: 'commander', loan: host ? null : 'Goblin Swarm' }}
          />
        </div>
      </main>
    </RouterProvider>
  )
}

export default {
  title: 'Play/Private table',
  component: TableSetup,
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof TableSetup>

type Story = StoryObj<typeof TableSetup>

export const LendADeck: Story = {
  args: { host: true },
  beforeEach: () => {
    installCardIndexForTest(testCardIndex([]))
    return () => installCardIndexForTest(null)
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const press = (name: string | RegExp) => userEvent.click(canvas.getByRole('button', { name }))
    const loan = () => within(canvas.getByRole('group', { name: 'Deck to lend' }))
    await press('Lend a deck')
    await press('Change: Deck to lend')
    await press(/^Vivi - Spellslinger/)
    await waitFor(() => expect(canvas.getByRole('button', { name: 'Remove deck' })).toBeVisible())
    await press('Remove deck')
    await press('Lend a deck')
    // The deck to lend opens in the page, and Back finds both decks as they were.
    await press('View deck: Deck to lend')
    const deck = await screen.findByRole('region', { name: 'Vivi - Spellslinger' })
    await waitFor(() => expect(deck).toHaveFocus())
    await userEvent.click(screen.getByRole('button', { name: /Your decks$/ }))
    await waitFor(() =>
      expect(canvas.getByRole('button', { name: 'View deck: Deck to lend' })).toHaveFocus(),
    )
    await expect(loan().getByRole('heading')).toHaveTextContent('Vivi - Spellslinger')
  },
}

export const BorrowOrBring: Story = {
  args: { host: false },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const mine = within(canvas.getByRole('group', { name: 'Your deck' }))
    await expect(mine.getByRole('heading')).toHaveTextContent('Goblin Swarm')
    await userEvent.click(canvas.getByRole('button', { name: /^Teval - Graveyard Lands/ }))
    await expect(mine.getByRole('heading')).toHaveTextContent('Teval - Graveyard Lands')
    await userEvent.click(canvas.getByRole('button', { name: 'Borrow Goblin Swarm' }))
    await expect(mine.getByRole('heading')).toHaveTextContent('Goblin Swarm')
  },
}

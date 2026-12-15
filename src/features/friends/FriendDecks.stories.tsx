import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, within } from 'storybook/test'
import { FriendDecks } from './FriendDecks'
import { FriendRoom } from './friend-room'
import styles from './Friends.module.css'

function TableSetup({ host }: { host: boolean }) {
  const room = new FriendRoom(host)
  return (
    <main className={'public-theme ' + styles.page}>
      <div className={styles.panel}>
        <FriendDecks
          room={room}
          state={{ ...room.snapshot(), phase: 'choose', loan: host ? null : 'Goblin Swarm' }}
        />
      </div>
    </main>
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
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(canvas.getByRole('button', { name: 'Lend a deck' }))
    const loan = canvas.getByRole('combobox', { name: 'Deck to lend' })
    await userEvent.selectOptions(loan, 'precon:Vivi - Spellslinger')
    await userEvent.click(canvas.getByRole('button', { name: 'Remove deck' }))
    await userEvent.click(canvas.getByRole('button', { name: 'Lend a deck' }))
    await expect(canvas.getByRole('combobox', { name: 'Deck to lend' })).toHaveValue(
      'precon:Vivi - Spellslinger',
    )
  },
}

export const BorrowOrBring: Story = {
  args: { host: false },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const deck = canvas.getByRole('combobox', { name: 'Your deck' })
    await expect(deck).toHaveValue('loan')
    await userEvent.selectOptions(deck, 'precon:Teval - Graveyard Lands')
    await expect(deck).toHaveValue('precon:Teval - Graveyard Lands')
  },
}

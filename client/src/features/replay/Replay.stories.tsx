import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { Replay } from './Replay'

const meta = {
  title: 'Gameplay/Replay',
  id: 'replay',
  component: Replay,
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof Replay>

export default meta
type Story = StoryObj<typeof meta>

/** A loaded transcript says how long it is, and "Stack" goes to a moment with a spell on it. */
export const LoadedTranscript: Story = {
  name: 'Loaded transcript',
  play: async () => {
    const body = within(document.body)
    const bundle = await (
      await fetch('/replays/cloud-atraxa-vivi-hearthhull-v1.greplay.json')
    ).text()
    await userEvent.upload(
      body.getByLabelText('Load transcript'),
      new File([bundle], 'game.greplay.json', { type: 'application/json' }),
    )
    await expect(await body.findByText(/136 frames/)).toBeVisible()
    // Only the landing page's board leaves parts out.
    const board = document.querySelector('[data-board]')!
    await expect(board).not.toHaveAttribute('data-watch-only')
    await expect(board.querySelector('.tabletop-surface')).not.toHaveAttribute('inert')
    await expect(body.getByRole('button', { name: 'Game menu' })).toBeInTheDocument()
    const stack = () => document.querySelector('[aria-label="Stack"]')
    await expect(stack()).not.toBeVisible()
    await userEvent.click(body.getByRole('button', { name: 'Stack ▸' }))
    await waitFor(() => expect(stack()).toBeVisible(), { timeout: 5_000 })
  },
}

/** A complete game opens on the board and remains navigable in either direction. */
export const WatchGame: Story = {
  loaders: [
    async () => ({
      recording: await (
        await fetch('/replays/cloud-atraxa-vivi-hearthhull-v1.greplay.json')
      ).json(),
    }),
  ],
  render: (_, { loaded }) => <Replay recording={loaded['recording']} />,
  play: async () => {
    const body = within(document.body)
    const turn = await body.findByLabelText('Turn')
    await expect(body.queryByLabelText('Load transcript')).toBeNull()
    await expect(body.getByRole('button', { name: 'Play' })).toBeEnabled()
    const next = body.getByRole('button', { name: 'Step forward' })
    await userEvent.selectOptions(turn, body.getByRole('option', { name: 'Turn 26' }))
    const slider = body.getByRole('slider', { name: 'Scrub' }) as HTMLInputElement
    const at = Number(slider.value)
    await userEvent.click(next)
    await expect(slider.value).toBe(String(at + 1))
    await userEvent.click(body.getByRole('button', { name: 'Step back' }))
    await expect(slider.value).toBe(String(at))
  },
}

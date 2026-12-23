import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { ReplayView } from './ReplayView'

const meta = {
  title: 'Gameplay/Replay',
  id: 'replay',
  component: ReplayView,
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof ReplayView>

export default meta
type Story = StoryObj<typeof meta>

/** A loaded transcript says how long it is, and "Stack" goes to a moment with a spell on it. */
export const LoadedTranscript: Story = {
  name: 'Loaded transcript',
  play: async () => {
    const body = within(document.body)
    const bundle = await (await fetch('/replays/green-stompy-v-red-burn-v1.greplay.json')).text()
    await userEvent.upload(
      body.getByLabelText('Load transcript'),
      new File([bundle], 'game.greplay.json', { type: 'application/json' }),
    )
    await expect(await body.findByText(/1108 frames/)).toBeVisible()
    const stack = () => document.querySelector('[aria-label="Stack"]')
    await expect(stack()).not.toBeVisible()
    await userEvent.click(body.getByRole('button', { name: 'Stack ▸' }))
    await waitFor(() => expect(stack()).toBeVisible())
  },
}

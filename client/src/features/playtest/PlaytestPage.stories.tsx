import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, within } from 'storybook/test'
import { RouterProvider } from '@shared/router'
import { PlaytestPage } from './PlaytestPage'

export default {
  title: 'Decks/Playtest',
  parameters: { layout: 'fullscreen' },
} satisfies Meta

export const CorrectOneCard: StoryObj = {
  render: () => (
    <RouterProvider>
      <PlaytestPage />
    </RouterProvider>
  ),
  play: async ({ canvasElement }) => {
    const field = within(canvasElement).getByRole<HTMLTextAreaElement>('textbox', {
      name: 'Deck list',
    })
    await userEvent.type(field, '30 Forest{Enter}30 Island')
    field.setSelectionRange(3, 9)
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/plain', 'Plains')
    // Allow the browser to replace only the selected card without submitting.
    const nativePaste = field.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }),
    )
    await expect(nativePaste).toBe(true)
  },
}

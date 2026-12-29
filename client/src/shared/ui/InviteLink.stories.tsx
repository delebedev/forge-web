import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, within } from 'storybook/test'
import '@shell/public-theme.css'
import { InviteLink } from './InviteLink'

const meta = {
  title: 'Controls/Invite link',
  component: InviteLink,
  args: { link: 'https://example.org/play/table#example' },
  decorators: [
    (Story) => (
      <div className="public-theme">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof InviteLink>

export default meta

export const RetryCopy: StoryObj<typeof meta> = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    const original = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
    const writeText = fn(async (_link: string) => {}).mockRejectedValueOnce(new Error('Denied'))
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    try {
      const copy = canvas.getByRole('button', { name: 'Copy invite link' })
      await userEvent.click(copy)
      const input = await canvas.findByRole<HTMLInputElement>('textbox', { name: 'Invite link' })
      await expect(input).toHaveValue(args.link)
      await expect(input).toHaveFocus()
      await expect(input.selectionStart).toBe(0)
      await expect(input.selectionEnd).toBe(args.link.length)
      await userEvent.click(copy)
      await expect(await canvas.findByRole('button', { name: 'Link copied' })).toBeVisible()
      await expect(writeText).toHaveBeenLastCalledWith(args.link)
      await expect(canvas.queryByRole('textbox')).toBeNull()
    } finally {
      if (original) {
        Object.defineProperty(navigator, 'clipboard', original)
      } else {
        Reflect.deleteProperty(navigator, 'clipboard')
      }
    }
  },
}

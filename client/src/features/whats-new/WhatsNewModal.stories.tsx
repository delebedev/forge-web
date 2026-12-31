import '@shell/public-theme.css'
import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, within } from 'storybook/test'
import changelog from '../../../tools/fixtures/changelog.md?raw'
import { parseWhatsNew } from './feed'
import { WhatsNewModal } from './WhatsNewModal'

const meta = {
  title: "Shell/What's new",
  id: 'shell-whats-new',
  component: WhatsNewModal,
  parameters: { layout: 'fullscreen', controls: { disable: true } },
  // The dialog is a portal; the page behind it gives the story a size.
  decorators: [
    (Story) => (
      <div className="public-theme" style={{ minHeight: '100svh' }}>
        <Story />
      </div>
    ),
  ],
  args: { open: true, days: parseWhatsNew(changelog), onClose: fn(), onPresented: fn() },
} satisfies Meta<typeof WhatsNewModal>

export default meta
type Story = StoryObj<typeof meta>

export const Updates: Story = {
  render: function UpdatesDialog(args) {
    const [open, setOpen] = useState(args.open)
    return (
      <WhatsNewModal
        {...args}
        open={open}
        onClose={() => {
          setOpen(false)
          args.onClose()
        }}
      />
    )
  },
}

export const ShowMore: Story = {
  play: async ({ canvasElement }) => {
    const dialog = within(await within(canvasElement.ownerDocument.body).findByRole('dialog'))
    await expect(dialog.getByText('Shared draft: pass boosters with friends')).toBeVisible()
    await expect(dialog.getByText(/showed the wrong text/)).not.toBeVisible()
    await userEvent.click(dialog.getByText('Show more (3)'))
    await expect(dialog.getByText(/showed the wrong text/)).toBeVisible()
  },
}

import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, within } from 'storybook/test'
import jsQR from 'jsqr'
import '@shell/public-theme.css'
import { InviteLink } from './InviteLink'

const meta = {
  title: 'Controls/Invite link',
  component: InviteLink,
  args: { link: 'https://example.org/play/table#aabb0011ccdd2233eeff445566778899' },
  decorators: [
    (Story) => (
      <div className="public-theme">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof InviteLink>

export default meta

type Story = StoryObj<typeof meta>

function mockSharing(share?: Navigator['share']): () => void {
  const originalShare = Object.getOwnPropertyDescriptor(navigator, 'share')
  const originalCanShare = Object.getOwnPropertyDescriptor(navigator, 'canShare')
  Object.defineProperty(navigator, 'share', { configurable: true, value: share })
  Object.defineProperty(navigator, 'canShare', { configurable: true, value: () => !!share })
  return () => {
    if (originalShare) {
      Object.defineProperty(navigator, 'share', originalShare)
    } else {
      Reflect.deleteProperty(navigator, 'share')
    }
    if (originalCanShare) {
      Object.defineProperty(navigator, 'canShare', originalCanShare)
    } else {
      Reflect.deleteProperty(navigator, 'canShare')
    }
  }
}

function retryCopy(inDialog: boolean): NonNullable<Story['play']> {
  return async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    const original = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
    const writeText = fn(async (_link: string) => {}).mockRejectedValueOnce(new Error('Denied'))
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    try {
      let controls = canvas
      if (inDialog) {
        await userEvent.click(canvas.getByRole('button', { name: 'Show QR' }))
        const screen = within(canvasElement.ownerDocument.body)
        controls = within(await screen.findByRole('dialog', { name: 'Invite friends' }))
      }
      const copy = controls.getByRole('button', { name: 'Copy invite link' })
      await userEvent.click(copy)
      const input = await controls.findByRole<HTMLInputElement>('textbox', { name: 'Invite link' })
      await expect(input).toHaveValue(args.link)
      await expect(input).toHaveFocus()
      await expect(input.selectionStart).toBe(0)
      await expect(input.selectionEnd).toBe(args.link.length)
      await userEvent.click(copy)
      await expect(await controls.findByRole('button', { name: 'Link copied' })).toBeVisible()
      await expect(writeText).toHaveBeenLastCalledWith(args.link)
      await expect(controls.queryByRole('textbox')).toBeNull()
    } finally {
      if (original) {
        Object.defineProperty(navigator, 'clipboard', original)
      } else {
        Reflect.deleteProperty(navigator, 'clipboard')
      }
    }
  }
}

export const RetryCopy: Story = {
  beforeEach: () => mockSharing(),
  play: retryCopy(false),
}

export const RetryCopyInDialog: Story = {
  beforeEach: () => mockSharing(async () => {}),
  play: retryCopy(true),
}

const pendingShare = fn<Navigator['share']>()

export const OneShareAtATime: Story = {
  beforeEach: () => {
    pendingShare.mockReset()
    return mockSharing(pendingShare)
  },
  play: async ({ canvasElement, args }) => {
    let finish!: () => void
    const open = new Promise<void>((resolve) => {
      finish = resolve
    })
    pendingShare.mockReturnValueOnce(open).mockResolvedValue(undefined)
    const share = within(canvasElement).getByRole('button', { name: 'Share invite' })
    try {
      await userEvent.dblClick(share)
      await expect(pendingShare).toHaveBeenCalledTimes(1)
      await expect(pendingShare).toHaveBeenCalledWith({
        title: 'Forge invite',
        url: args.link,
      })
    } finally {
      finish()
      await open
    }
    await userEvent.click(share)
    await expect(pendingShare).toHaveBeenCalledTimes(2)
  },
}

const verifyInvite: NonNullable<Story['play']> = async ({ canvasElement, args }) => {
  const { ownerDocument } = canvasElement
  const screen = within(ownerDocument.body)
  const canvas = within(canvasElement)
  const share = fn<Navigator['share']>(async () => {})
  const restore = mockSharing(share)
  try {
    const trigger = canvas.getByRole('button', { name: 'Show QR' })
    await userEvent.click(trigger)
    const dialog = await screen.findByRole('dialog', { name: 'Invite friends' })
    const controls = within(dialog)
    const image = await controls.findByRole<HTMLImageElement>('img', {
      name: 'QR code for the invite',
    })
    await image.decode()
    const pixels = ownerDocument.createElement('canvas')
    const side = 260
    pixels.width = pixels.height = side
    const context = pixels.getContext('2d')!
    context.drawImage(image, 0, 0, side, side)
    const result = jsQR(context.getImageData(0, 0, side, side).data, side, side)
    await expect(result?.data).toBe(args.link)
    await userEvent.click(controls.getByRole('button', { name: 'Close' }))
    await expect(trigger).toHaveFocus()
    await userEvent.click(canvas.getByRole('button', { name: 'Share invite' }))
    await expect(share).toHaveBeenCalledWith({ title: 'Forge invite', url: args.link })
  } finally {
    restore()
  }
}

export const TableInvite: Story = { play: verifyInvite }

export const DraftInvite: Story = {
  args: { link: 'https://example.org/play/table?pod#aabb0011ccdd2233eeff445566778899' },
  play: verifyInvite,
}

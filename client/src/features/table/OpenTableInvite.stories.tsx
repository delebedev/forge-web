import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, screen, spyOn, userEvent, waitFor } from 'storybook/test'
import '@shell/public-theme.css'
import { inviteQr } from '@shared/ui/invite-qr'
import { OpenTableInvite } from './OpenTableInvite'

const request = fn<MediaDevices['getUserMedia']>()
const meta = {
  title: 'Play/Open table invite',
  component: OpenTableInvite,
  args: { onJoin: fn() },
  decorators: [
    (Story) => (
      <div className="public-theme">
        <Story />
      </div>
    ),
  ],
  beforeEach() {
    const original = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices')
    request.mockReset()
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: request },
    })
    return () => {
      if (original) {
        Object.defineProperty(navigator, 'mediaDevices', original)
      } else {
        Reflect.deleteProperty(navigator, 'mediaDevices')
      }
    }
  },
} satisfies Meta<typeof OpenTableInvite>
export default meta
type Story = StoryObj<typeof meta>
const scan = () => userEvent.click(screen.getByRole('button', { name: 'Scan QR' }))

export const PasteWhenDenied: Story = {
  play: async ({ args }) => {
    request.mockRejectedValueOnce(new DOMException('Denied', 'NotAllowedError'))
    await expect(request).not.toHaveBeenCalled()
    await scan()
    await expect(await screen.findByRole('alert')).toHaveTextContent('Paste the invite')
    const path = '/play/table?pod#' + 'b'.repeat(32)
    await userEvent.type(screen.getByRole('textbox'), location.origin + path)
    await userEvent.click(screen.getByRole('button', { name: 'Join table' }))
    await expect(args.onJoin).toHaveBeenCalledWith(path)
  },
}

export const CloseBeforePermission: Story = {
  play: async () => {
    const stream = document.createElement('canvas').captureStream()
    try {
      let allow!: (stream: MediaStream) => void
      request.mockReturnValueOnce(
        new Promise((resolve) => {
          allow = resolve
        }),
      )
      await scan()
      await waitFor(() => expect(request).toHaveBeenCalledTimes(1))
      await userEvent.click(screen.getByRole('button', { name: 'Close' }))
      allow(stream)
      await waitFor(() => expect(stream.active).toBe(false))
      await expect(screen.queryByRole('dialog')).toBeNull()
    } finally {
      stream.getTracks().forEach((track) => track.stop())
    }
  },
}

export const StopWhenHidden: Story = {
  play: async ({ args }) => {
    for (const event of ['visibilitychange', 'pagehide']) {
      const canvas = document.createElement('canvas')
      const stream = canvas.captureStream(10)
      const draw = setInterval(() => canvas.getContext('2d')!.fillRect(0, 0, 300, 150), 100)
      request.mockResolvedValueOnce(stream)
      try {
        await scan()
        await screen.findByText(/Point your camera/, {}, { timeout: 5000 })
        await expect(stream.active).toBe(true)
        if (event === 'visibilitychange') {
          const hidden = spyOn(document, 'hidden', 'get').mockReturnValue(true)
          try {
            document.dispatchEvent(new Event(event))
          } finally {
            hidden.mockRestore()
          }
        } else {
          window.dispatchEvent(new PageTransitionEvent(event))
        }
        await expect(stream.active).toBe(false)
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
        await expect(args.onJoin).not.toHaveBeenCalled()
      } finally {
        clearInterval(draw)
        stream.getTracks().forEach((track) => track.stop())
      }
    }
  },
}

export const ScanInvite: Story = {
  play: async ({ args }) => {
    const canvas = document.createElement('canvas')
    canvas.width = 640
    canvas.height = 480
    const context = canvas.getContext('2d')!
    const stream = canvas.captureStream(12)
    const picture = new Image()
    const draw = () => {
      if (picture.complete && picture.naturalWidth) {
        context.drawImage(picture, 128, 48, 384, 384)
      }
    }
    const path = '/play/table#' + 'a'.repeat(40)
    picture.src = await inviteQr('https://example.org' + path)
    await picture.decode()
    request.mockResolvedValueOnce(stream)
    const timer = setInterval(draw, 100)
    try {
      await scan()
      await screen.findByText('Scan a Forge invite from this site.', {}, { timeout: 5000 })
      await expect(args.onJoin).not.toHaveBeenCalled()
      picture.src = await inviteQr(location.origin + path)
      await waitFor(() => expect(args.onJoin).toHaveBeenCalledWith(path), { timeout: 5000 })
      await expect(args.onJoin).toHaveBeenCalledTimes(1)
      await expect(stream.active).toBe(false)
      await expect(screen.queryByRole('dialog')).toBeNull()
    } finally {
      clearInterval(timer)
      stream.getTracks().forEach((track) => track.stop())
    }
  },
}

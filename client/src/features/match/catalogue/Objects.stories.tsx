import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fireEvent, fn, waitFor } from 'storybook/test'
import { BoardStory } from './BoardStory'
import { attachmentsBoard, type AttachmentStage } from './fixtures'

type AttachmentsArgs = { stage: AttachmentStage; onLegalAction: ReturnType<typeof fn> }

const meta = {
  title: 'Gameplay/Objects/Attachments',
  id: 'objects',
  parameters: { layout: 'fullscreen' },
  args: { stage: 'attached', onLegalAction: fn() },
  argTypes: {
    stage: {
      control: { type: 'inline-radio' },
      options: ['attached', 'counter changed', 'reattached'],
    },
    onLegalAction: { table: { disable: true } },
  },
  render: (args) => (
    <BoardStory board={attachmentsBoard(args.stage)} onLegalAction={args.onLegalAction} />
  ),
} satisfies Meta<AttachmentsArgs>

export default meta
type Story = StoryObj<typeof meta>

export const Attachments: Story = {
  parameters: {
    controls: { include: ['stage'] },
    docs: {
      description: {
        story:
          'Do Aura and Equipment ownership, granted keywords, counters, totals, removal, and reattachment remain legible? Move through the three accumulator-projected states.',
      },
    },
  },
}

/** A previewed attachment is drawn above its slot. A press on the slot must still reach it. */
export const PressRaisedAttachment: Story = {
  play: async ({ canvasElement: root }) => {
    const strip = await waitFor(() => {
      const el = root.querySelector<HTMLElement>('[data-piece="attachment"][data-id="103"]')
      if (!el || el.hasAttribute('data-moving')) {
        throw new Error('The attachment has not settled')
      }
      return el
    })
    strip.focus({ focusVisible: true } as FocusOptions)
    await waitFor(() => expect(strip).toHaveAttribute('data-spread'))
    await new Promise((resolve) => setTimeout(resolve, 400))
    const box = strip.getBoundingClientRect()
    const at = {
      clientX: box.left + box.width / 2,
      clientY: box.bottom - 3,
      button: 0,
      isPrimary: true,
      pointerId: 1,
    }
    const captured: Element[] = []
    const { setPointerCapture } = Element.prototype
    // A synthetic pointer cannot be captured. The capture names the pressed card.
    Element.prototype.setPointerCapture = function () {
      captured.push(this)
    }
    try {
      await fireEvent.pointerDown(strip, at)
      await fireEvent.pointerUp(strip, at)
    } finally {
      Element.prototype.setPointerCapture = setPointerCapture
    }
    await expect(captured).toEqual([strip])
  },
}

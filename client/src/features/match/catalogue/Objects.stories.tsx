import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fireEvent, fn, waitFor } from 'storybook/test'
import { BoardStory } from './BoardStory'
import { attachmentsBoard, type AttachmentStage } from './fixtures'
import { heldCardsBoard, severalHeldCardsBoard } from './held-cards-fixture'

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

function settled(root: HTMLElement, id: number) {
  const el = root.querySelector<HTMLElement>(`[data-piece][data-id="${id}"]`)
  if (!el || el.hasAttribute('data-moving')) {
    throw new Error('The card has not settled')
  }
  return el
}

async function waitForFinalPositions(root: HTMLElement) {
  // Give the renderer its next frame after a fixture or focus change.
  await new Promise(requestAnimationFrame)
  await waitFor(() => expect(root.querySelector('#board[data-moving="true"]')).toBeNull())
}

/** Presses a point and returns the cards that took the pointer. */
async function press(el: HTMLElement, clientX: number, clientY: number) {
  const at = { clientX, clientY, button: 0, isPrimary: true, pointerId: 1 }
  const captured: Element[] = []
  const { setPointerCapture } = Element.prototype
  // A synthetic pointer cannot be captured. The capture names the pressed card.
  Element.prototype.setPointerCapture = function () {
    captured.push(this)
  }
  try {
    await fireEvent.pointerDown(el, at)
    await fireEvent.pointerUp(el, at)
  } finally {
    Element.prototype.setPointerCapture = setPointerCapture
  }
  return captured
}

/** A previewed attachment is drawn above its slot. A press on the slot must still reach it. */
export const PressRaisedAttachment: Story = {
  play: async ({ canvasElement: root }) => {
    const strip = await waitFor(() => settled(root, 103))
    strip.focus({ focusVisible: true } as FocusOptions)
    await waitFor(() => expect(strip).toHaveAttribute('data-spread'))
    await waitForFinalPositions(root)
    const box = strip.getBoundingClientRect()
    await expect(await press(strip, box.left + box.width / 2, box.bottom - 3)).toEqual([strip])
  },
}

const tappedHost = attachmentsBoard('attached')

/** The edge of a tapped creature is drawn over its nearest attachment. A press there means the creature. */
export const PressTappedHostEdge: Story = {
  render: (args) => (
    <BoardStory
      board={{
        ...tappedHost,
        battlefield: tappedHost.battlefield.map((card) =>
          card.instanceId === 101 ? { ...card, tapped: true } : card,
        ),
      }}
      onLegalAction={args.onLegalAction}
    />
  ),
  play: async ({ canvasElement: root }) => {
    const piece = (id: number) => waitFor(() => settled(root, id))
    const [host, strip] = [await piece(101), await piece(102)]
    await waitForFinalPositions(root)
    const box = strip.getBoundingClientRect()
    await expect(await press(strip, box.right - 3, box.top + box.height / 2)).toEqual([host])
  },
}

/** A card exiled until a permanent leaves lies under it, on both sides, and enlarges on hover. */
export const ExiledByThisPermanent: Story = {
  name: 'Exiled by this permanent',
  parameters: { controls: { include: [] } },
  render: (args) => <BoardStory board={heldCardsBoard()} onLegalAction={args.onLegalAction} />,
  play: async ({ canvasElement: root }) => {
    const held = await waitFor(() => settled(root, 302))
    await expect(held).toHaveAttribute('data-host', '301')
    await expect(await waitFor(() => settled(root, 304))).toHaveAttribute('data-host', '303')
    held.focus({ focusVisible: true } as FocusOptions)
    await waitFor(() => expect(held).toHaveAttribute('data-spread'))
  },
}

/** Several held cards, one of them face down, keep their own strips beside an Aura. */
export const SeveralExiledCards: Story = {
  parameters: {
    controls: { include: [] },
    modes: { phone: { viewport: { width: 390, height: 844 } } },
  },
  render: (args) => (
    <BoardStory board={severalHeldCardsBoard()} onLegalAction={args.onLegalAction} />
  ),
  play: async ({ canvasElement: root }) => {
    const width = (el: HTMLElement) => el.getBoundingClientRect().width
    for (const [id, host] of [
      [302, 301],
      [303, 301],
      [304, 301],
      [307, 306],
      [308, 306],
    ] as const) {
      const held = await waitFor(() => settled(root, id))
      await expect(held).toHaveAttribute('data-host', String(host))
      await expect(width(held)).toBeGreaterThan(18)
    }
    await expect(settled(root, 304)).toHaveAccessibleName(/^Face-down card/)
    // Held cards widen their host's lane. They do not shrink the host.
    await expect(width(settled(root, 306))).toBeGreaterThan(60)
  },
}
